package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import org.slf4j.Logger
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionSynchronizationManager
import org.springframework.transaction.support.TransactionTemplate
import java.sql.SQLException

internal class PostSlugAssignmentSupport(
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort?,
) {
    fun assignSlugForCreate(
        post: Post,
        title: String,
        explicitBaseSlug: String?,
    ) {
        val baseSlug = explicitBaseSlug ?: PostSlugPolicy.resolveBaseSlugForAutoGeneration(title, post.id)
        post.slug = resolveUniqueSlug(baseSlug, post.id)
    }

    fun applySlugOnModify(
        post: Post,
        title: String,
        explicitBaseSlug: String?,
        wasTempDraft: Boolean,
        wasPublished: Boolean,
    ): Boolean {
        val previousSlug = post.slug
        if (explicitBaseSlug != null) {
            if (explicitBaseSlug != previousSlug) {
                val resolved = resolveUniqueSlug(explicitBaseSlug, post.id)
                if (resolved != previousSlug) {
                    postSlugHistoryRepository?.deleteHistoryForPostAndSlug(post.id, resolved)
                    if (wasPublished && !wasTempDraft && !previousSlug.isNullOrBlank()) {
                        postSlugHistoryRepository?.recordHistoryIfAbsent(post.id, previousSlug)
                    }
                    post.slug = resolved
                }
            }
        } else if (previousSlug.isNullOrBlank()) {
            val autoBase = PostSlugPolicy.resolveBaseSlugForAutoGeneration(title, post.id)
            val resolved = resolveUniqueSlug(autoBase, post.id)
            postSlugHistoryRepository?.deleteHistoryForPostAndSlug(post.id, resolved)
            post.slug = resolved
        }
        return previousSlug != post.slug
    }

    fun resolveSlugForTempDraftSave(
        post: Post,
        explicitBaseSlug: String?,
    ): String? {
        if (explicitBaseSlug == null) return post.slug
        if (explicitBaseSlug == post.slug) return post.slug
        return resolveUniqueSlug(explicitBaseSlug, post.id)
    }

    fun ensureSlugBeforePublish(post: Post) {
        if (!post.slug.isNullOrBlank()) return
        val autoBase = PostSlugPolicy.resolveBaseSlugForAutoGeneration(post.title, post.id)
        val resolved = resolveUniqueSlug(autoBase, post.id)
        postSlugHistoryRepository?.deleteHistoryForPostAndSlug(post.id, resolved)
        post.slug = resolved
    }

    fun resolveSlugForRestore(snapshot: AdmDeletedPostSnapshotDto): String? {
        if (snapshot.isTempDraft || postSlugHistoryRepository == null) return null
        val baseSlug =
            snapshot.slug?.trim()?.takeIf(String::isNotBlank)
                ?: PostSlugPolicy.resolveBaseSlugForAutoGeneration(snapshot.title, snapshot.id)
        val resolved = resolveUniqueSlug(baseSlug, snapshot.id)
        if (resolved != snapshot.slug) {
            postSlugHistoryRepository.deleteHistoryForPostAndSlug(snapshot.id, resolved)
        }
        return resolved
    }

    private fun resolveUniqueSlug(
        baseSlug: String,
        excludePostId: Long,
    ): String {
        postSlugHistoryRepository?.lockSlugResolution(baseSlug)
        val conflicts = postSlugHistoryRepository?.findConflictingSlugs(baseSlug, excludePostId).orEmpty()
        return PostSlugPolicy.resolveUniqueSlug(baseSlug, conflicts)
    }
}

internal object PostSlugConflictRetry {
    private const val DUPLICATE_KEY_SQLSTATE = "23505"

    // 임의·조정 가능 값: DB 유니크 제약 충돌 시 새 트랜잭션에서 슬러그를 재할당하는 최대 재시도 횟수다.
    private const val MAX_DB_RETRY_ATTEMPTS = 5
    private val SLUG_UNIQUE_CONSTRAINT_NAMES = setOf("ux_post_slug_active", "ux_post_slug_history_slug")

    fun <T> executeInTransactionWithRetry(
        transactionManager: PlatformTransactionManager?,
        logger: Logger,
        operationName: String,
        action: () -> T,
    ): T {
        if (transactionManager == null || TransactionSynchronizationManager.isActualTransactionActive()) {
            return action()
        }
        val template =
            TransactionTemplate(transactionManager).apply {
                propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRED
            }
        var attempt = 1
        while (true) {
            try {
                return template.execute { action() }
            } catch (exception: DataIntegrityViolationException) {
                if (!isSlugUniqueConstraintViolation(exception) || attempt >= MAX_DB_RETRY_ATTEMPTS) {
                    throw exception
                }
                logger.warn(
                    "post_slug_unique_constraint_retry operation={} attempt={}",
                    operationName,
                    attempt,
                    exception,
                )
                attempt += 1
            }
        }
    }

    fun isSlugUniqueConstraintViolation(exception: DataIntegrityViolationException): Boolean {
        var current: Throwable? = exception
        while (current != null) {
            if (current is SQLException && current.sqlState == DUPLICATE_KEY_SQLSTATE) {
                val constraint = extractServerConstraintName(current)?.lowercase()
                if (constraint in SLUG_UNIQUE_CONSTRAINT_NAMES) return true
                val sqlMessage = current.message
                if (sqlMessage != null && SLUG_UNIQUE_CONSTRAINT_NAMES.any { sqlMessage.contains(it, ignoreCase = true) }) {
                    return true
                }
            }
            current = current.cause
        }
        val fallbackMessage = exception.mostSpecificCause.message ?: exception.message ?: return false
        return SLUG_UNIQUE_CONSTRAINT_NAMES.any { fallbackMessage.contains(it, ignoreCase = true) }
    }

    private fun extractServerConstraintName(sqlException: SQLException): String? =
        runCatching {
            val serverErrorMessage =
                sqlException.javaClass.methods
                    .firstOrNull { method -> method.name == "getServerErrorMessage" }
                    ?.invoke(sqlException)
                    ?: return@runCatching null
            (
                serverErrorMessage.javaClass.methods
                    .firstOrNull { method -> method.name == "getConstraint" }
                    ?.invoke(serverErrorMessage) as? String
            )?.trim()
                ?.takeIf(String::isNotEmpty)
        }.getOrNull()
}
