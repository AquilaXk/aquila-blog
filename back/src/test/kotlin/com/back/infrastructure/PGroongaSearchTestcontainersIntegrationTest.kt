package com.back.infrastructure

import com.back.boundedContexts.post.adapter.persistence.PGroongaQueryUtils
import com.back.boundedContexts.post.adapter.persistence.PostPGroongaSearchExecutor
import com.back.standard.dto.post.type1.PostSearchSortType1
import jakarta.persistence.EntityManagerFactory
import org.flywaydb.core.Flyway
import org.hibernate.cfg.AvailableSettings
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Sort
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.orm.jpa.JpaTransactionManager
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean
import org.springframework.orm.jpa.SharedEntityManagerCreator
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers

@Testcontainers(disabledWithoutDocker = true)
@DisplayName("PGroonga 전문검색·pgroonga_score·하이라이트 스니펫·패싯 Testcontainers 통합 테스트")
class PGroongaSearchTestcontainersIntegrationTest {
    companion object {
        @Container
        private val postgres =
            PostgreSQLContainer(
                PostgresTestcontainersImage.dockerImageName(),
            ).apply {
                withDatabaseName("blog_pgroonga_search")
                withUsername("postgres")
                withPassword("postgres")
            }

        private lateinit var emf: EntityManagerFactory
        private lateinit var jdbcTemplate: JdbcTemplate
        private lateinit var transactionTemplate: TransactionTemplate
        private lateinit var executor: PostPGroongaSearchExecutor

        @JvmStatic
        @BeforeAll
        fun initDb() {
            val dataSource = DriverManagerDataSource(postgres.jdbcUrl, postgres.username, postgres.password)
            Flyway
                .configure()
                .dataSource(dataSource)
                .locations("classpath:db/migration-test")
                .baselineOnMigrate(true)
                .validateOnMigrate(true)
                .load()
                .migrate()

            jdbcTemplate = JdbcTemplate(dataSource)

            val factoryBean =
                LocalContainerEntityManagerFactoryBean().apply {
                    this.dataSource = dataSource
                    jpaVendorAdapter = HibernateJpaVendorAdapter()
                    setPackagesToScan("com.back.never_scan_placeholder")
                    setJpaPropertyMap(
                        mapOf(
                            AvailableSettings.DIALECT to "org.hibernate.dialect.PostgreSQLDialect",
                            AvailableSettings.HBM2DDL_AUTO to "none",
                        ),
                    )
                    afterPropertiesSet()
                }
            emf = factoryBean.getObject()!!
            val txManager = JpaTransactionManager(emf)
            transactionTemplate = TransactionTemplate(txManager)
            executor = PostPGroongaSearchExecutor(SharedEntityManagerCreator.createSharedEntityManager(emf))
        }

        @JvmStatic
        @AfterAll
        fun closeEmf() {
            if (::emf.isInitialized) {
                emf.close()
            }
        }
    }

    @BeforeEach
    fun seedPosts() {
        jdbcTemplate.execute("TRUNCATE TABLE post_tag_index, post, member CASCADE")
        jdbcTemplate.update(
            "INSERT INTO member (id, login_id, nickname, api_key) VALUES (1, 'pg-tester', 'pg-tester', 'pg-key')",
        )

        // id=1: 다중 토큰 AND 매칭 + 고빈도(pgroonga_score 최상), 오래된 시각
        insertPost(
            id = 1L,
            title = "아키텍처 노트",
            content = "kotlin coroutines 기반 비동기 처리. kotlin coroutines 실전 패턴과 coroutines kotlin 스케줄러 <script>alert(1)</script>",
            seriesName = "Kotlin-Deep",
            createdAt = "2026-10-01 00:00:00+00",
        )
        // id=2: 다중 토큰 AND 매칭 + 저빈도, 더 최신 시각
        insertPost(
            id = 2L,
            title = "메모",
            content = "간단히 kotlin 과 coroutines 를 한 번 언급한 메모",
            seriesName = "Kotlin-Deep",
            createdAt = "2026-11-15 00:00:00+00",
        )
        // id=3: 단일 토큰 OR 매칭(kotlin만), 가장 최신 시각 + 조회수 높음
        insertPost(
            id = 3L,
            title = "최신 kotlin 단일 토픽",
            content = "이 글은 kotlin 만 다룬다",
            seriesName = "Kotlin-Basics",
            createdAt = "2026-12-01 00:00:00+00",
        )
        // id=4: 미공개(published=false) — 검색·패싯 모두에서 제외되어야 함
        insertPost(
            id = 4L,
            title = "비공개 kotlin coroutines",
            content = "kotlin coroutines 초안",
            seriesName = "Kotlin-Deep",
            published = false,
            createdAt = "2026-12-02 00:00:00+00",
        )

        jdbcTemplate.batchUpdate(
            "INSERT INTO post_tag_index (post_id, tag) VALUES (?, ?)",
            listOf(
                arrayOf<Any>(1L, "backend"),
                arrayOf<Any>(1L, "async"),
                arrayOf<Any>(2L, "notes"),
                arrayOf<Any>(3L, "backend"),
                arrayOf<Any>(4L, "backend"),
            ),
        )
    }

    @Test
    fun `pgroonga index ranks multi-token AND before OR and orders same-tier ties by real pgroonga_score`() {
        val plan = PGroongaQueryUtils.buildPlan("kotlin coroutines")
        val pageable = PageRequest.of(0, 10, Sort.by(Sort.Order.desc(PostSearchSortType1.RELEVANCE.property)))

        val result =
            transactionTemplate.execute {
                executor.findPublicSearchIds(plan, safeTagToken = null, safeSeries = "", pageable = pageable)
            }

        assertEquals(listOf(1L, 2L, 3L), result.ids)
        assertFalse(result.hasMore)
    }

    @Test
    fun `pgroonga_snippet_html produces escaped highlight snippets and facets respect tag and series filters`() {
        val plan = PGroongaQueryUtils.buildPlan("kotlin coroutines")

        val snippets =
            transactionTemplate.execute {
                executor.findSearchHighlightSnippets(plan, listOf(1L, 2L))
            }

        val hit1 = snippets[1L].orEmpty()
        assertTrue(hit1.contains("<mark>kotlin</mark>"))
        assertTrue(hit1.contains("<mark>coroutines</mark>"))
        assertFalse(hit1.contains("<script>"))
        assertTrue(hit1.contains("&lt;script&gt;alert(1)&lt;/script&gt;"))

        val allFacets =
            transactionTemplate.execute {
                executor.findPublicSearchFacets(plan, safeTagToken = null, safeSeries = "")
            }
        assertEquals(3L, allFacets.totalPosts)
        assertEquals(mapOf("backend" to 2, "async" to 1, "notes" to 1), allFacets.tags.associate { it.tag to it.count })
        assertEquals(
            mapOf("Kotlin-Deep" to 2L, "Kotlin-Basics" to 1L),
            allFacets.series.associate { it.seriesName to it.count },
        )

        val emptyQueryFacets =
            transactionTemplate.execute {
                executor.findPublicSearchFacets(PGroongaQueryUtils.buildPlan(""), safeTagToken = null, safeSeries = "")
            }
        assertEquals(3L, emptyQueryFacets.totalPosts)
        assertEquals(allFacets.tags, emptyQueryFacets.tags)
        assertEquals(allFacets.series, emptyQueryFacets.series)

        val zeroMatchFacets =
            transactionTemplate.execute {
                executor.findPublicSearchFacets(
                    PGroongaQueryUtils.buildPlan("nonexistenttokenxyz999"),
                    safeTagToken = null,
                    safeSeries = "",
                )
            }
        assertEquals(0L, zeroMatchFacets.totalPosts)
        assertTrue(zeroMatchFacets.tags.isEmpty())
        assertTrue(zeroMatchFacets.series.isEmpty())

        val filtered =
            transactionTemplate.execute {
                executor.findPublicSearchIds(
                    plan = plan,
                    safeTagToken = "backend",
                    safeSeries = "Kotlin-Deep",
                    pageable = PageRequest.of(0, 10, Sort.by(Sort.Order.desc(PostSearchSortType1.RELEVANCE.property))),
                )
            }
        assertEquals(listOf(1L), filtered.ids)
    }

    @Test
    fun `malicious or punctuation-only queries fail closed cleanly inside PostgreSQL`() {
        listOf("\"\"\"(((***)))", "' OR 1=1 --", "\u0000\u0007", "!@#$%^&*()").forEach { raw ->
            val plan = PGroongaQueryUtils.buildPlan(raw)
            val result =
                transactionTemplate.execute {
                    executor.findPublicSearchIds(
                        plan = plan,
                        safeTagToken = null,
                        safeSeries = "",
                        pageable = PageRequest.of(0, 10),
                    )
                }
            assertTrue(result.ids.isEmpty(), "Expected empty result for hostile query: $raw")
        }
    }

    private fun insertPost(
        id: Long,
        title: String,
        content: String,
        seriesName: String? = null,
        published: Boolean = true,
        listed: Boolean = true,
        createdAt: String,
    ) {
        jdbcTemplate.update(
            """
            INSERT INTO post (
                id,
                author_id,
                title,
                content,
                published,
                listed,
                is_temp_draft,
                series_name,
                created_at,
                modified_at,
                version
            ) VALUES (?, 1, ?, ?, ?, ?, FALSE, ?, ?::timestamptz, ?::timestamptz, 0)
            """.trimIndent(),
            id,
            title,
            content,
            published,
            listed,
            seriesName,
            createdAt,
            createdAt,
        )
    }
}
