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
        val post = Post(id = 10L, author = author, title = "First Post", content = "body", published = true)

        `when`(repo.findConflictingSlugs("first-post", 10L)).thenReturn(setOf("first-post"))
        support.assignSlugForCreate(post, "First Post", null)
        assertThat(post.slug).isEqualTo("first-post-2")

        assertThat(
            support.applySlugOnModify(post, "First Post", "first-post-2", wasTempDraft = false, wasPublished = true),
        ).isFalse()
        assertThat(
            support.applySlugOnModify(post, "Edited Title", null, wasTempDraft = false, wasPublished = true),
        ).isFalse()

        `when`(repo.findConflictingSlugs("second-post", 10L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(post, "First Post", "second-post", wasTempDraft = false, wasPublished = true),
        ).isTrue()
        verify(repo).deleteHistoryForPostAndSlug(10L, "second-post")
        verify(repo).recordHistoryIfAbsent(10L, "first-post-2")
        assertThat(post.slug).isEqualTo("second-post")

        val unpublishedDraft =
            Post(
                id = 20L,
                author = author,
                title = "Unpublished Draft",
                content = "body",
                published = false,
                slug = "unpublished-v1",
            )
        `when`(repo.findConflictingSlugs("unpublished-v2", 20L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(
                unpublishedDraft,
                "Unpublished Draft",
                "unpublished-v2",
                wasTempDraft = false,
                wasPublished = false,
            ),
        ).isTrue()
        verify(repo).deleteHistoryForPostAndSlug(20L, "unpublished-v2")
        verify(repo, never()).recordHistoryIfAbsent(20L, "unpublished-v1")
        assertThat(unpublishedDraft.slug).isEqualTo("unpublished-v2")

        val draft = Post(id = 11L, author = author, title = "Draft Title", content = "body", isTempDraft = true, slug = "old-temp")
        `when`(repo.findConflictingSlugs("new-temp", 11L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(draft, "Draft Title", "new-temp", wasTempDraft = true, wasPublished = false),
        ).isTrue()
        verify(repo, never()).recordHistoryIfAbsent(11L, "old-temp")

        val tempDraftFlaggedPublished =
            Post(
                id = 21L,
                author = author,
                title = "Flagged Temp",
                content = "body",
                published = true,
                isTempDraft = true,
                slug = "temp-21",
            )
        `when`(repo.findConflictingSlugs("temp-21-new", 21L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(
                tempDraftFlaggedPublished,
                "Flagged Temp",
                "temp-21-new",
                wasTempDraft = true,
                wasPublished = true,
            ),
        ).isTrue()
        verify(repo, never()).recordHistoryIfAbsent(21L, "temp-21")

        val blankSlugPublished = Post(id = 22L, author = author, title = "Blank Slug", content = "body", published = true, slug = "   ")
        `when`(repo.findConflictingSlugs("filled-slug", 22L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(
                blankSlugPublished,
                "Blank Slug",
                "filled-slug",
                wasTempDraft = false,
                wasPublished = true,
            ),
        ).isTrue()
        verify(repo, never()).recordHistoryIfAbsent(22L, "   ")

        val unslugged = Post(id = 12L, author = author, title = "Promoted Draft", content = "body", slug = null)
        `when`(repo.findConflictingSlugs("promoted-draft", 12L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(unslugged, "Promoted Draft", null, wasTempDraft = true, wasPublished = false),
        ).isTrue()
        assertThat(unslugged.slug).isEqualTo("promoted-draft")

        val unsluggedPublished =
            Post(
                id = 23L,
                author = author,
                title = "Legacy Published",
                content = "body",
                published = true,
                slug = null,
            )
        `when`(repo.findConflictingSlugs("legacy-published", 23L)).thenReturn(emptySet())
        assertThat(
            support.applySlugOnModify(unsluggedPublished, "Legacy Published", null, wasTempDraft = false, wasPublished = true),
        ).isTrue()
        verify(repo).deleteHistoryForPostAndSlug(23L, "legacy-published")
        verify(repo, never()).recordHistoryIfAbsent(23L, "legacy-published")
        assertThat(unsluggedPublished.slug).isEqualTo("legacy-published")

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

    @Test
    fun `candidateSlugs and lockRootKey derive bounded candidates and shared lock root`() {
        val candidates =
            com.back.boundedContexts.post.domain.PostSlugPolicy
                .candidateSlugs("hello-world")
        assertThat(candidates).hasSize(500)
        assertThat(candidates[0]).isEqualTo("hello-world")
        assertThat(candidates[1]).isEqualTo("hello-world-2")
        assertThat(candidates[499]).isEqualTo("hello-world-500")

        assertThat(
            com.back.boundedContexts.post.domain.PostSlugPolicy
                .lockRootKey("hello-world"),
        ).isEqualTo("hello-world")
        assertThat(
            com.back.boundedContexts.post.domain.PostSlugPolicy
                .lockRootKey("hello-world-2"),
        ).isEqualTo("hello-world")
        assertThat(
            com.back.boundedContexts.post.domain.PostSlugPolicy
                .lockRootKey("hello-2-world"),
        ).isEqualTo("hello-2-world")
        assertThat(
            com.back.boundedContexts.post.domain.PostSlugPolicy
                .lockRootKey("2026"),
        ).isEqualTo("2026")
    }

    @Test
    fun `resolveUniqueSlug acquires slug lock on base slug`() {
        val repo = mock(com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort::class.java)
        val support = PostSlugAssignmentSupport(repo)
        `when`(repo.findConflictingSlugs("my-post", 5L)).thenReturn(setOf("my-post"))

        val resolved =
            support.resolveSlugForRestore(
                AdmDeletedPostSnapshotDto(5L, "My Post", "body", 1L, true, true, slug = null, isTempDraft = false),
            )

        assertThat(resolved).isEqualTo("my-post-2")
        verify(repo).lockSlugResolution("my-post")

        val defaultPort =
            object : com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort {
                override fun findConflictingSlugs(
                    baseSlug: String,
                    excludePostId: Long?,
                ): Set<String> = emptySet()

                override fun deleteHistoryForPostAndSlug(
                    postId: Long,
                    slug: String,
                ): Int = 0

                override fun recordHistoryIfAbsent(
                    postId: Long,
                    slug: String,
                ) = Unit

                override fun resolvePublicSlug(slug: String): com.back.boundedContexts.post.dto.PostSlugResolution =
                    com.back.boundedContexts.post.dto.PostSlugResolution.NotFound

                override fun deleteHistoryByPostId(postId: Long) = Unit
            }
        defaultPort.lockSlugResolution("default-noop")
    }

    @Test
    fun `PostSlugConflictRetry classifies slug constraints and retries fresh transactions`() {
        val slugActive =
            org.springframework.dao.DataIntegrityViolationException(
                "duplicate key value violates unique constraint \"ux_post_slug_active\"",
            )
        val slugHistoryWrapped =
            org.springframework.dao.DataIntegrityViolationException(
                "could not execute statement",
                java.sql.SQLException("ERROR: duplicate key \"UX_POST_SLUG_HISTORY_SLUG\"", "23505"),
            )
        val serverConstraintSqlException =
            object : java.sql.SQLException("duplicate key", "23505") {
                @Suppress("unused")
                fun getServerErrorMessage(): Any =
                    object {
                        @Suppress("unused")
                        fun getConstraint(): String = " UX_POST_SLUG_ACTIVE "
                    }
            }
        val slugViaServerConstraint =
            org.springframework.dao.DataIntegrityViolationException("statement failed", serverConstraintSqlException)
        val blankServerConstraintSqlException =
            object : java.sql.SQLException(null, "23505") {
                @Suppress("unused")
                fun getServerErrorMessage(): Any =
                    object {
                        @Suppress("unused")
                        fun getConstraint(): String = "   "
                    }
            }
        val blankServerConstraint =
            org.springframework.dao.DataIntegrityViolationException("non-slug failure", blankServerConstraintSqlException)
        val throwingServerErrorSqlException =
            object : java.sql.SQLException("other", "23505") {
                @Suppress("unused")
                fun getServerErrorMessage(): Any = error("reflection probe failure")
            }
        val throwingServerError =
            org.springframework.dao.DataIntegrityViolationException("plain error", throwingServerErrorSqlException)
        val otherConstraint =
            org.springframework.dao.DataIntegrityViolationException(
                "duplicate key violates \"pk_post\"",
                java.sql.SQLException("other cause"),
            )
        val emptyMessage = org.springframework.dao.DataIntegrityViolationException(null)

        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(slugActive),
        ).isTrue()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(slugHistoryWrapped),
        ).isTrue()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(slugViaServerConstraint),
        ).isTrue()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(blankServerConstraint),
        ).isFalse()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(throwingServerError),
        ).isFalse()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(otherConstraint),
        ).isFalse()
        assertThat(
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry
                .isSlugUniqueConstraintViolation(emptyMessage),
        ).isFalse()

        val logger = org.slf4j.LoggerFactory.getLogger(PostSlugPolicyAndAssignmentTest::class.java)

        val directNoTxManager =
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry.executeInTransactionWithRetry(
                transactionManager = null,
                logger = logger,
                operationName = "no-tm",
            ) { "direct" }
        assertThat(directNoTxManager).isEqualTo("direct")

        val fakeTxManager =
            object : org.springframework.transaction.PlatformTransactionManager {
                override fun getTransaction(
                    definition: org.springframework.transaction.TransactionDefinition?,
                ): org.springframework.transaction.TransactionStatus =
                    org.springframework.transaction.support
                        .SimpleTransactionStatus()

                override fun commit(status: org.springframework.transaction.TransactionStatus) = Unit

                override fun rollback(status: org.springframework.transaction.TransactionStatus) = Unit
            }

        val retryAttempts =
            java.util.concurrent.atomic
                .AtomicInteger(0)
        val retriedResult =
            com.back.boundedContexts.post.application.service.PostSlugConflictRetry.executeInTransactionWithRetry(
                transactionManager = fakeTxManager,
                logger = logger,
                operationName = "retry-then-succeed",
            ) {
                if (retryAttempts.incrementAndGet() < 3) {
                    throw slugActive
                }
                "ok"
            }
        assertThat(retriedResult).isEqualTo("ok")
        assertThat(retryAttempts.get()).isEqualTo(3)

        val nonSlugAttempts =
            java.util.concurrent.atomic
                .AtomicInteger(0)
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                com.back.boundedContexts.post.application.service.PostSlugConflictRetry.executeInTransactionWithRetry(
                    transactionManager = fakeTxManager,
                    logger = logger,
                    operationName = "non-slug-fail-fast",
                ) {
                    nonSlugAttempts.incrementAndGet()
                    throw otherConstraint
                }
            }.isSameAs(otherConstraint)
        assertThat(nonSlugAttempts.get()).isEqualTo(1)

        val exhaustedAttempts =
            java.util.concurrent.atomic
                .AtomicInteger(0)
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                com.back.boundedContexts.post.application.service.PostSlugConflictRetry.executeInTransactionWithRetry(
                    transactionManager = fakeTxManager,
                    logger = logger,
                    operationName = "exhausted",
                ) {
                    exhaustedAttempts.incrementAndGet()
                    throw slugHistoryWrapped
                }
            }.isSameAs(slugHistoryWrapped)
        assertThat(exhaustedAttempts.get()).isEqualTo(5)
    }

    @Test
    fun `PostScheduledPublishService retries slug constraint collisions and skips permanent failures`() {
        val postRepo = mock(com.back.boundedContexts.post.application.port.output.PostRepositoryPort::class.java)
        val executor =
            mock(com.back.boundedContexts.post.application.service.PostScheduledPublishExecutor::class.java)
        val now = java.time.Instant.parse("2026-12-02T12:00:00Z")
        val clock = java.time.Clock.fixed(now, java.time.ZoneOffset.UTC)
        val service =
            com.back.boundedContexts.post.application.service.PostScheduledPublishService(
                postRepo,
                executor,
                clock,
            )

        `when`(postRepo.findDueScheduledDraftIds(now, 10)).thenReturn(listOf(1L, 2L, 3L, 4L))
        val slugCollision =
            org.springframework.dao.DataIntegrityViolationException("ux_post_slug_active")
        val nonSlugCollision =
            org.springframework.dao.DataIntegrityViolationException("pk_post")

        `when`(executor.publishDuePost(1L, now))
            .thenThrow(slugCollision)
            .thenReturn(true)
        `when`(executor.publishDuePost(2L, now)).thenThrow(slugCollision)
        `when`(executor.publishDuePost(3L, now)).thenThrow(nonSlugCollision)
        `when`(executor.publishDuePost(4L, now)).thenThrow(IllegalStateException("boom"))

        val published = service.publishDueScheduledPosts(now = null, batchSize = 10)

        assertThat(published).isEqualTo(1)
        verify(executor, org.mockito.Mockito.times(2)).publishDuePost(1L, now)
        verify(executor, org.mockito.Mockito.times(5)).publishDuePost(2L, now)
        verify(executor, org.mockito.Mockito.times(1)).publishDuePost(3L, now)
        verify(executor, org.mockito.Mockito.times(1)).publishDuePost(4L, now)
    }

    @Test
    fun `PostModifiedEvent clears previousSlug when post was not public`() {
        val now = java.time.Instant.now()
        val memberDto =
            com.back.boundedContexts.member.dto.MemberDto(
                id = 1L,
                createdAt = now,
                modifiedAt = now,
                isAdmin = true,
                name = "Admin",
            )
        val postDto = mock(com.back.boundedContexts.post.dto.PostDto::class.java)
        val uid = java.util.UUID.randomUUID()
        val nonPublicEvent =
            com.back.boundedContexts.post.event.PostModifiedEvent(
                uid = uid,
                postDto = postDto,
                actorDto = memberDto,
                wasPublic = false,
                previousSlug = "secret-slug",
            )
        val publicEvent =
            com.back.boundedContexts.post.event.PostModifiedEvent(
                uid = uid,
                postDto = postDto,
                actorDto = memberDto,
                wasPublic = true,
                previousSlug = "old-public-slug",
            )

        assertThat(nonPublicEvent.previousSlug).isNull()
        assertThat(publicEvent.previousSlug).isEqualTo("old-public-slug")
    }
}
