package com.back.global.storage.config

import org.springframework.boot.context.properties.ConfigurationProperties

// 근거·제약 고정 값: Cloudflare free plan HTTP 요청 본문 상한(100 MiB)에서 multipart 여유(5 MiB)를 뺀 실효 상한이다.
// edge 플랜 제한을 확인하지 않고 이 값을 늘리지 않는다.
const val STORAGE_EDGE_MAX_REQUEST_BYTES: Long = 100L * 1024 * 1024
const val STORAGE_MULTIPART_OVERHEAD_MARGIN_BYTES: Long = 5L * 1024 * 1024
const val DEFAULT_STORAGE_MAX_FILE_SIZE_BYTES: Long =
    STORAGE_EDGE_MAX_REQUEST_BYTES - STORAGE_MULTIPART_OVERHEAD_MARGIN_BYTES

@ConfigurationProperties("custom.storage")
data class StorageProperties(
    override var enabled: Boolean = false,
    override var endpoint: String = "http://localhost:9000",
    override var region: String = "us-east-1",
    override var bucket: String = "blog-images",
    override var accessKey: String = "",
    override var secretKey: String = "",
    override var credentialVersion: String = "",
    override var pathStyleAccess: Boolean = true,
    override var keyPrefix: String = "posts",
    override var maxFileSizeBytes: Long = DEFAULT_STORAGE_MAX_FILE_SIZE_BYTES,
) : StoragePropertiesPort
