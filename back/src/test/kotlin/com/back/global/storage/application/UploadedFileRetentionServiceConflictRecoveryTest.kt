package com.back.global.storage.application

import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostImageStoragePort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.global.jpa.application.ProdSequenceGuardService
import com.back.global.storage.application.port.output.UploadedFileRepositoryPort
import com.back.global.storage.config.CloudStorageProperties
import com.back.global.storage.config.StoragePropertiesPort
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFilePurpose
import com.back.global.storage.domain.UploadedFileStatus
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertDoesNotThrow
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.`when`
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.data.domain.Pageable
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.TransactionStatus
import org.springframework.transaction.support.SimpleTransactionStatus
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

class UploadedFileRetentionServiceConflictRecoveryTest {
    private companion object {
        const val POSTS_PREFIX = "posts/"
        const val CUSTOM_POSTS_PREFIX = "custom-posts/"
        const val TEST_BUCKET = "test-bucket"
    }

    private val postRepository = mock(PostRepositoryPort::class.java)
    private val memberAttrRepository = mock(MemberAttrRepositoryPort::class.java)
    private val postImageStoragePort = mock(PostImageStoragePort::class.java)
    private val prodSequenceGuardService = mock(ProdSequenceGuardService::class.java)
    private val transactionManager = NoopTransactionManager()
    private val clock = Clock.fixed(Instant.parse("2026-06-19T00:00:00Z"), ZoneOffset.UTC)

    @Test
    fun `registerTempUpload은 sequence drift 충돌 시 같은 요청에서 보정 후 재시도한다`() {
        val conflict = DataIntegrityViolationException("duplicate key value violates unique constraint \"uploaded_file_pkey\"")
        val repository = SequenceDriftRecoveringRepository(conflict)
        `when`(prodSequenceGuardService.repairIfSequenceDrift(conflict)).thenReturn(true)

        val service = newService(repository)

        assertDoesNotThrow {
            service.registerTempUpload(
                objectKey = "posts/2026/03/recovered.png",
                contentType = "image/png",
                fileSize = 256,
                purpose = UploadedFilePurpose.POST_IMAGE,
            )
        }

        assertThat(repository.saveCallCount).isEqualTo(2)
        assertThat(repository.flushCallCount).isEqualTo(1)
        assertThat(repository.findByObjectKey("posts/2026/03/recovered.png")).isNotNull
        verify(prodSequenceGuardService).repairIfSequenceDrift(conflict)
    }

    @Test
    fun `registerTempUpload은 object key 충돌 시 기존 row를 재사용하고 sequence 보정은 호출하지 않는다`() {
        val repository = ExistingObjectKeyRecoveringRepository()
        val service = newService(repository)

        assertDoesNotThrow {
            service.registerTempUpload(
                objectKey = "posts/2026/03/existing.png",
                contentType = "image/webp",
                fileSize = 512,
                purpose = UploadedFilePurpose.POST_IMAGE,
            )
        }

        assertThat(repository.saveCallCount).isEqualTo(2)
        assertThat(repository.flushCallCount).isEqualTo(1)
        assertThat(repository.findByObjectKey("posts/2026/03/existing.png")?.status).isEqualTo(UploadedFileStatus.TEMP)
        verifyNoInteractions(prodSequenceGuardService)
    }

    @Test
    fun `registerTempUpload은 제약명 파싱 실패 시 uploaded_file 전용 sequence fallback으로 복구한다`() {
        val conflict = DataIntegrityViolationException("중복 키 값이 존재합니다.")
        val repository = SequenceDriftRecoveringRepository(conflict)
        `when`(prodSequenceGuardService.repairIfSequenceDrift(conflict)).thenReturn(false)
        `when`(prodSequenceGuardService.repairUploadedFileSequence()).thenReturn(true)

        val service = newService(repository)

        assertDoesNotThrow {
            service.registerTempUpload(
                objectKey = "posts/2026/03/fallback.png",
                contentType = "image/png",
                fileSize = 1024,
                purpose = UploadedFilePurpose.POST_IMAGE,
            )
        }

        assertThat(repository.saveCallCount).isEqualTo(2)
        assertThat(repository.findByObjectKey("posts/2026/03/fallback.png")).isNotNull
        verify(prodSequenceGuardService).repairIfSequenceDrift(conflict)
        verify(prodSequenceGuardService).repairUploadedFileSequence()
    }

    @Test
    fun `registerTempUploadWithCompensation은 POST_IMAGE 등록 실패 시 업로드 이미지를 삭제한다`() {
        val failure = IllegalStateException("temp row save failed")
        val service = newService(AlwaysFailingRepository(failure))

        assertThatThrownBy {
            service.registerTempUploadWithCompensation(
                objectKey = "posts/2026/03/orphan.png",
                contentType = "image/png",
                fileSize = 256,
                purpose = UploadedFilePurpose.POST_IMAGE,
            )
        }.isSameAs(failure)

        verify(postImageStoragePort).deletePostImage("posts/2026/03/orphan.png")
    }

    @Test
    fun `registerTempUploadWithCompensation은 등록 성공 시 보상 삭제를 호출하지 않는다`() {
        val repository = SuccessfulRepository()
        val service = newService(repository)

        assertDoesNotThrow {
            service.registerTempUploadWithCompensation(
                objectKey = "posts/2026/03/success.png",
                contentType = "image/png",
                fileSize = 128,
                purpose = UploadedFilePurpose.POST_IMAGE,
            )
        }

        assertThat(repository.findByObjectKey("posts/2026/03/success.png")).isNotNull
        verifyNoInteractions(postImageStoragePort)
    }

    @Test
    fun `registerTempUploadWithCompensation은 POST_FILE 등록 실패 시 업로드 파일을 삭제한다`() {
        val failure = IllegalStateException("temp row save failed")
        val service = newService(AlwaysFailingRepository(failure))

        assertThatThrownBy {
            service.registerTempUploadWithCompensation(
                objectKey = "posts/2026/03/orphan.pdf",
                contentType = "application/pdf",
                fileSize = 512,
                purpose = UploadedFilePurpose.POST_FILE,
            )
        }.isSameAs(failure)

        verify(postImageStoragePort).deletePostFile("posts/2026/03/orphan.pdf")
    }

    @Test
    fun `registerTempUploadWithCompensation은 보상 삭제 실패가 나도 등록 실패 원인을 유지한다`() {
        val failure = IllegalStateException("temp row save failed")
        doThrow(IllegalStateException("delete failed"))
            .`when`(postImageStoragePort)
            .deletePostImage("posts/2026/03/delete-fail.png")
        val service = newService(AlwaysFailingRepository(failure))

        assertThatThrownBy {
            service.registerTempUploadWithCompensation(
                objectKey = "posts/2026/03/delete-fail.png",
                contentType = "image/png",
                fileSize = 256,
                purpose = UploadedFilePurpose.PROFILE_IMAGE,
            )
        }.isSameAs(failure)

        verify(postImageStoragePort).deletePostImage("posts/2026/03/delete-fail.png")
    }

    @Test
    fun `cleanup diagnostics는 object storage listing 실패 시 degraded reconcile만 반환한다`() {
        val repository = SuccessfulRepository()
        repository.save(
            UploadedFile(
                id = 1,
                objectKey = "posts/2026/03/stale-pending-delete.png",
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 128,
                status = UploadedFileStatus.PENDING_DELETE,
                purgeAfter = Instant.parse("2026-05-19T00:00:00Z"),
            ),
        )
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .thenThrow(IllegalStateException("storage unavailable"))
        val service = newService(repository)

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.tempCount).isEqualTo(0)
        assertThat(diagnostics.eligibleForPurgeCount).isEqualTo(1)
        assertThat(diagnostics.reconcile.objectPrefix).isEqualTo(POSTS_PREFIX)
        assertThat(diagnostics.reconcile.inventoryAvailable).isFalse()
        assertThat(diagnostics.reconcile.repairMode).isEqualTo("dry-run-degraded")
        assertThat(diagnostics.reconcile.bucketOnlyObjectCount).isEqualTo(0)
        assertThat(diagnostics.reconcile.dbOnlyMissingObjectCount).isEqualTo(0)
        assertThat(diagnostics.reconcile.longLivedPendingDeleteCount).isEqualTo(1)
        assertThat(diagnostics.reconcile.sampleLongLivedPendingDeleteObjectKeys)
            .containsExactly("posts/2026/03/stale-pending-delete.png")
    }

    @Test
    fun `cleanup diagnostics는 reconcile prefix 기본값을 storage keyPrefix에서 파생한다`() {
        `when`(postImageStoragePort.listObjects(CUSTOM_POSTS_PREFIX, 1000))
            .thenReturn(PostImageStoragePort.StoredObjectListing(emptyList(), isTruncated = false))
        val service =
            newService(
                repository = SuccessfulRepository(),
                storageProperties = CloudStorageProperties(keyPrefix = "custom-posts"),
            )

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.reconcile.objectPrefix).isEqualTo(CUSTOM_POSTS_PREFIX)
        verify(postImageStoragePort).listObjects(CUSTOM_POSTS_PREFIX, 1000)
    }

    @Test
    fun `cleanup diagnostics는 빈 storage keyPrefix를 bucket root prefix로 보존한다`() {
        `when`(postImageStoragePort.listObjects("", 1000))
            .thenReturn(PostImageStoragePort.StoredObjectListing(emptyList(), isTruncated = false))
        val service =
            newService(
                repository = SuccessfulRepository(),
                storageProperties = CloudStorageProperties(keyPrefix = ""),
            )

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.reconcile.objectPrefix).isEqualTo("")
        verify(postImageStoragePort).listObjects("", 1000)
    }

    @Test
    fun `cleanup diagnostics는 DB reconcile row truncation을 표시한다`() {
        val repository = SuccessfulRepository()
        repeat(1001) { index ->
            repository.save(
                UploadedFile(
                    id = index.toLong() + 1,
                    objectKey = "posts/2026/03/db-row-$index.png",
                    bucket = TEST_BUCKET,
                    contentType = "image/png",
                    fileSize = 128,
                    status = UploadedFileStatus.ACTIVE,
                ),
            )
        }
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .thenReturn(PostImageStoragePort.StoredObjectListing(emptyList(), isTruncated = false))
        val service = newService(repository)

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.reconcile.dbRowsTruncated).isTrue()
        assertThat(diagnostics.reconcile.dbOnlyMissingObjectCount).isEqualTo(1000)
    }

    @Test
    fun `cleanup diagnostics는 inventory가 잘렸으면 DB only missing 계산을 보류한다`() {
        val repository = SuccessfulRepository()
        repository.save(
            UploadedFile(
                id = 1,
                objectKey = "posts/2026/03/db-present-but-inventory-truncated.png",
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 128,
                status = UploadedFileStatus.ACTIVE,
            ),
        )
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .thenReturn(
                PostImageStoragePort.StoredObjectListing(
                    objects = emptyList(),
                    isTruncated = true,
                ),
            )
        val service = newService(repository)

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.reconcile.inventoryTruncated).isTrue()
        assertThat(diagnostics.reconcile.dbOnlyMissingObjectCount).isZero()
        assertThat(diagnostics.reconcile.sampleDbOnlyObjectKeys).isEmpty()
    }

    @Test
    fun `cleanup diagnostics는 DELETED row가 있는 bucket object를 bucket only drift로 표시한다`() {
        val repository = SuccessfulRepository()
        repository.save(
            UploadedFile(
                id = 1,
                objectKey = "posts/2026/03/deleted-but-present.png",
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 128,
                status = UploadedFileStatus.DELETED,
            ),
        )
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .thenReturn(
                PostImageStoragePort.StoredObjectListing(
                    objects =
                        listOf(
                            PostImageStoragePort.StoredObjectSummary(
                                objectKey = "posts/2026/03/deleted-but-present.png",
                                size = 128,
                            ),
                        ),
                    isTruncated = false,
                ),
            )
        val service = newService(repository)

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.reconcile.bucketOnlyObjectCount).isEqualTo(1)
        assertThat(diagnostics.reconcile.sampleBucketOnlyObjectKeys)
            .containsExactly("posts/2026/03/deleted-but-present.png")
    }

    @Test
    fun `cleanup summary는 object storage inventory를 조회하지 않는다`() {
        val repository = SuccessfulRepository()
        repository.save(
            UploadedFile(
                id = 1,
                objectKey = "posts/2026/03/old-temp.png",
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 128,
                status = UploadedFileStatus.TEMP,
                purgeAfter = Instant.parse("2026-06-18T00:00:00Z"),
            ),
        )
        val service = newService(repository)

        val summary = service.diagnoseCleanupSummary()

        assertThat(summary.eligibleForPurgeCount).isEqualTo(1)
        assertThat(summary.blockedBySafetyThreshold).isFalse()
        assertThat(summary.oldestEligiblePurgeAfter).isEqualTo(Instant.parse("2026-06-18T00:00:00Z"))
        verifyNoInteractions(postImageStoragePort)
    }

    @Test
    fun `cleanup diagnostics는 상태별 단건 count 대신 countGroupedByStatus를 1회만 호출한다`() {
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .thenReturn(PostImageStoragePort.StoredObjectListing(objects = emptyList(), isTruncated = false))
        val repository =
            GroupedCountRecordingRepository(
                mapOf(
                    UploadedFileStatus.TEMP to 2L,
                    UploadedFileStatus.ACTIVE to 5L,
                    UploadedFileStatus.PENDING_DELETE to 1L,
                    UploadedFileStatus.DELETED to 9L,
                ),
            )
        val service = newService(repository)

        val fullDiagnostics = service.diagnoseCleanup()
        assertThat(fullDiagnostics.tempCount).isEqualTo(2L)
        assertThat(fullDiagnostics.activeCount).isEqualTo(5L)
        assertThat(fullDiagnostics.pendingDeleteCount).isEqualTo(1L)
        assertThat(fullDiagnostics.deletedCount).isEqualTo(9L)
        assertThat(repository.groupedCalls).isEqualTo(1)
        assertThat(repository.singleStatusCalls).isZero()

        repository.setNextGroupedCounts(emptyMap())
        val emptyDiagnostics = service.diagnoseCleanup()
        assertThat(emptyDiagnostics.tempCount).isZero()
        assertThat(emptyDiagnostics.activeCount).isZero()
        assertThat(emptyDiagnostics.pendingDeleteCount).isZero()
        assertThat(emptyDiagnostics.deletedCount).isZero()
        assertThat(repository.groupedCalls).isEqualTo(2)
        assertThat(repository.singleStatusCalls).isZero()
    }

    @Test
    fun `cleanup diagnostics는 DB 조회만 readOnly 트랜잭션으로 실행하고 object storage listing은 트랜잭션 밖에서 호출한다`() {
        val txManager = RecordingTransactionManager()
        val observedDbReadStates = mutableListOf<Pair<Int, Boolean>>()
        var observedListObjectsDepth: Int? = null
        val repository =
            TxObservingRepository(txManager, observedDbReadStates).apply {
                save(
                    UploadedFile(
                        id = 1L,
                        objectKey = "posts/2026/03/tx-check.png",
                        bucket = TEST_BUCKET,
                        contentType = "image/png",
                        fileSize = 128L,
                        status = UploadedFileStatus.PENDING_DELETE,
                        purgeAfter = Instant.parse("2026-05-19T00:00:00Z"),
                    ),
                )
            }
        `when`(postImageStoragePort.listObjects(POSTS_PREFIX, 1000)).thenAnswer {
            observedListObjectsDepth = txManager.activeDepth
            PostImageStoragePort.StoredObjectListing(
                objects = listOf(PostImageStoragePort.StoredObjectSummary("posts/2026/03/tx-check.png", 128L)),
                isTruncated = false,
            )
        }
        val service = newService(repository, txManager = txManager)

        val diagnostics = service.diagnoseCleanup()

        assertThat(diagnostics.pendingDeleteCount).isEqualTo(1L)
        assertThat(observedListObjectsDepth).isEqualTo(0)
        assertThat(observedDbReadStates).isNotEmpty
        assertThat(observedDbReadStates).allMatch { (depth, readOnly) -> depth > 0 && readOnly }
        assertThat(txManager.startedReadOnlyFlags).hasSizeGreaterThanOrEqualTo(2).containsOnly(true)
        assertThat(txManager.activeDepth).isZero()

        observedDbReadStates.clear()
        txManager.startedReadOnlyFlags.clear()
        val summary = service.diagnoseCleanupSummary()
        assertThat(summary.eligibleForPurgeCount).isEqualTo(1L)
        assertThat(observedDbReadStates).isNotEmpty
        assertThat(observedDbReadStates).allMatch { (depth, readOnly) -> depth > 0 && readOnly }
        assertThat(txManager.startedReadOnlyFlags).containsExactly(true)
        assertThat(txManager.activeDepth).isZero()
    }

    private class TxObservingRepository(
        private val txManager: RecordingTransactionManager,
        private val observedStates: MutableList<Pair<Int, Boolean>>,
    ) : EmptyUploadedFileRepository() {
        private val store = linkedMapOf<String, UploadedFile>()

        private fun record() {
            observedStates += txManager.activeDepth to txManager.currentReadOnly
        }

        override fun save(entity: UploadedFile): UploadedFile {
            store[entity.objectKey] = entity
            return entity
        }

        override fun findByObjectKeyIn(objectKeys: Collection<String>): List<UploadedFile> {
            record()
            return objectKeys.mapNotNull(store::get)
        }

        override fun countGroupedByStatus(): Map<UploadedFileStatus, Long> {
            record()
            return store.values
                .groupingBy { it.status }
                .eachCount()
                .mapValues { it.value.toLong() }
        }

        override fun countByStatusInAndPurgeAfterLessThanEqual(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
        ): Long {
            record()
            return store.values
                .count { it.status in statuses && it.purgeAfter?.let { pa -> !pa.isAfter(purgeAfter) } == true }
                .toLong()
        }

        override fun findByStatusInAndPurgeAfterLessThanEqualOrderByPurgeAfterAsc(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
            pageable: Pageable,
        ): List<UploadedFile> {
            record()
            return store.values
                .filter { it.status in statuses && it.purgeAfter?.let { pa -> !pa.isAfter(purgeAfter) } == true }
                .sortedBy { it.purgeAfter }
                .take(pageable.pageSize)
        }

        override fun findByStatusInAndObjectKeyStartingWithOrderByIdAsc(
            statuses: Collection<UploadedFileStatus>,
            objectKeyPrefix: String,
            pageable: Pageable,
        ): List<UploadedFile> {
            record()
            return store.values
                .filter { it.status in statuses && it.objectKey.startsWith(objectKeyPrefix) }
                .sortedBy { it.id }
                .take(pageable.pageSize)
        }
    }

    private class RecordingTransactionManager : PlatformTransactionManager {
        var activeDepth: Int = 0
            private set
        var currentReadOnly: Boolean = false
            private set
        val startedReadOnlyFlags = mutableListOf<Boolean>()

        override fun getTransaction(definition: TransactionDefinition?): TransactionStatus {
            val isReadOnly = definition?.isReadOnly == true
            activeDepth += 1
            currentReadOnly = isReadOnly
            startedReadOnlyFlags += isReadOnly
            return SimpleTransactionStatus()
        }

        override fun commit(status: TransactionStatus) {
            activeDepth = (activeDepth - 1).coerceAtLeast(0)
            if (activeDepth == 0) currentReadOnly = false
        }

        override fun rollback(status: TransactionStatus) {
            activeDepth = (activeDepth - 1).coerceAtLeast(0)
            if (activeDepth == 0) currentReadOnly = false
        }
    }

    private class GroupedCountRecordingRepository(
        private var nextGroupedCounts: Map<UploadedFileStatus, Long>,
    ) : EmptyUploadedFileRepository() {
        var groupedCalls: Int = 0
        var singleStatusCalls: Int = 0

        fun setNextGroupedCounts(next: Map<UploadedFileStatus, Long>) {
            nextGroupedCounts = next
        }

        override fun countGroupedByStatus(): Map<UploadedFileStatus, Long> {
            groupedCalls += 1
            return nextGroupedCounts
        }

        override fun countByStatus(status: UploadedFileStatus): Long {
            singleStatusCalls += 1
            return super.countByStatus(status)
        }
    }

    private fun newService(
        repository: UploadedFileRepositoryPort,
        storageProperties: StoragePropertiesPort = CloudStorageProperties(),
        retentionProperties: UploadedFileRetentionProperties = UploadedFileRetentionProperties(),
        txManager: PlatformTransactionManager = transactionManager,
    ): UploadedFileRetentionService =
        UploadedFileRetentionService(
            registrationService =
                UploadedFileRegistrationService(
                    uploadedFileRepository = repository,
                    postImageStoragePort = postImageStoragePort,
                    storageProperties = storageProperties,
                    retentionProperties = retentionProperties,
                    transactionManager = txManager,
                    clock = clock,
                    prodSequenceGuardService = prodSequenceGuardService,
                ),
            postAttachmentRetentionService =
                PostAttachmentRetentionService(
                    uploadedFileRepository = repository,
                    postRepository = postRepository,
                    storageProperties = storageProperties,
                    retentionProperties = retentionProperties,
                    clock = clock,
                ),
            profileImageRetentionService =
                ProfileImageRetentionService(
                    uploadedFileRepository = repository,
                    postImageStoragePort = postImageStoragePort,
                    storageProperties = storageProperties,
                    retentionProperties = retentionProperties,
                    transactionManager = txManager,
                    clock = clock,
                ),
            purgeService =
                UploadedFilePurgeService(
                    uploadedFileRepository = repository,
                    postImageStoragePort = postImageStoragePort,
                    storageProperties = storageProperties,
                    retentionProperties = retentionProperties,
                    referenceQueryService =
                        UploadedFileReferenceQueryService(
                            postRepository = postRepository,
                            memberAttrRepository = memberAttrRepository,
                        ),
                    transactionManager = txManager,
                    clock = clock,
                ),
        )

    private abstract class EmptyUploadedFileRepository : UploadedFileRepositoryPort {
        override fun save(entity: UploadedFile): UploadedFile = entity

        override fun saveAllUploadedFiles(entities: Collection<UploadedFile>): List<UploadedFile> = entities.map(::save)

        override fun flush() {}

        override fun findByObjectKey(objectKey: String): UploadedFile? = null

        override fun findByObjectKeyIn(objectKeys: Collection<String>): List<UploadedFile> = objectKeys.mapNotNull(::findByObjectKey)

        override fun countByStatus(status: UploadedFileStatus): Long = 0

        override fun countGroupedByStatus(): Map<UploadedFileStatus, Long> = UploadedFileStatus.entries.associateWith(::countByStatus)

        override fun findByPurposeAndOwnerTypeAndOwnerIdAndStatusNotOrderByCreatedAtDescIdDesc(
            purpose: com.back.global.storage.domain.UploadedFilePurpose,
            ownerType: com.back.global.storage.domain.UploadedFileOwnerType,
            ownerId: Long,
            status: UploadedFileStatus,
        ): List<UploadedFile> = emptyList()

        override fun findByIdAndPurposeAndOwnerTypeAndOwnerId(
            id: Long,
            purpose: com.back.global.storage.domain.UploadedFilePurpose,
            ownerType: com.back.global.storage.domain.UploadedFileOwnerType,
            ownerId: Long,
        ): UploadedFile? = null

        override fun countByStatusInAndPurgeAfterLessThanEqual(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
        ): Long = 0

        override fun findByStatusInAndPurgeAfterLessThanEqualOrderByPurgeAfterAsc(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
            pageable: org.springframework.data.domain.Pageable,
        ): List<UploadedFile> = emptyList()

        override fun findByStatusInAndObjectKeyStartingWithOrderByIdAsc(
            statuses: Collection<UploadedFileStatus>,
            objectKeyPrefix: String,
            pageable: org.springframework.data.domain.Pageable,
        ): List<UploadedFile> = emptyList()
    }

    private class SuccessfulRepository : EmptyUploadedFileRepository() {
        private val store = linkedMapOf<String, UploadedFile>()

        override fun save(entity: UploadedFile): UploadedFile {
            store[entity.objectKey] = entity
            return entity
        }

        override fun findByObjectKey(objectKey: String): UploadedFile? = store[objectKey]

        override fun findByObjectKeyIn(objectKeys: Collection<String>): List<UploadedFile> = objectKeys.mapNotNull(store::get)

        override fun countByStatus(status: UploadedFileStatus): Long = store.values.count { it.status == status }.toLong()

        override fun countByStatusInAndPurgeAfterLessThanEqual(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
        ): Long =
            store.values
                .count { uploadedFile ->
                    uploadedFile.status in statuses &&
                        uploadedFile.purgeAfter?.let { !it.isAfter(purgeAfter) } == true
                }.toLong()

        override fun findByStatusInAndPurgeAfterLessThanEqualOrderByPurgeAfterAsc(
            statuses: Collection<UploadedFileStatus>,
            purgeAfter: Instant,
            pageable: org.springframework.data.domain.Pageable,
        ): List<UploadedFile> =
            store.values
                .filter { uploadedFile ->
                    uploadedFile.status in statuses &&
                        uploadedFile.purgeAfter?.let { !it.isAfter(purgeAfter) } == true
                }.sortedWith(compareBy<UploadedFile> { it.purgeAfter }.thenBy { it.id })
                .drop(pageable.offset.toInt())
                .take(pageable.pageSize)

        override fun findByStatusInAndObjectKeyStartingWithOrderByIdAsc(
            statuses: Collection<UploadedFileStatus>,
            objectKeyPrefix: String,
            pageable: org.springframework.data.domain.Pageable,
        ): List<UploadedFile> =
            store.values
                .filter { it.status in statuses && it.objectKey.startsWith(objectKeyPrefix) }
                .sortedBy { it.id }
                .drop(pageable.offset.toInt())
                .take(pageable.pageSize)
    }

    private class AlwaysFailingRepository(
        private val failure: RuntimeException,
    ) : EmptyUploadedFileRepository() {
        override fun save(entity: UploadedFile): UploadedFile = throw failure
    }

    private class SequenceDriftRecoveringRepository(
        private val firstConflict: DataIntegrityViolationException,
    ) : EmptyUploadedFileRepository() {
        private val store = linkedMapOf<String, UploadedFile>()
        var saveCallCount: Int = 0
            private set
        var flushCallCount: Int = 0
            private set

        override fun save(entity: UploadedFile): UploadedFile {
            saveCallCount += 1
            if (saveCallCount == 1) {
                throw firstConflict
            }
            store[entity.objectKey] = entity
            return entity
        }

        override fun flush() {
            flushCallCount += 1
        }

        override fun findByObjectKey(objectKey: String): UploadedFile? = store[objectKey]
    }

    private class ExistingObjectKeyRecoveringRepository : EmptyUploadedFileRepository() {
        private var conflictReturned = false
        private val existing =
            UploadedFile(
                id = 101,
                objectKey = "posts/2026/03/existing.png",
                bucket = "post-img",
                contentType = "application/octet-stream",
                fileSize = 0,
            )
        private val store = linkedMapOf(existing.objectKey to existing)
        var saveCallCount: Int = 0
            private set
        var flushCallCount: Int = 0
            private set

        override fun save(entity: UploadedFile): UploadedFile {
            saveCallCount += 1
            if (!conflictReturned) {
                conflictReturned = true
                throw DataIntegrityViolationException("duplicate key value violates unique constraint \"uk_uploaded_file_object_key\"")
            }

            store[entity.objectKey] = entity
            return entity
        }

        override fun flush() {
            flushCallCount += 1
        }

        override fun findByObjectKey(objectKey: String): UploadedFile? = store[objectKey]
    }

    @Test
    fun `registerTempUpload은 width와 height와 thumbHash를 저장하고 무효 값(0 이하·공백)을 null로 정규화하며 충돌 복구 시 최신 메타데이터로 갱신한다`() {
        val repository = ExistingObjectKeyRecoveringRepository()
        val service = newService(repository)

        service.registerTempUpload(
            objectKey = "posts/2026/03/existing.png",
            contentType = "image/webp",
            fileSize = 512L,
            purpose = UploadedFilePurpose.POST_IMAGE,
            width = 1024,
            height = 768,
            thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJ8",
        )
        val recovered = repository.findByObjectKey("posts/2026/03/existing.png")!!
        assertThat(recovered.width).isEqualTo(1024)
        assertThat(recovered.height).isEqualTo(768)
        assertThat(recovered.thumbHash).isEqualTo("1QcSHQRnh493V4dIh4eXh1h4kJ8")

        service.registerTempUpload(
            objectKey = "posts/2026/03/existing.png",
            contentType = "image/avif",
            fileSize = 256L,
            purpose = UploadedFilePurpose.POST_IMAGE,
            width = 0,
            height = -10,
            thumbHash = "   ",
        )
        val normalized = repository.findByObjectKey("posts/2026/03/existing.png")!!
        assertThat(normalized.width).isNull()
        assertThat(normalized.height).isNull()
        assertThat(normalized.thumbHash).isNull()
    }

    private class NoopTransactionManager : PlatformTransactionManager {
        override fun getTransaction(definition: TransactionDefinition?): TransactionStatus = SimpleTransactionStatus()

        override fun commit(status: TransactionStatus) {}

        override fun rollback(status: TransactionStatus) {}
    }
}
