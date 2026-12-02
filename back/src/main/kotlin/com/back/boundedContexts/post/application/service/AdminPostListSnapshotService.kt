package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.adapter.web.ApiV1AdmPostController.Companion.DEFAULT_ADMIN_POST_PAGE_SIZE
import com.back.boundedContexts.post.application.port.input.AdminPostListSnapshotUseCase
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.dto.PostDto
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.springframework.cache.annotation.Cacheable
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

@Service
class AdminPostListSnapshotService(
    private val postUseCase: PostUseCase,
) : AdminPostListSnapshotUseCase {
    @Transactional(readOnly = true)
    @Cacheable(
        cacheNames = [PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE],
        key = "'page=1:size=20:sort=' + #sort.name()",
        sync = true,
    )
    override fun getFirstPageSnapshot(sort: PostSearchSortType1): PageDto<PostDto> {
        val postPage = postUseCase.findPagedByKwForAdmin("", sort, 1, DEFAULT_ADMIN_POST_PAGE_SIZE)
        val tempDraftPostIds = postUseCase.resolveTempDraftPostIds(postPage.content)
        return PostDto.toAdminPageDto(postPage, tempDraftPostIds)
    }
}
