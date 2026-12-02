package com.back.global.storage.config

/**
 * Cloudflare edge → Tunnel → Caddy → Spring 경로의 전송 본문 상한.
 * edge가 실효 상한이며, multipart 폼 오버헤드 여유를 빼 실효 payload 상한을 둔다.
 */
object CloudTransferLimits {
    // 근거·제약 고정 값: Cloudflare free plan HTTP 요청 본문 상한(100 MiB)이다.
    // edge 플랜 제한을 확인하지 않고 이 값을 늘리지 않는다.
    const val EDGE_MAX_REQUEST_BYTES: Long = 100L * 1024 * 1024

    // 임의·조정 가능 값: multipart boundary와 헤더 오버헤드 여유(5 MiB)로 실측 근거 없이 보수적으로 잡았다.
    const val MULTIPART_OVERHEAD_MARGIN_BYTES: Long = 5L * 1024 * 1024

    /** 직접 업로드·part size 실효 상한(edge − overhead ≈ 95 MiB). */
    const val EFFECTIVE_PAYLOAD_MAX_BYTES: Long =
        EDGE_MAX_REQUEST_BYTES - MULTIPART_OVERHEAD_MARGIN_BYTES

    fun validate(
        partSizeBytes: Long,
        directUploadLimits: List<Pair<String, Long>>,
    ) {
        require(partSizeBytes > 0) {
            "custom.storage.cloudVideoResumablePartSizeBytes($partSizeBytes) must be > 0"
        }
        require(partSizeBytes <= EFFECTIVE_PAYLOAD_MAX_BYTES) {
            "custom.storage.cloudVideoResumablePartSizeBytes($partSizeBytes) must be <= " +
                "edge payload limit($EFFECTIVE_PAYLOAD_MAX_BYTES) " +
                "(Cloudflare edge $EDGE_MAX_REQUEST_BYTES - overhead $MULTIPART_OVERHEAD_MARGIN_BYTES)"
        }
        directUploadLimits.forEach { (name, bytes) ->
            require(bytes > 0) {
                "custom.storage.$name($bytes) must be > 0"
            }
            require(bytes <= EFFECTIVE_PAYLOAD_MAX_BYTES) {
                "custom.storage.$name($bytes) must be <= " +
                    "edge payload limit($EFFECTIVE_PAYLOAD_MAX_BYTES) " +
                    "(Cloudflare edge $EDGE_MAX_REQUEST_BYTES - overhead $MULTIPART_OVERHEAD_MARGIN_BYTES)"
            }
        }
    }
}
