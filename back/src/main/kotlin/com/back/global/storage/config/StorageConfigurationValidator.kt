package com.back.global.storage.config

import org.springframework.boot.ApplicationArguments
import org.springframework.boot.ApplicationRunner
import org.springframework.core.Ordered
import org.springframework.core.annotation.Order
import org.springframework.stereotype.Component

/**
 * 스토리지 핵심 설정(keyPrefix, edge 전송 본문 상한)을 기동 시점에 fail-closed로 검증한다.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
class StorageConfigurationValidator(
    private val storageProperties: StoragePropertiesPort,
) : ApplicationRunner {
    override fun run(args: ApplicationArguments) {
        val normalizedPrefix = storageProperties.keyPrefix.trim().trim('/')
        require(normalizedPrefix.isNotBlank()) {
            "custom.storage.keyPrefix must be non-blank (got blank/whitespace)"
        }
        val maxBytes = storageProperties.maxFileSizeBytes
        require(maxBytes in 1L..DEFAULT_STORAGE_MAX_FILE_SIZE_BYTES) {
            "custom.storage.maxFileSizeBytes($maxBytes) must be in 1..$DEFAULT_STORAGE_MAX_FILE_SIZE_BYTES"
        }
    }
}
