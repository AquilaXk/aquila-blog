package com.back.boundedContexts.post.adapter.persistence

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test

@DisplayName("PostSearchQueryPredicateBuilder PGroonga 토큰 정규화 단위 테스트")
class PostRepositoryImplSanitizeTest {
    private val builder = PostSearchQueryPredicateBuilder()

    @Test
    @DisplayName("ASCII 대문자 부울 연산자 예약어와 혼합 검색어를 소문자로 정규화해 Groonga 문법 오류를 막는다")
    fun `normalizes ascii uppercase boolean tokens to lowercase in single pass`() {
        assertThat(builder.sanitizePGroongaQueryToken("")).isNull()
        assertThat(builder.sanitizePGroongaQueryToken("OR")).isEqualTo("or")
        assertThat(builder.sanitizePGroongaQueryToken("AND")).isEqualTo("and")
        assertThat(builder.sanitizePGroongaQueryToken("NOT")).isEqualTo("not")
        assertThat(builder.sanitizePGroongaQueryToken("Kotlin OR Spring")).isEqualTo("kotlin or spring")
        assertThat(builder.sanitizePGroongaQueryToken("한글 OR 테스트")).isEqualTo("한글 or 테스트")
        assertThat(builder.sanitizePGroongaQueryToken(" \"((\\\\) ")).isNull()
    }
}
