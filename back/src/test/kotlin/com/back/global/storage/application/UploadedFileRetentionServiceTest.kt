package com.back.global.storage.application

import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_DRAFT
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_PUBLISHED
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostImageStoragePort
import com.back.global.app.AppConfig
import com.back.global.storage.adapter.persistence.UploadedFileRepository
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFileOwnerType
import com.back.global.storage.domain.UploadedFilePurpose
import com.back.global.storage.domain.UploadedFileRetentionReason
import com.back.global.storage.domain.UploadedFileStatus
import com.back.support.BaseUploadedFileRetentionServiceIntegrationTest
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertDoesNotThrow
import org.mockito.ArgumentMatchers.anyString
import org.mockito.BDDMockito.given
import org.mockito.BDDMockito.then
import org.mockito.BDDMockito.willThrow
import org.mockito.Mockito.never
import org.mockito.Mockito.times
import org.springframework.beans.factory.annotation.Autowired
import java.time.Clock
import java.time.Instant

@org.junit.jupiter.api.DisplayName("UploadedFileRetentionService 테스트")
class UploadedFileRetentionServiceTest : BaseUploadedFileRetentionServiceIntegrationTest() {
    @Autowired
    private lateinit var uploadedFileRetentionService: UploadedFileRetentionService

    @Autowired
    private lateinit var uploadedFileRepository: UploadedFileRepository

    @Autowired
    private lateinit var clock: Clock

    @Autowired
    private lateinit var retentionProperties: UploadedFileRetentionProperties

    @Autowired
    private lateinit var uploadedFileReferenceQueryService: UploadedFileReferenceQueryService

    @Autowired
    private lateinit var uploadedFilePurgeService: UploadedFilePurgeService

    @Test
    fun `업로드 직후 파일은 1일 보존 임시 파일로 등록된다`() {
        val objectKey = "posts/2026/03/temp-upload.png"

        uploadedFileRetentionService.registerTempUpload(
            objectKey = objectKey,
            contentType = "image/png",
            fileSize = 2048,
            purpose = UploadedFilePurpose.POST_IMAGE,
        )

        val uploadedFile = uploadedFileRepository.findByObjectKey(objectKey)!!

        assertThat(uploadedFile.status).isEqualTo(UploadedFileStatus.TEMP)
        assertThat(uploadedFile.retentionReason).isEqualTo(UploadedFileRetentionReason.TEMP_UPLOAD)
        assertThat(uploadedFile.purpose).isEqualTo(UploadedFilePurpose.POST_IMAGE)
        assertThat(uploadedFile.fileSize).isEqualTo(2048)
        assertThat(uploadedFile.purgeAfter)
            .isEqualTo(Instant.now(clock).plusSeconds(retentionProperties.tempUploadSeconds))
    }

    @Test
    fun `업로드 파일 시퀀스는 이미지 업로드 경로에서 1씩 증가한다`() {
        uploadedFileRetentionService.registerTempUpload(
            objectKey = "posts/2026/03/seq-first.png",
            contentType = "image/png",
            fileSize = 128,
            purpose = UploadedFilePurpose.POST_IMAGE,
        )
        uploadedFileRetentionService.registerTempUpload(
            objectKey = "posts/2026/03/seq-second.png",
            contentType = "image/png",
            fileSize = 256,
            purpose = UploadedFilePurpose.POST_IMAGE,
        )

        val first = uploadedFileRepository.findByObjectKey("posts/2026/03/seq-first.png")!!
        val second = uploadedFileRepository.findByObjectKey("posts/2026/03/seq-second.png")!!

        assertThat(second.id).isEqualTo(first.id + 1)
    }

    @Test
    fun `프로필 이미지를 교체하면 새 이미지는 활성화되고 이전 이미지는 3일 후 삭제 예약된다`() {
        val oldKey = "posts/2026/03/profile-old.png"
        val newKey = "posts/2026/03/profile-new.png"
        val oldUrl = UploadedFileUrlCodec.buildImageUrl(oldKey)
        val newUrl = UploadedFileUrlCodec.buildImageUrl(newKey)

        uploadedFileRetentionService.registerTempUpload(oldKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.registerTempUpload(newKey, "image/png", 200, UploadedFilePurpose.PROFILE_IMAGE)

        uploadedFileRetentionService.syncProfileImage(
            memberId = 7,
            previousProfileImgUrl = oldUrl,
            currentProfileImgUrl = newUrl,
        )

        val oldFile = uploadedFileRepository.findByObjectKey(oldKey)!!
        val newFile = uploadedFileRepository.findByObjectKey(newKey)!!

        assertThat(newFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(newFile.ownerType).isEqualTo(UploadedFileOwnerType.MEMBER_PROFILE)
        assertThat(newFile.ownerId).isEqualTo(7)
        assertThat(newFile.purpose).isEqualTo(UploadedFilePurpose.PROFILE_IMAGE)
        assertThat(newFile.purgeAfter).isNull()

        assertThat(oldFile.status).isEqualTo(UploadedFileStatus.PENDING_DELETE)
        assertThat(oldFile.retentionReason).isEqualTo(UploadedFileRetentionReason.REPLACED_PROFILE_IMAGE)
        assertThat(oldFile.purpose).isEqualTo(UploadedFilePurpose.PROFILE_IMAGE)
        assertThat(oldFile.purgeAfter)
            .isEqualTo(Instant.now(clock).plusSeconds(retentionProperties.replacedProfileImageSeconds))
    }

    @Test
    fun `프로필 이미지 이력은 현재 이미지와 교체된 이미지를 함께 반환한다`() {
        val oldKey = "posts/2026/03/profile-history-old.png"
        val newKey = "posts/2026/03/profile-history-new.png"
        val oldUrl = UploadedFileUrlCodec.buildImageUrl(oldKey)
        val newUrl = UploadedFileUrlCodec.buildImageUrl(newKey)

        uploadedFileRetentionService.registerTempUpload(oldKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.registerTempUpload(newKey, "image/png", 200, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(7, previousProfileImgUrl = oldUrl, currentProfileImgUrl = newUrl)

        val images = uploadedFileRetentionService.listProfileImages(7, protectedProfileImgUrls = listOf(newUrl))

        assertThat(images).extracting("objectKey").contains(oldKey, newKey)
        assertThat(images.single { it.objectKey == newKey }.isCurrent).isTrue()
        assertThat(images.single { it.objectKey == oldKey }.isCurrent).isFalse()
    }

    @Test
    fun `과거 프로필 이미지는 삭제할 수 있지만 현재 이미지는 삭제할 수 없다`() {
        val oldKey = "posts/2026/03/profile-delete-old.png"
        val newKey = "posts/2026/03/profile-delete-new.png"
        val oldUrl = UploadedFileUrlCodec.buildImageUrl(oldKey)
        val newUrl = UploadedFileUrlCodec.buildImageUrl(newKey)

        uploadedFileRetentionService.registerTempUpload(oldKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.registerTempUpload(newKey, "image/png", 200, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(7, previousProfileImgUrl = oldUrl, currentProfileImgUrl = newUrl)

        val oldFile = uploadedFileRepository.findByObjectKey(oldKey)!!
        val newFile = uploadedFileRepository.findByObjectKey(newKey)!!

        uploadedFileRetentionService.deleteProfileImage(7, oldFile.id, protectedProfileImgUrls = listOf(newUrl))

        assertThat(uploadedFileRepository.findByObjectKey(oldKey)!!.status).isEqualTo(UploadedFileStatus.DELETED)
        then(postImageStoragePort).should().deletePostImage(oldKey)
        assertThatThrownBy {
            uploadedFileRetentionService.deleteProfileImage(7, newFile.id, protectedProfileImgUrls = listOf(newUrl))
        }.hasMessageContaining("현재 사용 중인 프로필 이미지는 삭제할 수 없습니다")
    }

    @Test
    fun `과거 프로필 이미지가 게시글 본문에서 참조 중이면 S3 객체를 삭제하지 않고 게시글 소유로 전환한다`() {
        val sharedKey = "posts/2026/03/profile-delete-referenced-by-post.png"
        val newKey = "posts/2026/03/profile-delete-current.png"
        val sharedUrl = UploadedFileUrlCodec.buildImageUrl(sharedKey)
        val newUrl = UploadedFileUrlCodec.buildImageUrl(newKey)

        uploadedFileRetentionService.registerTempUpload(sharedKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.registerTempUpload(newKey, "image/png", 200, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(7, previousProfileImgUrl = null, currentProfileImgUrl = sharedUrl)

        given(postRepository.existsImageReferenceByObjectKey(sharedKey)).willReturn(true)
        given(postRepository.findFirstReferencingPostId(sharedKey)).willReturn(77L)
        uploadedFileRetentionService.syncProfileImage(7, previousProfileImgUrl = sharedUrl, currentProfileImgUrl = newUrl)

        val sharedFile = uploadedFileRepository.findByObjectKey(sharedKey)!!
        uploadedFileRetentionService.deleteProfileImage(7, sharedFile.id, protectedProfileImgUrls = listOf(newUrl))

        val reloaded = uploadedFileRepository.findByObjectKey(sharedKey)!!
        assertThat(reloaded.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(reloaded.purpose).isEqualTo(UploadedFilePurpose.POST_IMAGE)
        assertThat(reloaded.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(reloaded.ownerId).isEqualTo(77L)
        then(postImageStoragePort).should(never()).deletePostImage(sharedKey)
    }

    @Test
    fun `존재하지 않는 프로필 이미지는 삭제할 수 없다`() {
        assertThatThrownBy {
            uploadedFileRetentionService.deleteProfileImage(
                memberId = 7,
                fileId = 9_999,
                protectedProfileImgUrls = emptyList(),
            )
        }.hasMessageContaining("프로필 이미지를 찾을 수 없습니다")
    }

    @Test
    fun `published 프로필 이미지는 초안에서 교체되어도 삭제할 수 없다`() {
        val publishedKey = "posts/2026/03/profile-published.png"
        val draftKey = "posts/2026/03/profile-draft.png"
        val publishedUrl = UploadedFileUrlCodec.buildImageUrl(publishedKey)
        val draftUrl = UploadedFileUrlCodec.buildImageUrl(draftKey)

        uploadedFileRetentionService.registerTempUpload(publishedKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.registerTempUpload(draftKey, "image/png", 200, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(7, previousProfileImgUrl = publishedUrl, currentProfileImgUrl = draftUrl)

        val publishedFile = uploadedFileRepository.findByObjectKey(publishedKey)!!

        assertThatThrownBy {
            uploadedFileRetentionService.deleteProfileImage(
                7,
                publishedFile.id,
                protectedProfileImgUrls = listOf(draftUrl, publishedUrl),
            )
        }.hasMessageContaining("현재 사용 중인 프로필 이미지는 삭제할 수 없습니다")
        then(postImageStoragePort).shouldHaveNoInteractions()
    }

    @Test
    fun `게시글 본문에서 제거된 이미지는 14일 후 삭제 예약된다`() {
        val removedKey = "posts/2026/03/removed-image.png"
        val activeKey = "posts/2026/03/active-image.png"
        val previousContent = "![](${UploadedFileUrlCodec.buildImageUrl(removedKey)})"
        val currentContent = "![](${UploadedFileUrlCodec.buildImageUrl(activeKey)})"

        uploadedFileRetentionService.registerTempUpload(removedKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.registerTempUpload(activeKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 15,
            currentImageObjectKeys = UploadedFileUrlCodec.extractImageObjectKeysFromContent(currentContent),
            previousImageObjectKeys = UploadedFileUrlCodec.extractImageObjectKeysFromContent(previousContent),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        val removedFile = uploadedFileRepository.findByObjectKey(removedKey)!!
        val activeFile = uploadedFileRepository.findByObjectKey(activeKey)!!

        assertThat(activeFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(activeFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(activeFile.ownerId).isEqualTo(15)
        assertThat(activeFile.purgeAfter).isNull()

        assertThat(removedFile.status).isEqualTo(UploadedFileStatus.PENDING_DELETE)
        assertThat(removedFile.retentionReason).isEqualTo(UploadedFileRetentionReason.DETACHED_POST_ATTACHMENT)
        assertThat(removedFile.purgeAfter)
            .isEqualTo(Instant.now(clock).plusSeconds(retentionProperties.deletedPostAttachmentSeconds))
    }

    @Test
    fun `미등록 게시글 이미지는 추적 row를 생성해 활성화하고 미등록 일반 첨부파일은 유령 row를 생성하지 않는다`() {
        val imageKey = "posts/2026/03/new-image.png"
        val fileKey = "posts/2026/03/new-file.pdf"
        val currentContent =
            """
            ![](${UploadedFileUrlCodec.buildImageUrl(imageKey)})
            [file](${UploadedFileUrlCodec.buildFileUrl(fileKey)})
            """.trimIndent()

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 41,
            currentImageObjectKeys = UploadedFileUrlCodec.extractImageObjectKeysFromContent(currentContent),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = UploadedFileUrlCodec.extractFileObjectKeysFromContent(currentContent),
            previousFileObjectKeys = emptyList(),
        )

        val imageFile = uploadedFileRepository.findByObjectKey(imageKey)!!
        val postFile = uploadedFileRepository.findByObjectKey(fileKey)
        assertThat(imageFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(imageFile.purpose).isEqualTo(UploadedFilePurpose.POST_IMAGE)
        assertThat(imageFile.ownerId).isEqualTo(41)
        assertThat(postFile).isNull()
    }

    @Test
    fun `기존에 등록된 레거시 POST_FILE만 참조 활성화와 삭제 예약 및 복구가 동작한다`() {
        val legacyFileKey = "posts/2026/03/legacy-registered-file.pdf"
        val unregisteredFileKey = "posts/2026/03/unregistered-ghost-file.pdf"
        val contentWithFiles =
            """
            [legacy](${UploadedFileUrlCodec.buildFileUrl(legacyFileKey)})
            [ghost](${UploadedFileUrlCodec.buildFileUrl(unregisteredFileKey)})
            """.trimIndent()

        uploadedFileRetentionService.registerTempUpload(
            objectKey = legacyFileKey,
            contentType = "application/pdf",
            fileSize = 4096,
            purpose = UploadedFilePurpose.POST_FILE,
        )

        val extractedFileKeys = UploadedFileUrlCodec.extractFileObjectKeysFromContent(contentWithFiles)
        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 52,
            currentImageObjectKeys = emptyList(),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = extractedFileKeys,
            previousFileObjectKeys = emptyList(),
        )

        val attachedLegacyFile = uploadedFileRepository.findByObjectKey(legacyFileKey)!!
        assertThat(attachedLegacyFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(attachedLegacyFile.purpose).isEqualTo(UploadedFilePurpose.POST_FILE)
        assertThat(attachedLegacyFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(attachedLegacyFile.ownerId).isEqualTo(52)
        assertThat(attachedLegacyFile.purgeAfter).isNull()
        assertThat(uploadedFileRepository.findByObjectKey(unregisteredFileKey)).isNull()

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 52,
            currentImageObjectKeys = emptyList(),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = extractedFileKeys,
        )

        val detachedLegacyFile = uploadedFileRepository.findByObjectKey(legacyFileKey)!!
        assertThat(detachedLegacyFile.status).isEqualTo(UploadedFileStatus.PENDING_DELETE)
        assertThat(detachedLegacyFile.retentionReason).isEqualTo(UploadedFileRetentionReason.DETACHED_POST_ATTACHMENT)
        assertThat(detachedLegacyFile.purgeAfter)
            .isEqualTo(Instant.now(clock).plusSeconds(retentionProperties.deletedPostAttachmentSeconds))
        assertThat(uploadedFileRepository.findByObjectKey(unregisteredFileKey)).isNull()

        uploadedFileRetentionService.restoreDeletedPostAttachments(
            postId = 52,
            content = contentWithFiles,
        )

        val restoredLegacyFile = uploadedFileRepository.findByObjectKey(legacyFileKey)!!
        assertThat(restoredLegacyFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(restoredLegacyFile.purpose).isEqualTo(UploadedFilePurpose.POST_FILE)
        assertThat(restoredLegacyFile.ownerId).isEqualTo(52)
        assertThat(restoredLegacyFile.purgeAfter).isNull()
        assertThat(uploadedFileRepository.findByObjectKey(unregisteredFileKey)).isNull()
    }

    @Test
    fun `미등록 프로필 이미지 동기화는 추적 row를 생성하고 활성화한다`() {
        val profileKey = "posts/2026/03/new-profile.png"
        val profileUrl = UploadedFileUrlCodec.buildImageUrl(profileKey)

        uploadedFileRetentionService.syncProfileImage(
            memberId = 9,
            previousProfileImgUrl = null,
            currentProfileImgUrl = profileUrl,
        )

        val profileFile = uploadedFileRepository.findByObjectKey(profileKey)!!
        assertThat(profileFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(profileFile.purpose).isEqualTo(UploadedFilePurpose.PROFILE_IMAGE)
        assertThat(profileFile.ownerType).isEqualTo(UploadedFileOwnerType.MEMBER_PROFILE)
        assertThat(profileFile.ownerId).isEqualTo(9)
    }

    @Test
    fun `본문에 잘못 인코딩된 이미지 URL이 포함되어도 동기화가 실패하지 않는다`() {
        val validKey = "posts/2026/03/valid-image.png"
        val malformedEncodedKey = "%E0%A4%A"
        val currentContent =
            """
            ![](${UploadedFileUrlCodec.buildImageUrl(validKey)})
            ![](${AppConfig.siteBackUrl}/post/api/v1/images/$malformedEncodedKey)
            """.trimIndent()

        uploadedFileRetentionService.registerTempUpload(validKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 21,
            currentImageObjectKeys = UploadedFileUrlCodec.extractImageObjectKeysFromContent(currentContent),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        val activeFile = uploadedFileRepository.findByObjectKey(validKey)!!
        assertThat(activeFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(activeFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(activeFile.ownerId).isEqualTo(21)
    }

    @Test
    fun `cleanup 진단은 purge 후보 수와 샘플 object key를 보여준다`() {
        val objectKey = "posts/2026/03/diagnostics-temp.png"
        given(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .willReturn(PostImageStoragePort.StoredObjectListing(emptyList(), isTruncated = false))

        uploadedFileRetentionService.registerTempUpload(
            objectKey = objectKey,
            contentType = "image/png",
            fileSize = 512,
            purpose = UploadedFilePurpose.POST_IMAGE,
        )

        val uploadedFile = uploadedFileRepository.findByObjectKey(objectKey)!!
        uploadedFile.purgeAfter = Instant.now(clock).minusSeconds(60)
        uploadedFileRepository.save(uploadedFile)

        val diagnostics = uploadedFileRetentionService.diagnoseCleanup(sampleSize = 5)
        val directDiagnostics = uploadedFilePurgeService.diagnoseCleanup(sampleSize = 5)

        assertThat(diagnostics.tempCount).isGreaterThanOrEqualTo(1)
        assertThat(diagnostics.eligibleForPurgeCount).isGreaterThanOrEqualTo(1)
        assertThat(diagnostics.sampleEligibleObjectKeys).contains(objectKey)
        assertThat(directDiagnostics.sampleEligibleObjectKeys).contains(objectKey)
    }

    @Test
    fun `cleanup 진단은 bucket only와 DB only object drift를 dry-run으로 보여준다`() {
        uploadedFileRepository.deleteAll()

        val existingKey = "posts/2026/03/reconcile-existing.png"
        val missingKey = "posts/2026/03/reconcile-db-only.png"
        val longPendingKey = "posts/2026/03/reconcile-pending-delete.png"
        val orphanKey = "posts/2026/03/reconcile-bucket-only.png"
        val oldPurgeAfter = Instant.now(clock).minusSeconds(retentionProperties.longPendingDeleteSeconds + 60)

        uploadedFileRepository.save(
            UploadedFile(
                objectKey = existingKey,
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 128,
                status = UploadedFileStatus.ACTIVE,
            ),
        )
        uploadedFileRepository.save(
            UploadedFile(
                objectKey = missingKey,
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 256,
                status = UploadedFileStatus.ACTIVE,
            ),
        )
        uploadedFileRepository.save(
            UploadedFile(
                objectKey = longPendingKey,
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 512,
                status = UploadedFileStatus.PENDING_DELETE,
                purgeAfter = oldPurgeAfter,
            ),
        )
        given(postImageStoragePort.listObjects(POSTS_PREFIX, 1000))
            .willReturn(
                PostImageStoragePort.StoredObjectListing(
                    objects =
                        listOf(
                            PostImageStoragePort.StoredObjectSummary(existingKey, 128),
                            PostImageStoragePort.StoredObjectSummary(orphanKey, 64),
                        ),
                    isTruncated = false,
                ),
            )

        val diagnostics = uploadedFileRetentionService.diagnoseCleanup(sampleSize = 5).reconcile

        assertThat(diagnostics.repairMode).isEqualTo("dry-run")
        assertThat(diagnostics.objectPrefix).isEqualTo(POSTS_PREFIX)
        assertThat(diagnostics.bucketOnlyObjectCount).isEqualTo(1)
        assertThat(diagnostics.sampleBucketOnlyObjectKeys).containsExactly(orphanKey)
        assertThat(diagnostics.dbOnlyMissingObjectCount).isEqualTo(2)
        assertThat(diagnostics.sampleDbOnlyObjectKeys).contains(missingKey, longPendingKey)
        assertThat(diagnostics.longLivedPendingDeleteCount).isEqualTo(1)
        assertThat(diagnostics.sampleLongLivedPendingDeleteObjectKeys).containsExactly(longPendingKey)
    }

    @Test
    fun `reference query는 빈 후보 목록을 그대로 빈 결과로 반환한다`() {
        assertThat(uploadedFileReferenceQueryService.findReferencedObjectKeys(emptyList())).isEmpty()
    }

    @Test
    fun `reference query는 알 수 없는 owner type 후보를 fallback lookup 비활성화 시 확인하지 않는다`() {
        val uploadedFile =
            UploadedFile(
                objectKey = "posts/2026/03/reference-unknown-owner.png",
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
            ).apply {
                ownerId = 101
            }

        val referencedObjectKeys = uploadedFileReferenceQueryService.findReferencedObjectKeys(listOf(uploadedFile))

        assertThat(referencedObjectKeys).isEmpty()
    }

    @Test
    fun `reference query는 fallback lookup 활성화 시 content containing을 확인한다`() {
        val objectKey = "posts/2026/03/reference-fallback-enabled.png"
        val uploadedFile =
            UploadedFile(
                objectKey = objectKey,
                bucket = "post-img",
                contentType = "image/png",
                fileSize = 100,
            )
        val queryServiceWithFallback =
            UploadedFileReferenceQueryService(
                postRepository = postRepository,
                memberAttrRepository = memberAttrRepository,
                retentionProperties = UploadedFileRetentionProperties(fallbackLookupEnabled = true),
            )
        given(postRepository.findImageReferencesByObjectKeys(linkedSetOf(objectKey)))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match(objectKey, postId = 1L, postActive = true)))

        val referencedObjectKeys = queryServiceWithFallback.findReferencedObjectKeys(listOf(uploadedFile))

        assertThat(referencedObjectKeys).containsExactly(objectKey)
    }

    @Test
    fun `purge는 참조 없는 만료 파일을 storage 삭제 후 deleted로 전환한다`() {
        val objectKey = "posts/2026/03/purge-delete.png"
        uploadedFileRetentionService.registerTempUpload(objectKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        expireUpload(objectKey)

        uploadedFileRetentionService.purgeExpiredFiles(limit = 10)

        assertThat(uploadedFileRepository.findByObjectKey(objectKey)!!.status).isEqualTo(UploadedFileStatus.DELETED)
        then(postImageStoragePort).should().deletePostImage(objectKey)
    }

    @Test
    fun `purge는 게시글에서 다시 참조 중인 만료 파일을 active로 복구한다`() {
        val objectKey = "posts/2026/03/purge-post-reference.png"
        val content = "![](${UploadedFileUrlCodec.buildImageUrl(objectKey)})"
        uploadedFileRetentionService.registerTempUpload(objectKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 44,
            currentImageObjectKeys = UploadedFileUrlCodec.extractImageObjectKeysFromContent(content),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )
        val uploadedFile = uploadedFileRepository.findByObjectKey(objectKey)!!
        uploadedFile.scheduleDeletion(
            UploadedFileRetentionReason.DETACHED_POST_ATTACHMENT,
            Instant.now(clock).minusSeconds(60),
        )
        uploadedFileRepository.save(uploadedFile)
        given(postRepository.findImageReferencesByObjectKeys(linkedSetOf(objectKey)))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match(objectKey, postId = 44L, postActive = true)))

        uploadedFileRetentionService.purgeExpiredFiles(limit = 10)

        assertThat(uploadedFileRepository.findByObjectKey(objectKey)!!.status).isEqualTo(UploadedFileStatus.ACTIVE)
        then(postImageStoragePort).should(never()).deletePostImage(objectKey)
    }

    @Test
    fun `purge는 프로필에서 다시 참조 중인 만료 파일을 active로 복구한다`() {
        val objectKey = "posts/2026/03/purge-profile-reference.png"
        val profileUrl = UploadedFileUrlCodec.buildImageUrl(objectKey)
        uploadedFileRetentionService.registerTempUpload(objectKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(77, previousProfileImgUrl = null, currentProfileImgUrl = profileUrl)
        val uploadedFile = uploadedFileRepository.findByObjectKey(objectKey)!!
        uploadedFile.scheduleDeletion(
            UploadedFileRetentionReason.REPLACED_PROFILE_IMAGE,
            Instant.now(clock).minusSeconds(60),
        )
        uploadedFileRepository.save(uploadedFile)
        given(memberAttrRepository.findStrValuesByNameIn(listOf(PROFILE_WORKSPACE_DRAFT, PROFILE_WORKSPACE_PUBLISHED)))
            .willReturn(listOf(MemberAttrRepositoryPort.StrValue(77L, PROFILE_WORKSPACE_PUBLISHED, profileUrl)))

        uploadedFileRetentionService.purgeExpiredFiles(limit = 10)

        assertThat(uploadedFileRepository.findByObjectKey(objectKey)!!.status).isEqualTo(UploadedFileStatus.ACTIVE)
        then(postImageStoragePort).should(never()).deletePostImage(objectKey)
    }

    @Test
    fun `purge는 storage 삭제 실패 시 DB 삭제 전환을 남기지 않는다`() {
        val objectKey = "posts/2026/03/purge-storage-fail.png"
        uploadedFileRetentionService.registerTempUpload(objectKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        expireUpload(objectKey)
        willThrow(RuntimeException("storage down"))
            .given(postImageStoragePort)
            .deletePostImage(objectKey)

        uploadedFileRetentionService.purgeExpiredFiles(limit = 10)

        assertThat(uploadedFileRepository.findByObjectKey(objectKey)!!.status).isEqualTo(UploadedFileStatus.TEMP)
    }

    @Test
    fun `purge는 safety threshold 초과 시 threshold 범위까지만 처리한다`() {
        val keys =
            (1..26).map { index ->
                "posts/2026/03/purge-threshold-$index.png"
            }
        keys.forEach { objectKey ->
            uploadedFileRetentionService.registerTempUpload(objectKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
            expireUpload(objectKey)
        }

        uploadedFileRetentionService.purgeExpiredFiles(limit = 500)

        val deletedCount =
            keys.count { objectKey ->
                uploadedFileRepository.findByObjectKey(objectKey)!!.status == UploadedFileStatus.DELETED
            }
        assertThat(deletedCount).isEqualTo(retentionProperties.cleanupSafetyThreshold)
        then(postImageStoragePort).should(times(retentionProperties.cleanupSafetyThreshold)).deletePostImage(anyString())
    }

    @Test
    fun `삭제 예약은 추적 중인 첨부파일에만 적용되고 미등록 키는 무시한다`() {
        val knownKey = "posts/2026/03/known-image.png"
        val unknownLegacyKey = "legacy-" + "x".repeat(1500)
        val content =
            """
            ![](${UploadedFileUrlCodec.buildImageUrl(knownKey)})
            ![](${AppConfig.siteBackUrl}/post/api/v1/images/$unknownLegacyKey)
            """.trimIndent()

        uploadedFileRetentionService.registerTempUpload(knownKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)

        assertDoesNotThrow {
            uploadedFileRetentionService.scheduleDeletedPostAttachmentKeys(
                UploadedFileUrlCodec.extractImageObjectKeysFromContent(content),
                UploadedFileUrlCodec.extractFileObjectKeysFromContent(content),
            )
        }

        val knownFile = uploadedFileRepository.findByObjectKey(knownKey)!!
        assertThat(knownFile.status).isEqualTo(UploadedFileStatus.PENDING_DELETE)
        assertThat(knownFile.retentionReason).isEqualTo(UploadedFileRetentionReason.DELETED_POST_ATTACHMENT)
        assertThat(uploadedFileRepository.findByObjectKey(unknownLegacyKey)).isNull()
    }

    @Test
    fun `삭제 글 복구 첨부파일은 활성화될 때 게시글 소유자를 다시 기록한다`() {
        val restoredKey = "posts/2026/03/restored-image.png"
        val content = "![](${UploadedFileUrlCodec.buildImageUrl(restoredKey)})"

        uploadedFileRetentionService.registerTempUpload(restoredKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.scheduleDeletedPostAttachmentKeys(
            UploadedFileUrlCodec.extractImageObjectKeysFromContent(content),
            emptyList(),
        )

        uploadedFileRetentionService.restoreDeletedPostAttachments(postId = 33, content = content)

        val restoredFile = uploadedFileRepository.findByObjectKey(restoredKey)!!
        assertThat(restoredFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(restoredFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(restoredFile.ownerId).isEqualTo(33)
        assertThat(restoredFile.retentionReason).isNull()
        assertThat(restoredFile.purgeAfter).isNull()
    }

    @Test
    fun `기존 활성 게시글이 참조 중인 첨부파일은 다른 게시글이 참조 후 제거해도 소유권과 ACTIVE 상태를 유지한다`() {
        val sharedKey = "posts/2026/03/shared-across-posts.png"
        uploadedFileRetentionService.registerTempUpload(sharedKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 10,
            currentImageObjectKeys = listOf(sharedKey),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )
        given(postRepository.findImageReferencesByObjectKeys(linkedSetOf(sharedKey)))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match(sharedKey, postId = 10L, postActive = true)))

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 20,
            currentImageObjectKeys = listOf(sharedKey),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        val afterSecondPostAttach = uploadedFileRepository.findByObjectKey(sharedKey)!!
        assertThat(afterSecondPostAttach.ownerId).isEqualTo(10L)
        assertThat(afterSecondPostAttach.status).isEqualTo(UploadedFileStatus.ACTIVE)

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 20,
            currentImageObjectKeys = emptyList(),
            previousImageObjectKeys = listOf(sharedKey),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        val afterSecondPostDetach = uploadedFileRepository.findByObjectKey(sharedKey)!!
        assertThat(afterSecondPostDetach.ownerId).isEqualTo(10L)
        assertThat(afterSecondPostDetach.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(afterSecondPostDetach.purgeAfter).isNull()
    }

    @Test
    fun `원래 소유 게시글에서 제거되어도 다른 활성 게시글이 참조 중이면 해당 게시글로 소유권을 이전하고 ACTIVE를 유지한다`() {
        val sharedKey = "posts/2026/03/rebind-to-other-post.png"
        uploadedFileRetentionService.registerTempUpload(sharedKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 10,
            currentImageObjectKeys = listOf(sharedKey),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )
        given(postRepository.findImageReferencesByObjectKeys(linkedSetOf(sharedKey)))
            .willReturn(listOf(PostImageReferenceRepositoryPort.Match(sharedKey, postId = 20L, postActive = true)))

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 10,
            currentImageObjectKeys = emptyList(),
            previousImageObjectKeys = listOf(sharedKey),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        val reboundFile = uploadedFileRepository.findByObjectKey(sharedKey)!!
        assertThat(reboundFile.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(reboundFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(reboundFile.ownerId).isEqualTo(20L)
        assertThat(reboundFile.purgeAfter).isNull()
    }

    @Test
    fun `프로필 이미지와 게시글 첨부파일은 서로의 동기화 경로로 소유권이나 목적이 침범되지 않는다`() {
        val profileKey = "posts/2026/03/member-profile-only.png"
        uploadedFileRetentionService.registerTempUpload(profileKey, "image/png", 100, UploadedFilePurpose.PROFILE_IMAGE)
        uploadedFileRetentionService.syncProfileImage(
            memberId = 7,
            previousProfileImgUrl = null,
            currentProfileImgUrl = UploadedFileUrlCodec.buildImageUrl(profileKey),
        )

        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 99,
            currentImageObjectKeys = listOf(profileKey),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )
        uploadedFileRetentionService.scheduleDeletedPostAttachmentKeys(listOf(profileKey), emptyList())

        val profileFile = uploadedFileRepository.findByObjectKey(profileKey)!!
        assertThat(profileFile.purpose).isEqualTo(UploadedFilePurpose.PROFILE_IMAGE)
        assertThat(profileFile.ownerType).isEqualTo(UploadedFileOwnerType.MEMBER_PROFILE)
        assertThat(profileFile.ownerId).isEqualTo(7L)
        assertThat(profileFile.status).isEqualTo(UploadedFileStatus.ACTIVE)

        val postKey = "posts/2026/03/post-attachment-only.png"
        uploadedFileRetentionService.registerTempUpload(postKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.syncPostAttachmentKeys(
            postId = 55,
            currentImageObjectKeys = listOf(postKey),
            previousImageObjectKeys = emptyList(),
            currentFileObjectKeys = emptyList(),
            previousFileObjectKeys = emptyList(),
        )

        uploadedFileRetentionService.syncProfileImage(
            memberId = 8,
            previousProfileImgUrl = null,
            currentProfileImgUrl = UploadedFileUrlCodec.buildImageUrl(postKey),
        )
        uploadedFileRetentionService.syncProfileImage(
            memberId = 8,
            previousProfileImgUrl = UploadedFileUrlCodec.buildImageUrl(postKey),
            currentProfileImgUrl = null,
        )

        val postFile = uploadedFileRepository.findByObjectKey(postKey)!!
        assertThat(postFile.purpose).isEqualTo(UploadedFilePurpose.POST_IMAGE)
        assertThat(postFile.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(postFile.ownerId).isEqualTo(55L)
        assertThat(postFile.status).isEqualTo(UploadedFileStatus.ACTIVE)

        uploadedFileRetentionService.restoreDeletedPostAttachments(
            postId = 99L,
            content = "![](${UploadedFileUrlCodec.buildImageUrl(profileKey)})",
        )
        assertThat(uploadedFileRepository.findByObjectKey(profileKey)!!.ownerType).isEqualTo(UploadedFileOwnerType.MEMBER_PROFILE)
    }

    @Test
    fun `purge 도중 ACTIVE로 전환된 파일은 스토리지에서 삭제하거나 DELETED로 덮어쓰지 않는다`() {
        val firstKey = "posts/2026/03/purge-toctou-first.png"
        val secondKey = "posts/2026/03/purge-toctou-second.png"
        val thirdKey = "posts/2026/03/purge-toctou-third.png"
        uploadedFileRetentionService.registerTempUpload(firstKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.registerTempUpload(secondKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)
        uploadedFileRetentionService.registerTempUpload(thirdKey, "image/png", 100, UploadedFilePurpose.POST_IMAGE)

        val firstFile = uploadedFileRepository.findByObjectKey(firstKey)!!
        firstFile.purgeAfter = Instant.now(clock).minusSeconds(120)
        uploadedFileRepository.save(firstFile)

        val secondFile = uploadedFileRepository.findByObjectKey(secondKey)!!
        secondFile.purgeAfter = Instant.now(clock).minusSeconds(60)
        uploadedFileRepository.save(secondFile)

        val thirdFile = uploadedFileRepository.findByObjectKey(thirdKey)!!
        thirdFile.ownerType = UploadedFileOwnerType.POST
        thirdFile.ownerId = 99L
        thirdFile.purgeAfter = Instant.now(clock).minusSeconds(30)
        uploadedFileRepository.save(thirdFile)

        var referenceActivatedDuringPurge = false
        given(postRepository.findImageReferencesByObjectKeys(org.mockito.ArgumentMatchers.anyCollection())).willAnswer { invocation ->
            val keys = invocation.getArgument<Collection<String>>(0)
            if (referenceActivatedDuringPurge && thirdKey in keys) {
                listOf(PostImageReferenceRepositoryPort.Match(thirdKey, postId = 99L, postActive = true))
            } else {
                emptyList()
            }
        }

        given(postImageStoragePort.deletePostImage(firstKey)).willAnswer {
            uploadedFileRetentionService.syncPostAttachmentKeys(
                postId = 88L,
                currentImageObjectKeys = listOf(secondKey),
                previousImageObjectKeys = emptyList(),
                currentFileObjectKeys = emptyList(),
                previousFileObjectKeys = emptyList(),
            )
            referenceActivatedDuringPurge = true
            Unit
        }

        uploadedFileRetentionService.purgeExpiredFiles(limit = 10)

        assertThat(uploadedFileRepository.findByObjectKey(firstKey)!!.status).isEqualTo(UploadedFileStatus.DELETED)
        val reloadedSecond = uploadedFileRepository.findByObjectKey(secondKey)!!
        assertThat(reloadedSecond.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(reloadedSecond.ownerId).isEqualTo(88L)
        val reloadedThird = uploadedFileRepository.findByObjectKey(thirdKey)!!
        assertThat(reloadedThird.status).isEqualTo(UploadedFileStatus.ACTIVE)
        then(postImageStoragePort).should().deletePostImage(firstKey)
        then(postImageStoragePort).should(never()).deletePostImage(secondKey)
        then(postImageStoragePort).should(never()).deletePostImage(thirdKey)
    }

    @Test
    fun `UploadedFileRepository saveAllUploadedFiles 기본 메서드가 다건 엔티티를 저장한다`() {
        val entities =
            listOf(
                UploadedFile(
                    objectKey = "posts/2026/03/save-all-1.png",
                    bucket = TEST_BUCKET,
                    contentType = "image/png",
                    fileSize = 64L,
                    purpose = UploadedFilePurpose.POST_IMAGE,
                    ownerType = UploadedFileOwnerType.POST,
                    ownerId = 101L,
                    status = UploadedFileStatus.ACTIVE,
                ),
                UploadedFile(
                    objectKey = "posts/2026/03/save-all-2.png",
                    bucket = TEST_BUCKET,
                    contentType = "image/png",
                    fileSize = 128L,
                    purpose = UploadedFilePurpose.POST_IMAGE,
                    ownerType = UploadedFileOwnerType.POST,
                    ownerId = 102L,
                    status = UploadedFileStatus.ACTIVE,
                ),
            )

        val saved = uploadedFileRepository.saveAllUploadedFiles(entities)

        assertThat(saved).hasSize(2)
        assertThat(uploadedFileRepository.findByObjectKey("posts/2026/03/save-all-1.png")).isNotNull
        assertThat(uploadedFileRepository.findByObjectKey("posts/2026/03/save-all-2.png")).isNotNull
    }

    @Test
    fun `restorePostAttachmentKeys skips DELETED files and attaches unowned temp file with ownerId`() {
        val deletedKey = "posts/2026/03/already-deleted.png"
        val ownerIdOnlyKey = "posts/2026/03/owner-id-no-type.png"
        uploadedFileRepository.save(
            UploadedFile(
                objectKey = deletedKey,
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 64L,
                purpose = UploadedFilePurpose.POST_IMAGE,
                status = UploadedFileStatus.DELETED,
            ),
        )
        uploadedFileRepository.save(
            UploadedFile(
                objectKey = ownerIdOnlyKey,
                bucket = TEST_BUCKET,
                contentType = "image/png",
                fileSize = 64L,
                purpose = UploadedFilePurpose.POST_IMAGE,
                ownerType = null,
                ownerId = 55L,
                status = UploadedFileStatus.TEMP,
            ),
        )

        uploadedFileRetentionService.restoreDeletedPostAttachments(
            postId = 44L,
            content =
                "![](${UploadedFileUrlCodec.buildImageUrl(deletedKey)})\n" +
                    "![](${UploadedFileUrlCodec.buildImageUrl(ownerIdOnlyKey)})",
        )

        assertThat(uploadedFileRepository.findByObjectKey(deletedKey)!!.status).isEqualTo(UploadedFileStatus.DELETED)
        val restored = uploadedFileRepository.findByObjectKey(ownerIdOnlyKey)!!
        assertThat(restored.status).isEqualTo(UploadedFileStatus.ACTIVE)
        assertThat(restored.ownerType).isEqualTo(UploadedFileOwnerType.POST)
        assertThat(restored.ownerId).isEqualTo(44L)
    }

    private fun expireUpload(objectKey: String) {
        val uploadedFile = uploadedFileRepository.findByObjectKey(objectKey)!!
        uploadedFile.purgeAfter = Instant.now(clock).minusSeconds(60)
        uploadedFileRepository.save(uploadedFile)
    }

    companion object {
        private const val POSTS_PREFIX = "posts/"
        private const val TEST_BUCKET = "test-bucket"

        @JvmStatic
        @BeforeAll
        fun setUpAppConfig() {
            AppConfig(
                siteBackUrl = "http://localhost:8080",
                siteFrontUrl = "http://localhost:3000",
            )
        }
    }
}
