package com.back.boundedContexts.member.adapter.web

import com.back.boundedContexts.member.application.port.input.AdminEmailAuthenticationUseCase
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import java.time.Clock
import java.time.Duration
import java.time.Instant

@RestController
class InternalAdminEmailReadinessController(
    private val adminEmailAuthenticationUseCase: AdminEmailAuthenticationUseCase,
    private val clock: Clock,
) {
    @Autowired
    constructor(
        adminEmailAuthenticationUseCase: AdminEmailAuthenticationUseCase,
    ) : this(adminEmailAuthenticationUseCase, Clock.systemUTC())

    private val lock = Any()

    @Volatile
    private var cacheState: ReadinessCacheState = ReadinessCacheState.Empty

    @GetMapping("/internal/health/admin-email-auth")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun verifyReadiness(response: HttpServletResponse? = null) {
        response?.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store, max-age=0")
        if (handleCachedState(clock.instant())) return

        synchronized(lock) {
            val lockedNow = clock.instant()
            if (handleCachedState(lockedNow)) return
            try {
                adminEmailAuthenticationUseCase.verifyReadiness()
                cacheState = ReadinessCacheState.Verified(lockedNow.plus(SUCCESS_CACHE_TTL))
            } catch (failure: RuntimeException) {
                cacheState = ReadinessCacheState.Failed(failure, lockedNow.plus(FAILURE_CACHE_TTL))
                throw failure
            }
        }
    }

    private fun handleCachedState(now: Instant): Boolean =
        when (val state = cacheState) {
            ReadinessCacheState.Empty -> false
            is ReadinessCacheState.Verified -> now.isBefore(state.expiresAt)
            is ReadinessCacheState.Failed -> {
                if (now.isBefore(state.expiresAt)) {
                    throw state.error
                }
                false
            }
        }

    private sealed interface ReadinessCacheState {
        data object Empty : ReadinessCacheState

        data class Verified(
            val expiresAt: Instant,
        ) : ReadinessCacheState

        data class Failed(
            val error: RuntimeException,
            val expiresAt: Instant,
        ) : ReadinessCacheState
    }

    companion object {
        // 임의·조정 가능 값: 내부 헬스 프로브가 SMTP/Redis 의존성을 과도하게 두드리지 않도록 둔 짧은 캐시 TTL이다.
        // 실측 근거가 없으므로 프로브 주기와 장애 감지 지연 허용치에 맞춰 조정할 수 있다.
        private val SUCCESS_CACHE_TTL: Duration = Duration.ofSeconds(15)
        private val FAILURE_CACHE_TTL: Duration = Duration.ofSeconds(5)
    }
}
