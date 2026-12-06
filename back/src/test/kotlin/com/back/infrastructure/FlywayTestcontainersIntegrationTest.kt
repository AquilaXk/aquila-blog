package com.back.infrastructure

import com.back.boundedContexts.post.adapter.persistence.PostSlugHistoryJdbcRepository
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import org.flywaydb.core.Flyway
import org.flywaydb.database.postgresql.PostgreSQLConfigurationExtension
import org.junit.jupiter.api.Assertions.assertTimeoutPreemptively
import org.junit.jupiter.api.MethodOrderer
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestMethodOrder
import org.junit.jupiter.api.function.ThrowingSupplier
import org.junit.jupiter.api.io.TempDir
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.yaml.snakeyaml.Yaml
import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager
import java.sql.SQLException
import java.text.Normalizer
import java.time.Duration
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@Testcontainers(disabledWithoutDocker = true)
@TestMethodOrder(MethodOrderer.OrderAnnotation::class)
class FlywayTestcontainersIntegrationTest {
    companion object {
        @Container
        private val postgres =
            PostgreSQLContainer(
                PostgresTestcontainersImage.dockerImageName(),
            ).apply {
                withDatabaseName("blog_testcontainers")
                withUsername("postgres")
                withPassword("postgres")
            }
    }

    private fun flyway(): Flyway =
        Flyway
            .configure()
            .dataSource(postgres.jdbcUrl, postgres.username, postgres.password)
            .locations("classpath:db/migration-test")
            .baselineOnMigrate(true)
            .validateOnMigrate(true)
            .load()

    @Test
    @Order(1)
    fun `fresh postgres container applies flyway baseline and creates core tables`() {
        val result = flyway().migrate()
        assertTrue(result.migrationsExecuted >= 1)

        postgres.createConnection("").use { conn ->
            assertTrue(hasTable(conn, "member"))
            assertTrue(hasTable(conn, "post"))
            assertTrue(hasTable(conn, "post_slug_history"))
            assertTrue(hasTable(conn, "post_revision"))
            assertTrue(hasTable(conn, "task"))
            assertTrue(hasTable(conn, "uploaded_file"))
        }
    }

    @Test
    @Order(2)
    fun `flyway migration is idempotent and pgroonga extension remains enabled`() {
        flyway().migrate()
        val second = flyway().migrate()
        assertEquals(0, second.migrationsExecuted)

        postgres.createConnection("").use { conn ->
            assertTrue(hasExtension(conn, "pgroonga"))
        }
    }

    @Test
    @Order(3)
    fun `production concurrent operational index migration rebuilds invalid remnant without advisory lock self deadlock`(
        @TempDir concurrentDir: Path,
    ) {
        val concurrentDbName = "blog_testcontainers_concurrent"
        postgres.createConnection("").use { adminConn ->
            adminConn.autoCommit = true
            adminConn.createStatement().use { stmt ->
                stmt.execute("DROP DATABASE IF EXISTS $concurrentDbName")
                stmt.execute("CREATE DATABASE $concurrentDbName")
            }
        }
        val concurrentJdbcUrl = postgres.jdbcUrl.replace("/blog_testcontainers", "/$concurrentDbName")
        Flyway
            .configure()
            .dataSource(concurrentJdbcUrl, postgres.username, postgres.password)
            .locations("classpath:db/migration-test")
            .target("20260923.02")
            .baselineOnMigrate(true)
            .validateOnMigrate(true)
            .load()
            .migrate()

        createInvalidRemnantIndex(concurrentJdbcUrl)
        openConnection(concurrentJdbcUrl).use { conn ->
            val (indisvalid, _) = indexState(conn, "post_idx_public_listed_active_created_at_id_desc")
            assertFalse(indisvalid)
        }

        val migrationFileName = "V20261114_01__add_missing_operational_indexes_concurrently.sql"
        val migrationSourceDir = Path.of("src/main/resources/db/migration")
        Files.copy(migrationSourceDir.resolve(migrationFileName), concurrentDir.resolve(migrationFileName))
        Files.copy(
            migrationSourceDir.resolve("$migrationFileName.conf"),
            concurrentDir.resolve("$migrationFileName.conf"),
        )

        val transactionalLock = readProdTransactionalLock()
        val hikariConfig =
            HikariConfig().apply {
                jdbcUrl = concurrentJdbcUrl
                username = postgres.username
                password = postgres.password
                isAutoCommit = false
                maximumPoolSize = 4
            }

        HikariDataSource(hikariConfig).use { dataSource ->
            val flywayConfig =
                Flyway
                    .configure()
                    .dataSource(dataSource)
                    .locations("classpath:db/migration-test", "filesystem:$concurrentDir")
                    .target("20261114.01")
                    .baselineOnMigrate(true)
                    .validateOnMigrate(true)
                    .apply {
                        getConfigurationExtension(PostgreSQLConfigurationExtension::class.java)
                            .isTransactionalLock = transactionalLock
                    }
            val result =
                assertTimeoutPreemptively(
                    Duration.ofSeconds(10),
                    ThrowingSupplier {
                        flywayConfig.load().migrate()
                    },
                )
            assertEquals(1, result.migrationsExecuted)
            assertEquals("20261114.01", result.targetSchemaVersion)
        }

        val expectedIndexes =
            listOf(
                "post_idx_public_listed_active_created_at_id_desc",
                "post_idx_public_listed_active_hit_count_id_desc",
                "post_idx_public_listed_active_likes_count_id_desc",
                "post_idx_active_modified_at_id_desc",
                "post_tag_index_idx_tag_lower_post_id",
                "post_attr_idx_name_modified_at_desc",
                "member_session_idx_revoked_at_id_asc",
                "cloud_file_idx_owner_active_created_id_desc",
                "cloud_file_idx_active_object_key_pattern",
                "cloud_video_upload_session_idx_status_modified_id",
            )
        openConnection(concurrentJdbcUrl).use { conn ->
            expectedIndexes.forEach { indexName ->
                val (indisvalid, indisready) = indexState(conn, indexName)
                assertTrue(indisvalid, "Expected index $indexName to be indisvalid=true")
                assertTrue(indisready, "Expected index $indexName to be indisready=true")
            }
        }
    }

    @Test
    @Order(4)
    fun `cleanup migration removes retired recommendFeatureStoreV1 rows while preserving other post attributes`() {
        val migrationFile = "V20261202_03__cleanup_post_recommend_feature_store.sql"
        val prodSql = Files.readString(Path.of("src/main/resources/db/migration/$migrationFile"))
        val testSql = Files.readString(Path.of("src/main/resources/db/migration-test/$migrationFile"))
        assertEquals(prodSql, testSql, "Expected prod and test cleanup migrations to stay identical")

        val cleanupDbName = "blog_testcontainers_cleanup"
        postgres.createConnection("").use { adminConn ->
            adminConn.autoCommit = true
            adminConn.createStatement().use { stmt ->
                stmt.execute("DROP DATABASE IF EXISTS $cleanupDbName")
                stmt.execute("CREATE DATABASE $cleanupDbName")
            }
        }
        val cleanupJdbcUrl = postgres.jdbcUrl.replace("/blog_testcontainers", "/$cleanupDbName")
        Flyway
            .configure()
            .dataSource(cleanupJdbcUrl, postgres.username, postgres.password)
            .locations("classpath:db/migration-test")
            .target("20261202.02")
            .baselineOnMigrate(true)
            .validateOnMigrate(true)
            .load()
            .migrate()

        openConnection(cleanupJdbcUrl).use { conn ->
            conn.autoCommit = false
            conn.createStatement().use { stmt ->
                stmt.execute(
                    "INSERT INTO member (id, login_id, nickname, api_key) VALUES (1, 'cleanup-tester', 'tester', 'cleanup-key')",
                )
                stmt.execute(
                    "INSERT INTO post (id, author_id, title, content) VALUES (1, 1, 'cleanup title', 'cleanup content')",
                )
                stmt.execute(
                    "INSERT INTO post_attr (id, subject_id, name, int_value, str_value) VALUES (1, 1, 'recommendFeatureStoreV1', 0, '{}')",
                )
                stmt.execute(
                    "INSERT INTO post_attr (id, subject_id, name, int_value, str_value) VALUES (2, 1, 'hitCount', 42, NULL)",
                )
            }
            conn.commit()
        }

        val cleanupResult =
            Flyway
                .configure()
                .dataSource(cleanupJdbcUrl, postgres.username, postgres.password)
                .locations("classpath:db/migration-test")
                .target("20261202.03")
                .baselineOnMigrate(true)
                .validateOnMigrate(true)
                .load()
                .migrate()
        assertEquals(1, cleanupResult.migrationsExecuted)
        assertEquals("20261202.03", cleanupResult.targetSchemaVersion)

        openConnection(cleanupJdbcUrl).use { conn ->
            conn.createStatement().use { stmt ->
                stmt.executeQuery("SELECT COUNT(*) FROM post_attr WHERE name = 'recommendFeatureStoreV1'").use { rs ->
                    rs.next()
                    assertEquals(0, rs.getInt(1))
                }
                stmt.executeQuery("SELECT COUNT(*) FROM post_attr WHERE name = 'hitCount'").use { rs ->
                    rs.next()
                    assertEquals(1, rs.getInt(1))
                }
            }
        }
    }

    @Test
    @Order(5)
    fun `slug migrations backfill deterministic deduplicated slugs and build concurrent indexes`(
        @TempDir concurrentDir: Path,
    ) {
        val v4File = "V20261202_04__add_post_slug_and_history.sql"
        val prodV4Sql = Files.readString(Path.of("src/main/resources/db/migration/$v4File"))
        val testV4Sql = Files.readString(Path.of("src/main/resources/db/migration-test/$v4File"))
        assertEquals(prodV4Sql, testV4Sql, "Expected prod and test slug backfill migrations to stay identical")

        val slugDbName = "blog_testcontainers_slug"
        postgres.createConnection("").use { adminConn ->
            adminConn.autoCommit = true
            adminConn.createStatement().use { stmt ->
                stmt.execute("DROP DATABASE IF EXISTS $slugDbName")
                stmt.execute("CREATE DATABASE $slugDbName")
            }
        }
        val slugJdbcUrl = postgres.jdbcUrl.replace("/blog_testcontainers", "/$slugDbName")
        Flyway
            .configure()
            .dataSource(slugJdbcUrl, postgres.username, postgres.password)
            .locations("classpath:db/migration-test")
            .target("20261202.03")
            .baselineOnMigrate(true)
            .validateOnMigrate(true)
            .load()
            .migrate()

        val nfdKoreanTitle = Normalizer.normalize("한글 NFD 테스트", Normalizer.Form.NFD)
        val longTitle = "a".repeat(170)
        val rows =
            listOf(
                Triple(1L, "Hello World!", false),
                Triple(2L, "Hello World!", false),
                Triple(3L, "Hello-World-2", false),
                Triple(4L, "한글 슬러그 테스트", false),
                Triple(5L, nfdKoreanTitle, false),
                Triple(6L, "123456", false),
                Triple(7L, "admin", false),
                Triple(8L, "sitemap", false),
                Triple(9L, "post-10", false),
                Triple(10L, "!!!???", false),
                Triple(11L, longTitle, false),
                Triple(12L, longTitle, false),
                Triple(13L, "Hello World!", true),
                Triple(14L, "Soft Deleted", true),
                Triple(15L, "Spring Boot - JPA Guide", false),
                Triple(16L, "a--b", false),
                Triple(17L, "Spring  Boot--JPA   Guide", false),
                Triple(18L, "---Leading--Trailing---", false),
            )
        openConnection(slugJdbcUrl).use { conn ->
            conn.autoCommit = false
            conn.createStatement().use { stmt ->
                stmt.execute(
                    "INSERT INTO member (id, login_id, nickname, api_key) VALUES (1, 'slug-tester', 'tester', 'slug-key')",
                )
            }
            conn
                .prepareStatement(
                    "INSERT INTO post (id, author_id, title, content, published, listed, deleted_at) " +
                        "VALUES (?, 1, ?, 'body', TRUE, TRUE, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)",
                ).use { ps ->
                    rows.forEach { (id, title, deleted) ->
                        ps.setLong(1, id)
                        ps.setString(2, title)
                        ps.setBoolean(3, deleted)
                        ps.addBatch()
                    }
                    ps.executeBatch()
                }
            conn.commit()
        }

        val v5FileName = "V20261202_05__add_post_slug_indexes_concurrently.sql"
        val testMigrationDir = Path.of("src/main/resources/db/migration-test")
        Files.list(testMigrationDir).use { stream ->
            stream
                .filter { path ->
                    val name = path.fileName.toString()
                    name.endsWith(".sql") &&
                        !name.startsWith("V20261202_04__") &&
                        !name.startsWith("V20261202_05__")
                }.forEach { source ->
                    Files.copy(source, concurrentDir.resolve(source.fileName))
                }
        }
        val migrationSourceDir = Path.of("src/main/resources/db/migration")
        Files.copy(migrationSourceDir.resolve(v4File), concurrentDir.resolve(v4File))
        Files.copy(migrationSourceDir.resolve(v5FileName), concurrentDir.resolve(v5FileName))
        Files.copy(
            migrationSourceDir.resolve("$v5FileName.conf"),
            concurrentDir.resolve("$v5FileName.conf"),
        )

        val transactionalLock = readProdTransactionalLock()
        val hikariConfig =
            HikariConfig().apply {
                jdbcUrl = slugJdbcUrl
                username = postgres.username
                password = postgres.password
                isAutoCommit = false
                maximumPoolSize = 4
            }

        HikariDataSource(hikariConfig).use { dataSource ->
            val flywayConfig =
                Flyway
                    .configure()
                    .dataSource(dataSource)
                    .locations("filesystem:$concurrentDir")
                    .target("20261202.05")
                    .baselineOnMigrate(true)
                    .validateOnMigrate(true)
                    .apply {
                        getConfigurationExtension(PostgreSQLConfigurationExtension::class.java)
                            .isTransactionalLock = transactionalLock
                    }
            val result =
                assertTimeoutPreemptively(
                    Duration.ofSeconds(10),
                    ThrowingSupplier {
                        flywayConfig.load().migrate()
                    },
                )
            assertEquals(2, result.migrationsExecuted)
            assertEquals("20261202.05", result.targetSchemaVersion)
        }

        val slugsById = mutableMapOf<Long, String?>()
        openConnection(slugJdbcUrl).use { conn ->
            conn.createStatement().use { stmt ->
                stmt.executeQuery("SELECT id, slug FROM post ORDER BY id ASC").use { rs ->
                    while (rs.next()) {
                        slugsById[rs.getLong("id")] = rs.getString("slug")
                    }
                }
            }
            listOf(
                "ux_post_slug_active",
                "ux_post_slug_history_slug",
                "idx_post_slug_history_post_id",
            ).forEach { indexName ->
                val (indisvalid, indisready) = indexState(conn, indexName)
                assertTrue(indisvalid, "Expected index $indexName to be indisvalid=true")
                assertTrue(indisready, "Expected index $indexName to be indisready=true")
            }

            conn.autoCommit = false
            conn.createStatement().use { stmt ->
                stmt.execute("INSERT INTO post_slug_history (post_id, slug) VALUES (1, 'old-hello-world')")
                val duplicateActiveFailed =
                    try {
                        stmt.execute("INSERT INTO post (id, author_id, title, content, slug) VALUES (99, 1, 'dup', 'body', 'hello-world')")
                        false
                    } catch (_: SQLException) {
                        true
                    }
                assertTrue(duplicateActiveFailed, "Expected ux_post_slug_active to reject duplicate active slug")
            }
            conn.rollback()

            conn.autoCommit = false
            conn.createStatement().use { stmt ->
                stmt.execute("INSERT INTO post_slug_history (post_id, slug) VALUES (1, 'history-cascade-check')")
                val duplicateHistoryFailed =
                    try {
                        stmt.execute("INSERT INTO post_slug_history (post_id, slug) VALUES (2, 'history-cascade-check')")
                        false
                    } catch (_: SQLException) {
                        true
                    }
                assertTrue(duplicateHistoryFailed, "Expected ux_post_slug_history_slug to reject duplicate history slug")
            }
            conn.rollback()
        }

        assertEquals("hello-world", slugsById[1L])
        assertEquals("hello-world-2", slugsById[2L])
        assertEquals("hello-world-2-2", slugsById[3L])
        assertEquals("한글-슬러그-테스트", slugsById[4L])
        assertEquals("한글-nfd-테스트", slugsById[5L])
        assertEquals("post-6", slugsById[6L])
        assertEquals("post-7", slugsById[7L])
        assertEquals("post-8", slugsById[8L])
        assertEquals("post-10", slugsById[9L])
        assertEquals("post-10-2", slugsById[10L])
        assertEquals("a".repeat(160), slugsById[11L])
        assertEquals("a".repeat(158) + "-2", slugsById[12L])
        assertNull(slugsById[13L])
        assertNull(slugsById[14L])
        assertEquals("spring-boot-jpa-guide", slugsById[15L])
        assertEquals("a-b", slugsById[16L])
        assertEquals("spring-boot-jpa-guide-2", slugsById[17L])
        assertEquals("leading-trailing", slugsById[18L])
        slugsById.values.filterNotNull().forEach { slug ->
            assertTrue(PostSlugPolicy.isValidCanonicalSlug(slug), "Expected canonical slug for $slug")
        }
        val slugRepo =
            PostSlugHistoryJdbcRepository(
                JdbcTemplate(DriverManagerDataSource(slugJdbcUrl, postgres.username, postgres.password)),
            )
        assertEquals(PostSlugResolution.Found(15L), slugRepo.resolvePublicSlug("spring-boot-jpa-guide"))
        assertEquals(PostSlugResolution.Found(16L), slugRepo.resolvePublicSlug("a-b"))
        assertEquals(PostSlugResolution.Found(17L), slugRepo.resolvePublicSlug("spring-boot-jpa-guide-2"))
        assertEquals(PostSlugResolution.Found(18L), slugRepo.resolvePublicSlug("leading-trailing"))
        assertEquals(PostSlugResolution.NotFound, slugRepo.resolvePublicSlug("spring-boot---jpa-guide"))
        assertEquals(PostSlugResolution.NotFound, slugRepo.resolvePublicSlug("a--b"))
    }

    private fun hasTable(
        conn: Connection,
        tableName: String,
    ): Boolean =
        conn
            .prepareStatement(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_name = ?
                )
                """.trimIndent(),
            ).use { stmt ->
                stmt.setString(1, tableName)
                stmt.executeQuery().use { rs ->
                    rs.next()
                    rs.getBoolean(1)
                }
            }

    private fun hasExtension(
        conn: Connection,
        extensionName: String,
    ): Boolean =
        conn
            .prepareStatement(
                """
                SELECT EXISTS (
                    SELECT 1 FROM pg_extension WHERE extname = ?
                )
                """.trimIndent(),
            ).use { stmt ->
                stmt.setString(1, extensionName)
                stmt.executeQuery().use { rs ->
                    rs.next()
                    rs.getBoolean(1)
                }
            }

    private fun readProdTransactionalLock(): Boolean {
        val root = Yaml().load<Map<String, Any>>(Files.readString(Path.of("src/main/resources/application-prod.yaml")))
        val spring = root["spring"] as? Map<*, *>
        val flyway = spring?.get("flyway") as? Map<*, *>
        val postgresql = flyway?.get("postgresql") as? Map<*, *>
        return postgresql?.get("transactional-lock") as? Boolean ?: true
    }

    private fun openConnection(jdbcUrl: String): Connection = DriverManager.getConnection(jdbcUrl, postgres.username, postgres.password)

    @Test
    @Order(6)
    fun `uploaded_file image metadata columns are added safely and allow nullable writes`() {
        flyway().migrate()

        postgres.createConnection("").use { conn ->
            val columns = mutableMapOf<String, Triple<String, Int?, String>>()
            conn
                .prepareStatement(
                    """
                    SELECT column_name, data_type, character_maximum_length, is_nullable
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'uploaded_file'
                      AND column_name IN ('width', 'height', 'thumb_hash')
                    """.trimIndent(),
                ).use { stmt ->
                    stmt.executeQuery().use { rs ->
                        while (rs.next()) {
                            val maxLen = rs.getObject("character_maximum_length")?.let { (it as Number).toInt() }
                            columns[rs.getString("column_name")] =
                                Triple(
                                    rs.getString("data_type"),
                                    maxLen,
                                    rs.getString("is_nullable"),
                                )
                        }
                    }
                }

            assertEquals(Triple("integer", null, "YES"), columns["width"])
            assertEquals(Triple("integer", null, "YES"), columns["height"])
            assertEquals(Triple("character varying", 64, "YES"), columns["thumb_hash"])

            conn.autoCommit = false
            val withMetaKey = "posts/2026/12/flyway-meta.webp"
            val nullMetaKey = "posts/2026/12/flyway-null.avif"
            conn
                .prepareStatement(
                    """
                    INSERT INTO public.uploaded_file (
                        id, object_key, bucket, content_type, file_size, purpose, status, width, height, thumb_hash
                    ) VALUES
                      (nextval('uploaded_file_seq'), ?, 'bucket', 'image/webp', 100, 'POST_IMAGE', 'TEMP', 1200, 800, 'thumb123'),
                      (nextval('uploaded_file_seq'), ?, 'bucket', 'image/avif', 200, 'POST_IMAGE', 'TEMP', NULL, NULL, NULL)
                    """.trimIndent(),
                ).use { stmt ->
                    stmt.setString(1, withMetaKey)
                    stmt.setString(2, nullMetaKey)
                    assertEquals(2, stmt.executeUpdate())
                }
            conn.rollback()
        }
    }

    @Test
    @Order(7)
    fun `drop cloud tables migration removes all cloud tables sequences and cloud delete tasks while preserving core schema`() {
        val migrationFile = "V20261207_01__drop_cloud_tables.sql"
        val prodSql = Files.readString(Path.of("src/main/resources/db/migration/$migrationFile"))
        val testSql = Files.readString(Path.of("src/main/resources/db/migration-test/$migrationFile"))
        assertEquals(prodSql, testSql, "Expected prod and test drop cloud migrations to stay identical")

        val dropDbName = "blog_testcontainers_drop_cloud"
        postgres.createConnection("").use { adminConn ->
            adminConn.autoCommit = true
            adminConn.createStatement().use { stmt ->
                stmt.execute("DROP DATABASE IF EXISTS $dropDbName")
                stmt.execute("CREATE DATABASE $dropDbName")
            }
        }
        val dropJdbcUrl = postgres.jdbcUrl.replace("/blog_testcontainers", "/$dropDbName")
        Flyway
            .configure()
            .dataSource(dropJdbcUrl, postgres.username, postgres.password)
            .locations("classpath:db/migration-test")
            .target("20261202.06")
            .baselineOnMigrate(true)
            .validateOnMigrate(true)
            .load()
            .migrate()

        openConnection(dropJdbcUrl).use { conn ->
            conn.autoCommit = false
            conn.createStatement().use { stmt ->
                stmt.execute(
                    "INSERT INTO member (id, login_id, nickname, api_key) VALUES (1, 'cloud-drop-tester', 'tester', 'cloud-drop-key')",
                )
                stmt.execute(
                    "INSERT INTO cloud_file (id, owner_member_id, object_key, original_filename, content_type, byte_size, media_kind) " +
                        "VALUES (1, 1, 'cloud/1/a.bin', 'a.bin', 'application/octet-stream', 10, 'DOCUMENT')",
                )
                stmt.execute(
                    """
                    INSERT INTO cloud_video_upload_session (
                        id, owner_member_id, object_key, upload_id, original_filename,
                        content_type, byte_size, part_size_bytes, total_parts, expires_at, status, completed_file_id
                    ) VALUES (
                        1, 1, 'cloud/1/v.mp4', 'u1', 'v.mp4',
                        'video/mp4', 100, 100, 1, CURRENT_TIMESTAMP, 'COMPLETED', 1
                    )
                    """.trimIndent(),
                )
                stmt.execute(
                    "INSERT INTO cloud_video_upload_part (id, session_id, part_number, e_tag, byte_size, part_sha256) " +
                        "VALUES (1, 1, 1, 'etag-1', 100, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')",
                )
                stmt.execute(
                    "INSERT INTO cloud_external_playback_token (id, token_hash, file_id, member_id, purpose, expires_at) " +
                        "VALUES (1, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 1, 1, 'PLAYBACK', CURRENT_TIMESTAMP)",
                )
                stmt.execute(
                    """
                    INSERT INTO task (
                        id, uid, aggregate_type, aggregate_id, task_type, payload, status,
                        retry_count, max_retries, next_retry_at
                    ) VALUES
                        (
                            1, '00000000-0000-0000-0000-000000000001', 'CloudFile', 1,
                            'cloud.file.object-delete', '{"redacted":true}', 'PENDING', 0, 5, CURRENT_TIMESTAMP
                        ),
                        (
                            2, '00000000-0000-0000-0000-000000000002', 'Post', 1,
                            'post.search-index.sync', '{"redacted":true}', 'PENDING', 0, 3, CURRENT_TIMESTAMP
                        )
                    """.trimIndent(),
                )
            }
            conn.commit()
        }

        val dropResult =
            Flyway
                .configure()
                .dataSource(dropJdbcUrl, postgres.username, postgres.password)
                .locations("classpath:db/migration-test")
                .target("20261207.01")
                .baselineOnMigrate(true)
                .validateOnMigrate(true)
                .load()
                .migrate()
        assertEquals(1, dropResult.migrationsExecuted)
        assertEquals("20261207.01", dropResult.targetSchemaVersion)

        openConnection(dropJdbcUrl).use { conn ->
            listOf(
                "cloud_file",
                "cloud_video_upload_session",
                "cloud_video_upload_part",
                "cloud_external_playback_token",
            ).forEach { table ->
                assertFalse(hasTable(conn, table), "Expected dropped cloud table $table to be absent")
            }
            listOf(
                "cloud_file_seq",
                "cloud_video_upload_session_seq",
                "cloud_video_upload_part_seq",
                "cloud_external_playback_token_seq",
            ).forEach { seq ->
                assertFalse(hasSequence(conn, seq), "Expected dropped cloud sequence $seq to be absent")
            }
            listOf("member", "post", "post_slug_history", "post_revision", "task", "uploaded_file").forEach { table ->
                assertTrue(hasTable(conn, table), "Expected core table $table to remain")
            }
            conn.createStatement().use { stmt ->
                stmt.executeQuery("SELECT COUNT(*) FROM task WHERE task_type = 'cloud.file.object-delete'").use { rs ->
                    rs.next()
                    assertEquals(0, rs.getInt(1))
                }
                stmt.executeQuery("SELECT COUNT(*) FROM task WHERE task_type = 'post.search-index.sync'").use { rs ->
                    rs.next()
                    assertEquals(1, rs.getInt(1))
                }
            }
        }
    }

    private fun hasSequence(
        conn: Connection,
        sequenceName: String,
    ): Boolean =
        conn
            .prepareStatement(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.sequences
                    WHERE sequence_schema = 'public' AND sequence_name = ?
                )
                """.trimIndent(),
            ).use { stmt ->
                stmt.setString(1, sequenceName)
                stmt.executeQuery().use { rs ->
                    rs.next()
                    rs.getBoolean(1)
                }
            }

    private fun createInvalidRemnantIndex(jdbcUrl: String) {
        openConnection(jdbcUrl).use { blocker ->
            blocker.transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
            blocker.autoCommit = false
            blocker.createStatement().use { stmt ->
                stmt.execute("SELECT 1 FROM public.post LIMIT 1")
            }
            openConnection(jdbcUrl).use { ddlConn ->
                ddlConn.autoCommit = true
                ddlConn.createStatement().use { stmt ->
                    stmt.execute("SET statement_timeout = '150ms'")
                    val timedOut =
                        try {
                            stmt.execute(
                                """
                                CREATE INDEX CONCURRENTLY post_idx_public_listed_active_created_at_id_desc
                                    ON public.post (created_at DESC, id DESC)
                                    WHERE deleted_at IS NULL AND published IS TRUE AND listed IS TRUE
                                """.trimIndent(),
                            )
                            false
                        } catch (_: SQLException) {
                            true
                        }
                    stmt.execute("RESET statement_timeout")
                    assertTrue(timedOut, "Expected CONCURRENTLY index build to abort while snapshot is held")
                }
            }
            blocker.rollback()
        }
    }

    private fun indexState(
        conn: Connection,
        indexName: String,
    ): Pair<Boolean, Boolean> =
        conn
            .prepareStatement(
                """
                SELECT i.indisvalid, i.indisready
                FROM pg_index i
                JOIN pg_class c ON c.oid = i.indexrelid
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND c.relname = ?
                """.trimIndent(),
            ).use { stmt ->
                stmt.setString(1, indexName)
                stmt.executeQuery().use { rs ->
                    check(rs.next()) { "Missing index in pg_index: $indexName" }
                    rs.getBoolean("indisvalid") to rs.getBoolean("indisready")
                }
            }
}
