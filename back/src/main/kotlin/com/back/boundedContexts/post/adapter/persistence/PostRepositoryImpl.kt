package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostAttr
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.boundedContexts.post.model.QPost.post
import com.back.boundedContexts.post.model.QPostAttr
import com.back.global.security.application.ContentHtmlTrustState
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.util.QueryDslUtil
import com.querydsl.core.BooleanBuilder
import com.querydsl.core.Tuple
import com.querydsl.core.types.Expression
import com.querydsl.core.types.dsl.Expressions
import com.querydsl.core.types.dsl.NumberPath
import com.querydsl.jpa.impl.JPAQuery
import com.querydsl.jpa.impl.JPAQueryFactory
import jakarta.persistence.EntityManager
import jakarta.persistence.PersistenceContext
import org.springframework.data.domain.Page
import org.springframework.data.domain.PageImpl
import org.springframework.data.domain.Pageable
import org.springframework.data.support.PageableExecutionUtils
import java.time.Instant

/**
 * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — Admin post unlisted status filter
 */
class PostRepositoryImpl(
    private val queryFactory: JPAQueryFactory,
) : PostRepositoryCustom {
    @field:PersistenceContext
    private var entityManager: EntityManager? = null

    private val predicateBuilder = PostSearchQueryPredicateBuilder()
    private val metadataQueryDelegate = PostPublicMetadataQueryDelegate(queryFactory)

    override fun findQPagedByKw(
        kw: String,
        pageable: Pageable,
    ): Page<Post> = findPosts(null, kw, pageable, publicOnly = true)

    override fun findQPagedByKwForAdmin(
        kw: String,
        pageable: Pageable,
        status: String,
    ): Page<Post> = findPosts(null, kw, pageable, publicOnly = false, adminStatus = status)

    override fun findQPagedByAuthorAndKw(
        author: Member,
        kw: String,
        pageable: Pageable,
    ): Page<Post> = findPosts(author, kw, pageable, publicOnly = false)

    override fun findQPagedByKwAndTag(
        kw: String,
        tag: String,
        pageable: Pageable,
    ): Page<Post> = findPosts(null, kw, pageable, publicOnly = true, tag = tag)

    override fun findQPagedByKw(
        kw: String,
        tag: String,
        series: String,
        pageable: Pageable,
    ): Page<Post> = findPosts(null, kw, pageable, publicOnly = true, tag = tag, series = series)

    override fun findSearchHighlightSnippets(
        kw: String,
        postIds: List<Long>,
    ): Map<Long, String> {
        val em = entityManager ?: return emptyMap()
        if (postIds.isEmpty()) return emptyMap()
        val plan = PGroongaQueryUtils.buildPlan(kw)
        if (plan.isUnsatisfiableInput || plan.pgroongaSnippetQuery == null) return emptyMap()
        return PostPGroongaSearchExecutor(em).findSearchHighlightSnippets(plan, postIds)
    }

    override fun findPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody {
        val em = entityManager ?: return PublicSearchFacetsResBody()
        val plan = PGroongaQueryUtils.buildPlan(kw)
        val safeTagToken = predicateBuilder.buildSafeTagToken(tag)
        if (tag.isNotBlank() && safeTagToken == null) return PublicSearchFacetsResBody()
        val safeSeries = PGroongaQueryUtils.normalizeFacetFilter(series)
        if (series.isNotBlank() && safeSeries.isEmpty()) return PublicSearchFacetsResBody()
        return PostPGroongaSearchExecutor(em).findPublicSearchFacets(plan, safeTagToken, safeSeries)
    }

    override fun findPublicByCursor(
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post> = findPublicPostsByCursor(cursorSortValue, cursorId, limit, sort, tag = null)

    override fun findPublicByTagCursor(
        tag: String,
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post> = findPublicPostsByCursor(cursorSortValue, cursorId, limit, sort, tag = tag)

    override fun findPublicByAuthorExceptPost(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
    ): List<Post> {
        if (authorId <= 0L || limit <= 0) return emptyList()
        val safeLimit = limit.coerceIn(1, 20)
        val builder =
            BooleanBuilder()
                .and(post.published.isTrue)
                .and(post.listed.isTrue)
                .and(post.author.id.eq(authorId))

        excludePostId?.takeIf { it > 0L }?.let { builder.and(post.id.ne(it)) }

        return selectSummaryPostQuery()
            .where(builder)
            .orderBy(post.createdAt.desc(), post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map(::toSummaryPost)
    }

    override fun findPreviousPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post? {
        val condition =
            (post.createdAt.lt(createdAt))
                .or(post.createdAt.eq(createdAt).and(post.id.lt(id)))

        return selectSummaryPostQuery()
            .where(
                post.published.isTrue,
                post.listed.isTrue,
                condition,
            ).orderBy(post.createdAt.desc(), post.id.desc())
            .limit(1)
            .fetch()
            .map(::toSummaryPost)
            .firstOrNull()
    }

    override fun findNextPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post? {
        val condition =
            (post.createdAt.gt(createdAt))
                .or(post.createdAt.eq(createdAt).and(post.id.gt(id)))

        return selectSummaryPostQuery()
            .where(
                post.published.isTrue,
                post.listed.isTrue,
                condition,
            ).orderBy(post.createdAt.asc(), post.id.asc())
            .limit(1)
            .fetch()
            .map(::toSummaryPost)
            .firstOrNull()
    }

    override fun findPublicDetailById(id: Long): Post? =
        queryFactory
            .selectFrom(post)
            .leftJoin(post.author)
            .fetchJoin()
            .where(
                post.id
                    .eq(id)
                    .and(post.published.isTrue),
            ).fetchOne()

    override fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto? =
        queryFactory
            .select(
                post.content,
                post.contentHtml,
                post.contentHtmlHash,
                post.contentHtmlSanitizerPolicyVersion,
                post.contentHtmlTrustState,
            ).from(post)
            .where(
                post.id
                    .eq(id)
                    .and(post.published.isTrue),
            ).fetchOne()
            ?.let { tuple ->
                val content = tuple.get(post.content) ?: return null
                PublicPostDetailContentCacheDto(
                    content = content,
                    contentHtml = tuple.get(post.contentHtml),
                    contentHtmlHash = tuple.get(post.contentHtmlHash),
                    contentHtmlSanitizerPolicyVersion = tuple.get(post.contentHtmlSanitizerPolicyVersion),
                    contentHtmlTrustState = tuple.get(post.contentHtmlTrustState) ?: ContentHtmlTrustState.UNKNOWN,
                )
            }

    override fun findPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto> = metadataQueryDelegate.findPublicSitemapItems(limit)

    override fun findPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto> = metadataQueryDelegate.findPublicSitemapItemsAfter(limit, cursorAfterId)

    override fun findPublicWikilinkCatalogItems(limit: Int): List<PublicWikilinkCatalogItemDto> =
        metadataQueryDelegate.findPublicWikilinkCatalogItems(limit)

    override fun findPublicBacklinkCandidates(
        targetPostId: Long,
        limit: Int,
    ): List<PublicBacklinkCandidateProjection> = metadataQueryDelegate.findPublicBacklinkCandidates(targetPostId, limit)

    override fun findPublicBacklinkCandidatesPage(
        targetPostId: Long,
        targetTitle: String,
        cursorCreatedAt: Instant?,
        cursorId: Long?,
        limit: Int,
        maxScanChars: Int,
    ): List<PublicBacklinkCandidateProjection> =
        metadataQueryDelegate.findPublicBacklinkCandidatesPage(
            targetPostId = targetPostId,
            targetTitle = targetTitle,
            cursorCreatedAt = cursorCreatedAt,
            cursorId = cursorId,
            limit = limit,
            maxScanChars = maxScanChars,
        )

    override fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto? =
        queryFactory
            .select(
                post.id,
                post.author.id,
                post.published,
                post.hitCount,
                post.likesCount,
            ).from(post)
            .where(post.id.eq(id))
            .fetchOne()
            ?.let { tuple ->
                PostInteractionReadStateDto(
                    id = tuple.get(post.id)!!,
                    authorId = tuple.get(post.author.id)!!,
                    published = tuple.get(post.published)!!,
                    hitCount = tuple.get(post.hitCount)!!,
                    likesCount = tuple.get(post.likesCount)!!,
                )
            }

    private fun findPosts(
        author: Member?,
        kw: String,
        pageable: Pageable,
        publicOnly: Boolean = false,
        tag: String? = null,
        series: String? = null,
        adminStatus: String = "all",
    ): Page<Post> {
        val safeTagToken = predicateBuilder.buildSafeTagToken(tag)
        if (tag != null && tag.isNotBlank() && safeTagToken == null) {
            return PageImpl(emptyList(), pageable, 0)
        }
        val safeSeries = PGroongaQueryUtils.normalizeFacetFilter(series)
        if (series != null && series.isNotBlank() && safeSeries.isEmpty()) {
            return PageImpl(emptyList(), pageable, 0)
        }

        val normalizedKw = kw.trim()
        if (publicOnly && normalizedKw.isNotBlank()) {
            val plan = PGroongaQueryUtils.buildPlan(normalizedKw)
            if (plan.isUnsatisfiableInput) {
                return PageImpl(emptyList(), pageable, 0)
            }
            val em = entityManager
            if (em != null) {
                val idResult = PostPGroongaSearchExecutor(em).findPublicSearchIds(plan, safeTagToken, safeSeries, pageable)
                val posts = fetchPostsByIds(idResult.ids)
                val total = pageable.offset + posts.size + if (idResult.hasMore) 1L else 0L
                return PageImpl(posts, pageable, total)
            }
        }

        val builder = BooleanBuilder()
        predicateBuilder.appendSearchScopePredicates(
            builder = builder,
            author = author,
            normalizedKw = normalizedKw,
            safeTagToken = safeTagToken,
            safeSeries = safeSeries,
            publicOnly = publicOnly,
            adminStatus = adminStatus,
        )

        val postIds = fetchPagedPostIds(builder, pageable, kw)
        val posts = fetchPostsByIds(postIds)
        if (shouldSkipCountQuery(publicOnly)) {
            return PageImpl(posts, pageable, estimateTotalElements(pageable, posts.size))
        }
        if (pageable.offset == 0L && posts.size < pageable.pageSize) {
            return PageImpl(posts, pageable, posts.size.toLong())
        }

        // count는 join/fetchJoin 없이 별도 쿼리로 계산하고 마지막 페이지는 COUNT 쿼리를 생략한다.
        return PageableExecutionUtils.getPage(posts, pageable) { createCountQuery(builder).fetchOne() ?: 0L }
    }

    private fun findPublicPostsByCursor(
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
        tag: String?,
    ): List<Post> {
        val safeLimit = limit.coerceIn(1, 100)
        val builder =
            BooleanBuilder()
                .and(post.published.isTrue)
                .and(post.listed.isTrue)

        val safeTagToken = predicateBuilder.buildSafeTagToken(tag)
        if (tag != null && tag.isNotBlank() && safeTagToken == null) {
            return emptyList()
        }
        if (safeTagToken != null) {
            builder.and(predicateBuilder.buildPostTagIndexPredicate(safeTagToken))
        }
        predicateBuilder.buildCursorPredicate(cursorSortValue, cursorId, sort)?.let(builder::and)

        val idQuery =
            queryFactory
                .select(post.id)
                .from(post)
                .where(builder)

        when (sort) {
            PostSearchSortType1.HIT_COUNT -> idQuery.orderBy(post.hitCount.desc(), post.id.desc())
            PostSearchSortType1.LIKES_COUNT -> idQuery.orderBy(post.likesCount.desc(), post.id.desc())
            PostSearchSortType1.CREATED_AT_ASC -> idQuery.orderBy(post.createdAt.asc(), post.id.asc())
            PostSearchSortType1.CREATED_AT,
            PostSearchSortType1.MODIFIED_AT,
            PostSearchSortType1.MODIFIED_AT_ASC,
            PostSearchSortType1.RELEVANCE,
            -> idQuery.orderBy(post.createdAt.desc(), post.id.desc())
        }

        val ids =
            idQuery
                .limit(safeLimit.toLong())
                .fetch()
                .filterNotNull()

        return fetchPostsByIds(ids)
    }

    /**
     * 페이지 목록 조회는 먼저 id만 정렬/페이징으로 가져와서(offset/limit),
     * 이후 본문 엔티티+author를 한 번에 hydrate 하는 2단계 전략을 사용한다.
     * (fetchJoin + distinct + offset 동시 사용으로 인한 비용 증가를 완화)
     */
    private fun fetchPagedPostIds(
        builder: BooleanBuilder,
        pageable: Pageable,
        kw: String,
    ): List<Long> {
        val idQuery =
            queryFactory
                .select(post.id)
                .from(post)
        if (requiresAuthorSort(pageable)) {
            idQuery.leftJoin(post.author)
        }

        idQuery.where(builder)

        val normalizedKeyword = kw.trim()
        if (requiresHitCountSort(pageable)) {
            idQuery.orderBy(
                post.hitCount.desc(),
                post.id.desc(),
            )
        } else if (requiresLikesCountSort(pageable)) {
            idQuery.orderBy(
                post.likesCount.desc(),
                post.id.desc(),
            )
        } else if (normalizedKeyword.isNotBlank()) {
            idQuery.orderBy(
                predicateBuilder.buildKeywordRelevanceExpression(normalizedKeyword).desc(),
                post.createdAt.desc(),
                post.id.desc(),
            )
        } else {
            QueryDslUtil.applySorting(idQuery, pageable) { property ->
                when (property) {
                    "id" -> post.id
                    "createdAt", "relevance" -> post.createdAt
                    "modifiedAt" -> post.modifiedAt
                    "authorName" -> post.author.nickname
                    else -> null
                }
            }

            if (pageable.sort.isEmpty) {
                idQuery.orderBy(post.id.desc())
            } else if (pageable.sort.none { it.property == "id" }) {
                val primaryAscending = pageable.sort.firstOrNull()?.isAscending == true
                idQuery.orderBy(if (primaryAscending) post.id.asc() else post.id.desc())
            }
        }

        return idQuery
            .offset(pageable.offset)
            .limit(pageable.pageSize.toLong())
            .fetch()
            .filterNotNull()
    }

    private fun requiresAuthorSort(pageable: Pageable): Boolean = pageable.sort.any { it.property == "authorName" }

    private fun requiresHitCountSort(pageable: Pageable): Boolean = pageable.sort.any { it.property == "hitCount" }

    private fun requiresLikesCountSort(pageable: Pageable): Boolean = pageable.sort.any { it.property == "likesCount" }

    /**
     * id 목록 기반으로 Post + author를 로드하고, id 순서를 그대로 복원한다.
     */
    private fun fetchPostsByIds(ids: List<Long>): List<Post> {
        if (ids.isEmpty()) return emptyList()

        val rows =
            selectSummaryPostQuery()
                .where(post.id.`in`(ids))
                .fetch()
                .map(::toSummaryPost)

        if (rows.size <= 1) return rows

        val orderById = ids.withIndex().associate { (index, id) -> id to index }
        return rows.sortedBy { row -> orderById[row.id] ?: Int.MAX_VALUE }
    }

    private fun selectSummaryPostQuery(): JPAQuery<Tuple> =
        queryFactory
            .select(
                post.id,
                post.createdAt,
                post.modifiedAt,
                post.title,
                summaryContentExpr,
                post.version,
                post.published,
                post.listed,
                post.summaryText,
                post.summarySource,
                post.summaryContentHash,
                post.summaryAlgorithmVersion,
                post.summaryGeneratedAt,
                post.thumbnail,
                post.isTempDraft,
                post.likesCount,
                post.hitCount,
                post.scheduledAt,
                post.publishedAt,
                post.seriesName,
                post.seriesOrder,
                post.canonicalUrl,
                post.slug,
                post.author,
            ).from(post)
            .leftJoin(post.author)

    private fun toSummaryPost(tuple: Tuple): Post {
        val loadedAuthor = tuple.get(post.author)!!
        val loadedCreatedAt = tuple.get(post.createdAt)
        val loadedModifiedAt = tuple.get(post.modifiedAt)
        return Post(
            id = tuple.get(post.id)!!,
            author = loadedAuthor,
            title = tuple.get(post.title)!!,
            content = tuple.get(summaryContentExpr) ?: "",
            version = tuple.get(post.version),
            published = tuple.get(post.published)!!,
            listed = tuple.get(post.listed)!!,
            contentHtml = null,
            summaryText = tuple.get(post.summaryText),
            summarySource = tuple.get(post.summarySource) ?: PostSummarySource.NONE,
            summaryContentHash = tuple.get(post.summaryContentHash),
            summaryAlgorithmVersion = tuple.get(post.summaryAlgorithmVersion),
            summaryGeneratedAt = tuple.get(post.summaryGeneratedAt),
            thumbnail = tuple.get(post.thumbnail),
            isTempDraft = tuple.get(post.isTempDraft)!!,
            likesCount = tuple.get(post.likesCount)!!,
            hitCount = tuple.get(post.hitCount)!!,
            scheduledAt = tuple.get(post.scheduledAt),
            publishedAt = tuple.get(post.publishedAt),
            seriesName = tuple.get(post.seriesName),
            seriesOrder = tuple.get(post.seriesOrder),
            canonicalUrl = tuple.get(post.canonicalUrl),
            slug = tuple.get(post.slug),
        ).apply {
            loadedCreatedAt?.let { createdAt = it }
            loadedModifiedAt?.let { modifiedAt = it }
        }
    }

    private fun createCountQuery(builder: BooleanBuilder): JPAQuery<Long> =
        queryFactory
            .select(post.id.count())
            .from(post)
            .where(builder)

    /**
     * 공개 목록은 count 비용이 커서 모든 페이지에서 추정 total을 사용한다.
     * 마지막 페이지 판단은 `fetchedSize < pageSize`이면 확정하고, 그 외에는 다음 페이지 존재 가능성을 1건으로 표현한다.
     */
    private fun shouldSkipCountQuery(publicOnly: Boolean): Boolean = publicOnly

    private fun estimateTotalElements(
        pageable: Pageable,
        fetchedSize: Int,
    ): Long {
        val safeFetched = fetchedSize.coerceAtLeast(0)
        val safePageSize = pageable.pageSize.coerceAtLeast(1)
        val consumed = pageable.offset + safeFetched
        return if (safeFetched < safePageSize) consumed else consumed + 1L
    }

    override fun updateHitCount(
        targetPost: Post,
        hitCount: Int,
        hitCountAttr: PostAttr?,
    ) {
        updatePostCounterWithDetach(
            targetPost = targetPost,
            counterValue = hitCount,
            counterAttr = hitCountAttr,
            counterPath = post.hitCount,
            attrPath = post.hitCountAttr,
        )
    }

    override fun updateHitCountById(
        postId: Long,
        hitCount: Int,
    ) {
        updatePostCounterColumnById(
            postId = postId,
            counterColumn = "hit_count",
            attrColumn = "hit_count_attr_id",
            attrName = "hitCount",
            counterValue = hitCount,
        )
    }

    override fun updateLikesCount(
        targetPost: Post,
        likesCount: Int,
        likesCountAttr: PostAttr?,
    ) {
        updatePostCounterWithDetach(
            targetPost = targetPost,
            counterValue = likesCount,
            counterAttr = likesCountAttr,
            counterPath = post.likesCount,
            attrPath = post.likesCountAttr,
        )
    }

    override fun updateLikesCountById(
        postId: Long,
        likesCount: Int,
    ) {
        updatePostCounterColumnById(
            postId = postId,
            counterColumn = "likes_count",
            attrColumn = "likes_count_attr_id",
            attrName = "likesCount",
            counterValue = likesCount,
        )
    }

    override fun lockByIdForUpdate(postId: Long) {
        entityManager
            ?.createNativeQuery("SELECT id FROM post WHERE id = :postId FOR UPDATE")
            ?.setParameter("postId", postId)
            ?.resultList
    }

    private fun updatePostCounterWithDetach(
        targetPost: Post,
        counterValue: Int,
        counterAttr: PostAttr?,
        counterPath: NumberPath<Int>,
        attrPath: QPostAttr,
    ) {
        // Hibernate auto-flush 및 AuditingEntityListener가 post.modifiedAt을 변경하거나
        // 중복 UPDATE를 실행하지 않도록 영속성 컨텍스트에서 분리한 뒤 명시적으로 SQL을 실행한다.
        val em = entityManager
        if (em != null) {
            if (targetPost.id > 0L && em.contains(targetPost)) {
                em.detach(targetPost)
            }
            if (counterAttr != null && counterAttr.id > 0L && em.contains(counterAttr)) {
                em.detach(counterAttr)
            }
            if (counterAttr != null && counterAttr.id > 0L) {
                em
                    .createNativeQuery(
                        """
                        update post_attr
                        set int_value = :counterValue,
                            modified_at = now()
                        where id = :id
                          and int_value is distinct from :counterValue
                        """.trimIndent(),
                    ).setParameter("counterValue", counterValue)
                    .setParameter("id", counterAttr.id)
                    .executeUpdate()
            }
        }
        val updateClause =
            queryFactory
                .update(post)
                .set(counterPath, counterValue)
        if (counterAttr != null) {
            updateClause.set(attrPath, counterAttr)
        }
        updateClause.where(post.id.eq(targetPost.id)).execute()
    }

    private fun updatePostCounterColumnById(
        postId: Long,
        counterColumn: String,
        attrColumn: String,
        attrName: String,
        counterValue: Int,
    ) {
        entityManager
            ?.createNativeQuery(
                """
                update post
                set $counterColumn = :counterValue,
                    $attrColumn = coalesce(
                        $attrColumn,
                        (
                            select a.id
                            from post_attr a
                            where a.subject_id = :postId
                              and a.name = :attrName
                            order by a.id asc
                            limit 1
                        )
                    )
                where id = :postId
                """.trimIndent(),
            )?.setParameter("counterValue", counterValue)
            ?.setParameter("postId", postId)
            ?.setParameter("attrName", attrName)
            ?.executeUpdate()
    }

    override fun findTempDraftsByAuthor(
        authorId: Long,
        limit: Int,
    ): List<Post> {
        val safeLimit = limit.coerceIn(1, 50)
        return selectSummaryPostQuery()
            .where(
                post.deletedAt.isNull,
                post.author.id.eq(authorId),
                post.isTempDraft.isTrue,
                post.published.isFalse,
            ).orderBy(post.modifiedAt.desc(), post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map(::toSummaryPost)
    }

    override fun findDueScheduledDraftIds(
        now: Instant,
        limit: Int,
    ): List<Long> {
        val safeLimit = limit.coerceIn(1, 100)
        return queryFactory
            .select(post.id)
            .from(post)
            .where(
                post.deletedAt.isNull,
                post.published.isFalse,
                post.isTempDraft.isFalse,
                post.scheduledAt.isNotNull,
                post.scheduledAt.loe(now),
            ).orderBy(post.scheduledAt.asc(), post.id.asc())
            .limit(safeLimit.toLong())
            .fetch()
            .filterNotNull()
    }

    override fun findPublishedSeriesPosts(
        seriesName: String,
        limit: Int,
    ): List<PublicSeriesPostItemDto> = metadataQueryDelegate.findPublishedSeriesPosts(seriesName, limit)

    override fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection> = metadataQueryDelegate.findPublicSeriesArchiveRows()

    override fun findPublicSeriesPostTags(): Map<Long, List<String>> = metadataQueryDelegate.findPublicSeriesPostTags(entityManager)

    override fun findDistinctSeriesNamesByAuthor(
        authorId: Long,
        limit: Int,
    ): List<String> = metadataQueryDelegate.findDistinctSeriesNamesByAuthor(authorId, limit)

    companion object {
        private val summaryContentExpr: Expression<String> =
            Expressions.stringTemplate(
                "case when {0} is not null and {0} <> '' then substring({1}, 1, 4096) else substring({1}, 1, 16384) end",
                post.thumbnail,
                post.content,
            )
    }
}
