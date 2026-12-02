package com.back.boundedContexts.post.model

enum class PostSummarySource {
    MANUAL,
    LEADING_BLOCK,
    EXTRACTED,
    MIGRATED,
    NONE,
}

val PostSummarySource.isAutoRefreshable: Boolean
    get() =
        when (this) {
            PostSummarySource.MANUAL -> false
            PostSummarySource.LEADING_BLOCK,
            PostSummarySource.EXTRACTED,
            PostSummarySource.MIGRATED,
            PostSummarySource.NONE,
            -> true
        }

enum class PostSummaryMode {
    AUTO,
    MANUAL,
}
