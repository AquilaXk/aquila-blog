package com.back.boundedContexts.cloud.application.service

import com.back.boundedContexts.cloud.model.CloudVideoUploadPart
import com.back.boundedContexts.cloud.model.CloudVideoUploadSession
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.storage.application.CloudMultipartCommitDetector
import com.back.global.storage.application.port.output.CloudStoragePort
import com.back.global.storage.config.CloudStorageProperties
import org.slf4j.Logger
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.HexFormat

/**
 * 대용량 동영상 멀티파트 업로드의 조각 크기·번호·시그니처 검증, SHA-256 스트림 임시파일 복사,
 * 복합 체크섬 계산을 담당한다.
 */
internal class CloudVideoUploadPartSupport(
    private val cloudStorageProperties: CloudStorageProperties,
) {
    data class BufferedUploadPart(
        val path: Path,
        val sha256Hex: String,
    )

    fun validateTotalSize(byteSize: Long) {
        if (byteSize <= 0) throw AppException(ErrorCode.BAD_REQUEST, "동영상 파일 크기가 올바르지 않습니다.")
        val maxBytes = cloudStorageProperties.cloudVideoResumableMaxFileSizeBytes
        if (byteSize > maxBytes) {
            throw AppException(ErrorCode.PAYLOAD_TOO_LARGE, "클라우드 동영상 파일은 ${formatFileSizeLimit(maxBytes)} 이하여야 합니다.")
        }
    }

    fun resolvePartSizeBytes(): Long {
        val configured = cloudStorageProperties.cloudVideoResumablePartSizeBytes
        val minPartBytes = 5L * 1024 * 1024
        val maxPartBytes = cloudStorageProperties.maxFileSizeBytes.coerceAtLeast(minPartBytes)
        return configured.coerceIn(minPartBytes, maxPartBytes)
    }

    fun resolveTotalParts(
        byteSize: Long,
        partSizeBytes: Long,
    ): Int {
        val totalParts = ((byteSize - 1) / partSizeBytes) + 1
        if (totalParts > CLOUD_VIDEO_UPLOAD_MAX_MULTIPART_PARTS) {
            throw AppException(ErrorCode.BAD_REQUEST, "대용량 동영상 업로드는 최대 10,000개 조각 이하여야 합니다.")
        }
        return totalParts.toInt()
    }

    fun validatePartNumber(
        session: CloudVideoUploadSession,
        partNumber: Int,
    ) {
        if (partNumber !in 1..session.totalParts) {
            throw AppException(ErrorCode.BAD_REQUEST, "업로드 조각 번호가 올바르지 않습니다.")
        }
    }

    fun validatePartSize(
        session: CloudVideoUploadSession,
        partNumber: Int,
        contentLength: Long,
    ) {
        if (contentLength <= 0) throw AppException(ErrorCode.BAD_REQUEST, "업로드 조각이 비어 있습니다.")
        val expectedSize =
            if (partNumber == session.totalParts) {
                session.byteSize - (session.partSizeBytes * (partNumber - 1))
            } else {
                session.partSizeBytes
            }
        if (contentLength != expectedSize) {
            throw AppException(ErrorCode.BAD_REQUEST, INVALID_PART_SIZE_MESSAGE)
        }
    }

    fun copyPartToTempFile(
        inputStream: InputStream,
        expectedLength: Long,
    ): BufferedUploadPart {
        val tempFile = Files.createTempFile("cloud-upload-part-", ".tmp")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            val total = writeDigestedPartBytes(inputStream, tempFile, digest, expectedLength)
            if (total != expectedLength) {
                throw AppException(ErrorCode.BAD_REQUEST, INVALID_PART_SIZE_MESSAGE)
            }
            return BufferedUploadPart(path = tempFile, sha256Hex = digest.digest().toHex())
        } catch (ex: Exception) {
            deleteTempFileQuietly(tempFile)
            throw ex
        }
    }

    fun validateFirstPartSignature(
        session: CloudVideoUploadSession,
        partNumber: Int,
        file: Path,
    ) {
        if (partNumber != 1) return
        val bytes = Files.newInputStream(file).use { it.readNBytes(64) }
        val detected =
            detectVideoFromSignature(bytes, session.contentType)
                ?: throw AppException(ErrorCode.BAD_REQUEST, "지원하지 않는 동영상 파일 형식입니다.")
        if (detected != session.contentType) {
            throw AppException(ErrorCode.BAD_REQUEST, "동영상 파일 내용과 파일 형식이 일치하지 않습니다.")
        }
    }

    fun computeCompositeChecksum(parts: List<CloudVideoUploadPart>): String {
        val digest = MessageDigest.getInstance("SHA-256")
        parts.sortedBy { it.partNumber }.forEach { part ->
            digest.update(part.partSha256.hexToByteArray())
        }
        return "$MULTIPART_COMPOSITE_CHECKSUM_PREFIX${digest.digest().toHex()}-${parts.size}"
    }

    fun verifyCommittedObjectIntegrity(
        session: CloudVideoUploadSession,
        parts: List<CloudVideoUploadPart>,
        cloudStoragePort: CloudStoragePort,
        log: Logger,
        onIntegrityMismatch: (String) -> Unit,
    ): String? {
        val head = cloudStoragePort.head(session.objectKey)
        // Null/not-yet-visible head after complete: keep COMPLETING and ask client to retry.
        // CloudMultipartCommitDetector.isCommitted(null, ...) is false, but must not delete.
        if (head == null) {
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, COMMITTED_OBJECT_NOT_VISIBLE_MESSAGE)
        }
        if (!CloudMultipartCommitDetector.isCommitted(head, session.byteSize)) {
            onIntegrityMismatch("multipart integrity size mismatch: head=${head.contentLength}, expected=${session.byteSize}")
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, INTEGRITY_MISMATCH_MESSAGE)
        }
        if (parts.size != session.totalParts || parts.any { it.partSha256.isBlank() }) {
            log.warn(
                "Cloud video multipart composite checksum skipped (sessionId={}, parts={}, totalParts={})",
                session.id,
                parts.size,
                session.totalParts,
            )
            return null
        }
        return computeCompositeChecksum(parts)
    }

    private fun writeDigestedPartBytes(
        inputStream: InputStream,
        tempFile: Path,
        digest: MessageDigest,
        expectedLength: Long,
    ): Long {
        var total = 0L
        inputStream.use { input ->
            DigestInputStream(input, digest).use { digesting ->
                Files.newOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(STREAM_COPY_BUFFER_SIZE)
                    while (true) {
                        val read = digesting.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > expectedLength) {
                            throw AppException(ErrorCode.BAD_REQUEST, INVALID_PART_SIZE_MESSAGE)
                        }
                        output.write(buffer, 0, read)
                    }
                }
            }
        }
        return total
    }

    private fun ByteArray.toHex(): String = HEX_FORMAT.formatHex(this)

    private fun String.hexToByteArray(): ByteArray = HEX_FORMAT.parseHex(this)

    companion object {
        private val HEX_FORMAT: HexFormat = HexFormat.of()

        // 임의·조정 가능 값: 스트림 복사 호출 횟수와 버퍼 힙 점유 사이의 대략적 균형으로 고른 64 KiB다.
        // 벤치마크 근거가 없으므로 전송 부하 특성에 따라 조정할 수 있다.
        private const val STREAM_COPY_BUFFER_SIZE = 65_536

        // 근거·제약 고정 값: S3/MinIO Multipart Upload 규격이 허용하는 최대 파트 수(10,000)다.
        // 오브젝트 스토리지 규격 변경 없이 이 상한을 늘리지 않는다.
        private const val CLOUD_VIDEO_UPLOAD_MAX_MULTIPART_PARTS = 10_000L
        private const val INVALID_PART_SIZE_MESSAGE = "업로드 조각 크기가 올바르지 않습니다."
        private const val MULTIPART_COMPOSITE_CHECKSUM_PREFIX = "sha256-composite:"
        private const val INTEGRITY_MISMATCH_MESSAGE = "완성된 업로드 파일의 무결성 검증에 실패했습니다."
        private const val COMMITTED_OBJECT_NOT_VISIBLE_MESSAGE =
            "완성된 업로드 파일을 아직 확인할 수 없습니다. 잠시 후 다시 시도해주세요."
    }
}
