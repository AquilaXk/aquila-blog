package com.back.global.storage.adapter.persistence

import com.back.global.storage.application.port.output.UploadedFileRepositoryPort
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFileOwnerType
import com.back.global.storage.domain.UploadedFilePurpose
import com.back.global.storage.domain.UploadedFileStatus
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.JpaRepository
import java.time.Instant

interface UploadedFileRepository :
    JpaRepository<UploadedFile, Long>,
    UploadedFileRepositoryCustom,
    UploadedFileRepositoryPort {
    override fun findByObjectKey(objectKey: String): UploadedFile?

    override fun findByObjectKeyIn(objectKeys: Collection<String>): List<UploadedFile>

    override fun findByPurposeAndOwnerTypeAndOwnerIdAndStatusNotOrderByCreatedAtDescIdDesc(
        purpose: UploadedFilePurpose,
        ownerType: UploadedFileOwnerType,
        ownerId: Long,
        status: UploadedFileStatus,
    ): List<UploadedFile>

    override fun findByIdAndPurposeAndOwnerTypeAndOwnerId(
        id: Long,
        purpose: UploadedFilePurpose,
        ownerType: UploadedFileOwnerType,
        ownerId: Long,
    ): UploadedFile?

    override fun countByStatus(status: UploadedFileStatus): Long

    override fun countByStatusInAndPurgeAfterLessThanEqual(
        statuses: Collection<UploadedFileStatus>,
        purgeAfter: Instant,
    ): Long

    fun findByStatusAndPurgeAfterLessThanEqualOrderByPurgeAfterAsc(
        status: UploadedFileStatus,
        purgeAfter: Instant,
        pageable: Pageable,
    ): List<UploadedFile>

    override fun findByStatusInAndPurgeAfterLessThanEqualOrderByPurgeAfterAsc(
        statuses: Collection<UploadedFileStatus>,
        purgeAfter: Instant,
        pageable: Pageable,
    ): List<UploadedFile>

    override fun findByStatusInAndObjectKeyStartingWithOrderByIdAsc(
        statuses: Collection<UploadedFileStatus>,
        objectKeyPrefix: String,
        pageable: Pageable,
    ): List<UploadedFile>
}
