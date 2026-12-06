package com.back.boundedContexts.cloud.application.service

import com.back.boundedContexts.cloud.application.port.output.CloudFileRepositoryPort
import com.back.boundedContexts.cloud.application.port.output.CloudVideoUploadPartRepositoryPort
import com.back.boundedContexts.cloud.application.port.output.CloudVideoUploadSessionRepositoryPort
import com.back.boundedContexts.cloud.model.CloudFile
import com.back.boundedContexts.cloud.model.CloudFileMediaKind
import com.back.boundedContexts.cloud.model.CloudVideoUploadPart
import com.back.boundedContexts.cloud.model.CloudVideoUploadSession
import com.back.boundedContexts.cloud.model.CloudVideoUploadSessionStatus
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.storage.application.CloudMultipartCommitDetector
import com.back.global.storage.application.port.output.CloudStoragePort
import com.back.global.storage.config.CloudStorageProperties
import com.back.global.storage.metrics.CloudMediaMetrics
import io.micrometer.core.instrument.MeterRegistry
import org.slf4j.LoggerFactory
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.stereotype.Service
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.time.Clock

private const val PART_CONTENT_CONFLICT_MESSAGE = "이미 다른 내용의 업로드 조각이 저장되어 있습니다."

/**
 * 참조 구현: strapi/strapi (MIT) & payloadcms/payload (MIT) — Low-level 64KB I/O buffer optimization
 */
@Service
class CloudVideoUploadSessionService(
    private val sessionRepository: CloudVideoUploadSessionRepositoryPort,
    private val partRepository: CloudVideoUploadPartRepositoryPort,
    private val cloudFileRepository: CloudFileRepositoryPort,
    private val cloudStoragePort: CloudStoragePort,
    private val cloudStorageProperties: CloudStorageProperties = CloudStorageProperties(),
    private val clock: Clock = Clock.systemUTC(),
    private val meterRegistry: MeterRegistry? = null,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val partSupport = CloudVideoUploadPartSupport(cloudStorageProperties)

    init {
        cloudStorageProperties.validateResumableLifetimeAgainstMinioStaleExpiry()
    }

    fun createSession(
        ownerMemberId: Long,
        originalFilename: String?,
        contentType: String?,
        byteSize: Long,
        folderPath: String?,
    ): CloudVideoUploadSessionDto {
        val safeFilename = normalizeFilename(originalFilename, "cloud-video")
        val normalizedFolderPath = normalizeFolderPath(folderPath)
        val normalizedContentType = normalizeVideoContentType(contentType, safeFilename)
        partSupport.validateTotalSize(byteSize)
        val partSizeBytes = partSupport.resolvePartSizeBytes()
        val totalParts = partSupport.resolveTotalParts(byteSize, partSizeBytes)
        val objectKey =
            buildObjectKey(
                ownerMemberId = ownerMemberId,
                folderPath = normalizedFolderPath,
                originalFilename = safeFilename,
                keyPrefix = cloudStorageProperties.cloudKeyPrefix,
                now = clock.instant(),
            )
        val expiresAt = clock.instant().plusSeconds(cloudStorageProperties.cloudVideoResumableExpiresSeconds.coerceAtLeast(60))
        val session =
            sessionRepository.save(
                CloudVideoUploadSession(
                    ownerMemberId = ownerMemberId,
                    objectKey = objectKey,
                    uploadId = null,
                    originalFilename = safeFilename,
                    contentType = normalizedContentType,
                    byteSize = byteSize,
                    folderPath = normalizedFolderPath,
                    partSizeBytes = partSizeBytes,
                    totalParts = totalParts,
                    expiresAt = expiresAt,
                    status = CloudVideoUploadSessionStatus.INITIATING,
                ),
            )
        val upload =
            try {
                cloudStoragePort.initiateMultipartUpload(
                    CloudStoragePort.MultipartUploadInitRequest(
                        objectKey = objectKey,
                        contentType = normalizedContentType,
                        originalFilename = safeFilename,
                    ),
                )
            } catch (ex: RuntimeException) {
                markFailed(session.id, CloudVideoUploadSessionStatus.INITIATING, "multipart initiate failed: ${ex.message}")
                throw ex
            }

        val now = clock.instant()
        val initiated =
            sessionRepository.attachUploadIdAndTransition(
                id = session.id,
                expectedStatus = CloudVideoUploadSessionStatus.INITIATING,
                uploadId = upload.uploadId,
                nextStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
                now = now,
            ) == 1
        if (!initiated) {
            markFailed(session.id, CloudVideoUploadSessionStatus.INITIATING, "multipart initiate metadata attach failed")
            abortQuietly(upload.objectKey, upload.uploadId)
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "대용량 업로드 상태가 변경되었습니다.")
        }
        session.markInitiated(upload.uploadId, now)
        CloudMediaMetrics.recordSessionTransition(
            meterRegistry,
            from = CloudVideoUploadSessionStatus.INITIATING.name,
            to = CloudVideoUploadSessionStatus.IN_PROGRESS.name,
        )
        log.info(
            "cloud_video_session_create_completed sessionId={} actorId={}",
            session.id,
            ownerMemberId,
        )

        return session.toDto(emptyList())
    }

    fun getSession(
        ownerMemberId: Long,
        sessionId: Long,
    ): CloudVideoUploadSessionDto {
        val session = findOwnedSession(ownerMemberId, sessionId)
        if (expireSessionIfNeeded(session)) {
            throw AppException(ErrorCode.GONE, "대용량 업로드 기한이 만료되었습니다.")
        }
        val parts = partRepository.findBySessionId(session.id)
        return session.toDto(parts)
    }

    fun purgeExpiredSessions(batchSize: Int): Int {
        val sessions = sessionRepository.findExpiredInProgress(clock.instant(), batchSize.coerceAtLeast(1))
        var purgedCount = 0
        sessions.forEach { session ->
            runCatching {
                if (expireSession(session)) {
                    purgedCount++
                }
            }.onFailure {
                log.warn(
                    "Expired cloud video multipart upload cleanup failed (sessionId={}, objectKey={})",
                    session.id,
                    session.objectKey,
                    it,
                )
            }
        }
        return purgedCount
    }

    fun purgeStaleIntermediateSessions(batchSize: Int): Int {
        val now = clock.instant()
        val sessions =
            sessionRepository.findStaleIntermediate(
                initiatingCutoff =
                    now.minusSeconds(
                        cloudStorageProperties.cloudVideoResumableStaleInitiatingGraceSeconds.coerceAtLeast(1),
                    ),
                completingOrAbortingCutoff =
                    now.minusSeconds(
                        cloudStorageProperties.cloudVideoResumableStaleCompletingGraceSeconds.coerceAtLeast(1),
                    ),
                uploadingPartCutoff =
                    now.minusSeconds(
                        cloudStorageProperties.cloudVideoResumableStaleUploadingPartGraceSeconds.coerceAtLeast(1),
                    ),
                limit = batchSize.coerceAtLeast(1),
            )
        var recoveredCount = 0
        sessions.forEach { session ->
            runCatching {
                if (recoverStaleIntermediateSession(session)) {
                    recoveredCount++
                }
            }.onFailure {
                log.warn(
                    "Stale cloud video multipart upload recovery failed (sessionId={}, objectKey={}, status={})",
                    session.id,
                    session.objectKey,
                    session.status,
                    it,
                )
            }
        }
        return recoveredCount
    }

    fun countStaleIntermediateSessions(): Long {
        val now = clock.instant()
        return sessionRepository.countStaleIntermediate(
            initiatingCutoff =
                now.minusSeconds(
                    cloudStorageProperties.cloudVideoResumableStaleInitiatingGraceSeconds.coerceAtLeast(1),
                ),
            completingOrAbortingCutoff =
                now.minusSeconds(
                    cloudStorageProperties.cloudVideoResumableStaleCompletingGraceSeconds.coerceAtLeast(1),
                ),
            uploadingPartCutoff =
                now.minusSeconds(
                    cloudStorageProperties.cloudVideoResumableStaleUploadingPartGraceSeconds.coerceAtLeast(1),
                ),
        )
    }

    fun uploadPart(
        ownerMemberId: Long,
        sessionId: Long,
        partNumber: Int,
        inputStream: InputStream,
        contentLength: Long,
    ): CloudVideoUploadPartResultDto {
        val startedAt = System.nanoTime()
        return try {
            inputStream.use { source ->
                val session = findMutableSession(ownerMemberId, sessionId)
                partSupport.validatePartNumber(session, partNumber)
                partSupport.validatePartSize(session, partNumber, contentLength)
                val bufferedPart = partSupport.copyPartToTempFile(source, contentLength)
                val tempFile = bufferedPart.path
                try {
                    partSupport.validateFirstPartSignature(session, partNumber, tempFile)
                    resolveIdempotentPart(session, partNumber, contentLength, bufferedPart, startedAt)?.let { return it }
                    return uploadNewPart(session, partNumber, contentLength, bufferedPart, tempFile, startedAt)
                } finally {
                    deleteTempFileQuietly(tempFile)
                }
            }
        } catch (ex: Throwable) {
            CloudMediaMetrics.recordPartUpload(
                meterRegistry,
                result = "failure",
                durationNanos = System.nanoTime() - startedAt,
                bytes = contentLength,
            )
            throw ex
        }
    }

    private fun resolveIdempotentPart(
        session: CloudVideoUploadSession,
        partNumber: Int,
        contentLength: Long,
        bufferedPart: CloudVideoUploadPartSupport.BufferedUploadPart,
        startedAt: Long,
    ): CloudVideoUploadPartResultDto? {
        val existing = partRepository.findBySessionIdAndPartNumber(session.id, partNumber) ?: return null
        if (existing.byteSize != contentLength) {
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "이미 다른 크기의 업로드 조각이 저장되어 있습니다.")
        }
        val existingSha = existing.partSha256
        if (existingSha.isBlank()) {
            // Legacy blank part_sha256 cannot prove S3 bytes match — replace via re-upload.
            partRepository.delete(existing)
            return null
        }
        if (!existingSha.equals(bufferedPart.sha256Hex, ignoreCase = true)) {
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, PART_CONTENT_CONFLICT_MESSAGE)
        }
        extendSessionExpiry(session)
        CloudMediaMetrics.recordPartUpload(
            meterRegistry,
            result = "idempotent",
            durationNanos = System.nanoTime() - startedAt,
            bytes = contentLength,
        )
        return CloudVideoUploadPartResultDto(
            session = session.toDto(partRepository.findBySessionId(session.id)),
            part = existing.toDto(),
        )
    }

    private fun uploadNewPart(
        session: CloudVideoUploadSession,
        partNumber: Int,
        contentLength: Long,
        bufferedPart: CloudVideoUploadPartSupport.BufferedUploadPart,
        tempFile: Path,
        startedAt: Long,
    ): CloudVideoUploadPartResultDto {
        claimStatus(
            session,
            expectedStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
            nextStatus = CloudVideoUploadSessionStatus.UPLOADING_PART,
            conflictMessage = "다른 업로드 작업이 진행 중입니다.",
        )
        val uploadResult =
            try {
                Files.newInputStream(tempFile).use { partStream ->
                    cloudStoragePort.uploadMultipartPart(
                        CloudStoragePort.MultipartUploadPartRequest(
                            objectKey = session.objectKey,
                            uploadId = requireUploadId(session),
                            partNumber = partNumber,
                            inputStream = partStream,
                            contentLength = contentLength,
                        ),
                    )
                }
            } catch (ex: Throwable) {
                releasePartUploadClaim(session.id)
                throw ex
            }
        val savedPart =
            try {
                partRepository.save(
                    CloudVideoUploadPart(
                        sessionId = session.id,
                        partNumber = partNumber,
                        eTag = uploadResult.eTag,
                        byteSize = contentLength,
                        partSha256 = bufferedPart.sha256Hex,
                    ),
                )
            } catch (ex: RuntimeException) {
                markFailed(
                    session.id,
                    CloudVideoUploadSessionStatus.UPLOADING_PART,
                    "multipart part metadata save failed: ${ex.message}",
                )
                throw ex
            }
        val unlocked =
            transitionStatus(
                session.id,
                expectedStatus = CloudVideoUploadSessionStatus.UPLOADING_PART,
                nextStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
            )
        if (!unlocked) {
            when (sessionRepository.findByIdAndOwner(session.id, session.ownerMemberId)?.status) {
                CloudVideoUploadSessionStatus.ABORTING,
                CloudVideoUploadSessionStatus.CANCELLED,
                -> runCatching { partRepository.delete(savedPart) }
                CloudVideoUploadSessionStatus.INITIATING,
                CloudVideoUploadSessionStatus.IN_PROGRESS,
                CloudVideoUploadSessionStatus.UPLOADING_PART,
                CloudVideoUploadSessionStatus.COMPLETING,
                CloudVideoUploadSessionStatus.COMPLETED,
                CloudVideoUploadSessionStatus.EXPIRED,
                CloudVideoUploadSessionStatus.FAILED,
                null,
                -> Unit
            }
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "대용량 업로드 상태가 변경되었습니다.")
        }
        session.transitionTo(CloudVideoUploadSessionStatus.IN_PROGRESS, clock.instant())
        extendSessionExpiry(session)
        CloudMediaMetrics.recordPartUpload(
            meterRegistry,
            result = "success",
            durationNanos = System.nanoTime() - startedAt,
            bytes = contentLength,
        )
        return CloudVideoUploadPartResultDto(
            session = session.toDto(partRepository.findBySessionId(session.id)),
            part = savedPart.toDto(),
        )
    }

    fun complete(
        ownerMemberId: Long,
        sessionId: Long,
    ): CloudFileDto {
        val session = findOwnedSession(ownerMemberId, sessionId)
        return when (session.status) {
            CloudVideoUploadSessionStatus.COMPLETED -> completedFileDto(session)
            CloudVideoUploadSessionStatus.IN_PROGRESS -> {
                if (expireSessionIfNeeded(session)) {
                    throw AppException(ErrorCode.GONE, "대용량 업로드 기한이 만료되었습니다.")
                }
                val parts = requireCompleteParts(session)
                claimStatus(
                    session,
                    expectedStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
                    nextStatus = CloudVideoUploadSessionStatus.COMPLETING,
                    conflictMessage = "다른 업로드 작업이 진행 중입니다.",
                )
                ensureStorageCommitted(session, parts)
                finishCommittedSession(session).toDto(clock)
            }
            CloudVideoUploadSessionStatus.COMPLETING -> {
                val parts = requireCompleteParts(session)
                ensureStorageCommitted(session, parts)
                finishCommittedSession(session).toDto(clock)
            }
            CloudVideoUploadSessionStatus.INITIATING,
            CloudVideoUploadSessionStatus.UPLOADING_PART,
            CloudVideoUploadSessionStatus.ABORTING,
            CloudVideoUploadSessionStatus.CANCELLED,
            CloudVideoUploadSessionStatus.EXPIRED,
            CloudVideoUploadSessionStatus.FAILED,
            -> throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "이미 종료된 대용량 업로드입니다.")
        }
    }

    fun cancel(
        ownerMemberId: Long,
        sessionId: Long,
    ) {
        val session = findOwnedSession(ownerMemberId, sessionId)
        val expectedCancelStatus =
            when (session.status) {
                CloudVideoUploadSessionStatus.COMPLETED,
                CloudVideoUploadSessionStatus.CANCELLED,
                CloudVideoUploadSessionStatus.EXPIRED,
                CloudVideoUploadSessionStatus.FAILED,
                -> return
                CloudVideoUploadSessionStatus.IN_PROGRESS,
                CloudVideoUploadSessionStatus.UPLOADING_PART,
                -> session.status
                CloudVideoUploadSessionStatus.INITIATING,
                CloudVideoUploadSessionStatus.COMPLETING,
                CloudVideoUploadSessionStatus.ABORTING,
                -> throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "다른 업로드 작업이 진행 중입니다.")
            }

        claimStatus(
            session,
            expectedStatus = expectedCancelStatus,
            nextStatus = CloudVideoUploadSessionStatus.ABORTING,
            conflictMessage = "다른 업로드 작업이 진행 중입니다.",
        )
        abortOrFail(session, finalStatusOnFailure = CloudVideoUploadSessionStatus.ABORTING)
        partRepository.deleteBySessionId(session.id)
        session.cancel(clock.instant())
        sessionRepository.save(session)
        CloudMediaMetrics.recordSessionTransition(
            meterRegistry,
            from = CloudVideoUploadSessionStatus.ABORTING.name,
            to = CloudVideoUploadSessionStatus.CANCELLED.name,
        )
    }

    private fun findOwnedSession(
        ownerMemberId: Long,
        sessionId: Long,
    ): CloudVideoUploadSession =
        sessionRepository.findByIdAndOwner(sessionId, ownerMemberId)
            ?: throw AppException(ErrorCode.NOT_FOUND, "진행 중인 대용량 업로드를 찾을 수 없습니다.")

    private fun findMutableSession(
        ownerMemberId: Long,
        sessionId: Long,
    ): CloudVideoUploadSession {
        val session = findOwnedSession(ownerMemberId, sessionId)
        when (session.status) {
            CloudVideoUploadSessionStatus.IN_PROGRESS -> Unit
            CloudVideoUploadSessionStatus.INITIATING,
            CloudVideoUploadSessionStatus.UPLOADING_PART,
            CloudVideoUploadSessionStatus.COMPLETING,
            CloudVideoUploadSessionStatus.COMPLETED,
            CloudVideoUploadSessionStatus.ABORTING,
            CloudVideoUploadSessionStatus.CANCELLED,
            CloudVideoUploadSessionStatus.EXPIRED,
            CloudVideoUploadSessionStatus.FAILED,
            -> throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "이미 종료된 대용량 업로드입니다.")
        }
        if (expireSessionIfNeeded(session)) {
            throw AppException(ErrorCode.GONE, "대용량 업로드 기한이 만료되었습니다.")
        }

        return session
    }

    private fun expireSessionIfNeeded(session: CloudVideoUploadSession): Boolean {
        when (session.status) {
            CloudVideoUploadSessionStatus.IN_PROGRESS -> Unit
            CloudVideoUploadSessionStatus.INITIATING,
            CloudVideoUploadSessionStatus.UPLOADING_PART,
            CloudVideoUploadSessionStatus.COMPLETING,
            CloudVideoUploadSessionStatus.COMPLETED,
            CloudVideoUploadSessionStatus.ABORTING,
            CloudVideoUploadSessionStatus.CANCELLED,
            CloudVideoUploadSessionStatus.EXPIRED,
            CloudVideoUploadSessionStatus.FAILED,
            -> return false
        }
        if (session.expiresAt > clock.instant()) return false
        return expireSession(session)
    }

    private fun expireSession(session: CloudVideoUploadSession): Boolean {
        val claimed =
            transitionStatus(
                session.id,
                expectedStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
                nextStatus = CloudVideoUploadSessionStatus.ABORTING,
            )
        if (!claimed) return false
        session.transitionTo(CloudVideoUploadSessionStatus.ABORTING, clock.instant())
        abortOrFail(session, finalStatusOnFailure = CloudVideoUploadSessionStatus.ABORTING)
        partRepository.deleteBySessionId(session.id)
        session.expire(clock.instant())
        sessionRepository.save(session)
        CloudMediaMetrics.recordSessionTransition(
            meterRegistry,
            from = CloudVideoUploadSessionStatus.ABORTING.name,
            to = CloudVideoUploadSessionStatus.EXPIRED.name,
        )
        log.info(
            "cloud_video_session_expire_completed sessionId={} actorId={}",
            session.id,
            session.ownerMemberId,
        )
        return true
    }

    private fun recoverStaleIntermediateSession(session: CloudVideoUploadSession): Boolean =
        when (session.status) {
            CloudVideoUploadSessionStatus.INITIATING -> {
                if (session.uploadId == null) {
                    markFailed(
                        session.id,
                        CloudVideoUploadSessionStatus.INITIATING,
                        "stale INITIATING session recovered without uploadId",
                    ) == 1
                } else {
                    abortStaleIntermediateSession(session, CloudVideoUploadSessionStatus.INITIATING)
                }
            }
            CloudVideoUploadSessionStatus.UPLOADING_PART ->
                abortStaleIntermediateSession(session, CloudVideoUploadSessionStatus.UPLOADING_PART)
            CloudVideoUploadSessionStatus.ABORTING ->
                abortStaleIntermediateSession(session, CloudVideoUploadSessionStatus.ABORTING)
            CloudVideoUploadSessionStatus.COMPLETING -> recoverStaleCompletingSession(session)
            CloudVideoUploadSessionStatus.IN_PROGRESS,
            CloudVideoUploadSessionStatus.COMPLETED,
            CloudVideoUploadSessionStatus.CANCELLED,
            CloudVideoUploadSessionStatus.EXPIRED,
            CloudVideoUploadSessionStatus.FAILED,
            -> false
        }

    private fun recoverStaleCompletingSession(session: CloudVideoUploadSession): Boolean {
        val head = cloudStoragePort.head(session.objectKey)
        // Transient HeadObject miss: leave COMPLETING for client/stale retry (do not abort/delete).
        if (head == null) {
            return false
        }
        if (CloudMultipartCommitDetector.isCommitted(head, session.byteSize)) {
            when (session.status) {
                CloudVideoUploadSessionStatus.COMPLETING -> Unit
                CloudVideoUploadSessionStatus.INITIATING,
                CloudVideoUploadSessionStatus.IN_PROGRESS,
                CloudVideoUploadSessionStatus.UPLOADING_PART,
                CloudVideoUploadSessionStatus.COMPLETED,
                CloudVideoUploadSessionStatus.ABORTING,
                CloudVideoUploadSessionStatus.CANCELLED,
                CloudVideoUploadSessionStatus.EXPIRED,
                CloudVideoUploadSessionStatus.FAILED,
                -> return false
            }
            finishCommittedSession(session)
            return true
        }
        return abortStaleIntermediateSession(session, CloudVideoUploadSessionStatus.COMPLETING)
    }

    private fun requireCompleteParts(session: CloudVideoUploadSession): List<CloudVideoUploadPart> {
        val parts = partRepository.findBySessionId(session.id).sortedBy { it.partNumber }
        if (parts.size != session.totalParts || parts.map { it.partNumber } != (1..session.totalParts).toList()) {
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "아직 업로드되지 않은 동영상 조각이 있습니다.")
        }
        return parts
    }

    private fun ensureStorageCommitted(
        session: CloudVideoUploadSession,
        parts: List<CloudVideoUploadPart>,
    ) {
        val existingHead = cloudStoragePort.head(session.objectKey)
        if (CloudMultipartCommitDetector.isCommitted(existingHead, session.byteSize)) {
            return
        }
        try {
            cloudStoragePort.completeMultipartUpload(
                CloudStoragePort.MultipartUploadCompleteRequest(
                    objectKey = session.objectKey,
                    uploadId = requireUploadId(session),
                    parts =
                        parts.map {
                            CloudStoragePort.CompletedMultipartUploadPart(
                                partNumber = it.partNumber,
                                eTag = it.eTag,
                            )
                        },
                ),
            )
        } catch (ex: RuntimeException) {
            val committedHead = cloudStoragePort.head(session.objectKey)
            if (CloudMultipartCommitDetector.isCommitted(committedHead, session.byteSize)) {
                return
            }
            markFailed(session.id, CloudVideoUploadSessionStatus.COMPLETING, "multipart complete failed: ${ex.message}")
            throw ex
        }
    }

    private fun finishCommittedSession(session: CloudVideoUploadSession): CloudFile {
        val parts = partRepository.findBySessionId(session.id).sortedBy { it.partNumber }
        val checksumSha256 = verifyCommittedObjectIntegrity(session, parts)
        val file = resolveOrCreateCommittedFile(session, checksumSha256)
        // Boolean.and is non-short-circuiting so both sides stay coverage-visible.
        val isCompletedStatus =
            when (session.status) {
                CloudVideoUploadSessionStatus.COMPLETED -> true
                CloudVideoUploadSessionStatus.INITIATING,
                CloudVideoUploadSessionStatus.IN_PROGRESS,
                CloudVideoUploadSessionStatus.UPLOADING_PART,
                CloudVideoUploadSessionStatus.COMPLETING,
                CloudVideoUploadSessionStatus.ABORTING,
                CloudVideoUploadSessionStatus.CANCELLED,
                CloudVideoUploadSessionStatus.EXPIRED,
                CloudVideoUploadSessionStatus.FAILED,
                -> false
            }
        val alreadyCompletedWithSameFile = isCompletedStatus and (session.completedFileId == file.id)
        if (!alreadyCompletedWithSameFile) {
            val fromStatus = session.status
            session.complete(file.id, clock.instant())
            sessionRepository.save(session)
            CloudMediaMetrics.recordSessionTransition(
                meterRegistry,
                from = fromStatus.name,
                to = CloudVideoUploadSessionStatus.COMPLETED.name,
            )
            log.info(
                "cloud_video_session_complete_completed sessionId={} fileId={} actorId={}",
                session.id,
                file.id,
                session.ownerMemberId,
            )
        }
        return file
    }

    private fun resolveOrCreateCommittedFile(
        session: CloudVideoUploadSession,
        checksumSha256: String?,
    ): CloudFile {
        cloudFileRepository.findActiveByObjectKey(session.objectKey)?.let { return it }
        cloudFileRepository.findByObjectKey(session.objectKey)?.let { softDeleted ->
            return reactivateSoftDeletedFile(softDeleted, session, checksumSha256)
        }
        return runCatching {
            cloudFileRepository.save(
                CloudFile.create(
                    ownerMemberId = session.ownerMemberId,
                    objectKey = session.objectKey,
                    originalFilename = session.originalFilename,
                    contentType = session.contentType,
                    byteSize = session.byteSize,
                    mediaKind = CloudFileMediaKind.VIDEO,
                    folderPath = session.folderPath,
                    checksumSha256 = checksumSha256,
                ),
            )
        }.getOrElse { exception ->
            if (exception !is DataIntegrityViolationException) {
                throw exception
            }
            cloudFileRepository.findActiveByObjectKey(session.objectKey)?.let { return it }
            val softDeleted =
                cloudFileRepository.findByObjectKey(session.objectKey)
                    ?: throw exception
            return reactivateSoftDeletedFile(softDeleted, session, checksumSha256)
        }
    }

    private fun reactivateSoftDeletedFile(
        softDeleted: CloudFile,
        session: CloudVideoUploadSession,
        checksumSha256: String?,
    ): CloudFile {
        softDeleted.restoreForCommittedUpload(
            originalFilename = session.originalFilename,
            contentType = session.contentType,
            byteSize = session.byteSize,
            mediaKind = CloudFileMediaKind.VIDEO,
            folderPath = session.folderPath,
            checksumSha256 = checksumSha256,
        )
        return cloudFileRepository.save(softDeleted)
    }

    private fun verifyCommittedObjectIntegrity(
        session: CloudVideoUploadSession,
        parts: List<CloudVideoUploadPart>,
    ): String? =
        partSupport.verifyCommittedObjectIntegrity(
            session = session,
            parts = parts,
            cloudStoragePort = cloudStoragePort,
            log = log,
            onIntegrityMismatch = { reason -> failIntegrityAndCleanup(session, reason) },
        )

    private fun failIntegrityAndCleanup(
        session: CloudVideoUploadSession,
        reason: String,
    ) {
        runCatching { cloudStoragePort.delete(session.objectKey) }
            .onFailure {
                log.warn(
                    "Cloud video multipart integrity cleanup delete failed (sessionId={}, objectKey={})",
                    session.id,
                    session.objectKey,
                    it,
                )
            }
        partRepository.deleteBySessionId(session.id)
        markFailed(session.id, CloudVideoUploadSessionStatus.COMPLETING, reason)
    }

    private fun extendSessionExpiry(session: CloudVideoUploadSession) {
        val now = clock.instant()
        val slidingSeconds = cloudStorageProperties.cloudVideoResumableExpiresSeconds.coerceAtLeast(60)
        val absoluteMaxSeconds =
            cloudStorageProperties.cloudVideoResumableAbsoluteMaxSeconds.coerceAtLeast(slidingSeconds)
        val absoluteDeadline = session.createdAt.plusSeconds(absoluteMaxSeconds)
        val candidate = now.plusSeconds(slidingSeconds)
        val newExpiresAt = if (candidate.isAfter(absoluteDeadline)) absoluteDeadline else candidate
        if (!newExpiresAt.isAfter(session.expiresAt)) {
            return
        }
        val extended =
            sessionRepository.extendExpiresAt(
                id = session.id,
                newExpiresAt = newExpiresAt,
                now = now,
            ) == 1
        if (extended) {
            session.expiresAt = newExpiresAt
        }
    }

    private fun completedFileDto(session: CloudVideoUploadSession): CloudFileDto {
        val fileId = session.completedFileId
        val active =
            fileId?.let { cloudFileRepository.findActiveByIdAndOwner(it, session.ownerMemberId) }
                ?: cloudFileRepository.findActiveByObjectKey(session.objectKey)
        if (active != null) {
            return active.toDto(clock)
        }
        val softDeleted =
            cloudFileRepository.findByObjectKey(session.objectKey)?.takeIf { file ->
                file.ownerMemberId == session.ownerMemberId &&
                    (fileId == null || file.id == fileId)
            } ?: throw AppException(ErrorCode.INTERNAL_ERROR, "완료된 업로드 파일을 찾을 수 없습니다.")
        return reactivateSoftDeletedFile(
            softDeleted,
            session,
            checksumSha256 = softDeleted.checksumSha256,
        ).toDto(clock)
    }

    private fun abortStaleIntermediateSession(
        session: CloudVideoUploadSession,
        expectedStatus: CloudVideoUploadSessionStatus,
    ): Boolean {
        val claimed =
            transitionStatus(
                session.id,
                expectedStatus = expectedStatus,
                nextStatus = CloudVideoUploadSessionStatus.ABORTING,
            )
        if (!claimed) return false
        session.transitionTo(CloudVideoUploadSessionStatus.ABORTING, clock.instant())
        abortOrFail(session, finalStatusOnFailure = CloudVideoUploadSessionStatus.ABORTING)
        partRepository.deleteBySessionId(session.id)
        session.fail("stale intermediate multipart session recovered", clock.instant())
        sessionRepository.save(session)
        CloudMediaMetrics.recordSessionTransition(
            meterRegistry,
            from = CloudVideoUploadSessionStatus.ABORTING.name,
            to = CloudVideoUploadSessionStatus.FAILED.name,
        )
        return true
    }

    private fun claimStatus(
        session: CloudVideoUploadSession,
        expectedStatus: CloudVideoUploadSessionStatus,
        nextStatus: CloudVideoUploadSessionStatus,
        conflictMessage: String,
    ) {
        val claimed =
            transitionStatus(
                session.id,
                expectedStatus = expectedStatus,
                nextStatus = nextStatus,
            )
        if (!claimed) {
            throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, conflictMessage)
        }
        session.transitionTo(nextStatus, clock.instant())
    }

    private fun transitionStatus(
        sessionId: Long,
        expectedStatus: CloudVideoUploadSessionStatus,
        nextStatus: CloudVideoUploadSessionStatus,
    ): Boolean {
        val changed =
            sessionRepository.transitionStatus(
                id = sessionId,
                expectedStatus = expectedStatus,
                nextStatus = nextStatus,
                now = clock.instant(),
            ) == 1
        if (changed) {
            CloudMediaMetrics.recordSessionTransition(
                meterRegistry,
                from = expectedStatus.name,
                to = nextStatus.name,
            )
        }
        return changed
    }

    private fun markFailed(
        sessionId: Long,
        expectedStatus: CloudVideoUploadSessionStatus,
        reason: String,
    ): Int {
        val changed =
            sessionRepository.markFailed(
                id = sessionId,
                expectedStatus = expectedStatus,
                reason = reason.take(500),
                now = clock.instant(),
            )
        if (changed == 1) {
            CloudMediaMetrics.recordSessionTransition(
                meterRegistry,
                from = expectedStatus.name,
                to = CloudVideoUploadSessionStatus.FAILED.name,
            )
        }
        return changed
    }

    private fun releasePartUploadClaim(sessionId: Long) {
        transitionStatus(
            sessionId,
            expectedStatus = CloudVideoUploadSessionStatus.UPLOADING_PART,
            nextStatus = CloudVideoUploadSessionStatus.IN_PROGRESS,
        )
    }

    private fun abortOrFail(
        session: CloudVideoUploadSession,
        finalStatusOnFailure: CloudVideoUploadSessionStatus,
    ) {
        try {
            cloudStoragePort.abortMultipartUpload(
                CloudStoragePort.MultipartUploadAbortRequest(
                    objectKey = session.objectKey,
                    uploadId = requireUploadId(session),
                ),
            )
        } catch (ex: RuntimeException) {
            markFailed(session.id, finalStatusOnFailure, "multipart abort failed: ${ex.message}")
            throw ex
        }
    }

    private fun abortQuietly(
        objectKey: String,
        uploadId: String,
    ) {
        try {
            cloudStoragePort.abortMultipartUpload(
                CloudStoragePort.MultipartUploadAbortRequest(
                    objectKey = objectKey,
                    uploadId = uploadId,
                ),
            )
        } catch (ex: RuntimeException) {
            log.warn("Cloud video multipart upload abort compensation failed (objectKey={})", objectKey, ex)
        }
    }

    private fun requireUploadId(session: CloudVideoUploadSession): String =
        session.uploadId ?: throw AppException(ErrorCode.CLOUD_UPLOAD_CONFLICT, "대용량 업로드 준비가 완료되지 않았습니다.")
}
