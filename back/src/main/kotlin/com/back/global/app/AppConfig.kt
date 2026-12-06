package com.back.global.app

import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.security.crypto.password.PasswordEncoder
import java.util.Locale

@ConfigurationProperties("custom.admin")
data class AdminProperties(
    val username: String = "",
    val email: String = "",
) {
    val normalizedEmail: String
        get() = email.trim().lowercase(Locale.ROOT)

    fun matchesEmail(candidate: String?): Boolean {
        val configuredEmail = normalizedEmail
        return configuredEmail.isNotBlank() && candidate?.trim()?.lowercase(Locale.ROOT) == configuredEmail
    }

    val nickname: String
        get() = username.trim().ifBlank { "관리자" }
}

@Configuration
@EnableConfigurationProperties(AdminProperties::class)
class AppConfig(
    @Value("\${custom.site.backUrl}")
    siteBackUrl: String,
    @Value("\${custom.site.frontUrl}")
    siteFrontUrl: String,
) {
    init {
        Companion.siteBackUrl = siteBackUrl
        Companion.siteFrontUrl = siteFrontUrl
    }

    @Bean
    fun passwordEncoder(): PasswordEncoder = BCryptPasswordEncoder()

    companion object {
        lateinit var siteBackUrl: String
            private set
        lateinit var siteFrontUrl: String
            private set
    }
}
