package com.back.boundedContexts.post.domain

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.application.service.PostSlugAssignmentSupport
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import java.text.Normalizer

@DisplayName("PostSlugPolicy 및 슬러그 할당 단위 테스트")
class PostSlugPolicyAndAssignmentTest {
    @Test
    fun `normalize handles NFC Korean, ASCII case, collapsing hyphens, and 160-char boundary`() {
        val decomposed = Normalizer.normalize("한글 NFD 제목 — Spring Boot 4.1!", Normalizer.Form.NFD)
        assertThat(PostSlugPolicy.normalize(decomposed)).isEqualTo("한글-nfd-제목-spring-boot-4-1")
        assertThat(PostSlugPolicy.normalize("---Hello---World---")).isEqualTo("hello-world")
        assertThat(PostSlugPolicy.normalize("")).isEmpty()
        assertThat(PostSlugPolicy.normalize("!!!???")).isEmpty()

        val withTrailingBoundaryHyphen = "a".repeat(159) + " " + "b"
        assertThat(PostSlugPolicy.normalize(withTrailingBoundaryHyphen)).isEqualTo("a".repeat(159))

        val exactOver160 = "a".repeat(165)
        assertThat(PostSlugPolicy.normalize(exactOver160)).isEqualTo("a".repeat(160))
    }

    @Test
    fun `normalizeRequestSlug and isValidCanonicalSlug validate canonical slug invariants`() {
        val nfd = Normalizer.normalize("한글-슬러그", Normalizer.Form.NFD)
        val nfc = PostSlugPolicy.normalizeRequestSlug(nfd)
        assertThat(nfc).isEqualTo("한글-슬러그")
        assertThat(PostSlugPolicy.normalizeRequestSlug("")).isEmpty()
        assertThat(PostSlugPolicy.normalizeRequestSlug("ascii-slug")).isEqualTo("ascii-slug")

        assertThat(PostSlugPolicy.isValidCanonicalSlug("valid-한글-123")).isTrue()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("a".repeat(161))).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug(nfd)).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("-leading")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("trailing-")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("double--hyphen")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("Upper-Case")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("bad.md")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("123456")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("admin")).isFalse()
        assertThat(PostSlugPolicy.isValidCanonicalSlug("wikilink-catalog")).isFalse()
        assertThat(PostSlugPolicy.isPureDigits("")).isFalse()
        assertThat(PostSlugPolicy.isPureDigits("99a")).isFalse()
    }

    @Test
    fun `auto and explicit slug resolution enforce reserved, numeric, md, and blank rules`() {
        assertThat(PostSlugPolicy.resolveBaseSlugForAutoGeneration("My Title", 12L)).isEqualTo("my-title")
        assertThat(PostSlugPolicy.resolveBaseSlugForAutoGeneration("!!!", 12L)).isEqualTo("post-12")
        assertThat(PostSlugPolicy.resolveBaseSlugForAutoGeneration("2026", 13L)).isEqualTo("post-13")
        assertThat(PostSlugPolicy.resolveBaseSlugForAutoGeneration("admin", 14L)).isEqualTo("post-14")

        assertThat(PostSlugPolicy.resolveBaseSlugForExplicitInput("  Custom Slug 2026  "))
            .isEqualTo("custom-slug-2026")

        listOf("", "   ", "hello.md", "HELLO.MD", "!!!", "12345", "slug", "feed", "sitemap", "actuator")
            .forEach { invalid ->
                assertThatThrownBy { PostSlugPolicy.resolveBaseSlugForExplicitInput(invalid) }
                    .isInstanceOf(AppException::class.java)
                    .hasFieldOrPropertyWithValue("errorCode", ErrorCode.BAD_REQUEST)
            }
    }

    @Test
    fun `collision suffix and resolveUniqueSlug truncate within 160 chars and bound retries`() {
        assertThat(PostSlugPolicy.appendCollisionSuffix("hello", 2)).isEqualTo("hello-2")
        assertThat(PostSlugPolicy.appendCollisionSuffix("a".repeat(160), 2)).isEqualTo("a".repeat(158) + "-2")
        assertThat(PostSlugPolicy.appendCollisionSuffix("a".repeat(157) + "-ab", 2)).isEqualTo("a".repeat(157) + "-2")
        assertThat(PostSlugPolicy.appendCollisionSuffix("---", 2)).isEqualTo("p-2")

        assertThat(PostSlugPolicy.resolveUniqueSlug("hello", emptySet())).isEqualTo("hello")
        assertThat(PostSlugPolicy.resolveUniqueSlug("hello", setOf("hello", "hello-2"))).isEqualTo("hello-3")

        val exhausted = hashSetOf("busy")
        for (attempt in 2..PostSlugPolicy.MAX_COLLISION_ATTEMPTS) {
            exhausted.add("busy-$attempt")
        }
        assertThatThrownBy { PostSlugPolicy.resolveUniqueSlug("busy", exhausted) }
            .isInstanceOf(AppException::class.java)
            .hasFieldOrPropertyWithValue("errorCode", ErrorCode.RESOURCE_CONFLICT)
    }

    @Test
    fun `PostSlugResolveCacheDto converts all variants and invalid cache states fail closed to NotFound`() {
        val foundDto = PostSlugResolveCacheDto.from(PostSlugResolution.Found(42L))
        assertThat(foundDto.toResolution()).isEqualTo(PostSlugResolution.Found(42L))

        val redirectDto = PostSlugResolveCacheDto.from(PostSlugResolution.Redirect("target-slug"))
        assertThat(redirectDto.toResolution()).isEqualTo(PostSlugResolution.Redirect("target-slug"))

        val notFoundDto = PostSlugResolveCacheDto.from(PostSlugResolution.NotFound)
        assertThat(notFoundDto.toResolution()).isEqualTo(PostSlugResolution.NotFound)

        assertThat(PostSlugResolveCacheDto(kind = PostSlugResolveCacheDto.KIND_FOUND, postId = null).toResolution())
            .isEqualTo(PostSlugResolution.NotFound)
        assertThat(PostSlugResolveCacheDto(kind = PostSlugResolveCacheDto.KIND_FOUND, postId = 0L).toResolution())
            .isEqualTo(PostSlugResolution.NotFound)
        assertThat(PostSlugResolveCacheDto(kind = PostSlugResolveCacheDto.KIND_REDIRECT, targetSlug = " ").toResolution())
            .isEqualTo(PostSlugResolution.NotFound)
        assertThat(PostSlugResolveCacheDto(kind = PostSlugResolveCacheDto.KIND_REDIRECT, targetSlug = null).toResolution())
            .isEqualTo(PostSlugResolution.NotFound)
        assertThat(PostSlugResolveCacheDto(kind = "CORRUPT").toResolution())
            .isEqualTo(PostSlugResolution.NotFound)
    }

    @Test
    fun `PostSlugAssignmentSupport covers create, modify, revert, temp draft, publish, and restore`() {
        val repo = mock(PostSlugHistoryRepositoryPort::class.java)
        val support = PostSlugAssignmentSupport(repo)
        val author = Member(1L, "admin", null, "admin", "admin@test.com")
        val post = Post(id = 10L, author = author, title = "First Post", content = "body")

        `when`(repo.findConflictingSlugs("first-post", 10L)).thenReturn(setOf("first-post"))
        support.assignSlugForCreate(post, "First Post", null)
        assertThat(post.slug).isEqualTo("first-post-2")

        assertThat(support.applySlugOnModify(post, "First Post", "first-post-2", wasTempDraft = false)).isFalse()
        assertThat(support.applySlugOnModify(post, "Edited Title", null, wasTempDraft = false)).isFalse()

        `when`(repo.findConflictingSlugs("second-post", 10L)).thenReturn(emptySet())
        assertThat(support.applySlugOnModify(post, "First Post", "second-post", wasTempDraft = false)).isTrue()
        verify(repo).deleteHistoryForPostAndSlug(10L, "second-post")
        verify(repo).recordHistoryIfAbsent(10L, "first-post-2")
        assertThat(post.slug).isEqualTo("second-post")

        val draft = Post(id = 11L, author = author, title = "Draft Title", content = "body", isTempDraft = true, slug = "old-temp")
        `when`(repo.findConflictingSlugs("new-temp", 11L)).thenReturn(emptySet())
        assertThat(support.applySlugOnModify(draft, "Draft Title", "new-temp", wasTempDraft = true)).isTrue()
        verify(repo, never()).recordHistoryIfAbsent(11L, "old-temp")

        val unslugged = Post(id = 12L, author = author, title = "Promoted Draft", content = "body", slug = null)
        `when`(repo.findConflictingSlugs("promoted-draft", 12L)).thenReturn(emptySet())
        assertThat(support.applySlugOnModify(unslugged, "Promoted Draft", null, wasTempDraft = true)).isTrue()
        assertThat(unslugged.slug).isEqualTo("promoted-draft")

        val tempDraft = Post(id = 13L, author = author, title = "Temp", content = "body", slug = "temp-slug")
        assertThat(support.resolveSlugForTempDraftSave(tempDraft, null)).isEqualTo("temp-slug")
        assertThat(support.resolveSlugForTempDraftSave(tempDraft, "temp-slug")).isEqualTo("temp-slug")
        `when`(repo.findConflictingSlugs("temp-custom", 13L)).thenReturn(emptySet())
        assertThat(support.resolveSlugForTempDraftSave(tempDraft, "temp-custom")).isEqualTo("temp-custom")

        support.ensureSlugBeforePublish(post)
        val publishTarget = Post(id = 14L, author = author, title = "Scheduled Post", content = "body", slug = null)
        `when`(repo.findConflictingSlugs("scheduled-post", 14L)).thenReturn(emptySet())
        support.ensureSlugBeforePublish(publishTarget)
        assertThat(publishTarget.slug).isEqualTo("scheduled-post")

        assertThat(
            support.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(15L, "Temp", "body", 1L, false, false, slug = null, isTempDraft = true),
            ),
        ).isNull()
        `when`(repo.findConflictingSlugs("restored-title", 16L)).thenReturn(setOf("restored-title"))
        val resolvedRestore =
            support.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(16L, "Restored Title", "body", 1L, true, true, slug = "restored-title", isTempDraft = false),
            )
        assertThat(resolvedRestore).isEqualTo("restored-title-2")
        verify(repo).deleteHistoryForPostAndSlug(16L, "restored-title-2")

        `when`(repo.findConflictingSlugs("fallback-restore", 18L)).thenReturn(emptySet())
        val resolvedFallbackRestore =
            support.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(18L, "Fallback Restore", "body", 1L, true, true, slug = null, isTempDraft = false),
            )
        assertThat(resolvedFallbackRestore).isEqualTo("fallback-restore")
        verify(repo).deleteHistoryForPostAndSlug(18L, "fallback-restore")

        `when`(repo.findConflictingSlugs("blank-slug-restore", 19L)).thenReturn(emptySet())
        val resolvedBlankRestore =
            support.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(19L, "Blank Slug Restore", "body", 1L, true, true, slug = "   ", isTempDraft = false),
            )
        assertThat(resolvedBlankRestore).isEqualTo("blank-slug-restore")
        verify(repo).deleteHistoryForPostAndSlug(19L, "blank-slug-restore")

        val noRepoSupport = PostSlugAssignmentSupport(null)
        assertThat(
            noRepoSupport.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(17L, "No Repo", "body", 1L, true, true, slug = "no-repo", isTempDraft = false),
            ),
        ).isNull()
    }
}
