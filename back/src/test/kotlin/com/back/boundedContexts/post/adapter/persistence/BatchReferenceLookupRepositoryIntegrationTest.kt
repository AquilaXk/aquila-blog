package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.adapter.persistence.MemberAttrRepository
import com.back.boundedContexts.member.adapter.persistence.MemberRepository
import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.MemberAttr
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_DRAFT
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_PUBLISHED
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.model.Post
import com.back.support.BaseRepositoryIntegrationTest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.jdbc.core.JdbcTemplate
import java.time.Instant

@DisplayName("배치 참조 조회 Repository 통합 테스트")
class BatchReferenceLookupRepositoryIntegrationTest : BaseRepositoryIntegrationTest() {
    @Autowired
    private lateinit var memberRepository: MemberRepository

    @Autowired
    private lateinit var memberAttrRepository: MemberAttrRepository

    @Autowired
    private lateinit var postRepository: PostRepository

    @Autowired
    private lateinit var jdbcTemplate: JdbcTemplate

    @Test
    @DisplayName("MemberAttrRepository.findStrValuesByNameIn은 Hibernate JPQL 생성자 프로젝션으로 지정 이름의 비-null 문자열만 반환한다")
    fun `findStrValuesByNameIn projects non-null string attributes via Hibernate JPQL`() {
        assertThat(memberAttrRepository.findStrValuesByNameIn(emptyList())).isEmpty()

        val author = memberRepository.saveAndFlush(Member(0, "attr-batch-user", "1234", "속성 배치 사용자"))
        memberAttrRepository.saveAndFlush(MemberAttr(0, author, PROFILE_WORKSPACE_DRAFT, """{"avatar":"posts/2026/06/draft.png"}"""))
        memberAttrRepository.saveAndFlush(MemberAttr(0, author, PROFILE_WORKSPACE_PUBLISHED, """{"avatar":"posts/2026/06/pub.png"}"""))
        memberAttrRepository.saveAndFlush(MemberAttr(0, author, "postsCount", 7))
        memberAttrRepository.saveAndFlush(MemberAttr(0, author, "unrelatedTextAttr", "ignored"))

        val rows =
            memberAttrRepository
                .findStrValuesByNameIn(
                    listOf(PROFILE_WORKSPACE_DRAFT, PROFILE_WORKSPACE_PUBLISHED, "postsCount"),
                ).filter { it.subjectId == author.id }

        assertThat(rows).containsExactlyInAnyOrder(
            MemberAttrRepositoryPort.StrValue(
                subjectId = author.id,
                name = PROFILE_WORKSPACE_DRAFT,
                strValue = """{"avatar":"posts/2026/06/draft.png"}""",
            ),
            MemberAttrRepositoryPort.StrValue(
                subjectId = author.id,
                name = PROFILE_WORKSPACE_PUBLISHED,
                strValue = """{"avatar":"posts/2026/06/pub.png"}""",
            ),
        )
    }

    @Test
    @DisplayName("PostImageReferenceJdbcRepository.findImageReferencesByObjectKeys는 활성·삭제 게시글 참조를 IN 절 배치로 구분 반환한다")
    fun `findImageReferencesByObjectKeys returns active and deleted post flags from PostgreSQL`() {
        val imageRefRepository = PostImageReferenceJdbcRepository(jdbcTemplate)
        assertThat(imageRefRepository.findImageReferencesByObjectKeys(emptyList())).isEmpty()
        assertThat(imageRefRepository.findImageReferencesByObjectKeys(listOf(" ", ""))).isEmpty()

        val author = memberRepository.saveAndFlush(Member(0, "img-ref-batch-user", "1234", "이미지 참조 배치 사용자"))
        val activePost = postRepository.saveAndFlush(Post(author = author, title = "활성 글", content = "본문"))
        val deletedPost = postRepository.saveAndFlush(Post(author = author, title = "삭제 글", content = "본문"))
        deletedPost.deletedAt = Instant.parse("2026-06-12T00:00:00Z")
        postRepository.saveAndFlush(deletedPost)

        imageRefRepository.replacePostImageReferences(
            activePost.id,
            listOf("posts/2026/06/active-only.webp", "posts/2026/06/shared.webp"),
        )
        imageRefRepository.replacePostImageReferences(
            deletedPost.id,
            listOf("posts/2026/06/deleted-only.webp", "posts/2026/06/shared.webp"),
        )

        val matches =
            imageRefRepository.findImageReferencesByObjectKeys(
                listOf(
                    "  posts/2026/06/active-only.webp  ",
                    "posts/2026/06/deleted-only.webp",
                    "posts/2026/06/shared.webp",
                    "posts/2026/06/shared.webp",
                    "posts/2026/06/unreferenced.webp",
                    " ",
                ),
            )

        assertThat(matches).containsExactlyInAnyOrder(
            PostImageReferenceRepositoryPort.Match(
                objectKey = "posts/2026/06/active-only.webp",
                postId = activePost.id,
                postActive = true,
            ),
            PostImageReferenceRepositoryPort.Match(
                objectKey = "posts/2026/06/shared.webp",
                postId = activePost.id,
                postActive = true,
            ),
            PostImageReferenceRepositoryPort.Match(
                objectKey = "posts/2026/06/deleted-only.webp",
                postId = deletedPost.id,
                postActive = false,
            ),
            PostImageReferenceRepositoryPort.Match(
                objectKey = "posts/2026/06/shared.webp",
                postId = deletedPost.id,
                postActive = false,
            ),
        )
    }
}
