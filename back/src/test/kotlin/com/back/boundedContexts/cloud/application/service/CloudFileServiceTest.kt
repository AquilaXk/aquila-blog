package com.back.boundedContexts.cloud.application.service

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import com.back.boundedContexts.cloud.adapter.event.CloudFileObjectDeleteTaskHandler
import com.back.boundedContexts.cloud.dto.CloudFileObjectDeletePayload
import com.back.boundedContexts.cloud.model.CloudFile
import com.back.boundedContexts.cloud.model.CloudFileMediaKind
import com.back.boundedContexts.cloud.support.InMemoryCloudFileRepository
import com.back.boundedContexts.cloud.support.StubCloudStoragePort
import com.back.global.exception.application.AppException
import com.back.global.storage.application.port.output.CloudStoragePort
import com.back.global.storage.config.CloudStorageProperties
import com.back.global.task.application.TaskFacade
import com.back.global.task.application.TaskHandlerEntry
import com.back.global.task.application.TaskHandlerMethod
import com.back.global.task.application.TaskHandlerRegistry
import com.back.global.task.application.TaskPayloadEnvelopeCodec
import com.back.global.task.application.TaskRetryPolicy
import com.back.global.task.application.port.output.TaskQueueInsertPort
import com.back.global.task.application.port.output.TaskQueueInsertResult
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.slf4j.LoggerFactory
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.TransactionStatus
import org.springframework.transaction.support.SimpleTransactionStatus
import org.springframework.transaction.support.TransactionSynchronizationManager
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.text.Normalizer
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import com.back.global.task.annotation.Task as TaskAnnotation
import com.back.global.task.domain.Task as QueueTask

@DisplayName("관리자 클라우드 파일 서비스 테스트")
class CloudFileServiceTest {
    private val repository = InMemoryCloudFileRepository()
    private val storage = FakeCloudStoragePort()
    private val service =
        CloudFileService(
            cloudFileRepository = repository,
            cloudStoragePort = storage,
            clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
        )

    private fun CloudFileService.upload(
        ownerMemberId: Long,
        originalFilename: String?,
        clientOriginalFilename: String? = null,
        contentType: String?,
        bytes: ByteArray,
        folderPath: String?,
    ): CloudFileDto {
        val inputStream = ByteArrayInputStream(bytes)
        return if (clientOriginalFilename == null) {
            upload(
                ownerMemberId = ownerMemberId,
                originalFilename = originalFilename,
                contentType = contentType,
                inputStream = inputStream,
                contentLength = bytes.size.toLong(),
                folderPath = folderPath,
            )
        } else {
            upload(
                ownerMemberId = ownerMemberId,
                originalFilename = originalFilename,
                clientOriginalFilename = clientOriginalFilename,
                contentType = contentType,
                inputStream = inputStream,
                contentLength = bytes.size.toLong(),
                folderPath = folderPath,
            )
        }
    }

    @Test
    @DisplayName("업로드 시 ownerMemberId와 cloud prefix를 metadata에 고정한다")
    fun `upload는 ownerMemberId와 cloud prefix를 metadata에 고정한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "manual.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )

        assertThat(result.ownerMemberId).isEqualTo(7L)
        assertThat(result.originalFilename).isEqualTo("manual.pdf")
        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.folderPath).isEqualTo("docs")
        assertThat(repository.savedFiles.single().objectKey).startsWith("cloud/7/docs/")
        assertThat(storage.uploaded.single().objectKey).isEqualTo(repository.savedFiles.single().objectKey)
    }

    @Test
    @DisplayName("업로드는 설정된 클라우드 키 prefix로 S3 object key를 만든다")
    fun `upload는 설정된 클라우드 키 prefix를 사용한다`() {
        val prefixedService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        cloudKeyPrefix = "/admin-cloud/",
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        prefixedService.upload(
            ownerMemberId = 7L,
            originalFilename = "manual.pdf",
            contentType = "application/pdf",
            bytes = "%PDF-1.7".toByteArray(),
            folderPath = "docs",
        )

        assertThat(repository.savedFiles.single().objectKey).startsWith("admin-cloud/7/docs/")
        assertThat(storage.uploaded.single().objectKey).isEqualTo(repository.savedFiles.single().objectKey)
    }

    @Test
    @DisplayName("업로드 완료 info 로그는 fileId/actorId만 남기고 원본 파일명을 포함하지 않는다")
    fun `upload는 completed info 로그에 파일명을 남기지 않는다`() {
        val secretFilename = "secret-contract-LEAK.pdf"
        val logger = LoggerFactory.getLogger(CloudFileService::class.java) as Logger
        val appender =
            ListAppender<ILoggingEvent>().also {
                it.start()
                logger.addAppender(it)
            }

        try {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = secretFilename,
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )
        } finally {
            logger.detachAppender(appender)
        }

        val message = appender.list.map { it.formattedMessage }.single { it.contains("cloud_file_upload_completed") }
        assertThat(message)
            .contains("cloud_file_upload_completed")
            .contains("fileId=")
            .contains("actorId=7")
            .doesNotContain(secretFilename)
            .doesNotContain("requestId")
            .doesNotContain("email")
            .doesNotContain("token")
    }

    @Test
    @DisplayName("업로드 시 folder path traversal을 차단한다")
    fun `upload는 folder path traversal을 차단한다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "secret.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "../private",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("유효하지 않은 폴더 경로")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 한글 및 유니코드 폴더 경로는 NFC로 보존하고 S3 object key는 ASCII-safe로 생성한다")
    fun `upload는 한글 폴더 경로를 NFC로 보존하고 object key는 ASCII-safe로 생성한다`() {
        val nfdFolderPath = Normalizer.normalize(" /사진/2026  여름@@@휴가/ ", Normalizer.Form.NFD)

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "manual.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = nfdFolderPath,
            )

        assertThat(result.folderPath).isEqualTo("사진/2026 여름_휴가")
        assertThat(repository.savedFiles.single().objectKey).startsWith("cloud/7/folder/2026_/")
    }

    @Test
    @DisplayName("업로드 시 공백 세그먼트나 점 세그먼트 또는 180자를 초과하는 폴더 경로는 차단한다")
    fun `upload는 공백이나 점 세그먼트 또는 180자 초과 폴더 경로를 차단한다`() {
        val tooLongFolderPath = "${"가".repeat(70)}/${"나".repeat(70)}/${"다".repeat(70)}"

        listOf("docs/   /sub", "docs/./sub", tooLongFolderPath).forEach { invalidFolderPath ->
            assertThatThrownBy {
                service.upload(
                    ownerMemberId = 7L,
                    originalFilename = "manual.pdf",
                    contentType = "application/pdf",
                    bytes = "%PDF-1.7".toByteArray(),
                    folderPath = invalidFolderPath,
                )
            }.isInstanceOf(AppException::class.java)
                .hasMessageContaining("유효하지 않은 폴더 경로")
        }

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 DB metadata 저장이 실패하면 업로드된 S3 객체를 보상 삭제한다")
    fun `upload는 DB metadata 저장 실패 시 업로드된 S3 객체를 삭제한다`() {
        repository.failSave = true
        try {
            assertThatThrownBy {
                service.upload(
                    ownerMemberId = 7L,
                    originalFilename = "manual.pdf",
                    contentType = "application/pdf",
                    bytes = "%PDF-1.7".toByteArray(),
                    folderPath = "docs",
                )
            }.isInstanceOf(IllegalStateException::class.java)
                .hasMessageContaining("save failed")

            assertThat(storage.uploaded).hasSize(1)
            assertThat(storage.deletedObjectKeys).containsExactly(storage.uploaded.single().objectKey)
        } finally {
            repository.failSave = false
        }
    }

    @Test
    @DisplayName("updateFile은 파일명 변경 시 기존 확장자를 보존하고 폴더 경로를 정규화한다")
    fun `updateFile은 기존 확장자를 보존하고 폴더 경로를 수정한다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/manual.pdf",
                    originalFilename = "manual.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val noExtensionFile =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/readme",
                    originalFilename = "README",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )

        val renamedWithoutExt =
            service.updateFile(
                ownerMemberId = 7L,
                fileId = saved.id,
                originalFilename = " 2026년 운영 보고서 ",
                folderPath = " /프로젝트/2026 보고서/ ",
            )
        assertThat(renamedWithoutExt.originalFilename).isEqualTo("2026년 운영 보고서.pdf")
        assertThat(renamedWithoutExt.folderPath).isEqualTo("프로젝트/2026 보고서")

        val renamedWithCaseExt =
            service.updateFile(
                ownerMemberId = 7L,
                fileId = saved.id,
                originalFilename = "final-report.PDF",
                folderPath = null,
            )
        assertThat(renamedWithCaseExt.originalFilename).isEqualTo("final-report.PDF")
        assertThat(renamedWithCaseExt.folderPath).isEqualTo("프로젝트/2026 보고서")

        val unchanged =
            service.updateFile(
                ownerMemberId = 7L,
                fileId = saved.id,
                originalFilename = null,
                folderPath = "",
            )
        assertThat(unchanged.originalFilename).isEqualTo("final-report.PDF")
        assertThat(unchanged.folderPath).isEmpty()

        val renamedNoExt =
            service.updateFile(
                ownerMemberId = 7L,
                fileId = noExtensionFile.id,
                originalFilename = "LICENSE",
                folderPath = null,
            )
        assertThat(renamedNoExt.originalFilename).isEqualTo("LICENSE")

        assertThatThrownBy {
            service.updateFile(
                ownerMemberId = 8L,
                fileId = saved.id,
                originalFilename = "hacked.pdf",
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")
    }

    @Test
    @DisplayName("업로드 시 파일 내용과 선언 content type이 다르면 차단한다")
    fun `upload는 content type spoofing을 차단한다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "fake.png",
                contentType = "image/png",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일 형식이 일치하지 않습니다")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 stream 길이가 선언 길이와 다르면 storage 저장 전에 차단한다")
    fun `upload는 stream 길이 불일치를 storage 저장 전에 차단한다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "short.pdf",
                clientOriginalFilename = null,
                contentType = "application/pdf",
                inputStream = ByteArrayInputStream("%PDF-1.7".toByteArray()),
                contentLength = 128,
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일 크기")

        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "long.pdf",
                clientOriginalFilename = null,
                contentType = "application/pdf",
                inputStream = ByteArrayInputStream("%PDF-1.7".toByteArray()),
                contentLength = 4,
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일 크기")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 문서 제한을 넘으면 storage에 저장하지 않는다")
    fun `upload는 문서 제한을 넘으면 storage에 저장하지 않는다`() {
        val limitedService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties = CloudStorageProperties(cloudDocumentMaxFileSizeBytes = 5),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        assertThatThrownBy {
            limitedService.upload(
                ownerMemberId = 7L,
                originalFilename = "large.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("클라우드 문서 파일은")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 제한 초과 안내는 KB 단위도 표시한다")
    fun `upload는 제한 초과 안내에 KB 단위도 표시한다`() {
        val limitedService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        maxFileSizeBytes = 1024,
                        cloudDocumentMaxFileSizeBytes = 1024,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )
        val pdfBytes = ByteArray(1025).also { "%PDF-1.7".toByteArray().copyInto(it) }

        assertThatThrownBy {
            limitedService.upload(
                ownerMemberId = 7L,
                originalFilename = "large.pdf",
                contentType = "application/pdf",
                bytes = pdfBytes,
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("클라우드 문서 파일은")
            .hasMessageContaining("1 KB")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 기본 제한으로 17MB PDF 문서를 저장할 수 있다")
    fun `upload는 기본 제한으로 17MB PDF 문서를 저장할 수 있다`() {
        val pdfHeader = "%PDF-1.7".toByteArray()
        val seventeenMbPdf =
            ByteArray(17 * 1024 * 1024).also { bytes ->
                pdfHeader.copyInto(bytes)
            }

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "portfolio.pdf",
                contentType = "application/pdf",
                bytes = seventeenMbPdf,
                folderPath = "docs",
            )

        assertThat(result.originalFilename).isEqualTo("portfolio.pdf")
        assertThat(result.byteSize).isEqualTo(seventeenMbPdf.size.toLong())
        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(storage.uploaded.single().contentLength).isEqualTo(seventeenMbPdf.size.toLong())
    }

    @Test
    @DisplayName("업로드 시 문서는 문서 제한 안이면 저장한다")
    fun `upload는 문서 제한 안이면 저장한다`() {
        val policyService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        maxFileSizeBytes = 10,
                        cloudDocumentMaxFileSizeBytes = 10,
                        cloudPhotoMaxFileSizeBytes = 5,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        val result =
            policyService.upload(
                ownerMemberId = 7L,
                originalFilename = "policy.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )

        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.byteSize).isEqualTo(8)
    }

    @Test
    @DisplayName("업로드 시 사진은 사진 제한을 넘으면 storage 저장 전에 차단한다")
    fun `upload는 사진 제한 초과를 storage 저장 전에 차단한다`() {
        val policyService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        cloudDocumentMaxFileSizeBytes = 100,
                        cloudPhotoMaxFileSizeBytes = 2,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        assertThatThrownBy {
            policyService.upload(
                ownerMemberId = 7L,
                originalFilename = "large.jpg",
                contentType = "image/jpeg",
                bytes = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()),
                folderPath = "photos",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("클라우드 사진 파일은")
            .hasMessageContaining("2 B")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 ZIP과 동영상은 문서보다 큰 동기 업로드 제한을 적용한다")
    fun `upload는 zip과 동영상에 큰 동기 업로드 제한을 적용한다`() {
        val zipBytes = genericZipBytes()
        val videoBytes = byteArrayOf(0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0)
        val policyService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        maxFileSizeBytes = maxOf(zipBytes.size, videoBytes.size).toLong() + 1,
                        cloudDocumentMaxFileSizeBytes = 5,
                        cloudArchiveMaxFileSizeBytes = zipBytes.size.toLong() + 1,
                        cloudVideoMaxFileSizeBytes = videoBytes.size.toLong() + 1,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        val zip =
            policyService.upload(
                ownerMemberId = 7L,
                originalFilename = "archive.zip",
                contentType = "application/zip",
                bytes = zipBytes,
                folderPath = "archives",
            )
        val video =
            policyService.upload(
                ownerMemberId = 7L,
                originalFilename = "movie.mp4",
                contentType = "video/mp4",
                bytes = videoBytes,
                folderPath = "video",
            )

        assertThat(zip.contentType).isEqualTo("application/zip")
        assertThat(video.mediaKind).isEqualTo(CloudFileMediaKind.VIDEO)
        assertThat(storage.uploaded).hasSize(2)
    }

    @Test
    @DisplayName("업로드 시 legacy 전체 제한은 파일 유형별 제한보다 우선한다")
    fun `upload는 legacy 전체 제한을 파일 유형별 제한보다 먼저 적용한다`() {
        val zipBytes = genericZipBytes()
        val policyService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        maxFileSizeBytes = 5,
                        cloudArchiveMaxFileSizeBytes = zipBytes.size.toLong() + 1,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )

        assertThatThrownBy {
            policyService.upload(
                ownerMemberId = 7L,
                originalFilename = "archive.zip",
                contentType = "application/zip",
                bytes = zipBytes,
                folderPath = "archives",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("클라우드 ZIP 파일은")
            .hasMessageContaining("5 B")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 빈 파일과 미지원 파일 형식을 storage 저장 전에 차단한다")
    fun `upload는 빈 파일과 미지원 파일 형식을 storage 저장 전에 차단한다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "empty.pdf",
                contentType = "application/pdf",
                bytes = byteArrayOf(),
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("비어 있습니다")

        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "unknown.bin",
                contentType = "application/octet-stream",
                bytes = "plain".toByteArray(),
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("지원하지 않는 클라우드 파일 형식")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 지원하는 문서 사진 동영상 시그니처를 mediaKind로 분류한다")
    fun `upload는 지원하는 문서 사진 동영상 시그니처를 mediaKind로 분류한다`() {
        val cases =
            listOf(
                SignatureCase("alias.jpg", "image/jpg", validRasterImageBytes("jpg"), CloudFileMediaKind.PHOTO),
                SignatureCase("photo.png", "image/x-png", validRasterImageBytes("png"), CloudFileMediaKind.PHOTO),
                SignatureCase("anim.gif", "image/gif", validRasterImageBytes("gif"), CloudFileMediaKind.PHOTO),
                SignatureCase("asset.webp", "image/x-webp", validWebpBytes(), CloudFileMediaKind.PHOTO),
                SignatureCase("movie.mp4", null, byteArrayOf(0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0), CloudFileMediaKind.VIDEO),
                SignatureCase("clip.webm", "video/webm", byteArrayOf(0x1A, 0x45, 0xDF.toByte(), 0xA3.toByte()), CloudFileMediaKind.VIDEO),
            )

        cases.forEachIndexed { index, case ->
            val result =
                service.upload(
                    ownerMemberId = 7L,
                    originalFilename = "unsafe/${case.filename}\n",
                    contentType = case.contentType,
                    bytes = case.bytes,
                    folderPath = "/media $index/",
                )

            assertThat(result.mediaKind).isEqualTo(case.mediaKind)
            assertThat(result.folderPath).isEqualTo("media $index")
            assertThat(result.originalFilename).doesNotContain("/")
        }

        assertThat(storage.uploaded).hasSize(cases.size)
    }

    @Test
    @DisplayName("사진 업로드 시 손상된 헤더나 16384px 초과 차원은 차단하고 APNG·고해상도 원본은 허용한다")
    fun `upload는 손상된 사진과 16384px 초과 이미지는 차단하고 APNG와 고해상도 원본은 허용한다`() {
        val maliciousPhotos =
            listOf(
                Triple("truncated.jpg", "image/jpeg", byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte())),
                Triple("truncated.png", "image/png", PNG_BYTES),
                Triple("oversized.png", "image/png", oversizedHeaderPngBytes(17_000, 17_000)),
            )

        maliciousPhotos.forEach { (filename, contentType, bytes) ->
            assertThatThrownBy {
                service.upload(
                    ownerMemberId = 7L,
                    originalFilename = filename,
                    contentType = contentType,
                    bytes = bytes,
                    folderPath = "photos",
                )
            }.isInstanceOf(AppException::class.java)
                .hasMessageContaining("지원하지 않는 이미지 형식")
        }

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()

        val highRes = validRasterImageBytes("png", width = 5_000, height = 1)
        val apng = apngWithActlChunk(validRasterImageBytes("png"))
        val uploadedHighRes =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "panorama.png",
                contentType = "image/png",
                bytes = highRes,
                folderPath = "photos",
            )
        val uploadedApng =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "sticker.png",
                contentType = "image/png",
                bytes = apng,
                folderPath = "photos",
            )
        assertThat(uploadedHighRes.mediaKind).isEqualTo(CloudFileMediaKind.PHOTO)
        assertThat(uploadedApng.mediaKind).isEqualTo(CloudFileMediaKind.PHOTO)
    }

    @Test
    @DisplayName("클라우드 업로드와 콘텐츠 조회 시 S3 외부 I/O는 트랜잭션 밖에서 실행된다")
    fun `upload와 openContent는 S3 외부 IO를 트랜잭션 밖에서 실행한다`() {
        val txActiveInsideUpload = mutableListOf<Boolean>()
        val txActiveInsideOpen = mutableListOf<Boolean>()
        val trackingStorage =
            object : com.back.global.storage.application.port.output.CloudStoragePort by storage {
                override fun upload(
                    request: com.back.global.storage.application.port.output.CloudStoragePort.UploadRequest,
                ): com.back.global.storage.application.port.output.CloudStoragePort.UploadResult {
                    txActiveInsideUpload.add(
                        org.springframework.transaction.support.TransactionSynchronizationManager
                            .isActualTransactionActive(),
                    )
                    return storage.upload(request)
                }

                override fun open(objectKey: String): com.back.global.storage.application.port.output.CloudStoragePort.StoredObject? {
                    txActiveInsideOpen.add(
                        org.springframework.transaction.support.TransactionSynchronizationManager
                            .isActualTransactionActive(),
                    )
                    return storage.open(objectKey)
                }
            }
        var txBeginCount = 0
        var txCommitCount = 0
        val trackingTxManager =
            object : org.springframework.transaction.support.AbstractPlatformTransactionManager() {
                override fun doGetTransaction(): Any = Any()

                override fun doBegin(
                    transaction: Any,
                    definition: org.springframework.transaction.TransactionDefinition,
                ) {
                    txBeginCount++
                }

                override fun doCommit(status: org.springframework.transaction.support.DefaultTransactionStatus) {
                    txCommitCount++
                }

                override fun doRollback(status: org.springframework.transaction.support.DefaultTransactionStatus) = Unit
            }

        val isolatedService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = trackingStorage,
                cloudStorageProperties = CloudStorageProperties(),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
                transactionManager = trackingTxManager,
            )

        val uploaded =
            isolatedService.upload(
                ownerMemberId = 7L,
                originalFilename = "doc.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = "docs",
            )
        storage.objects[repository.savedFiles.single().objectKey] =
            CloudStoragePort.StoredObject(
                inputStream = ByteArrayInputStream("%PDF-1.7".toByteArray()),
                contentType = "application/pdf",
                contentLength = 8L,
                originalFilename = "doc.pdf",
            )
        val content = isolatedService.openContent(ownerMemberId = 7L, fileId = uploaded.id)
        content.storedObject.inputStream.close()

        assertThat(txActiveInsideUpload).containsExactly(false)
        assertThat(txActiveInsideOpen).containsExactly(false)
        assertThat(txBeginCount).isEqualTo(2)
        assertThat(txCommitCount).isEqualTo(2)

        assertThatThrownBy { isolatedService.executeWriteTransaction<String?> { null } }
            .isInstanceOf(IllegalStateException::class.java)
            .hasMessageContaining("Write transaction returned null")
        assertThatThrownBy { isolatedService.executeReadOnlyTransaction<String?> { null } }
            .isInstanceOf(IllegalStateException::class.java)
            .hasMessageContaining("Read-only transaction returned null")
    }

    @Test
    @DisplayName("업로드 시 파일명이 없으면 기본 파일명과 root folder를 사용한다")
    fun `upload는 파일명이 없으면 기본 파일명과 root folder를 사용한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = null,
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo("cloud-file")
        assertThat(result.folderPath).isEmpty()
        assertThat(repository.savedFiles.single().objectKey).startsWith("cloud/7/2026/06/12/")
    }

    @Test
    @DisplayName("업로드 시 NFD 한글 HWPX 문서는 NFC 파일명으로 저장한다")
    fun `upload는 NFD 한글 HWPX 문서를 NFC 파일명으로 저장한다`() {
        val nfcName = "★2026년 제3회 식약처 공무원(일반직) 경력경쟁채용시험 공고문_게시.hwpx"
        val nfdName = Normalizer.normalize(nfcName, Normalizer.Form.NFD)

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = nfdName,
                clientOriginalFilename = nfdName,
                contentType = "application/octet-stream",
                bytes = zipBytes(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo(nfcName)
        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.contentType).isEqualTo("application/haansofthwpx")
        assertThat(storage.uploaded.single().originalFilename).isEqualTo(nfcName)
    }

    @Test
    @DisplayName("업로드 시 HWPX 판별은 압축 본문을 풀지 않고 중앙 디렉터리 이름만 확인한다")
    fun `upload는 HWPX 판별 시 중앙 디렉터리 이름만 확인한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "제출서류_총괄표.hwpx",
                contentType = "application/octet-stream",
                bytes = zipBytesWithLargeLeadingEntry(),
                folderPath = null,
            )

        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.contentType).isEqualTo("application/haansofthwpx")
        assertThat(result.originalFilename).isEqualTo("제출서류_총괄표.hwpx")
    }

    @Test
    @DisplayName("업로드 시 HWPX 필수 항목이 중앙 디렉터리 뒤쪽에 있어도 문서로 저장한다")
    fun `upload는 HWPX 필수 항목이 중앙 디렉터리 뒤쪽에 있어도 문서로 저장한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "첨부자료_많은리소스.hwpx",
                contentType = "application/octet-stream",
                bytes = zipBytesWithLateHwpxEntries(),
                folderPath = null,
            )

        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.contentType).isEqualTo("application/haansofthwpx")
        assertThat(result.originalFilename).isEqualTo("첨부자료_많은리소스.hwpx")
    }

    @Test
    @DisplayName("업로드 시 ZIP MIME으로 선언된 HWPX 파일도 HWPX 문서로 저장한다")
    fun `upload는 zip mime으로 선언된 hwpx 파일도 hwpx 문서로 저장한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "제출서류_총괄표.hwpx",
                contentType = "application/x-zip-compressed",
                bytes = zipBytes(),
                folderPath = null,
            )

        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.contentType).isEqualTo("application/haansofthwpx")
        assertThat(result.originalFilename).isEqualTo("제출서류_총괄표.hwpx")
    }

    @Test
    @DisplayName("업로드 시 잘못된 ZIP 헤더 조합은 HWPX 문서로 저장하지 않는다")
    fun `upload는 잘못된 ZIP 헤더 조합을 HWPX 문서로 저장하지 않는다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "invalid.hwpx",
                contentType = "application/octet-stream",
                bytes = invalidZipBytes(),
                folderPath = null,
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("지원하지 않는 클라우드 파일 형식")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 중앙 디렉터리가 없는 ZIP 조각은 HWPX 문서로 저장하지 않는다")
    fun `upload는 중앙 디렉터리가 없는 ZIP 조각을 HWPX 문서로 저장하지 않는다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "truncated.hwpx",
                contentType = "application/octet-stream",
                bytes = truncatedZipBytes(),
                folderPath = null,
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("지원하지 않는 클라우드 파일 형식")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 일반 ZIP 파일은 HWPX 확장자로 바꿔도 저장하지 않는다")
    fun `upload는 일반 ZIP 파일을 HWPX 문서로 저장하지 않는다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "renamed.hwpx",
                contentType = "application/octet-stream",
                bytes = genericZipBytes(),
                folderPath = null,
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("지원하지 않는 클라우드 파일 형식")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 ZIP 엔트리 수가 상한을 초과하는 HWPX 파일은 Fail-Closed로 거절한다")
    fun `upload는 엔트리 상한을 초과하는 HWPX 파일을 차단한다`() {
        val excessiveEntries =
            (0..10_000).map { index ->
                "Contents/entry-$index.txt" to ""
            }

        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "bomb.hwpx",
                contentType = "application/octet-stream",
                bytes = zip(*excessiveEntries.toTypedArray()),
                folderPath = null,
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("ZIP 압축 파일 항목 수가 허용 상한을 초과했습니다.")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 한글 파일명의 일반 ZIP 파일은 문서로 저장한다")
    fun `upload는 한글 파일명의 일반 ZIP 파일을 문서로 저장한다`() {
        val nfcName = "3._(별첨2)_직무시험_관련_국민건강보험법_및_노인장기요양법.zip"
        val nfdName = Normalizer.normalize(nfcName, Normalizer.Form.NFD)

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = nfdName,
                clientOriginalFilename = nfdName,
                contentType = "application/zip",
                bytes = genericZipBytes(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo(nfcName)
        assertThat(result.mediaKind).isEqualTo(CloudFileMediaKind.DOCUMENT)
        assertThat(result.contentType).isEqualTo("application/zip")
        assertThat(storage.uploaded.single().originalFilename).isEqualTo(nfcName)
    }

    @Test
    @DisplayName("업로드 시 중앙 디렉터리가 없는 ZIP 조각은 일반 ZIP 문서로 저장하지 않는다")
    fun `upload는 중앙 디렉터리가 없는 ZIP 조각을 일반 ZIP 문서로 저장하지 않는다`() {
        assertThatThrownBy {
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "truncated.zip",
                contentType = "application/zip",
                bytes = truncatedZipBytes(),
                folderPath = null,
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("지원하지 않는 클라우드 파일 형식")

        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()
    }

    @Test
    @DisplayName("업로드 시 mojibake로 들어온 한글 파일명은 원본 기호까지 UTF-8 기준으로 복구한다")
    fun `upload는 mojibake 한글 파일명을 UTF-8 기준으로 복구한다`() {
        val originalName = "★2026년 제3회 식약처 공무원(일반직) 경력경쟁채용시험 공고문_게시.pdf"
        val mojibakeName = String(originalName.toByteArray(StandardCharsets.UTF_8), StandardCharsets.ISO_8859_1)

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = mojibakeName,
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo(originalName)
    }

    @Test
    @DisplayName("업로드 시 multipart 파일명이 이미 손상되면 client 파일명을 우선 저장한다")
    fun `upload는 손상된 multipart 파일명 대신 client 파일명을 우선 저장한다`() {
        val clientName = "[첨부1] NCS기반 채용 직무설명자료_2026년 제3회 식약처 공무원(일반직) 경력경쟁채용시험 공고문_게시.pdf"

        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "______1_ NCS______2026__ __3__ ___________________.pdf",
                clientOriginalFilename = clientName,
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo(clientName)
    }

    @Test
    @DisplayName("업로드 시 보이지 않는 Unicode 제어 서식 문자는 파일명에서 제거한다")
    fun `upload는 보이지 않는 unicode 제어 서식 문자를 제거한다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "계약서\u202Ecod.exe\u0080.pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(result.originalFilename).isEqualTo("계약서cod.exe.pdf")
    }

    @Test
    @DisplayName("업로드 시 긴 non-BMP 파일명은 metadata 안전 길이로 자른다")
    fun `upload는 긴 non-BMP 파일명을 metadata 안전 길이로 자른다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "😀".repeat(300) + ".pdf",
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(metadataEncodedLength(result.originalFilename)).isLessThanOrEqualTo(1024)
        assertThat(result.originalFilename).endsWith(".pdf")
        assertThat(hasUnpairedSurrogate(result.originalFilename)).isFalse()
    }

    @Test
    @DisplayName("업로드 시 과도하게 긴 확장자는 DB 컬럼 길이 안으로 자른다")
    fun `upload는 과도하게 긴 확장자를 db 컬럼 길이 안으로 자른다`() {
        val result =
            service.upload(
                ownerMemberId = 7L,
                originalFilename = "a." + "x".repeat(300),
                contentType = "application/pdf",
                bytes = "%PDF-1.7".toByteArray(),
                folderPath = null,
            )

        assertThat(result.originalFilename).hasSizeLessThanOrEqualTo(255)
        assertThat(metadataEncodedLength(result.originalFilename)).isLessThanOrEqualTo(1024)
        assertThat(result.originalFilename).startsWith("a.")
    }

    @Test
    @DisplayName("목록과 단건 조회는 owner folder keyword mediaKind 조건을 적용한다")
    fun `목록과 단건 조회는 owner folder keyword mediaKind 조건을 적용한다`() {
        repository.assignAuditTimestamps = true
        val manual =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/manual.pdf",
                    originalFilename = "Manual.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        repository.save(
            cloudFile(
                ownerMemberId = 7L,
                objectKey = "cloud/7/photos/photo.png",
                originalFilename = "photo.png",
                mediaKind = CloudFileMediaKind.PHOTO,
                folderPath = "photos",
            ),
        )

        val files =
            service.listFiles(
                ownerMemberId = 7L,
                folderPath = " docs ",
                keyword = "manual",
                mediaKind = CloudFileMediaKind.DOCUMENT,
            )
        val dto = service.get(ownerMemberId = 7L, fileId = manual.id)
        val allFiles = service.listFiles(ownerMemberId = 7L, folderPath = "", keyword = " ", mediaKind = null)

        assertThat(files).extracting("id").containsExactly(manual.id)
        assertThat(dto.createdAt).isEqualTo(Instant.parse("2026-06-12T00:00:00Z"))
        assertThat(allFiles).hasSize(2)
        assertThatThrownBy {
            service.get(ownerMemberId = 8L, fileId = manual.id)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")
    }

    @Test
    @DisplayName("content 조회 시 owner match 없이는 저장소 stream을 열지 않는다")
    fun `content 조회는 owner match 없이는 저장소를 열지 않는다`() {
        val saved =
            repository.save(
                CloudFile.create(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/file.pdf",
                    originalFilename = "file.pdf",
                    contentType = "application/pdf",
                    byteSize = 9L,
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                    checksumSha256 = null,
                ),
            )

        assertThatThrownBy {
            service.openContent(ownerMemberId = 8L, fileId = saved.id)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(storage.openedObjectKeys).isEmpty()
    }

    @Test
    @DisplayName("content 조회 시 metadata는 있지만 object가 없으면 404로 실패한다")
    fun `content 조회는 metadata는 있지만 object가 없으면 실패한다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/missing.pdf",
                    originalFilename = "missing.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )

        assertThatThrownBy {
            service.openContent(ownerMemberId = 7L, fileId = saved.id)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(storage.openedObjectKeys).containsExactly(saved.objectKey)
    }

    @Test
    @DisplayName("content 조회는 owner match 뒤에 저장소 stream을 반환한다")
    fun `content 조회는 owner match 뒤에 저장소 stream을 반환한다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/file.pdf",
                    originalFilename = "file.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        storage.objects[saved.objectKey] =
            CloudStoragePort.StoredObject(
                inputStream = ByteArrayInputStream("content".toByteArray()),
                contentType = "application/pdf",
                contentLength = 7L,
                originalFilename = "file.pdf",
            )

        val content = service.openContent(ownerMemberId = 7L, fileId = saved.id)

        assertThat(content.file.id).isEqualTo(saved.id)
        assertThat(content.storedObject.contentType).isEqualTo("application/pdf")
        assertThat(storage.openedObjectKeys).containsExactly(saved.objectKey)
        assertThat(storage.openedRanges).isEmpty()
    }

    @Test
    @DisplayName("Range content 조회 시 owner match 없이는 저장소 range stream을 열지 않는다")
    fun `Range content 조회는 owner match 없이는 저장소 range stream을 열지 않는다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/video/hidden.mp4",
                    originalFilename = "hidden.mp4",
                    mediaKind = CloudFileMediaKind.VIDEO,
                    folderPath = "video",
                ),
            )

        assertThatThrownBy {
            service.openContentRange(ownerMemberId = 8L, fileId = saved.id, range = 0L..9L)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(storage.openedRanges).isEmpty()
    }

    @Test
    @DisplayName("Range content 조회 시 metadata는 있지만 object가 없으면 404로 실패한다")
    fun `Range content 조회는 metadata는 있지만 object가 없으면 실패한다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/video/missing.mp4",
                    originalFilename = "missing.mp4",
                    mediaKind = CloudFileMediaKind.VIDEO,
                    folderPath = "video",
                ),
            )

        assertThatThrownBy {
            service.openContentRange(ownerMemberId = 7L, fileId = saved.id, range = 0L..9L)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(storage.openedRanges).containsExactly(saved.objectKey to (0L..9L))
    }

    @Test
    @DisplayName("Range content 조회는 owner match 뒤에만 저장소 stream을 반환한다")
    fun `Range content 조회는 owner match 뒤에만 저장소 stream을 반환한다`() {
        val saved =
            repository.save(
                CloudFile.create(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/video/demo.mp4",
                    originalFilename = "demo.mp4",
                    contentType = "video/mp4",
                    byteSize = 10L,
                    mediaKind = CloudFileMediaKind.VIDEO,
                    folderPath = "video",
                    checksumSha256 = "abc",
                ),
            )
        storage.objects[saved.objectKey] =
            CloudStoragePort.StoredObject(
                inputStream = ByteArrayInputStream("0123456789".toByteArray()),
                contentType = "video/mp4",
                contentLength = 10L,
                originalFilename = "demo.mp4",
            )

        val content = service.openContentRange(ownerMemberId = 7L, fileId = saved.id, range = 2L..5L)

        assertThat(content.file.id).isEqualTo(saved.id)
        assertThat(content.storedObject.contentType).isEqualTo("video/mp4")
        assertThat(storage.openedObjectKeys).isEmpty()
        assertThat(storage.openedRanges).containsExactly(saved.objectKey to (2L..5L))
    }

    @Test
    @DisplayName("delete 시 metadata 삭제 표시 저장 후 object를 삭제한다")
    fun `delete는 metadata 삭제 표시 저장 후 object를 삭제한다`() {
        val saved =
            repository.save(
                CloudFile.create(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/file.pdf",
                    originalFilename = "file.pdf",
                    contentType = "application/pdf",
                    byteSize = 9L,
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                    checksumSha256 = null,
                ),
            )
        repository.onSave = { file ->
            assertThat(file.deletedAt).isNotNull()
            assertThat(storage.deletedObjectKeys).isEmpty()
        }

        service.delete(ownerMemberId = 7L, fileId = saved.id)

        assertThat(repository.findActiveByIdAndOwner(saved.id, 7L)).isNull()
        assertThat(storage.deletedObjectKeys).containsExactly(saved.objectKey)
    }

    @Test
    @DisplayName("delete 시 transaction commit 이후 object 삭제를 실행한다")
    fun `delete는 transaction commit 이후 object 삭제를 실행한다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/tx.pdf",
                    originalFilename = "tx.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )

        TransactionSynchronizationManager.initSynchronization()
        try {
            service.delete(ownerMemberId = 7L, fileId = saved.id)
            val synchronizations = TransactionSynchronizationManager.getSynchronizations()

            assertThat(storage.deletedObjectKeys).isEmpty()
            synchronizations.single().afterCommit()
            assertThat(storage.deletedObjectKeys).containsExactly(saved.objectKey)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }
    }

    @Test
    @DisplayName("delete 후 commit 이후 object 삭제 실패는 요청 성공 이후 로그로만 남긴다")
    fun `delete 후 commit 이후 object 삭제 실패는 요청 성공 이후 로그로만 남긴다`() {
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/delete-fail.pdf",
                    originalFilename = "delete-fail.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        storage.deleteFailure = IllegalStateException("delete failed")

        TransactionSynchronizationManager.initSynchronization()
        try {
            service.delete(ownerMemberId = 7L, fileId = saved.id)
            val synchronization = TransactionSynchronizationManager.getSynchronizations().single()

            synchronization.afterCommit()

            assertThat(repository.findActiveByIdAndOwner(saved.id, 7L)).isNull()
            assertThat(storage.deletedObjectKeys).containsExactly(saved.objectKey)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
            storage.deleteFailure = null
        }
    }

    @Test
    @DisplayName("delete 시 owner mismatch이면 metadata와 object를 삭제하지 않는다")
    fun `delete는 owner mismatch에서 metadata와 object를 삭제하지 않는다`() {
        val saved =
            repository.save(
                CloudFile.create(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/file.pdf",
                    originalFilename = "file.pdf",
                    contentType = "application/pdf",
                    byteSize = 9L,
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                    checksumSha256 = null,
                ),
            )

        assertThatThrownBy {
            service.delete(ownerMemberId = 8L, fileId = saved.id)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(repository.findActiveByIdAndOwner(saved.id, 7L)).isNotNull
        assertThat(storage.deletedObjectKeys).isEmpty()
    }

    @Test
    @DisplayName("delete 시 파일이 없으면 metadata와 object를 삭제하지 않는다")
    fun `delete는 파일이 없으면 metadata와 object를 삭제하지 않는다`() {
        assertThatThrownBy {
            service.delete(ownerMemberId = 7L, fileId = 404L)
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("파일을 찾을 수 없습니다")

        assertThat(repository.savedFiles).isEmpty()
        assertThat(storage.deletedObjectKeys).isEmpty()
    }

    @Test
    @DisplayName("getFacets는 저장소 패싯 집계 결과를 그대로 반환한다")
    fun `getFacets는 저장소 패싯 집계 결과를 그대로 반환한다`() {
        repository.save(
            cloudFile(
                ownerMemberId = 7L,
                objectKey = "cloud/7/photos/a.png",
                originalFilename = "a.png",
                mediaKind = CloudFileMediaKind.PHOTO,
                folderPath = "photos",
            ),
        )
        repository.save(
            cloudFile(
                ownerMemberId = 7L,
                objectKey = "cloud/7/docs/b.pdf",
                originalFilename = "b.pdf",
                mediaKind = CloudFileMediaKind.DOCUMENT,
                folderPath = "docs",
            ),
        )

        val facets = service.getFacets(7L)

        assertThat(facets.allCount).isEqualTo(2L)
        assertThat(facets.allBytes).isEqualTo(18L)
        assertThat(facets.photoCount).isEqualTo(1L)
        assertThat(facets.documentCount).isEqualTo(1L)
        assertThat(facets.videoCount).isZero()
        assertThat(facets.folders).containsExactly("docs", "photos")
    }

    @Test
    @DisplayName("bulkDelete는 빈 요청이나 일치하는 활성 파일이 없으면 0건을 반환한다")
    fun `bulkDelete는 빈 요청이나 일치하는 활성 파일이 없으면 0건을 반환한다`() {
        val emptyResult = service.bulkDelete(ownerMemberId = 7L, fileIds = emptyList())
        assertThat(emptyResult.deletedIds).isEmpty()
        assertThat(emptyResult.deletedCount).isZero()

        val unmatchedResult = service.bulkDelete(ownerMemberId = 7L, fileIds = listOf(999L, 999L))
        assertThat(unmatchedResult.deletedIds).isEmpty()
        assertThat(unmatchedResult.deletedCount).isZero()
        assertThat(storage.deletedObjectKeys).isEmpty()
    }

    @Test
    @DisplayName("bulkDelete는 트랜잭션 동기화 비활성 시 즉시 오브젝트를 일괄 정리한다")
    fun `bulkDelete는 트랜잭션 동기화 비활성 시 즉시 오브젝트를 일괄 정리한다`() {
        val first =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/b1.pdf",
                    originalFilename = "b1.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val second =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/photos/b2.png",
                    originalFilename = "b2.png",
                    mediaKind = CloudFileMediaKind.PHOTO,
                    folderPath = "photos",
                ),
            )

        val result = service.bulkDelete(ownerMemberId = 7L, fileIds = listOf(first.id, second.id, first.id, 404L))

        assertThat(result.deletedIds).containsExactly(first.id, second.id)
        assertThat(result.deletedCount).isEqualTo(2)
        assertThat(repository.findActiveByIdAndOwner(first.id, 7L)).isNull()
        assertThat(repository.findActiveByIdAndOwner(second.id, 7L)).isNull()
        assertThat(storage.deletedObjectKeys).containsExactly(first.objectKey, second.objectKey)
    }

    @Test
    @DisplayName("bulkDelete는 트랜잭션 커밋 이후 오브젝트를 정리하고 실패 시 에러 로그만 남긴다")
    fun `bulkDelete는 트랜잭션 커밋 이후 오브젝트를 정리하고 실패 시 에러 로그만 남긴다`() {
        val first =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/tx-bulk-1.pdf",
                    originalFilename = "tx-bulk-1.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val second =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/tx-bulk-2.pdf",
                    originalFilename = "tx-bulk-2.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        storage.deleteFailure = IllegalStateException("bulk storage delete failed")

        TransactionSynchronizationManager.initSynchronization()
        try {
            val result = service.bulkDelete(ownerMemberId = 7L, fileIds = listOf(first.id, second.id))
            val synchronization = TransactionSynchronizationManager.getSynchronizations().single()

            assertThat(result.deletedCount).isEqualTo(2)
            assertThat(storage.deletedObjectKeys).isEmpty()

            synchronization.afterCommit()

            assertThat(storage.deletedObjectKeys).containsExactly(first.objectKey, second.objectKey)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
            storage.deleteFailure = null
        }
    }

    @Test
    @DisplayName("UploadRequest는 stream identity와 contentLength를 기준으로 동일성을 비교한다")
    fun `UploadRequest는 stream identity와 contentLength를 기준으로 동일성을 비교한다`() {
        val inputStream = ByteArrayInputStream("%PDF-1.7".toByteArray())
        val first =
            CloudStoragePort.UploadRequest(
                objectKey = "cloud/7/docs/file.pdf",
                inputStream = inputStream,
                contentLength = 8,
                contentType = "application/pdf",
                originalFilename = "file.pdf",
            )
        val second =
            CloudStoragePort.UploadRequest(
                objectKey = "cloud/7/docs/file.pdf",
                inputStream = inputStream,
                contentLength = 8,
                contentType = "application/pdf",
                originalFilename = "file.pdf",
            )

        assertThat(first).isEqualTo(second)
        assertThat(first.hashCode()).isEqualTo(second.hashCode())
        assertThat(first.objectKey).isEqualTo("cloud/7/docs/file.pdf")
        assertThat(first.contentLength).isEqualTo(8)
        assertThat(first.contentType).isEqualTo("application/pdf")
        assertThat(first.originalFilename).isEqualTo("file.pdf")
        assertThat(first).isNotEqualTo(
            CloudStoragePort.UploadRequest(
                objectKey = "cloud/7/docs/other.pdf",
                inputStream = inputStream,
                contentLength = 8,
                contentType = "application/pdf",
                originalFilename = "file.pdf",
            ),
        )
        assertThat(first.toString()).contains("contentLength=8 bytes")
    }

    @Test
    @DisplayName("StoredObject close는 내부 inputStream을 닫는다")
    fun `StoredObject close는 내부 inputStream을 닫는다`() {
        val inputStream = CloseAwareInputStream("stream".toByteArray())
        val storedObject =
            CloudStoragePort.StoredObject(
                inputStream = inputStream,
                contentType = "application/pdf",
                contentLength = 6L,
                originalFilename = "stream.pdf",
            )

        storedObject.close()

        assertThat(inputStream.closed).isTrue()
        assertThat(storedObject.originalFilename).isEqualTo("stream.pdf")
    }

    private data class SignatureCase(
        val filename: String,
        val contentType: String?,
        val bytes: ByteArray,
        val mediaKind: CloudFileMediaKind,
    )

    private class FakeCloudStoragePort : StubCloudStoragePort() {
        val uploaded = mutableListOf<CloudStoragePort.UploadRequest>()
        val openedObjectKeys = mutableListOf<String>()
        val openedRanges = mutableListOf<Pair<String, LongRange>>()
        val deletedObjectKeys = mutableListOf<String>()
        val objects = mutableMapOf<String, CloudStoragePort.StoredObject>()
        var deleteFailure: RuntimeException? = null

        override fun upload(request: CloudStoragePort.UploadRequest): CloudStoragePort.UploadResult {
            uploaded += request
            return CloudStoragePort.UploadResult(
                objectKey = request.objectKey,
                checksumSha256 = "test-checksum",
            )
        }

        override fun open(objectKey: String): CloudStoragePort.StoredObject? {
            openedObjectKeys += objectKey
            return objects[objectKey]
        }

        override fun openRange(
            objectKey: String,
            range: LongRange,
        ): CloudStoragePort.StoredObject? {
            openedRanges += objectKey to range
            return objects[objectKey]
        }

        override fun delete(objectKey: String) {
            deletedObjectKeys += objectKey
            deleteFailure?.let { throw it }
        }
    }

    private class CloseAwareInputStream(
        bytes: ByteArray,
    ) : ByteArrayInputStream(bytes) {
        var closed: Boolean = false

        override fun close() {
            closed = true
            super.close()
        }
    }

    private fun hasUnpairedSurrogate(value: String): Boolean {
        var index = 0
        while (index < value.length) {
            val current = value[index]
            if (Character.isHighSurrogate(current)) {
                if (index + 1 >= value.length || !Character.isLowSurrogate(value[index + 1])) return true
                index += 2
                continue
            }
            if (Character.isLowSurrogate(current)) return true
            index += 1
        }

        return false
    }

    private fun metadataEncodedLength(value: String): Int =
        URLEncoder
            .encode(value, StandardCharsets.UTF_8)
            .replace("+", "%20")
            .toByteArray(StandardCharsets.US_ASCII)
            .size

    companion object {
        private val PNG_BYTES =
            byteArrayOf(
                0x89.toByte(),
                0x50,
                0x4E,
                0x47,
                0x0D,
                0x0A,
                0x1A,
                0x0A,
            )

        private fun zipBytes(): ByteArray =
            zip(
                "Contents/content.hpf" to "<package />",
                "Contents/header.xml" to "<header />",
            )

        private fun zipBytesWithLargeLeadingEntry(): ByteArray =
            zip(
                "filler.bin" to "0".repeat(1024 * 1024),
                "Contents/content.hpf" to "<package />",
                "Contents/header.xml" to "<header />",
            )

        private fun zipBytesWithLateHwpxEntries(): ByteArray {
            val fillerEntries =
                (0 until 600).map { index ->
                    "Contents/resources/resource-$index.bin" to "x"
                }
            val hwpxEntries =
                listOf(
                    "Contents/content.hpf" to "<package />",
                    "Contents/header.xml" to "<header />",
                )
            return zip(
                *(fillerEntries + hwpxEntries).toTypedArray(),
            )
        }

        private fun invalidZipBytes(): ByteArray =
            byteArrayOf(
                0x50,
                0x4B,
                0x03,
                0x06,
                0x14,
                0x00,
                0x00,
                0x00,
            )

        private fun truncatedZipBytes(): ByteArray =
            byteArrayOf(
                0x50,
                0x4B,
                0x03,
                0x04,
                0x14,
                0x00,
                0x00,
                0x00,
            )

        private fun genericZipBytes(): ByteArray =
            zip(
                "readme.txt" to "not an hwpx package",
            )

        private fun zip(vararg entries: Pair<String, String>): ByteArray {
            val output = ByteArrayOutputStream()
            ZipOutputStream(output).use { zip ->
                entries.forEach { (name, content) ->
                    zip.putNextEntry(ZipEntry(name))
                    zip.write(content.toByteArray(StandardCharsets.UTF_8))
                    zip.closeEntry()
                }
            }
            return output.toByteArray()
        }

        private fun validRasterImageBytes(
            format: String,
            width: Int = 4,
            height: Int = 4,
        ): ByteArray {
            val image = java.awt.image.BufferedImage(width, height, java.awt.image.BufferedImage.TYPE_INT_RGB)
            val output = ByteArrayOutputStream()
            check(javax.imageio.ImageIO.write(image, format, output)) { "Unsupported test format: $format" }
            return output.toByteArray()
        }

        private fun validWebpBytes(): ByteArray =
            java.util.Base64
                .getDecoder()
                .decode("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=")

        private fun apngWithActlChunk(validPng: ByteArray): ByteArray {
            val ihdrEnd = 8 + 4 + 4 + 13 + 4
            val actlData = byteArrayOf(0, 0, 0, 2, 0, 0, 0, 0)
            val crc = java.util.zip.CRC32()
            crc.update("acTL".toByteArray(StandardCharsets.US_ASCII))
            crc.update(actlData)
            val crcValue = crc.value.toInt()
            val out = ByteArrayOutputStream()
            out.write(validPng, 0, ihdrEnd)
            out.write(byteArrayOf(0, 0, 0, 8))
            out.write("acTL".toByteArray(StandardCharsets.US_ASCII))
            out.write(actlData)
            out.write(
                byteArrayOf(
                    (crcValue ushr 24).toByte(),
                    (crcValue ushr 16).toByte(),
                    (crcValue ushr 8).toByte(),
                    crcValue.toByte(),
                ),
            )
            out.write(validPng, ihdrEnd, validPng.size - ihdrEnd)
            return out.toByteArray()
        }

        private fun oversizedHeaderPngBytes(
            width: Int,
            height: Int,
        ): ByteArray {
            val bytes = validRasterImageBytes("png").copyOf()
            bytes[16] = (width ushr 24).toByte()
            bytes[17] = (width ushr 16).toByte()
            bytes[18] = (width ushr 8).toByte()
            bytes[19] = width.toByte()
            bytes[20] = (height ushr 24).toByte()
            bytes[21] = (height ushr 16).toByte()
            bytes[22] = (height ushr 8).toByte()
            bytes[23] = height.toByte()
            val crc = java.util.zip.CRC32()
            crc.update(bytes, 12, 17)
            val crcValue = crc.value.toInt()
            bytes[29] = (crcValue ushr 24).toByte()
            bytes[30] = (crcValue ushr 16).toByte()
            bytes[31] = (crcValue ushr 8).toByte()
            bytes[32] = crcValue.toByte()
            return bytes
        }

        private fun cloudFile(
            ownerMemberId: Long,
            objectKey: String,
            originalFilename: String,
            mediaKind: CloudFileMediaKind,
            folderPath: String,
        ): CloudFile =
            CloudFile.create(
                ownerMemberId = ownerMemberId,
                objectKey = objectKey,
                originalFilename = originalFilename,
                contentType =
                    when (mediaKind) {
                        CloudFileMediaKind.DOCUMENT -> "application/pdf"
                        CloudFileMediaKind.PHOTO -> "image/png"
                        CloudFileMediaKind.VIDEO -> "video/mp4"
                    },
                byteSize = 9L,
                mediaKind = mediaKind,
                folderPath = folderPath,
                checksumSha256 = null,
            )
    }

    @Test
    @DisplayName("delete afterCommit에서 스토리지 삭제가 실패하면 CloudFileObjectDeletePayload 재시도 작업을 큐에 등록한다")
    fun `delete afterCommit enqueues retry task when storage deletion fails`() {
        val insertedTasks = mutableListOf<QueueTask>()
        val insertPort =
            object : TaskQueueInsertPort {
                override fun insertIfAbsent(task: QueueTask): TaskQueueInsertResult {
                    insertedTasks.add(task)
                    return TaskQueueInsertResult.INSERTED
                }
            }
        val handler = CloudFileObjectDeleteTaskHandler(storage)
        val registry =
            TaskHandlerRegistry().apply {
                val method = handler::class.java.getDeclaredMethod("handle", CloudFileObjectDeletePayload::class.java)
                val annotation = CloudFileObjectDeletePayload::class.java.getAnnotation(TaskAnnotation::class.java)
                register(
                    annotation.type,
                    TaskHandlerEntry.withCurrentDecoder(
                        taskType = annotation.type,
                        payloadClass = CloudFileObjectDeletePayload::class.java,
                        handlerMethod = TaskHandlerMethod(handler, method),
                        retryPolicy =
                            TaskRetryPolicy(
                                label = annotation.label,
                                maxRetries = annotation.maxRetries,
                                baseDelaySeconds = annotation.baseDelaySeconds,
                                backoffMultiplier = annotation.backoffMultiplier,
                                maxDelaySeconds = annotation.maxDelaySeconds,
                            ),
                        sensitivity = annotation.sensitivity,
                        schemaVersion = annotation.schemaVersion,
                    ),
                )
            }
        val fixedClock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC)
        val taskFacade =
            TaskFacade(
                taskInsertPort = insertPort,
                taskHandlerRegistry = registry,
                taskPayloadEnvelopeCodec = TaskPayloadEnvelopeCodec(jacksonObjectMapper(), fixedClock),
            )
        val serviceWithRetry =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                clock = fixedClock,
                taskFacade = taskFacade,
            )
        val saved =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/retry-single.pdf",
                    originalFilename = "retry-single.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        storage.deleteFailure = IllegalStateException("minio temporary down")

        TransactionSynchronizationManager.initSynchronization()
        try {
            serviceWithRetry.delete(ownerMemberId = 7L, fileId = saved.id)
            TransactionSynchronizationManager.getSynchronizations().single().afterCommit()

            assertThat(insertedTasks).hasSize(1)
            assertThat(insertedTasks.single().taskType).isEqualTo(CloudFileObjectDeletePayload.TASK_TYPE)
            assertThat(insertedTasks.single().aggregateId).isEqualTo(saved.id)
            assertThat(insertedTasks.single().payload).contains(saved.objectKey)

            storage.deleteFailure = null
            storage.deletedObjectKeys.clear()
            handler.handle(
                CloudFileObjectDeletePayload.create(
                    fileId = saved.id,
                    objectKey = saved.objectKey,
                ),
            )
            assertThat(storage.deletedObjectKeys).containsExactly(saved.objectKey)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
            storage.deleteFailure = null
        }
    }

    @Test
    @DisplayName("bulkDelete afterCommit에서 일부 키 삭제만 실패하면 실패한 키만 배치로 재시도 큐에 적재한다")
    fun `bulkDelete afterCommit enqueues only failed object keys in batch`() {
        val insertedBatches = mutableListOf<List<QueueTask>>()
        val insertPort =
            object : TaskQueueInsertPort {
                override fun insertIfAbsent(task: QueueTask): TaskQueueInsertResult = TaskQueueInsertResult.INSERTED

                override fun insertAllIfAbsent(tasks: List<QueueTask>): List<TaskQueueInsertResult> {
                    insertedBatches.add(tasks)
                    return tasks.map { TaskQueueInsertResult.INSERTED }
                }
            }
        val handler = CloudFileObjectDeleteTaskHandler(storage)
        val registry =
            TaskHandlerRegistry().apply {
                val method = handler::class.java.getDeclaredMethod("handle", CloudFileObjectDeletePayload::class.java)
                val annotation = CloudFileObjectDeletePayload::class.java.getAnnotation(TaskAnnotation::class.java)
                register(
                    annotation.type,
                    TaskHandlerEntry.withCurrentDecoder(
                        taskType = annotation.type,
                        payloadClass = CloudFileObjectDeletePayload::class.java,
                        handlerMethod = TaskHandlerMethod(handler, method),
                        retryPolicy =
                            TaskRetryPolicy(
                                label = annotation.label,
                                maxRetries = annotation.maxRetries,
                                baseDelaySeconds = annotation.baseDelaySeconds,
                                backoffMultiplier = annotation.backoffMultiplier,
                                maxDelaySeconds = annotation.maxDelaySeconds,
                            ),
                        sensitivity = annotation.sensitivity,
                        schemaVersion = annotation.schemaVersion,
                    ),
                )
            }
        val fixedClock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC)
        val taskFacade =
            TaskFacade(
                taskInsertPort = insertPort,
                taskHandlerRegistry = registry,
                taskPayloadEnvelopeCodec = TaskPayloadEnvelopeCodec(jacksonObjectMapper(), fixedClock),
            )
        val first =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/ok.pdf",
                    originalFilename = "ok.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val second =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/fail-1.pdf",
                    originalFilename = "fail-1.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val third =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/fail-2.pdf",
                    originalFilename = "fail-2.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val selectiveStorage =
            object : CloudStoragePort by storage {
                override fun delete(objectKey: String) {
                    if (objectKey.contains("fail-")) {
                        throw IllegalStateException("failed on $objectKey")
                    }
                    storage.delete(objectKey)
                }
            }
        val serviceWithRetry =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = selectiveStorage,
                clock = fixedClock,
                taskFacade = taskFacade,
            )

        TransactionSynchronizationManager.initSynchronization()
        try {
            serviceWithRetry.bulkDelete(ownerMemberId = 7L, fileIds = listOf(first.id, second.id, third.id))
            TransactionSynchronizationManager.getSynchronizations().single().afterCommit()

            assertThat(storage.deletedObjectKeys).containsExactly(first.objectKey)
            assertThat(insertedBatches).hasSize(1)
            assertThat(insertedBatches.single().map { it.aggregateId })
                .containsExactly(second.id, third.id)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }
    }

    @Test
    @DisplayName("트랜잭션 동기화가 없는 delete/bulkDelete에서 삭제 실패 시 재시도 큐 적재 및 큐 실패 방어를 수행한다")
    fun `delete and bulkDelete without synchronization handle storage failures and retry enqueue`() {
        val insertedTasks = mutableListOf<QueueTask>()
        val defaultPort =
            object : TaskQueueInsertPort {
                override fun insertIfAbsent(task: QueueTask): TaskQueueInsertResult {
                    insertedTasks.add(task)
                    return TaskQueueInsertResult.INSERTED
                }
            }
        val handler = CloudFileObjectDeleteTaskHandler(storage)
        val registry =
            TaskHandlerRegistry().apply {
                val method = handler::class.java.getDeclaredMethod("handle", CloudFileObjectDeletePayload::class.java)
                val annotation = CloudFileObjectDeletePayload::class.java.getAnnotation(TaskAnnotation::class.java)
                register(
                    annotation.type,
                    TaskHandlerEntry.withCurrentDecoder(
                        taskType = annotation.type,
                        payloadClass = CloudFileObjectDeletePayload::class.java,
                        handlerMethod = TaskHandlerMethod(handler, method),
                        retryPolicy =
                            TaskRetryPolicy(
                                label = annotation.label,
                                maxRetries = annotation.maxRetries,
                                baseDelaySeconds = annotation.baseDelaySeconds,
                                backoffMultiplier = annotation.backoffMultiplier,
                                maxDelaySeconds = annotation.maxDelaySeconds,
                            ),
                        sensitivity = annotation.sensitivity,
                        schemaVersion = annotation.schemaVersion,
                    ),
                )
            }
        val fixedClock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC)
        val workingFacade =
            TaskFacade(
                taskInsertPort = defaultPort,
                taskHandlerRegistry = registry,
                taskPayloadEnvelopeCodec = TaskPayloadEnvelopeCodec(jacksonObjectMapper(), fixedClock),
            )
        val noopTxManager =
            object : PlatformTransactionManager {
                override fun getTransaction(definition: TransactionDefinition?): TransactionStatus = SimpleTransactionStatus()

                override fun commit(status: TransactionStatus) {}

                override fun rollback(status: TransactionStatus) {}
            }
        val alwaysFailingStorage =
            object : CloudStoragePort by storage {
                override fun delete(objectKey: String): Unit = throw IllegalStateException("storage offline: $objectKey")
            }

        val serviceWithTxManager =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = alwaysFailingStorage,
                clock = fixedClock,
                taskFacade = workingFacade,
                transactionManager = noopTxManager,
            )
        val singleFile =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/nosync-single.pdf",
                    originalFilename = "nosync-single.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val bulkOne =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/nosync-bulk-1.pdf",
                    originalFilename = "nosync-bulk-1.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        val bulkTwo =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/nosync-bulk-2.pdf",
                    originalFilename = "nosync-bulk-2.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )

        assertThat(TransactionSynchronizationManager.isSynchronizationActive()).isFalse()
        serviceWithTxManager.delete(ownerMemberId = 7L, fileId = singleFile.id)
        serviceWithTxManager.bulkDelete(ownerMemberId = 7L, fileIds = listOf(bulkOne.id, bulkTwo.id))
        assertThat(insertedTasks.map { it.aggregateId }).containsExactly(singleFile.id, bulkOne.id, bulkTwo.id)

        val brokenInsertPort =
            object : TaskQueueInsertPort {
                override fun insertIfAbsent(task: QueueTask): TaskQueueInsertResult = throw IllegalStateException("db down")
            }
        val brokenFacade =
            TaskFacade(
                taskInsertPort = brokenInsertPort,
                taskHandlerRegistry = registry,
                taskPayloadEnvelopeCodec = TaskPayloadEnvelopeCodec(jacksonObjectMapper(), fixedClock),
            )
        val serviceWithBrokenQueue =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = alwaysFailingStorage,
                clock = fixedClock,
                taskFacade = brokenFacade,
            )
        val enqueueFailFile =
            repository.save(
                cloudFile(
                    ownerMemberId = 7L,
                    objectKey = "cloud/7/docs/queue-down.pdf",
                    originalFilename = "queue-down.pdf",
                    mediaKind = CloudFileMediaKind.DOCUMENT,
                    folderPath = "docs",
                ),
            )
        serviceWithBrokenQueue.delete(ownerMemberId = 7L, fileId = enqueueFailFile.id)
    }

    @Test
    @DisplayName("절대 최대 크기를 초과하는 업로드는 임시 파일 복사 전에 413으로 즉시 거부한다")
    fun `upload rejects oversized payload before reading stream or creating temp file`() {
        val limitedService =
            CloudFileService(
                cloudFileRepository = repository,
                cloudStoragePort = storage,
                cloudStorageProperties =
                    CloudStorageProperties(
                        maxFileSizeBytes = 1024,
                        cloudPhotoMaxFileSizeBytes = 256,
                        cloudVideoMaxFileSizeBytes = 512,
                        cloudDocumentMaxFileSizeBytes = 512,
                        cloudArchiveMaxFileSizeBytes = 512,
                    ),
                clock = Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneOffset.UTC),
            )
        var streamReadCalled = false
        val trapStream =
            object : java.io.InputStream() {
                override fun read(): Int {
                    streamReadCalled = true
                    throw AssertionError("copyToTempFile must not read oversized stream")
                }
            }

        assertThatThrownBy {
            limitedService.upload(
                ownerMemberId = 7L,
                originalFilename = "huge.bin",
                contentType = "application/octet-stream",
                inputStream = trapStream,
                contentLength = 513L,
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(com.back.global.exception.application.ErrorCode.PAYLOAD_TOO_LARGE)

        assertThat(streamReadCalled).isFalse()
        assertThat(storage.uploaded).isEmpty()
        assertThat(repository.savedFiles).isEmpty()

        assertThatThrownBy {
            limitedService.upload(
                ownerMemberId = 7L,
                originalFilename = "noextension",
                contentType = null,
                inputStream = trapStream,
                contentLength = 513L,
                folderPath = "docs",
            )
        }.isInstanceOf(AppException::class.java)
            .satisfies({ ex ->
                val appEx = ex as AppException
                assertThat(appEx.errorCode).isEqualTo(com.back.global.exception.application.ErrorCode.PAYLOAD_TOO_LARGE)
                assertThat(appEx.message).isEqualTo("413-1 : 클라우드 파일은 512 B 이하여야 합니다.")
            })

        assertThat(streamReadCalled).isFalse()
    }
}
