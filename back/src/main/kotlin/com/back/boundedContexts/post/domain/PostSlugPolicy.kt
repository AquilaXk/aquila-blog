/**
 * 게시글 URL 슬러그 정규화, 예약어/숫자/확장자 검증 및 충돌 suffix(-2, -3, ...) 해결 정책.
 *
 * 참조 구현: TryGhost/Ghost (MIT) — 정규화 슬러그 및 `-2/-3` 접미사 충돌 해소 패턴.
 */
package com.back.boundedContexts.post.domain

import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import java.text.Normalizer

object PostSlugPolicy {
    // 근거·제약 고정 값: V20261202_04 post.slug / post_slug_history.slug VARCHAR(160) 컬럼 길이 상한과 일치.
    const val MAX_SLUG_LENGTH = 160

    // 임의·조정 가능 값: 동시 슬러그 충돌 suffix(-2, -3, ...) 탐색 및 DB 유니크 제약 재시도 상한이다.
    const val MAX_COLLISION_ATTEMPTS = 500

    private val RESERVED_SLUGS: Set<String> =
        hashSetOf(
            "slug",
            "feed",
            "explore",
            "search",
            "tags",
            "series",
            "sitemap",
            "bootstrap",
            "wikilink-catalog",
            "related",
            "mine",
            "temp",
            "images",
            "files",
            "new",
            "edit",
            "admin",
            "api",
            "member",
            "post",
            "system",
            "session",
            "actuator",
        )

    fun normalize(input: String): String {
        if (input.isEmpty()) return ""
        val nfc =
            if (Normalizer.isNormalized(input, Normalizer.Form.NFC)) {
                input
            } else {
                Normalizer.normalize(input, Normalizer.Form.NFC)
            }
        val sb = StringBuilder(minOf(nfc.length, MAX_SLUG_LENGTH))
        var pendingHyphen = false
        for (i in 0 until nfc.length) {
            val raw = nfc[i]
            val mapped =
                when {
                    raw in 'A'..'Z' -> (raw.code + 32).toChar()
                    (raw in 'a'..'z') || (raw in '0'..'9') || (raw in '가'..'힣') -> raw
                    else -> '-'
                }
            if (mapped == '-') {
                if (sb.isNotEmpty()) {
                    pendingHyphen = true
                }
                continue
            }
            if (pendingHyphen) {
                if (sb.length + 1 >= MAX_SLUG_LENGTH) {
                    break
                }
                sb.append('-')
                pendingHyphen = false
            }
            if (sb.length >= MAX_SLUG_LENGTH) {
                break
            }
            sb.append(mapped)
        }
        return sb.toString()
    }

    fun normalizeRequestSlug(raw: String): String {
        if (raw.isEmpty()) return ""
        return if (Normalizer.isNormalized(raw, Normalizer.Form.NFC)) {
            raw
        } else {
            Normalizer.normalize(raw, Normalizer.Form.NFC)
        }
    }

    fun isPureDigits(value: String): Boolean {
        if (value.isEmpty()) return false
        for (i in 0 until value.length) {
            if (value[i] !in '0'..'9') return false
        }
        return true
    }

    fun isReserved(slug: String): Boolean = slug in RESERVED_SLUGS

    fun isValidCanonicalSlug(slug: String): Boolean {
        if (slug.isEmpty() || slug.length > MAX_SLUG_LENGTH) return false
        if (!Normalizer.isNormalized(slug, Normalizer.Form.NFC)) return false
        var prevHyphen = false
        for (i in 0 until slug.length) {
            val ch = slug[i]
            if (ch == '-') {
                if (i == 0 || i == slug.lastIndex || prevHyphen) return false
                prevHyphen = true
            } else if ((ch in 'a'..'z') || (ch in '0'..'9') || (ch in '가'..'힣')) {
                prevHyphen = false
            } else {
                return false
            }
        }
        return !isPureDigits(slug) && !isReserved(slug)
    }

    fun resolveBaseSlugForAutoGeneration(
        title: String,
        postId: Long,
    ): String {
        val normalized = normalize(title)
        if (normalized.isEmpty() || isPureDigits(normalized) || isReserved(normalized)) {
            return "post-$postId"
        }
        return normalized
    }

    fun resolveBaseSlugForExplicitInput(rawSlug: String): String {
        val trimmed = rawSlug.trim()
        if (trimmed.isEmpty() || trimmed.endsWith(".md", ignoreCase = true)) {
            throw AppException(ErrorCode.BAD_REQUEST, "올바르지 않은 슬러그 형식입니다.")
        }
        val normalized = normalize(trimmed)
        if (normalized.isEmpty() || isPureDigits(normalized) || isReserved(normalized)) {
            throw AppException(ErrorCode.BAD_REQUEST, "예약어 또는 숫자로만 구성된 슬러그는 사용할 수 없습니다.")
        }
        return normalized
    }

    fun appendCollisionSuffix(
        baseSlug: String,
        suffixNumber: Int,
    ): String {
        val suffix = "-$suffixNumber"
        val maxBaseLen = (MAX_SLUG_LENGTH - suffix.length).coerceAtLeast(1)
        var end = minOf(baseSlug.length, maxBaseLen)
        while (end > 0 && baseSlug[end - 1] == '-') {
            end--
        }
        return if (end == 0) "p$suffix" else "${baseSlug.substring(0, end)}$suffix"
    }

    fun resolveUniqueSlug(
        baseSlug: String,
        unavailableSlugs: Set<String>,
    ): String {
        if (baseSlug !in unavailableSlugs) return baseSlug
        for (attempt in 2..MAX_COLLISION_ATTEMPTS) {
            val candidate = appendCollisionSuffix(baseSlug, attempt)
            if (candidate !in unavailableSlugs) return candidate
        }
        throw AppException(ErrorCode.RESOURCE_CONFLICT, "사용 가능한 슬러그를 생성하지 못했습니다.")
    }

    fun candidateSlugs(baseSlug: String): Array<String> {
        val candidates = LinkedHashSet<String>(MAX_COLLISION_ATTEMPTS)
        candidates.add(baseSlug)
        for (attempt in 2..MAX_COLLISION_ATTEMPTS) {
            candidates.add(appendCollisionSuffix(baseSlug, attempt))
        }
        return candidates.toTypedArray()
    }

    fun lockRootKey(slug: String): String {
        val lastDash = slug.lastIndexOf('-')
        if (lastDash <= 0 || lastDash >= slug.lastIndex) return slug
        for (i in (lastDash + 1) until slug.length) {
            if (slug[i] !in '0'..'9') return slug
        }
        return slug.substring(0, lastDash)
    }
}
