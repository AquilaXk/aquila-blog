package com.back.global.storage.application

import com.back.boundedContexts.post.application.port.output.PostImageStoragePort
import com.back.global.jpa.application.ProdSequenceGuardService
import com.back.global.storage.application.port.output.UploadedFileRepositoryPort
import com.back.global.storage.config.StoragePropertiesPort
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFilePurpose
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import java.time.Clock
import java.time.Instant

@Service
class UploadedFileRegistrationService(
    private val uploadedFileRepository: UploadedFileRepositoryPort,
    private val postImageStoragePort: PostImageStoragePort,
    private val storageProperties: StoragePropertiesPort,
    private val retentionProperties: UploadedFileRetentionProperties,
    private val transactionManager: PlatformTransactionManager,
    private val clock: Clock,
    @param:Autowired(required = false)
    private val prodSequenceGuardService: ProdSequenceGuardService? = null,
) {
    private val logger = LoggerFactory.getLogger(UploadedFileRegistrationService::class.java)
    private val registerRetryLimit = 2
    private val requiresNewTransactionTemplate =
        TransactionTemplate(transactionManager).apply {
            propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRES_NEW
        }

    fun registerTempUpload(
        objectKey: String,
        contentType: String,
        fileSize: Long,
        purpose: UploadedFilePurpose,
        width: Int?,
        height: Int?,
        thumbHash: String?,
    ) {
        val normalizedContentType = contentType.ifBlank { "application/octet-stream" }
        val safeFileSize = fileSize.coerceAtLeast(0)
        val safeWidth = width?.takeIf { it > 0 }
        val safeHeight = height?.takeIf { it > 0 }
        val normalizedThumbHash = thumbHash?.takeIf { it.isNotBlank() }
        val purgeAfter = now().plusSeconds(retentionProperties.tempUploadSeconds)

        var attempt = 1
        while (true) {
            try {
                saveTempUploadInRequiresNewTransaction(
                    objectKey = objectKey,
                    normalizedContentType = normalizedContentType,
                    safeFileSize = safeFileSize,
                    purpose = purpose,
                    purgeAfter = purgeAfter,
                    width = safeWidth,
                    height = safeHeight,
                    thumbHash = normalizedThumbHash,
                )
                return
            } catch (exception: DataIntegrityViolationException) {
                if (
                    recoverTempUploadFromExistingObjectKey(
                        objectKey = objectKey,
                        normalizedContentType = normalizedContentType,
                        safeFileSize = safeFileSize,
                        purpose = purpose,
                        purgeAfter = purgeAfter,
                        width = safeWidth,
                        height = safeHeight,
                        thumbHash = normalizedThumbHash,
                    )
                ) {
                    return
                }

                val repaired = repairSequenceDriftInRequiresNewTransaction(exception)
                logger.warn(
                    "uploaded_file_register_conflict objectKey={} attempt={} repaired={}",
                    objectKey,
                    attempt,
                    repaired,
                )
                if (!repaired || attempt >= registerRetryLimit) throw exception
                attempt += 1
            }
        }
    }

    fun registerTempUploadWithCompensation(
        objectKey: String,
        contentType: String,
        fileSize: Long,
        purpose: UploadedFilePurpose,
        width: Int?,
        height: Int?,
        thumbHash: String?,
    ) {
        try {
            registerTempUpload(
                objectKey = objectKey,
                contentType = contentType,
                fileSize = fileSize,
                purpose = purpose,
                width = width,
                height = height,
                thumbHash = thumbHash,
            )
        } catch (exception: RuntimeException) {
            deleteUploadedObjectAfterRegisterFailure(objectKey, purpose, exception)
            throw exception
        }
    }

    private fun deleteUploadedObjectAfterRegisterFailure(
        objectKey: String,
        purpose: UploadedFilePurpose,
        registerFailure: RuntimeException,
    ) {
        runCatching {
            when (purpose) {
                UploadedFilePurpose.POST_FILE -> postImageStoragePort.deletePostFile(objectKey)
                UploadedFilePurpose.POST_IMAGE,
                UploadedFilePurpose.PROFILE_IMAGE,
                -> postImageStoragePort.deletePostImage(objectKey)
            }
        }.onFailure { deleteFailure ->
            logger.error(
                "uploaded_file_register_compensation_delete_failed objectKey={} purpose={} registerFailure={}",
                objectKey,
                purpose,
                registerFailure::class.simpleName,
                deleteFailure,
            )
        }
    }

    private fun saveTempUploadInRequiresNewTransaction(
        objectKey: String,
        normalizedContentType: String,
        safeFileSize: Long,
        purpose: UploadedFilePurpose,
        purgeAfter: Instant,
        width: Int?,
        height: Int?,
        thumbHash: String?,
    ) {
        requiresNewTransactionTemplate.executeWithoutResult {
            val uploadedFile =
                findOrCreate(objectKey).apply {
                    bucket = storageProperties.bucket
                    contentType = normalizedContentType
                    fileSize = safeFileSize
                    this.width = width
                    this.height = height
                    this.thumbHash = thumbHash
                    markTemporary(purpose, purgeAfter)
                }
            uploadedFileRepository.save(uploadedFile)
            uploadedFileRepository.flush()
        }
    }

    private fun recoverTempUploadFromExistingObjectKey(
        objectKey: String,
        normalizedContentType: String,
        safeFileSize: Long,
        purpose: UploadedFilePurpose,
        purgeAfter: Instant,
        width: Int?,
        height: Int?,
        thumbHash: String?,
    ): Boolean =
        requiresNewTransactionTemplate.execute {
            val existing = uploadedFileRepository.findByObjectKey(objectKey) ?: return@execute false
            existing.bucket = storageProperties.bucket
            existing.contentType = normalizedContentType
            existing.fileSize = safeFileSize
            existing.width = width
            existing.height = height
            existing.thumbHash = thumbHash
            existing.markTemporary(purpose, purgeAfter)
            uploadedFileRepository.save(existing)
            uploadedFileRepository.flush()
            true
        }

    private fun repairSequenceDriftInRequiresNewTransaction(exception: DataIntegrityViolationException): Boolean =
        requiresNewTransactionTemplate.execute {
            val repairedByConstraint = prodSequenceGuardService?.repairIfSequenceDrift(exception) == true
            if (repairedByConstraint) {
                return@execute true
            }

            prodSequenceGuardService?.repairUploadedFileSequence() == true
        }

    private fun findOrCreate(objectKey: String): UploadedFile =
        uploadedFileRepository.findByObjectKey(objectKey)
            ?: UploadedFile(
                objectKey = objectKey,
                bucket = storageProperties.bucket,
                contentType = "application/octet-stream",
                fileSize = 0,
            )

    private fun now(): Instant = Instant.now(clock)
}
