package com.back.boundedContexts.post.dto

import com.fasterxml.jackson.annotation.JsonIgnoreProperties

@JsonIgnoreProperties(ignoreUnknown = true)
data class PostImageMetadataDto(
    val width: Int,
    val height: Int,
    val thumbHash: String?,
)
