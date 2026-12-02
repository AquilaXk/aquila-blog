package com.back.global.jpa.application

import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.ApplicationArguments
import org.springframework.boot.ApplicationRunner
import org.springframework.context.annotation.Profile
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Component
import java.util.regex.Pattern

@Profile("prod")
@Component
class ProdSequenceGuardService(
    private val jdbcTemplate: JdbcTemplate,
    @param:Value("\${custom.db.sequence-guard-on-startup:true}")
    private val sequenceGuardOnStartup: Boolean,
) : ApplicationRunner {
    override fun run(args: ApplicationArguments) {
        if (!sequenceGuardOnStartup) return
        repairAllKnownSequences()
    }

    fun repairIfSequenceDrift(exception: DataIntegrityViolationException): Boolean {
        val message = exception.mostSpecificCause.message ?: exception.message ?: return false
        if (!isDuplicateKeyViolation(exception, message)) return false

        val constraintName = extractConstraintName(exception, message) ?: return false
        val target = sequenceTargetsByConstraint[constraintName.lowercase()] ?: return false
        return repairSequence(target)
    }

    fun repairAllKnownSequences() {
        sequenceTargetsByConstraint.values.distinctBy { it.table }.forEach { target ->
            repairSequenceBySetvalOnly(target)
        }
    }

    fun repairUploadedFileSequence(): Boolean {
        val target = sequenceTargetsByConstraint[UPLOADED_FILE_CONSTRAINT_KEY] ?: return false
        return repairSequence(target, allowSetvalOnlyFallback = true)
    }

    private fun repairSequence(
        target: SequenceTarget,
        allowSetvalOnlyFallback: Boolean = false,
    ): Boolean {
        val fullRepairSucceeded =
            runCatching {
                jdbcTemplate.execute("ALTER SEQUENCE IF EXISTS public.${target.sequence} INCREMENT BY ${target.allocationSize}")
                jdbcTemplate.execute(
                    "SELECT setval('public.${target.sequence}', COALESCE((SELECT MAX(id) FROM public.${target.table}), 0) + ${target.allocationSize}, false)",
                )
                true
            }.onSuccess {
                log.warn(
                    "Repaired sequence drift: table={}, sequence={}, allocationSize={}",
                    target.table,
                    target.sequence,
                    target.allocationSize,
                )
            }.onFailure { exception ->
                log.error(
                    "Failed to repair sequence drift: table={}, sequence={}, allocationSize={}",
                    target.table,
                    target.sequence,
                    target.allocationSize,
                    exception,
                )
            }.getOrElse { false }

        if (fullRepairSucceeded) return true
        return repairSequenceBySetvalOnly(target).also { fallbackSucceeded ->
            if (!fallbackSucceeded && allowSetvalOnlyFallback) {
                log.warn(
                    "setval-only fallback did not repair sequence drift: table={}, sequence={}, allocationSize={}",
                    target.table,
                    target.sequence,
                    target.allocationSize,
                )
            }
        }
    }

    private fun repairSequenceBySetvalOnly(target: SequenceTarget): Boolean =
        runCatching {
            jdbcTemplate.execute(
                "SELECT setval('public.${target.sequence}', COALESCE((SELECT MAX(id) FROM public.${target.table}), 0) + ${target.allocationSize}, false)",
            )
            true
        }.onSuccess {
            log.warn(
                "Repaired sequence drift with setval-only fallback: table={}, sequence={}, allocationSize={}",
                target.table,
                target.sequence,
                target.allocationSize,
            )
        }.onFailure { exception ->
            log.error(
                "Failed setval-only sequence repair: table={}, sequence={}, allocationSize={}",
                target.table,
                target.sequence,
                target.allocationSize,
                exception,
            )
        }.getOrElse { false }

    private fun extractConstraintName(
        exception: DataIntegrityViolationException,
        message: String,
    ): String? {
        val serverConstraint = extractServerConstraintName(exception).orEmpty()
        if (serverConstraint.isNotBlank()) return serverConstraint

        return extractConstraintNameFromMessage(message)
            ?: sequenceTargetsByConstraint.keys.firstOrNull { key -> message.contains(key, ignoreCase = true) }
    }

    private fun extractConstraintNameFromMessage(message: String): String? {
        val match = CONSTRAINT_NAME_PATTERN.matcher(message)
        if (!match.find()) return null
        return match.group(1)
    }

    private fun isDuplicateKeyViolation(
        exception: DataIntegrityViolationException,
        message: String,
    ): Boolean {
        val sqlState = extractSqlState(exception)
        if (!sqlState.isNullOrBlank()) {
            return sqlState == DUPLICATE_KEY_SQLSTATE
        }

        return message.contains("duplicate key value violates unique constraint", ignoreCase = true) ||
            (message.contains("중복 키 값") && message.contains("고유 제약 조건"))
    }

    private fun extractSqlState(exception: DataIntegrityViolationException): String? {
        val cause = exception.mostSpecificCause
        return runCatching {
            cause.javaClass.methods
                .firstOrNull { method -> method.name == "getSQLState" || method.name == "getSqlState" }
                ?.invoke(cause) as? String
        }.getOrNull()
    }

    private fun extractServerConstraintName(exception: DataIntegrityViolationException): String? {
        val cause = exception.mostSpecificCause
        return runCatching {
            val serverErrorMessage =
                cause.javaClass.methods
                    .firstOrNull { method -> method.name == "getServerErrorMessage" }
                    ?.invoke(cause)
                    ?: return@runCatching null

            val constraint =
                serverErrorMessage.javaClass.methods
                    .firstOrNull { method -> method.name == "getConstraint" }
                    ?.invoke(serverErrorMessage) as? String

            constraint?.trim()?.takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    private data class SequenceTarget(
        val table: String,
        val sequence: String,
        val allocationSize: Int,
    )

    companion object {
        private val log = LoggerFactory.getLogger(ProdSequenceGuardService::class.java)
        private const val DUPLICATE_KEY_SQLSTATE = "23505"
        private const val UPLOADED_FILE_CONSTRAINT_KEY = "uploaded_file_pkey"
        private val CONSTRAINT_NAME_PATTERN =
            Pattern.compile("(?:constraint|제약\\s*조건)\\s+\"([^\"]+)\"", Pattern.CASE_INSENSITIVE)
        private val sequenceTargetsByConstraint: Map<String, SequenceTarget> =
            mapOf(
                "member_pkey" to SequenceTarget("member", "member_seq", 50),
                "pk_member" to SequenceTarget("member", "member_seq", 50),
                "member_attr_pkey" to SequenceTarget("member_attr", "member_attr_seq", 50),
                "pk_member_attr" to SequenceTarget("member_attr", "member_attr_seq", 50),
                "member_action_log_pkey" to SequenceTarget("member_action_log", "member_action_log_seq", 50),
                "pk_member_action_log" to SequenceTarget("member_action_log", "member_action_log_seq", 50),
                "member_session_pkey" to SequenceTarget("member_session", "member_session_seq", 50),
                "pk_member_session" to SequenceTarget("member_session", "member_session_seq", 50),
                "post_pkey" to SequenceTarget("post", "post_seq", 50),
                "pk_post" to SequenceTarget("post", "post_seq", 50),
                "post_attr_pkey" to SequenceTarget("post_attr", "post_attr_seq", 50),
                "pk_post_attr" to SequenceTarget("post_attr", "post_attr_seq", 50),
                "post_like_pkey" to SequenceTarget("post_like", "post_like_seq", 50),
                "pk_post_like" to SequenceTarget("post_like", "post_like_seq", 50),
                "post_image_references_pkey" to
                    SequenceTarget("post_image_references", "post_image_references_seq", 50),
                "pk_post_image_references" to
                    SequenceTarget("post_image_references", "post_image_references_seq", 50),
                "post_write_request_idempotency_pkey" to
                    SequenceTarget("post_write_request_idempotency", "post_write_request_idempotency_seq", 50),
                "pk_post_write_request_idempotency" to
                    SequenceTarget("post_write_request_idempotency", "post_write_request_idempotency_seq", 50),
                "admin_operation_receipt_pkey" to
                    SequenceTarget("admin_operation_receipt", "admin_operation_receipt_seq", 50),
                "pk_admin_operation_receipt" to
                    SequenceTarget("admin_operation_receipt", "admin_operation_receipt_seq", 50),
                "task_pkey" to SequenceTarget("task", "task_seq", 50),
                "pk_task" to SequenceTarget("task", "task_seq", 50),
                "uploaded_file_pkey" to SequenceTarget("uploaded_file", "uploaded_file_seq", 1),
                "pk_uploaded_file" to SequenceTarget("uploaded_file", "uploaded_file_seq", 1),
                "cloud_file_pkey" to SequenceTarget("cloud_file", "cloud_file_seq", 1),
                "pk_cloud_file" to SequenceTarget("cloud_file", "cloud_file_seq", 1),
                "cloud_video_upload_session_pkey" to
                    SequenceTarget("cloud_video_upload_session", "cloud_video_upload_session_seq", 1),
                "pk_cloud_video_upload_session" to
                    SequenceTarget("cloud_video_upload_session", "cloud_video_upload_session_seq", 1),
                "cloud_video_upload_part_pkey" to
                    SequenceTarget("cloud_video_upload_part", "cloud_video_upload_part_seq", 1),
                "pk_cloud_video_upload_part" to
                    SequenceTarget("cloud_video_upload_part", "cloud_video_upload_part_seq", 1),
                "cloud_external_playback_token_pkey" to
                    SequenceTarget("cloud_external_playback_token", "cloud_external_playback_token_seq", 1),
                "pk_cloud_external_playback_token" to
                    SequenceTarget("cloud_external_playback_token", "cloud_external_playback_token_seq", 1),
                "post_slug_history_pkey" to
                    SequenceTarget("post_slug_history", "post_slug_history_seq", 1),
                "pk_post_slug_history" to
                    SequenceTarget("post_slug_history", "post_slug_history_seq", 1),
            )
    }
}
