package com.back.boundedContexts.member.subContexts.session.application.service

import com.back.boundedContexts.member.domain.shared.MemberPolicy
import com.back.boundedContexts.member.model.shared.Member
import com.back.boundedContexts.member.subContexts.session.application.port.output.MemberSessionStorePort
import com.back.boundedContexts.member.subContexts.session.model.MemberSession
import com.back.boundedContexts.member.subContexts.session.model.MemberSessionAuthSnapshot
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.concurrent.ConcurrentMapCacheManager
import org.springframework.transaction.support.TransactionSynchronizationManager
import java.time.Instant

@DisplayName("MemberSessionService 테스트")
class MemberSessionServiceTest {
    @Test
    fun `세션 생성 시 refreshToken 원문은 한 번만 반환하고 저장소에는 hash 와 만료시각만 저장한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
            )
        val member = Member(54L, "refresh-create-user", null, "리프레시생성", "refresh-create@example.com", MemberPolicy.genApiKey())

        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.20",
                userAgent = "test-agent",
            )

        assertThat(created.refreshToken).isNotBlank()
        assertThat(created.session.refreshTokenHash).isNotBlank()
        assertThat(created.session.refreshTokenHash).isNotEqualTo(created.refreshToken)
        assertThat(created.session.refreshTokenExpiresAt).isAfter(Instant.now())
        assertThat(store.findBySessionKey(created.session.sessionKey)).isSameAs(created.session)
    }

    @Test
    fun `refreshToken 회전 후 이전 토큰을 다시 쓰면 세션을 폐기한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
            )
        val member = Member(55L, "refresh-reuse-user", null, "리프레시재사용", "refresh-reuse@example.com", MemberPolicy.genApiKey())
        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.21",
                userAgent = "test-agent",
            )
        val originalHash = created.session.refreshTokenHash

        val rotated = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)

        assertThat(rotated).isNotNull
        assertThat(rotated!!.refreshToken).isNotBlank()
        assertThat(rotated.refreshToken).isNotEqualTo(created.refreshToken)
        assertThat(rotated.session.refreshTokenHash).isNotEqualTo(originalHash)
        assertThat(rotated.session.matchesRefreshToken(rotated.refreshToken)).isTrue()

        created.session.refreshTokenRotatedAt = Instant.now().minusSeconds(11)
        val reused = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)

        assertThat(reused).isNull()
        assertThat(created.session.refreshTokenReusedAt).isNotNull
        assertThat(created.session.revokedAt).isNotNull
    }

    @Test
    fun `동시 요청이 회전 유예 구간 안에 직전 refreshToken을 제시하면 세션을 폐기하지 않고 회전된 토큰을 반환한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
            )
        val member = Member(61L, "refresh-grace-user", null, "리프레시유예", "refresh-grace@example.com", MemberPolicy.genApiKey())
        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.22",
                userAgent = "test-agent",
            )

        val firstRotation = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
        val concurrentSecondRotation = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)

        assertThat(firstRotation).isNotNull
        assertThat(concurrentSecondRotation).isNotNull
        assertThat(concurrentSecondRotation!!.refreshToken).isEqualTo(firstRotation!!.refreshToken)
        assertThat(store.lockedLookupCount).isEqualTo(2)
        assertThat(created.session.revokedAt).isNull()
        assertThat(created.session.refreshTokenReusedAt).isNull()
        assertThat(created.session.matchesRefreshToken(firstRotation.refreshToken)).isTrue()

        val forgedReuseWithinGrace = service.rotateRefreshToken(created.session.sessionKey, "forged-unknown-refresh-token")
        assertThat(forgedReuseWithinGrace).isNull()
        assertThat(created.session.revokedAt).isNull()
        assertThat(created.session.refreshTokenReusedAt).isNull()

        val validRotationAfterForge = service.rotateRefreshToken(created.session.sessionKey, firstRotation.refreshToken)
        assertThat(validRotationAfterForge).isNotNull
    }

    @Test
    fun `RedisKeyValuePort가 활성화되면 회전 유예 엔트리를 Redis에서 직렬화 및 역직렬화하고 폐기 시 삭제한다`() {
        val store = RecordingMemberSessionStorePort()
        val redisEntries = mutableMapOf<String, String>()
        val redisPort =
            object : com.back.global.cache.application.port.output.RedisKeyValuePort {
                override fun isAvailable(): Boolean = true

                override fun get(key: String): String? = redisEntries[key]

                override fun set(
                    key: String,
                    value: String,
                    ttl: java.time.Duration?,
                ) {
                    redisEntries[key] = value
                }

                override fun getAndDelete(key: String): String? = redisEntries.remove(key)

                override fun increment(key: String): Long? = null

                override fun incrementAndExpire(
                    key: String,
                    ttl: java.time.Duration,
                ): Long? = null

                override fun expire(
                    key: String,
                    ttl: java.time.Duration,
                ): Boolean = false

                override fun delete(keys: Collection<String>): Long = keys.count { redisEntries.remove(it) != null }.toLong()

                override fun keys(pattern: String): Set<String> = redisEntries.keys
            }
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
                redisKeyValuePort = redisPort,
            )
        val member = Member(62L, "redis-grace-user", null, "레디스유예", "redis-grace@example.com", MemberPolicy.genApiKey())
        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.23",
                userAgent = "test-agent",
            )

        val firstRotation = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
        assertThat(redisEntries).containsKey("auth:session:refresh-grace:${created.session.sessionKey}")

        val concurrentSecondRotation = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
        assertThat(concurrentSecondRotation).isNotNull
        assertThat(concurrentSecondRotation!!.refreshToken).isEqualTo(firstRotation!!.refreshToken)

        service.revokeSession(created.session.sessionKey)
        assertThat(redisEntries).doesNotContainKey("auth:session:refresh-grace:${created.session.sessionKey}")
    }

    @Test
    fun `Redis get 또는 set이 실패하면 in-memory 회전 유예 폴백으로 동시 회전을 허용한다`() {
        val store = RecordingMemberSessionStorePort()
        val failingRedisPort =
            object : com.back.global.cache.application.port.output.RedisKeyValuePort {
                override fun isAvailable(): Boolean = true

                override fun get(key: String): String? = throw IllegalStateException("redis read failure")

                override fun set(
                    key: String,
                    value: String,
                    ttl: java.time.Duration?,
                ): Unit = throw IllegalStateException("redis write failure")

                override fun getAndDelete(key: String): String? = null

                override fun increment(key: String): Long? = null

                override fun incrementAndExpire(
                    key: String,
                    ttl: java.time.Duration,
                ): Long? = null

                override fun expire(
                    key: String,
                    ttl: java.time.Duration,
                ): Boolean = false

                override fun delete(keys: Collection<String>): Long = 0L

                override fun keys(pattern: String): Set<String> = emptySet()
            }
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
                redisKeyValuePort = failingRedisPort,
            )
        val member = Member(63L, "redis-fallback-user", null, "레디스폴백", "redis-fallback@example.com", MemberPolicy.genApiKey())
        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.24",
                userAgent = "test-agent",
            )

        val firstRotation = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
        assertThat(firstRotation).isNotNull

        val concurrentRotationViaFallback = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
        assertThat(concurrentRotationViaFallback).isNotNull
        assertThat(concurrentRotationViaFallback!!.refreshToken).isEqualTo(firstRotation!!.refreshToken)
        assertThat(created.session.revokedAt).isNull()
    }

    @Test
    fun `세션 생성 후 계정별 활성 세션 상한을 넘는 이전 세션을 폐기한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
                maxActivePerMember = 2,
            )
        val member = Member(56L, "session-cap-user", null, "세션상한", "session-cap@example.com", MemberPolicy.genApiKey())

        val first =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.30",
                userAgent = "test-agent",
            )
        val second =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.31",
                userAgent = "test-agent",
            )
        val third =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.32",
                userAgent = "test-agent",
            )

        assertThat(first.session.revokedAt).isNotNull
        assertThat(second.session.revokedAt).isNull()
        assertThat(third.session.revokedAt).isNull()
        assertThat(store.activeSessionKeys(member.id)).containsExactly(second.session.sessionKey, third.session.sessionKey)
        assertThat(store.lastRevokedBeyondLimit).isEqualTo(2)
    }

    @Test
    fun `삭제된 회원은 세션을 생성할 수 없다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
            )
        val member =
            Member(
                58L,
                "deleted-session-user",
                null,
                "삭제세션",
                "deleted-session@example.com",
                MemberPolicy.genApiKey(),
            ).apply {
                softDelete(Instant.parse("2026-06-21T00:00:00Z"))
            }
        store.deletedMemberIds += member.id

        assertThatThrownBy {
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = true,
                ipSecurityFingerprint = "fingerprint",
                createdIp = "203.0.113.33",
                userAgent = "test-agent",
            )
        }.hasMessage("409-21 : 탈퇴 처리된 계정은 세션을 생성할 수 없습니다.")
    }

    @Test
    fun `트랜잭션 활성 중 회전·폐기의 Redis 쓰기 삭제와 캐시 무효화는 afterCommit 전까지 지연된다`() {
        val cacheManager = ConcurrentMapCacheManager(MemberSessionCacheNames.ACTIVE)
        val store = RecordingMemberSessionStorePort()
        val redisEntries = mutableMapOf<String, String>()
        val redisPort =
            object : com.back.global.cache.application.port.output.RedisKeyValuePort {
                override fun isAvailable(): Boolean = true

                override fun get(key: String): String? = redisEntries[key]

                override fun set(
                    key: String,
                    value: String,
                    ttl: java.time.Duration?,
                ) {
                    redisEntries[key] = value
                }

                override fun getAndDelete(key: String): String? = redisEntries.remove(key)

                override fun increment(key: String): Long? = null

                override fun incrementAndExpire(
                    key: String,
                    ttl: java.time.Duration,
                ): Long? = null

                override fun expire(
                    key: String,
                    ttl: java.time.Duration,
                ): Boolean = false

                override fun delete(keys: Collection<String>): Long = keys.count { redisEntries.remove(it) != null }.toLong()

                override fun keys(pattern: String): Set<String> = redisEntries.keys
            }
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = cacheManager,
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
                redisKeyValuePort = redisPort,
            )
        val member = Member(64L, "tx-boundary-user", null, "트랜잭션경계", "tx-boundary@example.com", MemberPolicy.genApiKey())
        val created =
            service.createSessionWithRefreshToken(
                member = member,
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                createdIp = "203.0.113.40",
                userAgent = "test-agent",
            )
        val activeCache = requireNotNull(cacheManager.getCache(MemberSessionCacheNames.ACTIVE))
        val sessionCacheKey = "session:${created.session.sessionKey}"
        activeCache.put(sessionCacheKey, "cached-before-rotate")

        TransactionSynchronizationManager.initSynchronization()
        try {
            val rotated = service.rotateRefreshToken(created.session.sessionKey, created.refreshToken)
            assertThat(rotated).isNotNull
            // 커밋 전에는 Redis 쓰기와 캐시 무효화가 실행되지 않는다
            assertThat(redisEntries).isEmpty()
            assertThat(activeCache.get(sessionCacheKey)?.get()).isEqualTo("cached-before-rotate")

            TransactionSynchronizationManager.getSynchronizations().forEach { it.afterCommit() }
            assertThat(redisEntries).containsKey("auth:session:refresh-grace:${created.session.sessionKey}")
            assertThat(redisEntries).containsKey("auth:session:refresh-history:${created.session.sessionKey}")
            assertThat(activeCache.get(sessionCacheKey)).isNull()
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }

        // revokeSession 또한 afterCommit 전까지 Redis 삭제를 보류한다
        TransactionSynchronizationManager.initSynchronization()
        try {
            service.revokeSession(created.session.sessionKey)
            assertThat(redisEntries).containsKey("auth:session:refresh-grace:${created.session.sessionKey}")
            assertThat(redisEntries).containsKey("auth:session:refresh-history:${created.session.sessionKey}")

            TransactionSynchronizationManager.getSynchronizations().forEach { it.afterCommit() }
            assertThat(redisEntries).isEmpty()
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }
    }

    @Test
    fun `회원 전체 세션 폐기는 커밋 후에도 active session cache를 다시 비운다`() {
        val cacheManager = ConcurrentMapCacheManager(MemberSessionCacheNames.ACTIVE)
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = cacheManager,
                touchMinIntervalSeconds = 60,
                refreshTokenExpirationSeconds = 3600,
            )
        val member = Member(59L, "session-revoke-all-user", null, "전체폐기", "session-revoke-all@example.com", MemberPolicy.genApiKey())
        val session = memberSession(member, "revoke-all-session")
        store.save(session)
        val activeCache = requireNotNull(cacheManager.getCache(MemberSessionCacheNames.ACTIVE))
        activeCache.put("session:${session.sessionKey}", "pre-revoke")
        activeCache.put("member:${member.id}:session:${session.sessionKey}", "pre-revoke")

        TransactionSynchronizationManager.initSynchronization()
        try {
            val revokedCount = service.revokeAllActiveSessionsForMember(member.id)
            activeCache.put("session:${session.sessionKey}", "stale-repopulated-before-commit")
            activeCache.put("member:${member.id}:session:${session.sessionKey}", "stale-repopulated-before-commit")

            assertThat(revokedCount).isEqualTo(1)
            assertThat(activeCache.get("session:${session.sessionKey}")?.get()).isEqualTo("stale-repopulated-before-commit")

            TransactionSynchronizationManager.getSynchronizations().forEach { synchronization ->
                synchronization.afterCommit()
            }

            assertThat(activeCache.get("session:${session.sessionKey}")).isNull()
            assertThat(activeCache.get("member:${member.id}:session:${session.sessionKey}")).isNull()
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }
    }

    @Test
    fun `세션 캐시 clear 실패는 트랜잭션 결과를 유지하고 실패 메트릭을 기록한다`() {
        val store = RecordingMemberSessionStorePort()
        val member = Member(60L, "session-cache-failure", null, "캐시실패", "cache-failure@example.com", MemberPolicy.genApiKey())
        store.save(memberSession(member, "cache-failure-session"))
        val cache = mock(Cache::class.java)
        doThrow(IllegalStateException("redis unavailable")).`when`(cache).clear()
        val cacheManager = mock(CacheManager::class.java)
        `when`(cacheManager.getCache(MemberSessionCacheNames.ACTIVE)).thenReturn(cache)
        val meterRegistry = SimpleMeterRegistry()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = cacheManager,
                touchMinIntervalSeconds = 60,
                meterRegistry = meterRegistry,
            )

        val revokedCount = service.revokeAllActiveSessionsForMember(member.id)

        assertThat(revokedCount).isEqualTo(1)
        assertThat(
            meterRegistry
                .find("member.session.cache.write.failure")
                .tag("cache", MemberSessionCacheNames.ACTIVE)
                .tag("operation", "clear")
                .counter()!!
                .count(),
        ).isEqualTo(1.0)
    }

    @Test
    fun `snapshot lastAuthenticatedAt 이 최소 간격 이내면 DB touch update를 생략한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
            )
        val snapshot =
            MemberSessionAuthSnapshot(
                id = 1L,
                memberId = 54L,
                sessionKey = "session-key",
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                lastAuthenticatedAt = Instant.now().minusSeconds(10),
            )

        service.touchAuthenticated(snapshot)

        assertThat(store.touchCallCount).isZero()
    }

    @Test
    fun `snapshot lastAuthenticatedAt 이 최소 간격을 넘기면 DB touch update를 시도한다`() {
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
            )
        val snapshot =
            MemberSessionAuthSnapshot(
                id = 1L,
                memberId = 54L,
                sessionKey = "session-key",
                rememberLoginEnabled = true,
                ipSecurityEnabled = false,
                ipSecurityFingerprint = null,
                lastAuthenticatedAt = Instant.now().minusSeconds(61),
            )

        service.touchAuthenticated(snapshot)

        assertThat(store.touchCallCount).isEqualTo(1)
        assertThat(store.lastTouchedSessionId).isEqualTo(1L)
    }

    @Test
    fun `revoked session cleanup은 보존 기간을 지난 폐기 세션만 batch size 만큼 삭제한다`() {
        val now = Instant.parse("2026-05-23T00:00:00Z")
        val store = RecordingMemberSessionStorePort()
        val service =
            MemberSessionService(
                memberSessionStorePort = store,
                cacheManager = ConcurrentMapCacheManager(),
                touchMinIntervalSeconds = 60,
                revokedSessionRetentionDays = 30,
            )
        val member = Member(57L, "session-retention-user", null, "세션정리", "session-retention@example.com", MemberPolicy.genApiKey())
        val expiredRevoked = memberSession(member, "expired-revoked").apply { revoke(now.minusSeconds(31 * 24 * 60 * 60)) }
        val retainedRevoked = memberSession(member, "retained-revoked").apply { revoke(now.minusSeconds(29 * 24 * 60 * 60)) }
        val active = memberSession(member, "active-session")
        store.save(expiredRevoked)
        store.save(retainedRevoked)
        store.save(active)

        val purgedCount = service.purgeExpiredRevokedSessions(batchSize = 1, now = now)

        assertThat(purgedCount).isEqualTo(1)
        assertThat(store.findBySessionKey("expired-revoked")).isNull()
        assertThat(store.findBySessionKey("retained-revoked")).isSameAs(retainedRevoked)
        assertThat(store.findBySessionKey("active-session")).isSameAs(active)
    }

    private class RecordingMemberSessionStorePort : MemberSessionStorePort {
        var touchCallCount: Int = 0
        var lockedLookupCount: Int = 0
        var lastTouchedSessionId: Long? = null
        var lastRevokedBeyondLimit: Int? = null
        val deletedMemberIds = mutableSetOf<Long>()
        private val sessionsByKey = linkedMapOf<String, MemberSession>()

        override fun save(memberSession: MemberSession): MemberSession {
            sessionsByKey[memberSession.sessionKey] = memberSession
            return memberSession
        }

        override fun findActiveMemberForSessionIssue(memberId: Long): Member? =
            if (memberId in deletedMemberIds) {
                null
            } else {
                sessionsByKey.values
                    .firstOrNull { it.member.id == memberId }
                    ?.member
                    ?: Member(memberId, "member-$memberId", null, "회원", "member-$memberId@example.com", MemberPolicy.genApiKey())
            }

        override fun findBySessionKey(sessionKey: String): MemberSession? = sessionsByKey[sessionKey]

        override fun findBySessionKeyAndRevokedAtIsNull(sessionKey: String): MemberSession? =
            sessionsByKey[sessionKey]?.takeIf { it.revokedAt == null }

        override fun findWithMemberBySessionKeyAndRevokedAtIsNull(sessionKey: String): MemberSession? =
            findBySessionKeyAndRevokedAtIsNull(sessionKey)

        override fun findForUpdateWithMemberBySessionKeyAndRevokedAtIsNull(sessionKey: String): MemberSession? {
            lockedLookupCount += 1
            return findBySessionKeyAndRevokedAtIsNull(sessionKey)
        }

        override fun findByMemberIdAndSessionKeyAndRevokedAtIsNull(
            memberId: Long,
            sessionKey: String,
        ): MemberSession? =
            sessionsByKey[sessionKey]
                ?.takeIf { it.member.id == memberId && it.revokedAt == null }

        override fun findActiveSnapshotBySessionKeyAndRevokedAtIsNull(sessionKey: String): MemberSessionAuthSnapshot? =
            findBySessionKeyAndRevokedAtIsNull(sessionKey)?.toSnapshot()

        override fun findActiveSnapshotByMemberIdAndSessionKeyAndRevokedAtIsNull(
            memberId: Long,
            sessionKey: String,
        ): MemberSessionAuthSnapshot? = findByMemberIdAndSessionKeyAndRevokedAtIsNull(memberId, sessionKey)?.toSnapshot()

        override fun touchAuthenticatedIfDue(
            sessionId: Long,
            threshold: Instant,
            now: Instant,
        ): Boolean {
            touchCallCount += 1
            lastTouchedSessionId = sessionId
            return false
        }

        override fun revokeActiveSessionsBeyondLimit(
            memberId: Long,
            keepLimit: Int,
            now: Instant,
        ): Int {
            lastRevokedBeyondLimit = keepLimit
            val activeSessions =
                sessionsByKey.values
                    .filter { it.member.id == memberId && it.revokedAt == null }
            val sessionsToRevoke = activeSessions.dropLast(keepLimit.coerceAtLeast(1))
            sessionsToRevoke.forEach { it.revoke(now) }
            return sessionsToRevoke.size
        }

        override fun revokeAllActiveSessionsForMember(
            memberId: Long,
            now: Instant,
        ): Int {
            val activeSessions =
                sessionsByKey.values
                    .filter { it.member.id == memberId && it.revokedAt == null }
            activeSessions.forEach { it.revoke(now) }
            return activeSessions.size
        }

        override fun deleteRevokedBefore(
            cutoff: Instant,
            limit: Int,
        ): Int {
            val sessionsToDelete =
                sessionsByKey.values
                    .filter { session -> session.revokedAt?.isBefore(cutoff) == true }
                    .sortedWith(compareBy<MemberSession> { it.revokedAt }.thenBy { it.id })
                    .take(limit)
            sessionsToDelete.forEach { sessionsByKey.remove(it.sessionKey) }
            return sessionsToDelete.size
        }

        fun activeSessionKeys(memberId: Long): List<String> =
            sessionsByKey.values
                .filter { it.member.id == memberId && it.revokedAt == null }
                .map { it.sessionKey }

        private fun MemberSession.toSnapshot(): MemberSessionAuthSnapshot =
            MemberSessionAuthSnapshot(
                id = id,
                memberId = member.id,
                sessionKey = sessionKey,
                rememberLoginEnabled = rememberLoginEnabled,
                ipSecurityEnabled = ipSecurityEnabled,
                ipSecurityFingerprint = ipSecurityFingerprint,
                lastAuthenticatedAt = lastAuthenticatedAt,
            )
    }

    private fun memberSession(
        member: Member,
        sessionKey: String,
    ): MemberSession =
        MemberSession(
            member = member,
            sessionKey = sessionKey,
        )
}
