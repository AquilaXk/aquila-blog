package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto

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
    ): Boolean {
        val previousSlug = post.slug
        if (explicitBaseSlug != null) {
            if (explicitBaseSlug != previousSlug) {
                val resolved = resolveUniqueSlug(explicitBaseSlug, post.id)
                if (resolved != previousSlug) {
                    postSlugHistoryRepository?.deleteHistoryForPostAndSlug(post.id, resolved)
                    if (!previousSlug.isNullOrBlank() && !wasTempDraft) {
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
        val conflicts = postSlugHistoryRepository?.findConflictingSlugs(baseSlug, excludePostId).orEmpty()
        return PostSlugPolicy.resolveUniqueSlug(baseSlug, conflicts)
    }
}
