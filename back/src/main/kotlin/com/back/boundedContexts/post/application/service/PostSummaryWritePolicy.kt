package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.boundedContexts.post.model.isAutoRefreshable
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode

/**
 * 게시글 작성·수정·리비전 복원 시 요약 모드 검증과 정본 요약 생성 정책.
 */
internal class PostSummaryWritePolicy {
    fun validateCreateIntent(
        summary: String?,
        mode: PostSummaryMode,
    ) {
        when (mode) {
            PostSummaryMode.AUTO -> requireAutomaticSummary(summary)
            PostSummaryMode.MANUAL -> requireNonBlankManualSummary(summary)
        }
    }

    fun resolveForCreate(
        title: String,
        content: String,
        submittedSummary: String?,
        requestedMode: PostSummaryMode,
    ): PostSummaryResolver.ResolvedPostSummary =
        when (requestedMode) {
            PostSummaryMode.AUTO -> PostSummaryResolver.resolveAutomatic(title, content)
            PostSummaryMode.MANUAL -> PostSummaryResolver.resolveManual(content, requireNonBlankManualSummary(submittedSummary))
        }

    fun resolveForModify(
        title: String,
        content: String,
        previousTitle: String,
        previousContent: String,
        previousSummaryText: String?,
        previousSummarySource: PostSummarySource,
        submittedSummary: String?,
        requestedMode: PostSummaryMode?,
    ): PostSummaryResolver.ResolvedPostSummary? =
        when (requestedMode) {
            PostSummaryMode.AUTO -> {
                requireAutomaticSummary(submittedSummary)
                PostSummaryResolver.resolveAutomatic(title, content)
            }
            PostSummaryMode.MANUAL -> PostSummaryResolver.resolveManual(content, requireNonBlankManualSummary(submittedSummary))
            null -> {
                if (submittedSummary != null) {
                    throw AppException(ErrorCode.BAD_REQUEST, "summaryMode를 명시해야 합니다.")
                }
                if (
                    content != previousContent &&
                    previousSummarySource.isAutoRefreshable &&
                    (
                        previousSummaryText == null ||
                            previousSummaryText == PostSummaryResolver.resolveAutomatic(previousTitle, previousContent).text
                    )
                ) {
                    PostSummaryResolver.resolveAutomatic(title, content)
                } else {
                    null
                }
            }
        }

    fun applyResolvedSummary(
        post: Post,
        resolved: PostSummaryResolver.ResolvedPostSummary,
    ) {
        post.updateCanonicalSummary(
            text = resolved.text,
            source = resolved.source,
            contentHash = resolved.contentHash,
            algorithmVersion = resolved.algorithmVersion,
            generatedAt = resolved.generatedAt,
        )
    }

    fun applyRestoredRevisionSummary(
        post: Post,
        title: String,
        content: String,
        restoredSummary: String?,
    ) {
        val auto = PostSummaryResolver.resolveAutomatic(title, content)
        if (restoredSummary.isNullOrBlank()) {
            post.updateCanonicalSummary(
                text = "",
                source = PostSummarySource.NONE,
                contentHash = auto.contentHash,
                algorithmVersion = PostSummaryResolver.ALGORITHM_VERSION,
                generatedAt = null,
            )
            return
        }
        if (auto.text == restoredSummary) {
            applyResolvedSummary(post, auto)
        } else {
            applyResolvedSummary(post, PostSummaryResolver.resolveManual(content, restoredSummary))
        }
    }

    private fun requireAutomaticSummary(summary: String?) {
        if (summary != null) {
            throw AppException(ErrorCode.BAD_REQUEST, "AUTO 요약에는 summary를 지정할 수 없습니다.")
        }
    }

    private fun requireNonBlankManualSummary(summary: String?): String =
        summary?.takeIf { it.isNotBlank() }
            ?: throw AppException(ErrorCode.BAD_REQUEST, "MANUAL 요약은 비워둘 수 없습니다.")
}
