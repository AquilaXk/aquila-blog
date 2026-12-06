package com.back.global.storage.application

import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_DRAFT
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_PUBLISHED
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.global.storage.application.port.output.UploadedFileRepositoryPort
import com.back.global.storage.config.StoragePropertiesPort
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFileOwnerType
import com.back.global.storage.domain.UploadedFilePurpose
import com.back.global.storage.domain.UploadedFileRetentionReason
import com.back.global.storage.domain.UploadedFileStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Clock
import java.time.Instant

@Service
class PostAttachmentRetentionService(
    private val uploadedFileRepository: UploadedFileRepositoryPort,
    private val storageProperties: StoragePropertiesPort,
    private val retentionProperties: UploadedFileRetentionProperties,
    private val clock: Clock,
    private val postRepository: PostRepositoryPort? = null,
    private val memberAttrRepository: MemberAttrRepositoryPort? = null,
) {
    @Transactional
    fun syncPostAttachmentKeys(
        postId: Long,
        currentImageObjectKeys: Collection<String>,
        previousImageObjectKeys: Collection<String>,
        currentFileObjectKeys: Collection<String>,
        previousFileObjectKeys: Collection<String>,
    ) {
        syncPostAttachmentKeys(
            postId = postId,
            currentKeys = currentImageObjectKeys.toSet(),
            previousKeys = previousImageObjectKeys.toSet(),
            purpose = UploadedFilePurpose.POST_IMAGE,
        )
        syncPostAttachmentKeys(
            postId = postId,
            currentKeys = currentFileObjectKeys.toSet(),
            previousKeys = previousFileObjectKeys.toSet(),
            purpose = UploadedFilePurpose.POST_FILE,
        )
    }

    @Transactional
    fun scheduleDeletedPostAttachmentKeys(
        imageObjectKeys: Collection<String>,
        fileObjectKeys: Collection<String>,
    ) {
        scheduleDeletionForContent(
            purpose = UploadedFilePurpose.POST_IMAGE,
            keys = imageObjectKeys.toSet(),
        )
        scheduleDeletionForContent(
            purpose = UploadedFilePurpose.POST_FILE,
            keys = fileObjectKeys.toSet(),
        )
    }

    @Transactional
    fun restoreDeletedPostAttachments(
        postId: Long,
        content: String,
    ) {
        val partitionedKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(content)
        restorePostAttachmentKeys(
            postId = postId,
            keys = partitionedKeys.imageKeys,
            purpose = UploadedFilePurpose.POST_IMAGE,
        )
        restorePostAttachmentKeys(
            postId = postId,
            keys = partitionedKeys.fileKeys,
            purpose = UploadedFilePurpose.POST_FILE,
        )
    }

    private fun syncPostAttachmentKeys(
        postId: Long,
        currentKeys: Set<String>,
        previousKeys: Set<String>,
        purpose: UploadedFilePurpose,
    ) {
        val detachedKeys = previousKeys - currentKeys
        val lookupKeys =
            buildSet(currentKeys.size + detachedKeys.size) {
                currentKeys.forEach { if (it.isNotBlank()) add(it) }
                detachedKeys.forEach { if (it.isNotBlank()) add(it) }
            }
        if (lookupKeys.isEmpty()) return

        val existingByKey =
            uploadedFileRepository
                .findByObjectKeyIn(lookupKeys)
                .associateByTo(HashMap(lookupKeys.size)) { it.objectKey }
        val refContext = preloadReferenceContext(lookupKeys)
        val toSave = ArrayList<UploadedFile>(lookupKeys.size)

        currentKeys.forEach { objectKey ->
            if (objectKey.isBlank()) return@forEach
            val uploadedFile =
                existingByKey[objectKey]
                    ?: when (purpose) {
                        UploadedFilePurpose.POST_IMAGE -> newPostImageRecord(objectKey)
                        UploadedFilePurpose.POST_FILE,
                        UploadedFilePurpose.PROFILE_IMAGE,
                        -> return@forEach
                    }
            if (isProfileOwnedFile(uploadedFile, refContext) || hasActiveOwnerPostReference(uploadedFile, postId, refContext)) {
                return@forEach
            }
            uploadedFile.attachToPost(postId, purpose)
            toSave.add(uploadedFile)
        }

        if (detachedKeys.isNotEmpty()) {
            val purgeAfter = now().plusSeconds(retentionProperties.deletedPostAttachmentSeconds)
            detachedKeys.forEach { objectKey ->
                if (objectKey.isBlank()) return@forEach
                val uploadedFile = existingByKey[objectKey] ?: return@forEach
                collectScheduledDeletionIfKnown(
                    uploadedFile = uploadedFile,
                    purpose = purpose,
                    reason = UploadedFileRetentionReason.DETACHED_POST_ATTACHMENT,
                    purgeAfter = purgeAfter,
                    refContext = refContext,
                    toSave = toSave,
                )
            }
        }

        if (toSave.isNotEmpty()) {
            uploadedFileRepository.saveAllUploadedFiles(toSave)
        }
    }

    private fun scheduleDeletionForContent(
        keys: Set<String>,
        purpose: UploadedFilePurpose,
    ) {
        val targetKeys = keys.filter { it.isNotBlank() }
        if (targetKeys.isEmpty()) return

        val existingByKey =
            uploadedFileRepository
                .findByObjectKeyIn(targetKeys)
                .associateByTo(HashMap(targetKeys.size)) { it.objectKey }
        if (existingByKey.isEmpty()) return
        val refContext = preloadReferenceContext(existingByKey.keys)
        val toSave = ArrayList<UploadedFile>(existingByKey.size)
        val purgeAfter = now().plusSeconds(retentionProperties.deletedPostAttachmentSeconds)

        targetKeys.forEach { objectKey ->
            val uploadedFile = existingByKey[objectKey] ?: return@forEach
            collectScheduledDeletionIfKnown(
                uploadedFile = uploadedFile,
                purpose = purpose,
                reason = UploadedFileRetentionReason.DELETED_POST_ATTACHMENT,
                purgeAfter = purgeAfter,
                refContext = refContext,
                toSave = toSave,
            )
        }

        if (toSave.isNotEmpty()) {
            uploadedFileRepository.saveAllUploadedFiles(toSave)
        }
    }

    private fun restorePostAttachmentKeys(
        postId: Long,
        keys: Set<String>,
        purpose: UploadedFilePurpose,
    ) {
        val targetKeys = keys.filter { it.isNotBlank() }
        if (targetKeys.isEmpty()) return

        val existingByKey =
            uploadedFileRepository
                .findByObjectKeyIn(targetKeys)
                .associateByTo(HashMap(targetKeys.size)) { it.objectKey }
        if (existingByKey.isEmpty()) return
        val refContext = preloadReferenceContext(existingByKey.keys)
        val toSave = ArrayList<UploadedFile>(existingByKey.size)

        targetKeys.forEach { objectKey ->
            val uploadedFile = existingByKey[objectKey] ?: return@forEach
            when (uploadedFile.status) {
                UploadedFileStatus.DELETED -> return@forEach
                UploadedFileStatus.TEMP,
                UploadedFileStatus.ACTIVE,
                UploadedFileStatus.PENDING_DELETE,
                -> Unit
            }
            if (isProfileOwnedFile(uploadedFile, refContext) || hasActiveOwnerPostReference(uploadedFile, postId, refContext)) {
                return@forEach
            }
            uploadedFile.attachToPost(postId, purpose)
            toSave.add(uploadedFile)
        }

        if (toSave.isNotEmpty()) {
            uploadedFileRepository.saveAllUploadedFiles(toSave)
        }
    }

    private fun collectScheduledDeletionIfKnown(
        uploadedFile: UploadedFile,
        purpose: UploadedFilePurpose,
        reason: UploadedFileRetentionReason,
        purgeAfter: Instant,
        refContext: PreloadedReferenceContext,
        toSave: MutableList<UploadedFile>,
    ) {
        if (isProfileOwnedFile(uploadedFile, refContext)) return

        val objectKey = uploadedFile.objectKey
        val existingOwnerId = uploadedFile.ownerId
        val ownedByReferencingPost =
            when (uploadedFile.ownerType) {
                UploadedFileOwnerType.POST ->
                    existingOwnerId != null &&
                        refContext.hasPostReference(existingOwnerId, objectKey)
                UploadedFileOwnerType.MEMBER_PROFILE,
                null,
                -> false
            }
        if (ownedByReferencingPost) {
            return
        }

        val activeReferencingPostId = refContext.firstActivePostId(objectKey)?.takeIf { it > 0L }
        if (activeReferencingPostId != null) {
            uploadedFile.attachToPost(activeReferencingPostId, purpose)
            toSave.add(uploadedFile)
            return
        }

        uploadedFile.purpose = purpose
        uploadedFile.scheduleDeletion(reason, purgeAfter)
        toSave.add(uploadedFile)
    }

    private fun isProfileOwnedFile(
        uploadedFile: UploadedFile,
        refContext: PreloadedReferenceContext,
    ): Boolean {
        val isProfilePurpose =
            when (uploadedFile.purpose) {
                UploadedFilePurpose.PROFILE_IMAGE -> true
                UploadedFilePurpose.POST_IMAGE,
                UploadedFilePurpose.POST_FILE,
                -> false
            }
        val isProfileOwner =
            when (uploadedFile.ownerType) {
                UploadedFileOwnerType.MEMBER_PROFILE -> true
                UploadedFileOwnerType.POST,
                null,
                -> false
            }
        return isProfilePurpose ||
            isProfileOwner ||
            refContext.isReferencedByProfileAttr(uploadedFile.objectKey)
    }

    private fun hasActiveOwnerPostReference(
        uploadedFile: UploadedFile,
        currentPostId: Long,
        refContext: PreloadedReferenceContext,
    ): Boolean {
        val existingOwnerId = uploadedFile.ownerId ?: return false
        return when (uploadedFile.ownerType) {
            UploadedFileOwnerType.POST ->
                existingOwnerId != currentPostId &&
                    refContext.hasPostReference(existingOwnerId, uploadedFile.objectKey)
            UploadedFileOwnerType.MEMBER_PROFILE,
            null,
            -> false
        }
    }

    private fun preloadReferenceContext(objectKeys: Collection<String>): PreloadedReferenceContext {
        if (objectKeys.isEmpty()) return PreloadedReferenceContext.EMPTY
        val matches = postRepository?.findImageReferencesByObjectKeys(objectKeys).orEmpty()
        val profileAttrValues =
            memberAttrRepository
                ?.findStrValuesByNameIn(PROFILE_WORKSPACE_ATTR_NAMES)
                .orEmpty()
                .mapNotNull { attr -> attr.strValue.takeIf { it.isNotEmpty() } }
        return PreloadedReferenceContext.from(matches, profileAttrValues)
    }

    private class PreloadedReferenceContext(
        private val postIdsByKey: Map<String, Set<Long>>,
        private val firstActivePostIdByKey: Map<String, Long>,
        private val profileAttrValues: List<String>,
    ) {
        fun hasPostReference(
            postId: Long,
            objectKey: String,
        ): Boolean = postIdsByKey[objectKey]?.contains(postId) == true

        fun firstActivePostId(objectKey: String): Long? = firstActivePostIdByKey[objectKey]

        fun isReferencedByProfileAttr(objectKey: String): Boolean = profileAttrValues.any { value -> value.contains(objectKey) }

        companion object {
            val EMPTY = PreloadedReferenceContext(emptyMap(), emptyMap(), emptyList())

            fun from(
                matches: List<PostImageReferenceRepositoryPort.Match>,
                profileAttrValues: List<String>,
            ): PreloadedReferenceContext {
                if (matches.isEmpty() && profileAttrValues.isEmpty()) return EMPTY
                val postIdsByKey = HashMap<String, MutableSet<Long>>()
                val firstActivePostIdByKey = HashMap<String, Long>()
                for (match in matches) {
                    postIdsByKey.computeIfAbsent(match.objectKey) { HashSet() }.add(match.postId)
                    if (match.postActive) {
                        val current = firstActivePostIdByKey[match.objectKey]
                        if (current == null || match.postId < current) {
                            firstActivePostIdByKey[match.objectKey] = match.postId
                        }
                    }
                }
                return PreloadedReferenceContext(postIdsByKey, firstActivePostIdByKey, profileAttrValues)
            }
        }
    }

    private fun newPostImageRecord(objectKey: String): UploadedFile =
        UploadedFile(
            objectKey = objectKey,
            bucket = storageProperties.bucket,
            contentType = "application/octet-stream",
            fileSize = 0,
        )

    private fun now(): Instant = Instant.now(clock)

    companion object {
        private val PROFILE_WORKSPACE_ATTR_NAMES = listOf(PROFILE_WORKSPACE_DRAFT, PROFILE_WORKSPACE_PUBLISHED)
    }
}
