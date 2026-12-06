package com.back.global.storage.config

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.boot.DefaultApplicationArguments
import java.nio.file.Files
import java.nio.file.Path

@DisplayName("StorageConfigurationValidator 테스트")
class StorageConfigurationValidatorTest {
    @Test
    @DisplayName("유효한 keyPrefix와 edge 상한 이내 maxFileSizeBytes는 기동 검증을 통과한다")
    fun `valid storage configuration passes startup validation`() {
        val validator = StorageConfigurationValidator(StorageProperties())
        validator.run(DefaultApplicationArguments())
    }

    @Test
    @DisplayName("공백 또는 슬래시만 있는 keyPrefix는 기동 시 fail-closed로 실패한다")
    fun `blank or slash-only keyPrefix fails closed on startup`() {
        listOf("", "   ", "///").forEach { invalidPrefix ->
            val validator = StorageConfigurationValidator(StorageProperties(keyPrefix = invalidPrefix))
            assertThatThrownBy { validator.run(DefaultApplicationArguments()) }
                .isInstanceOf(IllegalArgumentException::class.java)
                .hasMessageContaining("custom.storage.keyPrefix")
        }
    }

    @Test
    @DisplayName("0 이하이거나 edge 실효 상한을 초과한 maxFileSizeBytes는 기동 시 fail-closed로 실패한다")
    fun `out of range maxFileSizeBytes fails closed on startup`() {
        listOf(0L, -1L, DEFAULT_STORAGE_MAX_FILE_SIZE_BYTES + 1L).forEach { invalidBytes ->
            val validator = StorageConfigurationValidator(StorageProperties(maxFileSizeBytes = invalidBytes))
            assertThatThrownBy { validator.run(DefaultApplicationArguments()) }
                .isInstanceOf(IllegalArgumentException::class.java)
                .hasMessageContaining("custom.storage.maxFileSizeBytes")
        }
    }

    @Test
    @DisplayName("application.yaml은 제거된 cloud 스토리지 프로퍼티를 선언하지 않는다")
    fun `application yaml omits removed cloud storage properties`() {
        val yaml = Files.readString(Path.of("src/main/resources/application.yaml"))
        assertThat(yaml)
            .contains("keyPrefix: \${CUSTOM_STORAGE_KEYPREFIX:posts}")
            .contains("maxFileSizeBytes: \${CUSTOM_STORAGE_MAXFILESIZEBYTES:99614720}")
            .doesNotContain("cloudBucket:")
            .doesNotContain("cloudKeyPrefix:")
            .doesNotContain("cloudVideoResumable")
    }
}
