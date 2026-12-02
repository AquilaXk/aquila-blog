package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.member.application.port.input.CurrentMemberProfileQueryUseCase
import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.application.service.CanonicalAdminPolicy
import com.back.boundedContexts.member.application.service.ProfileImageReadPolicy
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberWithUsernameDto
import com.back.boundedContexts.post.application.port.output.PostImageStoragePort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.service.PostImageReadAccessService
import com.back.boundedContexts.post.domain.Post
import com.back.global.app.AdminProperties
import com.back.global.app.AppConfig
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.domain.SecurityUser
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.storage.application.port.output.UploadedFileRepositoryPort
import com.back.global.storage.config.CloudStorageProperties
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFilePurpose
import com.back.global.storage.domain.UploadedFileRetentionReason
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.`when`
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.multipart.MultipartFile
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.lang.reflect.Field
import java.time.Instant
import java.util.Optional

@DisplayName("ApiV1PostImageController 업로드 테스트")
class ApiV1PostImageControllerTest {
    private val postImageStorageService = FakePostImageStoragePort()
    private val uploadedFileRetentionService = mock(UploadedFileRetentionService::class.java)
    private val uploadedFileRepository = mock(UploadedFileRepositoryPort::class.java)
    private val postRepository = mock(PostRepositoryPort::class.java)
    private val memberRepository = mock(MemberRepositoryPort::class.java)
    private val currentMemberProfileQueryUseCase = mock(CurrentMemberProfileQueryUseCase::class.java)
    private val profileImageReadPolicy =
        ProfileImageReadPolicy(
            memberRepository = memberRepository,
            canonicalAdminPolicy = CanonicalAdminPolicy(AdminProperties(email = "admin@test.com")),
            currentMemberProfileQueryUseCase = currentMemberProfileQueryUseCase,
        )
    private val postImageReadAccessService =
        PostImageReadAccessService(
            uploadedFileRepository = uploadedFileRepository,
            postRepository = postRepository,
            profileImageReadUseCase = profileImageReadPolicy,
        )
    private val controller =
        ApiV1PostImageController(
            postImageStorageService = postImageStorageService,
            storageProperties = CloudStorageProperties(maxFileSizeBytes = 10 * 1024 * 1024),
            uploadedFileRetentionService = uploadedFileRetentionService,
            postImageReadAccessUseCase = postImageReadAccessService,
        )

    @Test
    @DisplayName("게시글 이미지는 MultipartFile.bytes 복사 없이 stream으로 업로드한다")
    fun `posts images 업로드는 uploaded_file purpose를 POST_IMAGE로 저장한다`() {
        // given
        val file = ByteAccessFailingMultipartFile("file", "sample.png", "image/png", pngBytes())
        postImageStorageService.nextImageKey = "posts/2026/03/sample.png"

        // when
        val response = withIsolatedAppConfig { controller.uploadPostImage(file) }

        // then
        assertThat(response.resultCode).isEqualTo("201-1")
        assertThat(postImageStorageService.lastImageContentLength).isEqualTo(file.size)
        assertThat(postImageStorageService.lastImageBytes).containsExactly(*pngBytes())
        verify(uploadedFileRetentionService).registerTempUploadWithCompensation(
            "posts/2026/03/sample.png",
            "image/png",
            file.size,
            UploadedFilePurpose.POST_IMAGE,
            postImageStorageService.nextWidth,
            postImageStorageService.nextHeight,
            postImageStorageService.nextThumbHash,
        )
        assertThat(response.data.width).isEqualTo(postImageStorageService.nextWidth)
        assertThat(response.data.height).isEqualTo(postImageStorageService.nextHeight)
        assertThat(response.data.thumbHash).isEqualTo(postImageStorageService.nextThumbHash)
    }

    @Test
    @DisplayName("저장된 key가 webp 등 변환 확장자면 uploaded_file MIME을 저장 key 확장자 기준으로 기록한다")
    fun `posts images 업로드는 저장된 key 확장자에 맞는 정규화 MIME 타입을 기록한다`() {
        val cases =
            listOf(
                Triple("posts/2026/03/converted.webp", "image/png", "image/webp"),
                Triple("posts/2026/03/upper.WEBP", "image/png", "image/webp"),
                Triple("posts/2026/03/photo.jpg", "image/png", "image/jpeg"),
                Triple("posts/2026/03/photo.jpeg", "image/png", "image/jpeg"),
                Triple("posts/2026/03/anim.gif", "image/png", "image/gif"),
                Triple("posts/2026/03/modern.avif", "image/png", "image/avif"),
                Triple("posts/2026/03/no-extension", "image/x-png; charset=binary", "image/png"),
                Triple("posts/2026/03/unknown.bin", "text/html", "application/octet-stream"),
            )

        cases.forEach { (storedKey, uploadedContentType, expectedMimeType) ->
            val file = ByteAccessFailingMultipartFile("file", "sample.bin", uploadedContentType, pngBytes())
            postImageStorageService.nextImageKey = storedKey

            val response = withIsolatedAppConfig { controller.uploadPostImage(file) }

            assertThat(response.resultCode).isEqualTo("201-1")
            verify(uploadedFileRetentionService).registerTempUploadWithCompensation(
                storedKey,
                expectedMimeType,
                file.size,
                UploadedFilePurpose.POST_IMAGE,
                postImageStorageService.nextWidth,
                postImageStorageService.nextHeight,
                postImageStorageService.nextThumbHash,
            )
        }
    }

    @Test
    @DisplayName("AppConfig URL 설정은 테스트 밖으로 누출되지 않는다")
    fun `AppConfig URL 설정 뒤 raw companion 상태를 복원한다`() {
        val snapshot = appConfigUrlSnapshot()

        withIsolatedAppConfig {
            assertThat(appConfigUrlSnapshot()).containsExactly(
                "https://api.aquilaxk.test",
                "https://www.aquilaxk.test",
            )
        }

        assertThat(appConfigUrlSnapshot()).isEqualTo(snapshot)
    }

    @Test
    @DisplayName("게시글 이미지는 공개 ACTIVE POST_IMAGE만 재검증 가능한 캐시 정책으로 반환한다")
    fun `images 조회는 공개 ACTIVE POST_IMAGE를 재검증 가능한 캐시 정책으로 반환한다`() {
        val objectKey = "posts/2026/03/public.png"
        val storedBytes = pngBytes()
        val uploadedFile = postImage(objectKey).apply { attachToPost(30L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(30L)).thenReturn(true)
        postImageStorageService.images[objectKey] =
            PostImageStoragePort.StoredObject(
                inputStream = ByteArrayInputStream(storedBytes),
                contentType = "image/png",
                contentLength = storedBytes.size.toLong(),
                originalFilename = "public.png",
            )

        val response = controller.getPostImage(imageRequest(objectKey))

        assertThat(response.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(response.headers.contentType.toString()).isEqualTo("image/png")
        assertThat(response.headers.eTag).isNotBlank()
        assertThat(response.headers.cacheControl)
            .contains("max-age=3600")
            .contains("public")
            .contains("stale-while-revalidate=86400")
            .doesNotContain("immutable")
        assertThat(postImageStorageService.imageDownloads).containsExactly(objectKey)

        `when`(postRepository.isPublicDetailReadable(30L)).thenReturn(false)

        assertThatThrownBy {
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, requireNotNull(response.headers.eTag)) },
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("이미지를 찾을 수 없습니다.")

        assertThat(postImageStorageService.imageDownloads).containsExactly(objectKey)
    }

    @Test
    @DisplayName("TEMP 이미지는 조건부 요청에서도 storage 접근 없이 숨긴다")
    fun `images 조건부 조회는 TEMP 이미지를 storage 접근 없이 숨긴다`() {
        val objectKey = "posts/2026/03/temp.png"
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(postImage(objectKey))

        assertThatThrownBy {
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, "*") },
            )
        }.isInstanceOf(AppException::class.java)
            .hasMessageContaining("이미지를 찾을 수 없습니다.")

        assertThat(postImageStorageService.imageDownloads).isEmpty()
        verifyNoInteractions(postRepository)
    }

    @Test
    @DisplayName("비공개 게시글 이미지는 storage 접근 없이 숨긴다")
    fun `images 조회는 비공개 게시글 연결 이미지를 storage 접근 없이 숨긴다`() {
        val objectKey = "posts/2026/03/private.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(40L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(40L)).thenReturn(false)

        assertThatThrownBy { controller.getPostImage(imageRequest(objectKey)) }
            .isInstanceOf(AppException::class.java)
            .hasMessageContaining("이미지를 찾을 수 없습니다.")

        assertThat(postImageStorageService.imageDownloads).isEmpty()
    }

    @Test
    @DisplayName("관리자 세션은 TEMP 및 비공개 게시글 POST_IMAGE를 private no-store 캐시로 미리보기할 수 있다")
    fun `관리자 세션은 TEMP 및 비공개 게시글 이미지를 private no-store로 조회한다`() {
        val tempKey = "posts/2026/03/temp-preview.png"
        val privateKey = "posts/2026/03/private-preview.png"
        val tempFile = postImage(tempKey)
        val privateFile = postImage(privateKey).apply { attachToPost(40L, UploadedFilePurpose.POST_IMAGE) }

        `when`(uploadedFileRepository.findByObjectKey(tempKey)).thenReturn(tempFile)
        `when`(uploadedFileRepository.findByObjectKey(privateKey)).thenReturn(privateFile)
        `when`(postRepository.isPublicDetailReadable(40L)).thenReturn(false)
        `when`(postRepository.existsById(40L)).thenReturn(true)
        postImageStorageService.images[tempKey] = storedImage(tempKey)
        postImageStorageService.images[privateKey] = storedImage(privateKey)

        val adminUser = ownerSecurityUser(7L)
        val tempResponse = controller.getPostImage(imageRequest(tempKey), adminUser)
        val privateResponse = controller.getPostImage(imageRequest(privateKey), adminUser)
        val tempNotModified =
            controller.getPostImage(
                imageRequest(tempKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, requireNotNull(tempResponse.headers.eTag)) },
                adminUser,
            )

        listOf(tempResponse, privateResponse, tempNotModified).forEach { response ->
            assertThat(response.headers.cacheControl).contains("no-store").contains("private")
            assertThat(response.headers.getFirst(HttpHeaders.VARY)).isEqualTo(HttpHeaders.COOKIE)
        }
        assertThat(tempResponse.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(privateResponse.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(tempNotModified.statusCode).isEqualTo(HttpStatus.NOT_MODIFIED)
        assertThat(postImageStorageService.imageDownloads).containsExactly(tempKey, privateKey)
    }

    @Test
    @DisplayName("비관리자 세션이나 삭제된 게시글의 POST_IMAGE는 관리자라도 storage 접근 전에 차단한다")
    fun `비관리자 세션과 삭제된 게시글 또는 삭제 상태 이미지는 storage 접근 전에 차단한다`() {
        val tempKey = "posts/2026/03/temp-denied.png"
        val missingPostKey = "posts/2026/03/missing-post.png"
        val invalidOwnerIdKey = "posts/2026/03/invalid-owner-id.png"
        val deletedFileKey = "posts/2026/03/deleted-file.png"
        val nonAdminUser =
            com.back.global.security.domain.SecurityUser(
                99L,
                "reader",
                "",
                "일반회원",
                listOf(SimpleGrantedAuthority("ROLE_USER")),
            )
        val adminUser = ownerSecurityUser(7L)

        `when`(uploadedFileRepository.findByObjectKey(tempKey)).thenReturn(postImage(tempKey))
        `when`(uploadedFileRepository.findByObjectKey(missingPostKey))
            .thenReturn(postImage(missingPostKey).apply { attachToPost(404L, UploadedFilePurpose.POST_IMAGE) })
        `when`(uploadedFileRepository.findByObjectKey(invalidOwnerIdKey))
            .thenReturn(postImage(invalidOwnerIdKey).apply { attachToPost(0L, UploadedFilePurpose.POST_IMAGE) })
        `when`(uploadedFileRepository.findByObjectKey(deletedFileKey))
            .thenReturn(postImage(deletedFileKey).apply { markDeleted() })
        `when`(postRepository.isPublicDetailReadable(404L)).thenReturn(false)
        `when`(postRepository.existsById(404L)).thenReturn(false)

        assertThatThrownBy { controller.getPostImage(imageRequest(tempKey), nonAdminUser) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { controller.getPostImage(imageRequest(missingPostKey), adminUser) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { controller.getPostImage(imageRequest(invalidOwnerIdKey), adminUser) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { controller.getPostImage(imageRequest(deletedFileKey), adminUser) }
            .isInstanceOf(AppException::class.java)

        assertThat(postImageStorageService.imageDownloads).isEmpty()
    }

    @Test
    fun `ownerId 게시글이 비공개여도 다른 공개 게시글이 참조 중이면 익명 조회를 허용한다`() {
        val sharedKey = "posts/2026/03/shared-public-image.png"
        val privateOwnerPost =
            Post(
                id = 10L,
                author = Member(2L, "writer1", null, "작성자1"),
                title = "비공개 글",
                content = "본문",
                published = false,
                listed = false,
            )
        val sharedFile = postImage(sharedKey).apply { attachToPost(privateOwnerPost.id, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(sharedKey)).thenReturn(sharedFile)
        `when`(postRepository.isPublicDetailReadable(privateOwnerPost.id)).thenReturn(false)
        `when`(postRepository.existsPublicPostReferencingImage(sharedKey)).thenReturn(true)
        postImageStorageService.images[sharedKey] = storedImage(sharedKey)

        val response = controller.getPostImage(imageRequest(sharedKey))

        assertThat(response.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(response.headers.cacheControl).contains("public")
    }

    @Test
    fun `공개 게시글 이미지는 Surrogate-Key와 Cache-Tag 헤더를 포함한다`() {
        val objectKey = "posts/2026/03/tagged-public-image.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(42L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(42L)).thenReturn(true)
        postImageStorageService.images[objectKey] = storedImage(objectKey)

        val response = controller.getPostImage(imageRequest(objectKey))

        assertThat(response.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(response.headers.getFirst("Surrogate-Key"))
            .contains("post-image:$objectKey")
            .contains("post:42")
        assertThat(response.headers.getFirst("Cache-Tag"))
            .contains("post-image:$objectKey")
            .contains("post:42")
    }

    @Test
    fun `발행된 프로필 이미지는 공개 캐시 정책으로 반환한다`() {
        withIsolatedAppConfig {
            val objectKey = "profiles/7/published.png"
            val owner = canonicalOwner()
            val uploadedFile = memberProfileImage(objectKey, owner.id)
            `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
            `when`(memberRepository.findById(owner.id)).thenReturn(Optional.of(owner))
            `when`(currentMemberProfileQueryUseCase.getPublishedById(owner.id)).thenReturn(profile(owner, objectKey))
            postImageStorageService.images[objectKey] = storedImage(objectKey)

            val response = controller.getPostImage(imageRequest(objectKey))

            assertThat(response.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(response.headers.cacheControl)
                .contains("max-age=3600")
                .contains("public")
                .contains("stale-while-revalidate=86400")
                .doesNotContain("immutable")
            assertThat(response.headers.getFirst(HttpHeaders.VARY)).isNotEqualTo(HttpHeaders.COOKIE)
            assertThat(postImageStorageService.imageDownloads).containsExactly(objectKey)
        }
    }

    @Test
    fun `owner-only profile image uses private no-store cache for 200 206 and 304`() {
        val objectKey = "profiles/7/history.png"
        val owner = canonicalOwner()
        val uploadedFile =
            memberProfileImage(objectKey, owner.id).apply {
                scheduleDeletion(UploadedFileRetentionReason.REPLACED_PROFILE_IMAGE, Instant.now())
            }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(memberRepository.findById(owner.id)).thenReturn(Optional.of(owner))
        postImageStorageService.images[objectKey] = storedImage(objectKey)

        val first = controller.getPostImage(imageRequest(objectKey), ownerSecurityUser(owner.id))
        postImageStorageService.images[objectKey] = storedImage(objectKey)
        val partial =
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.RANGE, "bytes=0-2") },
                ownerSecurityUser(owner.id),
            )
        val notModified =
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, requireNotNull(first.headers.eTag)) },
                ownerSecurityUser(owner.id),
            )

        listOf(first, partial, notModified).forEach { response ->
            assertThat(response.headers.cacheControl).contains("no-store").contains("private")
            assertThat(response.headers.getFirst(HttpHeaders.VARY)).isEqualTo(HttpHeaders.COOKIE)
        }
        assertThat(first.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(partial.statusCode).isEqualTo(HttpStatus.PARTIAL_CONTENT)
        assertThat(notModified.statusCode).isEqualTo(HttpStatus.NOT_MODIFIED)
    }

    @Test
    fun `anonymous foreign and deleted profile images are denied before storage`() {
        withIsolatedAppConfig {
            val owner = canonicalOwner()
            val draftKey = "profiles/7/draft.png"
            val historyKey = "profiles/7/history.png"
            val deletedKey = "profiles/7/deleted.png"
            val draft = memberProfileImage(draftKey, owner.id)
            val history =
                memberProfileImage(historyKey, owner.id).apply {
                    scheduleDeletion(UploadedFileRetentionReason.REPLACED_PROFILE_IMAGE, Instant.now())
                }
            val deleted = memberProfileImage(deletedKey, owner.id).apply { markDeleted() }
            `when`(uploadedFileRepository.findByObjectKey(draftKey)).thenReturn(draft)
            `when`(uploadedFileRepository.findByObjectKey(historyKey)).thenReturn(history)
            `when`(uploadedFileRepository.findByObjectKey(deletedKey)).thenReturn(deleted)
            `when`(memberRepository.findById(owner.id)).thenReturn(Optional.of(owner))
            `when`(currentMemberProfileQueryUseCase.getPublishedById(owner.id)).thenReturn(profile(owner, "profiles/7/published.png"))

            assertThatThrownBy { controller.getPostImage(imageRequest(draftKey)) }.isInstanceOf(AppException::class.java)
            assertThatThrownBy { controller.getPostImage(imageRequest(historyKey), ownerSecurityUser(8L)) }
                .isInstanceOf(AppException::class.java)
            assertThatThrownBy { controller.getPostImage(imageRequest(deletedKey), ownerSecurityUser(owner.id)) }
                .isInstanceOf(AppException::class.java)

            assertThat(postImageStorageService.imageDownloads).isEmpty()
        }
    }

    @Test
    fun `referencing post author and shared profile image in public post are served with post image cache tags`() {
        withIsolatedAppConfig {
            val sharedPostKey = "posts/2026/03/shared-author-image.png"
            val sharedPostFile = postImage(sharedPostKey).apply { attachToPost(10L) }
            `when`(uploadedFileRepository.findByObjectKey(sharedPostKey)).thenReturn(sharedPostFile)
            `when`(postRepository.isPublicDetailReadable(10L)).thenReturn(false)
            `when`(postRepository.existsPublicPostReferencingImage(sharedPostKey)).thenReturn(false)
            `when`(postRepository.existsById(10L)).thenReturn(false)
            `when`(postRepository.existsImageReferenceByObjectKey(sharedPostKey)).thenReturn(true)
            postImageStorageService.images[sharedPostKey] = storedImage(sharedPostKey)

            val adminResponse = controller.getPostImage(imageRequest(sharedPostKey), ownerSecurityUser(7L))
            assertThat(adminResponse.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(adminResponse.headers.cacheControl).contains("private")

            `when`(postRepository.existsPublicPostReferencingImage(sharedPostKey)).thenReturn(true)
            `when`(postRepository.findFirstReferencingPostId(sharedPostKey)).thenReturn(20L)
            postImageStorageService.images[sharedPostKey] = storedImage(sharedPostKey)
            val publicResponse = controller.getPostImage(imageRequest(sharedPostKey))
            assertThat(publicResponse.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(publicResponse.headers.getFirst("Surrogate-Key"))
                .contains("post-images")
                .contains("post-id-10")
                .contains("post-id-20")

            val profileInPostKey = "profiles/7/shared-in-post.png"
            val profileFile = memberProfileImage(profileInPostKey, 7L)
            `when`(uploadedFileRepository.findByObjectKey(profileInPostKey)).thenReturn(profileFile)
            `when`(memberRepository.findById(7L)).thenReturn(Optional.of(canonicalOwner()))
            `when`(currentMemberProfileQueryUseCase.getPublishedById(7L))
                .thenReturn(profile(canonicalOwner(), "profiles/7/other.png"))
            `when`(postRepository.existsPublicPostReferencingImage(profileInPostKey)).thenReturn(true)
            postImageStorageService.images[profileInPostKey] = storedImage(profileInPostKey)

            val sharedProfileResponse = controller.getPostImage(imageRequest(profileInPostKey))
            assertThat(sharedProfileResponse.statusCode).isEqualTo(HttpStatus.OK)
        }
    }

    private fun <T> withIsolatedAppConfig(block: () -> T): T {
        val snapshot = appConfigUrlSnapshot()
        AppConfig(
            siteBackUrl = "https://api.aquilaxk.test",
            siteFrontUrl = "https://www.aquilaxk.test",
        )

        return try {
            block()
        } finally {
            appConfigUrlFields.zip(snapshot).forEach { (field, value) -> field.set(null, value) }
        }
    }

    private fun appConfigUrlSnapshot(): List<Any?> = appConfigUrlFields.map { field -> field.get(null) }

    private val appConfigUrlFields: List<Field> by lazy {
        listOf("siteBackUrl", "siteFrontUrl").map { name ->
            AppConfig::class.java.getDeclaredField(name).apply { isAccessible = true }
        }
    }

    private fun imageRequest(objectKey: String): MockHttpServletRequest = MockHttpServletRequest("GET", "/post/api/v1/images/$objectKey")

    @Test
    @DisplayName("Range 조회 중 skipFully에서 예외가 발생하면 원본 InputStream을 닫고 예외를 전파한다")
    fun `images range 조회는 skipFully 실패 시 원본 스트림을 닫는다`() {
        val objectKey = "posts/2026/03/truncated-range.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(30L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(30L)).thenReturn(true)
        var closed = false
        val shortStream =
            object : ByteArrayInputStream(byteArrayOf(1, 2)) {
                override fun skip(n: Long): Long = 0L

                override fun close() {
                    closed = true
                    super.close()
                }
            }
        postImageStorageService.images[objectKey] =
            PostImageStoragePort.StoredObject(
                inputStream = shortStream,
                contentType = "image/png",
                contentLength = 10L,
                originalFilename = "truncated-range.png",
            )

        assertThatThrownBy {
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.RANGE, "bytes=5-9") },
            )
        }.isInstanceOf(java.io.EOFException::class.java)

        assertThat(closed).isTrue()
    }

    @Test
    @DisplayName("getPostImage는 컨트롤러에 @Transactional을 두지 않고 weak ETag W/ 접두사도 304로 처리한다")
    fun `getPostImage removes controller transactional boundary and matches weak ETag prefix`() {
        val getPostImageMethod =
            ApiV1PostImageController::class.java.getDeclaredMethod(
                "getPostImage",
                HttpServletRequest::class.java,
                SecurityUser::class.java,
            )
        assertThat(getPostImageMethod.isAnnotationPresent(Transactional::class.java)).isFalse()
        val resolveReadPlanTx =
            PostImageReadAccessService::class.java
                .getDeclaredMethod(
                    "resolveReadPlan",
                    String::class.java,
                    Long::class.javaObjectType,
                    Boolean::class.javaPrimitiveType,
                ).getAnnotation(Transactional::class.java)
        assertThat(resolveReadPlanTx).isNotNull
        assertThat(resolveReadPlanTx.readOnly).isTrue()

        val objectKey = "posts/2026/03/weak-etag.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(30L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(30L)).thenReturn(true)
        postImageStorageService.images[objectKey] = storedImage(objectKey)

        val firstResponse = controller.getPostImage(imageRequest(objectKey))
        val weakEtag = "W/${requireNotNull(firstResponse.headers.eTag)}"
        val notModifiedResponse =
            controller.getPostImage(
                imageRequest(objectKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, " , \"other\", $weakEtag") },
            )
        assertThat(
            controller
                .getPostImage(
                    imageRequest(objectKey).apply { addHeader(HttpHeaders.IF_NONE_MATCH, "W/\"mismatch\"") },
                ).statusCode,
        ).isEqualTo(HttpStatus.OK)

        assertThat(notModifiedResponse.statusCode).isEqualTo(HttpStatus.NOT_MODIFIED)
        assertThat(postImageStorageService.imageDownloads).containsExactly(objectKey, objectKey)
    }

    @Test
    @DisplayName("이미지 objectKey 디코딩은 +를 보존하고 잘못된 퍼센트 인코딩은 BAD_REQUEST로 거부한다")
    fun `extractObjectKey preserves plus sign and rejects malformed percent escapes with BAD_REQUEST`() {
        val objectKey = "posts/2026/03/c++logo.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(31L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(31L)).thenReturn(true)
        postImageStorageService.images[objectKey] = storedImage(objectKey)

        val response = controller.getPostImage(imageRequest(objectKey))
        assertThat(response.statusCode).isEqualTo(HttpStatus.OK)

        val utf8ObjectKey = "posts/2026/03/한+a/logo.png"
        val utf8UploadedFile = postImage(utf8ObjectKey).apply { attachToPost(32L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(utf8ObjectKey)).thenReturn(utf8UploadedFile)
        `when`(postRepository.isPublicDetailReadable(32L)).thenReturn(true)
        postImageStorageService.images[utf8ObjectKey] = storedImage(utf8ObjectKey)
        val utf8Response = controller.getPostImage(imageRequest("posts/2026/03/%ED%95%9C+a%2flogo.png"))
        assertThat(utf8Response.statusCode).isEqualTo(HttpStatus.OK)

        listOf(
            "posts/2026/03/bad%ZZ.png",
            "posts/2026/03/bad%2",
            "posts/2026/03/bad%FF.png",
        ).forEach { invalidPath ->
            assertThatThrownBy { controller.getPostImage(imageRequest(invalidPath)) }
                .isInstanceOf(AppException::class.java)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.BAD_REQUEST)
        }
    }

    @Test
    @DisplayName("ownerId가 공개 게시글이면 isPublicDetailReadable만 조회하고 findFirstReferencingPostId는 생략한다")
    fun `public owner post image uses isPublicDetailReadable and skips findFirstReferencingPostId`() {
        val objectKey = "posts/2026/03/owner-public.png"
        val uploadedFile = postImage(objectKey).apply { attachToPost(42L, UploadedFilePurpose.POST_IMAGE) }
        `when`(uploadedFileRepository.findByObjectKey(objectKey)).thenReturn(uploadedFile)
        `when`(postRepository.isPublicDetailReadable(42L)).thenReturn(true)
        postImageStorageService.images[objectKey] = storedImage(objectKey)

        val response = controller.getPostImage(imageRequest(objectKey))

        assertThat(response.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(response.headers.getFirst("Surrogate-Key"))
            .contains("post-id-42")
            .contains("post:42")
        verify(postRepository).isPublicDetailReadable(42L)
        verify(postRepository, never()).findPublicDetailById(42L)
        verify(postRepository, never()).findFirstReferencingPostId(objectKey)
    }

    @Test
    @DisplayName("존재하지 않거나 이미지 목적이 아닌 파일은 NOT_FOUND로 차단한다")
    fun `missing uploaded file and unsupported purpose are rejected with NOT_FOUND`() {
        val attachmentKey = "posts/2026/03/attachment.pdf"
        val attachmentFile =
            UploadedFile(
                objectKey = attachmentKey,
                bucket = "blog-images",
                contentType = "application/pdf",
                fileSize = 128L,
                purpose = UploadedFilePurpose.POST_FILE,
            )
        `when`(uploadedFileRepository.findByObjectKey(attachmentKey)).thenReturn(attachmentFile)
        `when`(uploadedFileRepository.findByObjectKey("posts/2026/03/missing.png")).thenReturn(null)

        assertThatThrownBy { controller.getPostImage(imageRequest(attachmentKey)) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThatThrownBy { controller.getPostImage(imageRequest("posts/2026/03/missing.png")) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
    }

    private fun postImage(objectKey: String): UploadedFile =
        UploadedFile(
            objectKey = objectKey,
            bucket = "blog-images",
            contentType = "image/png",
            fileSize = pngBytes().size.toLong(),
            purpose = UploadedFilePurpose.POST_IMAGE,
        )

    private fun memberProfileImage(
        objectKey: String,
        memberId: Long,
    ): UploadedFile =
        UploadedFile(
            objectKey = objectKey,
            bucket = "blog-images",
            contentType = "image/png",
            fileSize = pngBytes().size.toLong(),
        ).apply { attachToMemberProfile(memberId) }

    private fun canonicalOwner(): Member = Member(7L, "admin", null, "관리자", "admin@test.com", true)

    private fun ownerSecurityUser(id: Long) =
        com.back.global.security.domain.SecurityUser(
            id,
            "admin",
            "",
            "관리자",
            listOf(SimpleGrantedAuthority("ROLE_ADMIN")),
        )

    private fun profile(
        owner: Member,
        objectKey: String,
    ): MemberWithUsernameDto =
        MemberWithUsernameDto(
            id = owner.id,
            createdAt = Instant.EPOCH,
            modifiedAt = Instant.EPOCH,
            isAdmin = true,
            username = "admin",
            name = "관리자",
            nickname = "관리자",
            profileImageUrl = UploadedFileUrlCodec.buildRelativeImagePath(objectKey),
            profileRole = "",
            profileBio = "",
            aboutHeadline = "",
            aboutRole = "",
            aboutBio = "",
            aboutSections = emptyList(),
            aboutProjectSectionTitle = "",
            aboutProjects = emptyList(),
            blogTitle = "",
            homeIntroTitle = "",
            homeIntroDescription = "",
            blogDesign = "",
            legacyBlogScheme = "",
            serviceLinks = emptyList(),
            contactLinks = emptyList(),
        )

    private fun storedImage(objectKey: String): PostImageStoragePort.StoredObject =
        PostImageStoragePort.StoredObject(
            inputStream = ByteArrayInputStream(pngBytes()),
            contentType = "image/png",
            contentLength = pngBytes().size.toLong(),
            originalFilename = objectKey.substringAfterLast('/'),
        )

    private class FakePostImageStoragePort : PostImageStoragePort {
        var nextImageKey: String = "posts/placeholder/image.png"
        var nextWidth: Int = 1
        var nextHeight: Int = 1
        var nextThumbHash: String? = "1QcSHQRnh493V4dIh4eXh1h4kJ8"
        var lastImageContentLength: Long? = null
        var lastImageBytes: ByteArray = ByteArray(0)
        val images = mutableMapOf<String, PostImageStoragePort.StoredObject>()
        val imageDownloads = mutableListOf<String>()

        override fun uploadPostImage(request: PostImageStoragePort.UploadImageRequest): PostImageStoragePort.UploadImageResult {
            lastImageContentLength = request.contentLength
            lastImageBytes = request.inputStream.use(InputStream::readBytes)
            return PostImageStoragePort.UploadImageResult(
                key = nextImageKey,
                width = nextWidth,
                height = nextHeight,
                thumbHash = nextThumbHash,
            )
        }

        override fun getPostImage(objectKey: String): PostImageStoragePort.StoredObject? {
            imageDownloads += objectKey
            return images[objectKey]
        }

        override fun getPostImage(
            objectKey: String,
            range: LongRange?,
        ): PostImageStoragePort.StoredObject? = getPostImage(objectKey)

        override fun deletePostImage(objectKey: String) {}

        override fun deletePostFile(objectKey: String) {}

        override fun listObjects(
            prefix: String,
            limit: Int,
        ): PostImageStoragePort.StoredObjectListing = PostImageStoragePort.StoredObjectListing(emptyList(), isTruncated = false)
    }

    private class ByteAccessFailingMultipartFile(
        private val name: String,
        private val originalFilename: String,
        private val contentType: String,
        private val content: ByteArray,
    ) : MultipartFile {
        override fun getName(): String = name

        override fun getOriginalFilename(): String = originalFilename

        override fun getContentType(): String = contentType

        override fun isEmpty(): Boolean = content.isEmpty()

        override fun getSize(): Long = content.size.toLong()

        override fun getBytes(): ByteArray =
            throw AssertionError("controller must pass upload content as stream without reading MultipartFile.bytes")

        override fun getInputStream(): InputStream = ByteArrayInputStream(content)

        override fun transferTo(dest: java.io.File) = dest.writeBytes(content)
    }

    private fun pngBytes(): ByteArray =
        byteArrayOf(
            0x89.toByte(),
            0x50,
            0x4E,
            0x47,
            0x0D,
            0x0A,
            0x1A,
            0x0A,
            0x00,
        )
}
