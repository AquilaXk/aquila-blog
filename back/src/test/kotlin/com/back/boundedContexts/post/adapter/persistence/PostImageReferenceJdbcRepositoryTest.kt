package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.model.PostImageReference
import com.back.global.app.AppConfig
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.ArgumentMatchers.any
import org.mockito.ArgumentMatchers.anyInt
import org.mockito.ArgumentMatchers.anyList
import org.mockito.ArgumentMatchers.anyString
import org.mockito.ArgumentMatchers.eq
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.times
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.ParameterizedPreparedStatementSetter
import org.springframework.jdbc.core.RowMapper
import java.sql.PreparedStatement
import java.sql.ResultSet

@DisplayName("PostImageReferenceJdbcRepository 테스트")
class PostImageReferenceJdbcRepositoryTest {
    private val jdbcTemplate = mock(JdbcTemplate::class.java)
    private val repository = PostImageReferenceJdbcRepository(jdbcTemplate)

    @org.junit.jupiter.api.BeforeEach
    fun initAppConfig() {
        AppConfig("http://localhost:8080", "http://localhost:3000")
    }

    @Test
    fun `existsByPostIdAndObjectKey - 올바른 인자 전달 시 쿼리 결과를 반환한다`() {
        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq(10L),
                eq("posts/test.png"),
            ),
        ).thenReturn(1L)

        val exists = repository.existsByPostIdAndObjectKey(10L, "posts/test.png")
        assertThat(exists).isTrue()

        val notExists = repository.existsByPostIdAndObjectKey(-1L, "posts/test.png")
        assertThat(notExists).isFalse()

        val blankKey = repository.existsByPostIdAndObjectKey(10L, "")
        assertThat(blankKey).isFalse()

        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq(10L),
                eq("posts/null.png"),
            ),
        ).thenReturn(null)
        val nullResult = repository.existsByPostIdAndObjectKey(10L, "posts/null.png")
        assertThat(nullResult).isFalse()
    }

    @Test
    fun `existsByObjectKey - 올바른 인자 전달 시 쿼리 결과를 반환한다`() {
        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq("posts/test.png"),
            ),
        ).thenReturn(1L)

        val exists = repository.existsByObjectKey("posts/test.png")
        assertThat(exists).isTrue()

        val blankKey = repository.existsByObjectKey("   ")
        assertThat(blankKey).isFalse()

        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq("posts/null.png"),
            ),
        ).thenReturn(null)
        val nullResult = repository.existsByObjectKey("posts/null.png")
        assertThat(nullResult).isFalse()
    }

    @Test
    fun `findFirstReferencingPostId 및 공개 또는 작성자 참조 여부를 조회한다`() {
        `when`(
            jdbcTemplate.queryForList(
                anyString(),
                eq(Long::class.java),
                eq("posts/shared.png"),
            ),
        ).thenReturn(listOf(42L))
        assertThat(repository.findFirstReferencingPostId("posts/shared.png")).isEqualTo(42L)
        assertThat(repository.findFirstReferencingPostId("")).isNull()

        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq("posts/public.png"),
            ),
        ).thenReturn(1L)
        assertThat(repository.existsPublicPostByObjectKey("posts/public.png")).isTrue()
        assertThat(repository.existsPublicPostByObjectKey("   ")).isFalse()

        `when`(
            jdbcTemplate.queryForObject(
                anyString(),
                eq(Long::class.java),
                eq("posts/null-public.png"),
            ),
        ).thenReturn(null)
        assertThat(repository.existsPublicPostByObjectKey("posts/null-public.png")).isFalse()
    }

    @Test
    fun `replacePostImageReferences - 기존 키 삭제 후 신규 키를 batchUpdate 한다`() {
        val ps = mock(PreparedStatement::class.java)
        `when`(
            jdbcTemplate.batchUpdate(
                anyString(),
                anyList(),
                anyInt(),
                any<ParameterizedPreparedStatementSetter<String>>(),
            ),
        ).thenAnswer { invocation ->
            val setter = invocation.getArgument<ParameterizedPreparedStatementSetter<String>>(3)
            setter.setValues(ps, "posts/1.png")
            arrayOf(intArrayOf(1))
        }

        repository.replacePostImageReferences(10L, listOf("posts/1.png", "posts/2.png", "  posts/1.png  ", ""))

        verify(jdbcTemplate, times(1)).update(anyString(), eq(10L))
        verify(ps, times(1)).setLong(1, 10L)
        verify(ps, times(1)).setString(2, "posts/1.png")

        // postId <= 0L early return
        repository.replacePostImageReferences(0L, listOf("posts/1.png"))
        verify(jdbcTemplate, times(1)).update(anyString(), eq(10L))
    }

    @Test
    fun `replacePostImageReferences - 빈 키 목록인 경우 DELETE만 수행한다`() {
        repository.replacePostImageReferences(10L, emptyList())

        verify(jdbcTemplate, times(1)).update(anyString(), eq(10L))
        verify(jdbcTemplate, never()).batchUpdate(
            anyString(),
            anyList(),
            anyInt(),
            any<ParameterizedPreparedStatementSetter<String>>(),
        )
    }

    @Test
    fun `deletePostImageReferences - post_id 기준 삭제를 수행한다`() {
        repository.deletePostImageReferences(10L)
        verify(jdbcTemplate, times(1)).update(anyString(), eq(10L))

        repository.deletePostImageReferences(0L)
        verify(jdbcTemplate, times(1)).update(anyString(), eq(10L))
    }

    @Test
    fun `PostImageReference model entity 생성 및 프로퍼티 검증`() {
        val refWithDefaults =
            PostImageReference(
                postId = 10L,
                objectKey = "posts/image.png",
            )
        assertThat(refWithDefaults.id).isEqualTo(0L)
        assertThat(refWithDefaults.postId).isEqualTo(10L)
        assertThat(refWithDefaults.objectKey).isEqualTo("posts/image.png")
        assertThat(refWithDefaults.uploadedFileId).isNull()

        val refWithAllArgs =
            PostImageReference(
                id = 99L,
                postId = 20L,
                objectKey = "posts/custom.jpg",
                uploadedFileId = 123L,
            )
        assertThat(refWithAllArgs.id).isEqualTo(99L)
        assertThat(refWithAllArgs.postId).isEqualTo(20L)
        assertThat(refWithAllArgs.objectKey).isEqualTo("posts/custom.jpg")
        assertThat(refWithAllArgs.uploadedFileId).isEqualTo(123L)
    }

    @Test
    fun `findObjectKeysByPostId - 키 목록을 조회한다`() {
        val rs = mock(ResultSet::class.java)
        `when`(rs.getString("object_key")).thenReturn("posts/1.png")

        `when`(
            jdbcTemplate.query(
                anyString(),
                any<RowMapper<String>>(),
                eq(10L),
            ),
        ).thenAnswer { invocation ->
            val rowMapper = invocation.getArgument<RowMapper<String>>(1)
            listOf(rowMapper.mapRow(rs, 1))
        }

        val keys = repository.findObjectKeysByPostId(10L)
        assertThat(keys).containsExactly("posts/1.png")

        val emptyKeys = repository.findObjectKeysByPostId(-1L)
        assertThat(emptyKeys).isEmpty()
    }

    @Test
    fun `findImageMetadataByPostId - object_key 단일 배치 조인과 thumbnail 키 조회 및 정규화를 처리한다`() {
        val rs1 = mock(ResultSet::class.java)
        `when`(rs1.getString("object_key")).thenReturn("posts/2026/12/b-hero.webp")
        `when`(rs1.getInt("width")).thenReturn(1200)
        `when`(rs1.getInt("height")).thenReturn(630)
        `when`(rs1.getString("thumb_hash")).thenReturn("hashHero123")

        val rs2 = mock(ResultSet::class.java)
        `when`(rs2.getString("object_key")).thenReturn("posts/2026/12/a-avif.avif")
        `when`(rs2.getInt("width")).thenReturn(800)
        `when`(rs2.getInt("height")).thenReturn(600)
        `when`(rs2.getString("thumb_hash")).thenReturn("   ")

        val capturedSql = mutableListOf<String>()
        `when`(
            jdbcTemplate.query(
                anyString(),
                any<RowMapper<Pair<String, PostImageMetadataDto>>>(),
                eq(10L),
                eq("posts/2026/12/thumb.webp"),
            ),
        ).thenAnswer { invocation ->
            capturedSql += invocation.getArgument<String>(0)
            val mapper = invocation.getArgument<RowMapper<Pair<String, PostImageMetadataDto>>>(1)
            listOf(mapper.mapRow(rs1, 0), mapper.mapRow(rs2, 1))
        }

        val metadata = repository.findImageMetadataByPostId(10L, "/post/api/v1/images/posts/2026/12/thumb.webp?x=50&y=50")

        assertThat(capturedSql.single())
            .contains("ON uf.object_key = pir.object_key")
            .doesNotContain("uploaded_file_id")
        assertThat(metadata.keys).containsExactly(
            "/post/api/v1/images/posts/2026/12/a-avif.avif",
            "/post/api/v1/images/posts/2026/12/b-hero.webp",
        )
        assertThat(metadata["/post/api/v1/images/posts/2026/12/a-avif.avif"])
            .isEqualTo(PostImageMetadataDto(width = 800, height = 600, thumbHash = null))
        assertThat(metadata["/post/api/v1/images/posts/2026/12/b-hero.webp"])
            .isEqualTo(PostImageMetadataDto(width = 1200, height = 630, thumbHash = "hashHero123"))

        `when`(
            jdbcTemplate.query(
                anyString(),
                any<RowMapper<Pair<String, PostImageMetadataDto>>>(),
                eq(-1L),
                eq("posts/2026/12/raw-key.webp"),
            ),
        ).thenReturn(emptyList())
        assertThat(repository.findImageMetadataByPostId(-1L, "posts/2026/12/raw-key.webp?w=400")).isEmpty()

        val previousBackUrl = AppConfig.siteBackUrl
        val previousFrontUrl = AppConfig.siteFrontUrl
        try {
            AppConfig("https://api.example.com", previousFrontUrl)
            `when`(
                jdbcTemplate.query(
                    anyString(),
                    any<RowMapper<Pair<String, PostImageMetadataDto>>>(),
                    eq(20L),
                    eq("posts/2026/12/full.png"),
                ),
            ).thenReturn(emptyList())
            assertThat(
                repository.findImageMetadataByPostId(
                    20L,
                    "https://api.example.com/post/api/v1/images/posts/2026/12/full.png#frag",
                ),
            ).isEmpty()
        } finally {
            AppConfig(previousBackUrl, previousFrontUrl)
        }

        `when`(
            jdbcTemplate.query(
                anyString(),
                any<RowMapper<Pair<String, PostImageMetadataDto>>>(),
                eq(30L),
                eq(""),
            ),
        ).thenReturn(emptyList())
        assertThat(repository.findImageMetadataByPostId(30L, "https://external.cdn.example/img.png")).isEmpty()
        assertThat(repository.findImageMetadataByPostId(30L, "/assets/static.webp")).isEmpty()
        assertThat(repository.findImageMetadataByPostId(30L, "   ")).isEmpty()
        assertThat(repository.findImageMetadataByPostId(0L, null)).isEmpty()
        assertThat(repository.findImageMetadataByPostId(0L, "???")).isEmpty()

        verify(jdbcTemplate, never()).query(anyString(), any<RowMapper<*>>(), eq(0L), eq(""))
    }
}
