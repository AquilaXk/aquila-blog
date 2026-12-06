package com.back.global.storage.application

import com.back.boundedContexts.member.application.port.output.MemberAttrRepositoryPort
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_DRAFT
import com.back.boundedContexts.member.domain.shared.memberMixin.PROFILE_WORKSPACE_PUBLISHED
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.global.storage.domain.UploadedFile
import com.back.global.storage.domain.UploadedFileOwnerType
import org.springframework.stereotype.Service

@Service
class UploadedFileReferenceQueryService(
    private val postRepository: PostRepositoryPort,
    private val memberAttrRepository: MemberAttrRepositoryPort,
    private val retentionProperties: UploadedFileRetentionProperties = UploadedFileRetentionProperties(),
) {
    fun findReferencedObjectKeys(candidates: Collection<UploadedFile>): Set<String> {
        if (candidates.isEmpty()) return emptySet()

        val distinctKeys = candidates.mapTo(linkedSetOf()) { it.objectKey }
        val postRefIndex = PostReferenceIndex.from(postRepository.findImageReferencesByObjectKeys(distinctKeys))
        val profileAttrIndex = ProfileAttrIndex.from(memberAttrRepository.findStrValuesByNameIn(PROFILE_WORKSPACE_ATTR_NAMES))

        val referencedKeys = linkedSetOf<String>()
        candidates.forEach { uploadedFile ->
            if (isReferencedByKnownOwner(uploadedFile, postRefIndex, profileAttrIndex) ||
                (retentionProperties.fallbackLookupEnabled && isReferencedByFallbackLookup(uploadedFile, postRefIndex, profileAttrIndex))
            ) {
                referencedKeys += uploadedFile.objectKey
            }
        }
        return referencedKeys
    }

    private fun isReferencedByKnownOwner(
        uploadedFile: UploadedFile,
        postRefIndex: PostReferenceIndex,
        profileAttrIndex: ProfileAttrIndex,
    ): Boolean =
        when (uploadedFile.ownerType) {
            UploadedFileOwnerType.POST -> {
                val ownerId = uploadedFile.ownerId
                (ownerId != null && postRefIndex.hasPostReference(ownerId, uploadedFile.objectKey)) ||
                    postRefIndex.hasActivePostReference(uploadedFile.objectKey) ||
                    profileAttrIndex.containsObjectKeyOrImageUrl(uploadedFile.objectKey)
            }
            UploadedFileOwnerType.MEMBER_PROFILE -> {
                val ownerId = uploadedFile.ownerId
                (ownerId != null && profileAttrIndex.containsForSubject(ownerId, uploadedFile.objectKey)) ||
                    postRefIndex.hasActivePostReference(uploadedFile.objectKey)
            }
            null -> false
        }

    private fun isReferencedByFallbackLookup(
        uploadedFile: UploadedFile,
        postRefIndex: PostReferenceIndex,
        profileAttrIndex: ProfileAttrIndex,
    ): Boolean {
        val objectKey = uploadedFile.objectKey
        return postRefIndex.hasActivePostReference(objectKey) ||
            profileAttrIndex.containsObjectKeyOrImageUrl(objectKey)
    }

    private class PostReferenceIndex(
        private val postIdsByKey: Map<String, Set<Long>>,
        private val activeReferencedKeys: Set<String>,
    ) {
        fun hasPostReference(
            postId: Long,
            objectKey: String,
        ): Boolean = postIdsByKey[objectKey]?.contains(postId) == true

        fun hasActivePostReference(objectKey: String): Boolean = objectKey in activeReferencedKeys

        companion object {
            fun from(matches: List<PostImageReferenceRepositoryPort.Match>): PostReferenceIndex {
                if (matches.isEmpty()) return PostReferenceIndex(emptyMap(), emptySet())
                val postIdsByKey = HashMap<String, MutableSet<Long>>()
                val activeKeys = HashSet<String>()
                for (match in matches) {
                    postIdsByKey.computeIfAbsent(match.objectKey) { HashSet() }.add(match.postId)
                    if (match.postActive) {
                        activeKeys.add(match.objectKey)
                    }
                }
                return PostReferenceIndex(postIdsByKey, activeKeys)
            }
        }
    }

    private class ProfileAttrIndex(
        private val valuesBySubjectId: Map<Long, List<String>>,
        private val allValues: List<String>,
    ) {
        fun containsForSubject(
            subjectId: Long,
            objectKey: String,
        ): Boolean = valuesBySubjectId[subjectId]?.any { it.contains(objectKey) } == true

        fun containsObjectKeyOrImageUrl(objectKey: String): Boolean {
            if (allValues.isEmpty()) return false
            val imageUrl = UploadedFileUrlCodec.buildImageUrl(objectKey)
            return allValues.any { value -> value.contains(objectKey) || value.contains(imageUrl) }
        }

        companion object {
            fun from(attrs: List<MemberAttrRepositoryPort.StrValue>): ProfileAttrIndex {
                if (attrs.isEmpty()) return ProfileAttrIndex(emptyMap(), emptyList())
                val valuesBySubjectId = HashMap<Long, MutableList<String>>()
                val allValues = ArrayList<String>(attrs.size)
                for (attr in attrs) {
                    if (attr.strValue.isEmpty()) continue
                    allValues.add(attr.strValue)
                    valuesBySubjectId.computeIfAbsent(attr.subjectId) { ArrayList(2) }.add(attr.strValue)
                }
                return ProfileAttrIndex(valuesBySubjectId, allValues)
            }
        }
    }

    companion object {
        private val PROFILE_WORKSPACE_ATTR_NAMES = listOf(PROFILE_WORKSPACE_DRAFT, PROFILE_WORKSPACE_PUBLISHED)
    }
}
