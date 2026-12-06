package com.back.global.storage.application

import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_DRAFT
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_PUBLISHED
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.global.app.AppConfig
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFileOwnerType
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.BDDMockito.given
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.times
import org.mockito.Mockito.verify

@DisplayName("UploadedFileReferenceQueryService 단위 테스트")
class UploadedFileReferenceQueryServiceTest {
    companion object {
        private val PROFILE_ATTR_NAMES = listOf(PROFILE_WORKSPACE_DRAFT, PROFILE_WORKSPACE_PUBLISHED)

        @JvmStatic
        @BeforeAll
        fun setUp() {
            AppConfig(
                siteBackUrl = "http://localhost:8080",
                siteFrontUrl = "http://localhost:3000",
            )
        }
    }

    private val postRepository = mock(PostRepositoryPort::class.java)
    private val memberAttrRepository = mock(MemberAttrRepositoryPort::class.java)

    @Test
    fun `후보 목록이 비어 있으면 빈 결과를 반환한다`() {
        val service = UploadedFileReferenceQueryService(postRepository, memberAttrRepository)
        val result = service.findReferencedObjectKeys(emptyList())
        assertThat(result).isEmpty()
        verify(postRepository, never()).findImageReferencesByObjectKeys(emptySet())
        verify(memberAttrRepository, never()).findStrValuesByNameIn(PROFILE_ATTR_NAMES)
    }

    @Test
    fun `ownerId가 없거나 알 수 없는 ownerType이면 fallback 미활성 시 참조되지 않는다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = false),
            )
        val noOwnerFile =
            UploadedFile(
                objectKey = "posts/2026/03/no-owner.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = null,
                ownerType = UploadedFileOwnerType.POST,
            )
        val unknownOwnerFile =
            UploadedFile(
                objectKey = "posts/2026/03/unknown.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 1L,
                ownerType = null,
            )

        val result = service.findReferencedObjectKeys(listOf(noOwnerFile, unknownOwnerFile))
        assertThat(result).isEmpty()
        verify(postRepository, times(1)).findImageReferencesByObjectKeys(
            linkedSetOf("posts/2026/03/no-owner.png", "posts/2026/03/unknown.png"),
        )
        verify(memberAttrRepository, times(1)).findStrValuesByNameIn(PROFILE_ATTR_NAMES)
    }

    @Test
    fun `POST 소유자가 본문에서 참조 중이면 식별된다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = false),
            )
        val postFile =
            UploadedFile(
                objectKey = "posts/2026/03/post.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 10L,
                ownerType = UploadedFileOwnerType.POST,
            )
        given(postRepository.findImageReferencesByObjectKeys(linkedSetOf("posts/2026/03/post.png")))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match("posts/2026/03/post.png", postId = 10L, postActive = false)))

        val result = service.findReferencedObjectKeys(listOf(postFile))
        assertThat(result).containsExactly("posts/2026/03/post.png")
    }

    @Test
    fun `POST 소유자가 다른 게시글이거나 ownerId가 비어 있어도 활성 게시글 참조가 있으면 fallback 미활성 시 식별된다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = false),
            )
        val crossReferencedPostFile =
            UploadedFile(
                objectKey = "posts/2026/03/shared.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 10L,
                ownerType = UploadedFileOwnerType.POST,
            )
        val nullOwnerPostFile =
            UploadedFile(
                objectKey = "posts/2026/03/null-owner-shared.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = null,
                ownerType = UploadedFileOwnerType.POST,
            )
        val keys = linkedSetOf("posts/2026/03/shared.png", "posts/2026/03/null-owner-shared.png")
        given(postRepository.findImageReferencesByObjectKeys(keys))
            .willReturn(
                listOf(
                    PostImageReferenceRepositoryPort.Match("posts/2026/03/shared.png", postId = 99L, postActive = true),
                    PostImageReferenceRepositoryPort.Match("posts/2026/03/null-owner-shared.png", postId = 100L, postActive = true),
                ),
            )

        val result = service.findReferencedObjectKeys(listOf(crossReferencedPostFile, nullOwnerPostFile))
        assertThat(result).containsExactly("posts/2026/03/shared.png", "posts/2026/03/null-owner-shared.png")
        verify(postRepository, times(1)).findImageReferencesByObjectKeys(keys)
        verify(memberAttrRepository, times(1)).findStrValuesByNameIn(PROFILE_ATTR_NAMES)
    }

    @Test
    fun `MEMBER_PROFILE 소유자가 draft 또는 published에서 참조 중이면 식별된다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = false),
            )
        val draftFile =
            UploadedFile(
                objectKey = "posts/2026/03/draft.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 20L,
                ownerType = UploadedFileOwnerType.MEMBER_PROFILE,
            )
        val publishedFile =
            UploadedFile(
                objectKey = "posts/2026/03/pub.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 30L,
                ownerType = UploadedFileOwnerType.MEMBER_PROFILE,
            )

        given(memberAttrRepository.findStrValuesByNameIn(PROFILE_ATTR_NAMES))
            .willReturn(
                listOf(
                    MemberAttrRepositoryPort.StrValue(20L, PROFILE_WORKSPACE_DRAFT, """{"avatar":"posts/2026/03/draft.png"}"""),
                    MemberAttrRepositoryPort.StrValue(30L, PROFILE_WORKSPACE_PUBLISHED, """{"avatar":"posts/2026/03/pub.png"}"""),
                ),
            )

        val result = service.findReferencedObjectKeys(listOf(draftFile, publishedFile))
        assertThat(result).containsExactly("posts/2026/03/draft.png", "posts/2026/03/pub.png")
        verify(memberAttrRepository, times(1)).findStrValuesByNameIn(PROFILE_ATTR_NAMES)
    }

    @Test
    fun `MEMBER_PROFILE 소유 파일이 게시글에서 참조되거나 POST 소유 파일이 프로필에서 참조되면 교차 도메인 참조로 식별된다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = false),
            )
        val profileFileInPost =
            UploadedFile(
                objectKey = "posts/2026/03/profile-in-post.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 20L,
                ownerType = UploadedFileOwnerType.MEMBER_PROFILE,
            )
        val postFileInProfile =
            UploadedFile(
                objectKey = "posts/2026/03/post-in-profile.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = 10L,
                ownerType = UploadedFileOwnerType.POST,
            )

        val keys = linkedSetOf("posts/2026/03/profile-in-post.png", "posts/2026/03/post-in-profile.png")
        given(postRepository.findImageReferencesByObjectKeys(keys))
            .willReturn(
                listOf(PostImageReferenceRepositoryPort.Match("posts/2026/03/profile-in-post.png", postId = 77L, postActive = true)),
            )
        given(memberAttrRepository.findStrValuesByNameIn(PROFILE_ATTR_NAMES))
            .willReturn(
                listOf(
                    MemberAttrRepositoryPort.StrValue(99L, PROFILE_WORKSPACE_PUBLISHED, """{"hero":"posts/2026/03/post-in-profile.png"}"""),
                ),
            )

        val result = service.findReferencedObjectKeys(listOf(profileFileInPost, postFileInProfile))
        assertThat(result).containsExactly("posts/2026/03/profile-in-post.png", "posts/2026/03/post-in-profile.png")
    }

    @Test
    fun `fallbackLookupEnabled 활성화 시 모든 fallback 경로를 배치 1회 조회로 검사한다`() {
        val service =
            UploadedFileReferenceQueryService(
                postRepository,
                memberAttrRepository,
                UploadedFileRetentionProperties(fallbackLookupEnabled = true),
            )
        val key1 = "posts/2026/03/fb1.png"
        val key2 = "posts/2026/03/fb2.png"
        val key3 = "posts/2026/03/fb3.png"
        val key4 = "posts/2026/03/fb4.png"
        val key5 = "posts/2026/03/fb5.png"
        val keyNone = "posts/2026/03/none.png"

        fun makeFile(key: String) =
            UploadedFile(
                objectKey = key,
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
                ownerId = null,
                ownerType = null,
            )

        val files = listOf(key1, key2, key3, key4, key5, keyNone).map(::makeFile)
        val allKeys = linkedSetOf(key1, key2, key3, key4, key5, keyNone)

        given(postRepository.findImageReferencesByObjectKeys(allKeys))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match(key1, postId = 55L, postActive = true)))
        given(memberAttrRepository.findStrValuesByNameIn(PROFILE_ATTR_NAMES))
            .willReturn(
                listOf(
                    MemberAttrRepositoryPort.StrValue(
                        1L,
                        PROFILE_WORKSPACE_DRAFT,
                        "k2=$key2 url4=${UploadedFileUrlCodec.buildImageUrl(key4)}",
                    ),
                    MemberAttrRepositoryPort.StrValue(
                        1L,
                        PROFILE_WORKSPACE_PUBLISHED,
                        "k3=$key3 url5=${UploadedFileUrlCodec.buildImageUrl(key5)}",
                    ),
                ),
            )

        val result = service.findReferencedObjectKeys(files)
        assertThat(result).containsExactly(key1, key2, key3, key4, key5)
        verify(postRepository, times(1)).findImageReferencesByObjectKeys(allKeys)
        verify(memberAttrRepository, times(1)).findStrValuesByNameIn(PROFILE_ATTR_NAMES)
    }
}
