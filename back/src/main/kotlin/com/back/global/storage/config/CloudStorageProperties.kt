package com.back.global.storage.config

import org.springframework.boot.context.properties.ConfigurationProperties

// 근거·제약 고정 값: 직접 업로드 기본 상한은 Cloudflare edge 실효 payload 상한(≈95 MiB)에 묶인다.
const val DEFAULT_CLOUD_DOCUMENT_MAX_SIZE_BYTES: Long = CloudTransferLimits.EFFECTIVE_PAYLOAD_MAX_BYTES

// 임의·조정 가능 값: 사진·대용량 동영상 업로드 상한, 파트 크기, 슬라이딩 만료 창(24h)은
// 벤치마크 근거 없이 운영 디스크·네트워크 여유로 고른 기본값이다(파트 크기는 edge 실효 상한 이하 유지).
const val DEFAULT_CLOUD_PHOTO_MAX_SIZE_BYTES: Long = 50L * 1024 * 1024
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_MAX_SIZE_BYTES: Long = 5L * 1024 * 1024 * 1024
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_PART_SIZE_BYTES: Long = 64L * 1024 * 1024
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_EXPIRES_SECONDS: Long = 24L * 60 * 60

// 근거·제약 고정 값: MinIO 운영 `MINIO_API_STALE_UPLOADS_EXPIRY`(8d)보다 최소 margin(1d) 짧게 유지해야 하는 절대 상한(7d)이다.
// MinIO stale multipart 만료 설정과 함께 검토하지 않고 이 값들을 바꾸지 않는다.
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_ABSOLUTE_MAX_SECONDS: Long = 7L * 24 * 60 * 60
const val MINIO_STALE_UPLOADS_EXPIRY_SECONDS: Long = 8L * 24 * 60 * 60
const val CLOUD_VIDEO_RESUMABLE_ABSOLUTE_MAX_MINIO_MARGIN_SECONDS: Long = 24L * 60 * 60

// 임의·조정 가능 값: 중단된 업로드 세션 회수 유예와 스토리지 대조(reconcile) 안전 임계값이다.
// 벤치마크 근거가 없으므로 업로드 지연·오브젝트 규모에 따라 조정할 수 있다.
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_INITIATING_GRACE_SECONDS: Long = 15L * 60
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_COMPLETING_GRACE_SECONDS: Long = 30L * 60
const val DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_UPLOADING_PART_GRACE_SECONDS: Long = 30L * 60
const val DEFAULT_CLOUD_RECONCILE_OBJECT_GRACE_SECONDS: Long = 24L * 60 * 60
const val DEFAULT_CLOUD_RECONCILE_INVENTORY_LIMIT: Int = 1_000
const val DEFAULT_CLOUD_RECONCILE_SAFETY_THRESHOLD: Int = 25

@ConfigurationProperties("custom.storage")
data class CloudStorageProperties(
    override var enabled: Boolean = false,
    override var endpoint: String = "http://localhost:9000",
    override var region: String = "us-east-1",
    override var bucket: String = "blog-images",
    var cloudBucket: String = "",
    override var accessKey: String = "",
    override var secretKey: String = "",
    override var credentialVersion: String = "",
    override var pathStyleAccess: Boolean = true,
    override var keyPrefix: String = "posts",
    var cloudKeyPrefix: String = "cloud",
    override var maxFileSizeBytes: Long = DEFAULT_CLOUD_DOCUMENT_MAX_SIZE_BYTES,
    var cloudDocumentMaxFileSizeBytes: Long = maxFileSizeBytes,
    var cloudPhotoMaxFileSizeBytes: Long = DEFAULT_CLOUD_PHOTO_MAX_SIZE_BYTES,
    var cloudArchiveMaxFileSizeBytes: Long = maxFileSizeBytes,
    var cloudVideoMaxFileSizeBytes: Long = maxFileSizeBytes,
    var cloudVideoResumableMaxFileSizeBytes: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_MAX_SIZE_BYTES,
    var cloudVideoResumablePartSizeBytes: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_PART_SIZE_BYTES,
    /** Part 성공 시 sliding 연장 창(기본 24h). */
    var cloudVideoResumableExpiresSeconds: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_EXPIRES_SECONDS,
    /**
     * 세션 절대 최대 수명(기본 7d).
     * 반드시 MinIO `MINIO_API_STALE_UPLOADS_EXPIRY`(8d) − margin(1d) 이하여야 한다.
     */
    var cloudVideoResumableAbsoluteMaxSeconds: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_ABSOLUTE_MAX_SECONDS,
    var cloudVideoResumableStaleInitiatingGraceSeconds: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_INITIATING_GRACE_SECONDS,
    var cloudVideoResumableStaleCompletingGraceSeconds: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_COMPLETING_GRACE_SECONDS,
    /**
     * UPLOADING_PART `modifiedAt` stale cutoff (default = 1800s / 30m).
     */
    var cloudVideoResumableStaleUploadingPartGraceSeconds: Long = DEFAULT_CLOUD_VIDEO_RESUMABLE_STALE_UPLOADING_PART_GRACE_SECONDS,
    var cloudReconcileInventoryLimit: Int = DEFAULT_CLOUD_RECONCILE_INVENTORY_LIMIT,
    var cloudReconcileObjectGraceSeconds: Long = DEFAULT_CLOUD_RECONCILE_OBJECT_GRACE_SECONDS,
    var cloudReconcileSafetyThreshold: Int = DEFAULT_CLOUD_RECONCILE_SAFETY_THRESHOLD,
    var cloudReconcileRepairEnabled: Boolean = false,
    var cloudReconcileMetricsRefreshEnabled: Boolean = true,
) : StoragePropertiesPort {
    val resolvedCloudBucket: String
        get() = if (cloudBucket.isNotEmpty()) cloudBucket else bucket

    fun validateResumableLifetimeAgainstMinioStaleExpiry() {
        val sliding = cloudVideoResumableExpiresSeconds.coerceAtLeast(60)
        val absoluteMax = cloudVideoResumableAbsoluteMaxSeconds.coerceAtLeast(sliding)
        val maxAllowed = MINIO_STALE_UPLOADS_EXPIRY_SECONDS - CLOUD_VIDEO_RESUMABLE_ABSOLUTE_MAX_MINIO_MARGIN_SECONDS
        require(absoluteMax <= maxAllowed) {
            "custom.storage.cloudVideoResumableAbsoluteMaxSeconds($absoluteMax) must be <= " +
                "MinIO stale_uploads_expiry($MINIO_STALE_UPLOADS_EXPIRY_SECONDS) - " +
                "margin($CLOUD_VIDEO_RESUMABLE_ABSOLUTE_MAX_MINIO_MARGIN_SECONDS)"
        }
        require(absoluteMax >= sliding) {
            "custom.storage.cloudVideoResumableAbsoluteMaxSeconds($absoluteMax) must be >= " +
                "cloudVideoResumableExpiresSeconds($sliding)"
        }
    }

    /**
     * 단일 요청 경로(직접 업로드·resumable part)가 Cloudflare edge 실효 상한을 넘지 않는지 검증한다.
     * resumable 전체 파일 상한(5GB)은 part 단위 전송이므로 여기서 검사하지 않는다.
     */
    fun validateAgainstEdgeTransferLimits() {
        CloudTransferLimits.validate(
            partSizeBytes = cloudVideoResumablePartSizeBytes,
            directUploadLimits =
                listOf(
                    "maxFileSizeBytes" to maxFileSizeBytes,
                    "cloudDocumentMaxFileSizeBytes" to cloudDocumentMaxFileSizeBytes,
                    "cloudPhotoMaxFileSizeBytes" to cloudPhotoMaxFileSizeBytes,
                    "cloudArchiveMaxFileSizeBytes" to cloudArchiveMaxFileSizeBytes,
                    "cloudVideoMaxFileSizeBytes" to cloudVideoMaxFileSizeBytes,
                ),
        )
    }
}
