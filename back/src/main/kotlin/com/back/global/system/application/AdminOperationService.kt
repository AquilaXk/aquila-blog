package com.back.global.system.application

import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.system.application.port.output.AdminOperationReceiptPort
import com.back.global.system.model.AdminOperationAction
import com.back.global.system.model.AdminOperationReceipt
import com.back.global.system.model.AdminOperationResultCode
import com.back.global.system.model.AdminOperationStatus
import com.back.global.system.model.SearchRuntimeControlKey
import com.back.global.system.model.SearchRuntimeControlValue
import org.springframework.dao.DataAccessException
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID

@Service
class AdminOperationService(
    private val admissionService: AdminOperationAdmissionService,
    private val receiptRepository: AdminOperationReceiptPort,
    private val executionService: AdminOperationExecutionService,
) {
    data class DlqReplayCommand(
        val operationId: UUID,
        val actorId: Long,
        val sessionRowId: Long?,
        val taskType: String?,
        val limit: Int,
        val resetRetryCount: Boolean,
        val reason: String,
        val taskIds: List<Long>? = null,
    )

    data class OperationResult(
        val operationId: UUID,
        val actorId: Long,
        val sessionRowId: Long?,
        val action: AdminOperationAction,
        val target: String,
        val reason: String,
        val status: AdminOperationStatus,
        val resultCode: AdminOperationResultCode?,
        val selectedCount: Int,
        val replayedCount: Int,
        val quarantinedCount: Int,
        val createdAt: java.time.Instant,
        val modifiedAt: java.time.Instant,
        val controlKey: SearchRuntimeControlKey? = null,
        val controlValue: SearchRuntimeControlValue? = null,
        val controlVersion: Long? = null,
    )

    data class SearchPipelineForceControlCommand(
        val operationId: UUID,
        val actorId: Long,
        val sessionRowId: Long?,
        val forceControl: Boolean?,
        val reason: String,
    )

    data class SearchEngineMirrorForceDisableCommand(
        val operationId: UUID,
        val actorId: Long,
        val sessionRowId: Long?,
        val forceDisabled: Boolean,
        val reason: String,
    )

    fun submit(command: DlqReplayCommand): OperationResult {
        val normalized = normalize(command)
        val fingerprint = fingerprint(normalized)
        val receipt =
            admissionService.admit(
                AdminOperationReceipt(
                    operationId = normalized.operationId,
                    actorId = normalized.actorId,
                    sessionRowId = normalized.sessionRowId,
                    fingerprint = fingerprint,
                    action = AdminOperationAction.TASK_DLQ_REPLAY,
                    taskType = normalized.taskType.orEmpty(),
                    requestedLimit = normalized.limit,
                    resetRetryCount = normalized.resetRetryCount,
                    reason = normalized.reason,
                ),
            )
        ensureSameCommand(receipt, normalized.actorId, fingerprint)
        return if (receipt.status ==
            AdminOperationStatus.ACCEPTED
        ) {
            executeAccepted(normalized.operationId, normalized.taskIds)
        } else {
            receipt.toResult()
        }
    }

    fun submitPipelineForceControl(command: SearchPipelineForceControlCommand): OperationResult {
        val reason = normalizeReason(command.reason)
        val value =
            when (command.forceControl) {
                null -> SearchRuntimeControlValue.UNSET
                true -> SearchRuntimeControlValue.ENABLED
                false -> SearchRuntimeControlValue.DISABLED
            }
        val fingerprint =
            searchFingerprint(
                AdminOperationAction.SEARCH_PIPELINE_FORCE_CONTROL,
                SearchRuntimeControlKey.PIPELINE_FORCE_CONTROL,
                value,
                reason,
            )
        val receipt =
            admissionService.admit(
                AdminOperationReceipt(
                    operationId = command.operationId,
                    actorId = command.actorId,
                    sessionRowId = command.sessionRowId,
                    fingerprint = fingerprint,
                    action = AdminOperationAction.SEARCH_PIPELINE_FORCE_CONTROL,
                    reason = reason,
                    controlKey = SearchRuntimeControlKey.PIPELINE_FORCE_CONTROL,
                    controlValue = value,
                ),
            )
        ensureSameCommand(receipt, command.actorId, fingerprint)
        return when (receipt.status) {
            AdminOperationStatus.ACCEPTED -> executeAccepted(command.operationId)
            AdminOperationStatus.SUCCEEDED,
            AdminOperationStatus.PARTIAL,
            AdminOperationStatus.FAILED,
            -> receipt.toResult()
        }
    }

    fun submitSearchEngineMirrorForceDisable(command: SearchEngineMirrorForceDisableCommand): OperationResult {
        val reason = normalizeReason(command.reason)
        val value = if (command.forceDisabled) SearchRuntimeControlValue.DISABLED else SearchRuntimeControlValue.ENABLED
        val fingerprint =
            searchFingerprint(
                AdminOperationAction.SEARCH_ENGINE_MIRROR_FORCE_DISABLE,
                SearchRuntimeControlKey.MIRROR_FORCE_DISABLE,
                value,
                reason,
            )
        val receipt =
            admissionService.admit(
                AdminOperationReceipt(
                    operationId = command.operationId,
                    actorId = command.actorId,
                    sessionRowId = command.sessionRowId,
                    fingerprint = fingerprint,
                    action = AdminOperationAction.SEARCH_ENGINE_MIRROR_FORCE_DISABLE,
                    reason = reason,
                    controlKey = SearchRuntimeControlKey.MIRROR_FORCE_DISABLE,
                    controlValue = value,
                ),
            )
        ensureSameCommand(receipt, command.actorId, fingerprint)
        return when (receipt.status) {
            AdminOperationStatus.ACCEPTED -> executeAccepted(command.operationId)
            AdminOperationStatus.SUCCEEDED,
            AdminOperationStatus.PARTIAL,
            AdminOperationStatus.FAILED,
            -> receipt.toResult()
        }
    }

    @Transactional(readOnly = true)
    fun get(
        operationId: UUID,
        actorId: Long,
    ): OperationResult =
        try {
            receiptRepository.findByOperationIdAndActorId(operationId, actorId)?.toResult()
                ?: throw AppException(ErrorCode.ADMIN_OPERATION_NOT_FOUND)
        } catch (error: DataAccessException) {
            throw AppException(ErrorCode.SERVICE_UNAVAILABLE, cause = error)
        }

    private fun executeAccepted(
        operationId: UUID,
        taskIds: List<Long>? = null,
    ): OperationResult = executionService.execute(operationId, taskIds)

    private fun normalize(command: DlqReplayCommand): DlqReplayCommand {
        val taskType = command.taskType?.trim()?.takeIf { it.isNotEmpty() }
        val reason = normalizeReason(command.reason)
        if (taskType != null && taskType.length > 120) throw AppException(ErrorCode.ADMIN_OPERATION_INVALID_COMMAND)
        if (command.limit !in 1..200) throw AppException(ErrorCode.ADMIN_OPERATION_INVALID_COMMAND)
        val normalizedTaskIds =
            command.taskIds
                ?.filter { it > 0 }
                ?.distinct()
                ?.take(200)
        return command.copy(taskType = taskType, reason = reason, taskIds = normalizedTaskIds)
    }

    private fun normalizeReason(value: String): String {
        val reason = value.trim().replace(COLLAPSE_WHITESPACE_REGEX, " ")
        if (reason.isEmpty() || reason.length > 200) throw AppException(ErrorCode.ADMIN_OPERATION_INVALID_COMMAND)
        return reason
    }

    private fun fingerprint(command: DlqReplayCommand): String {
        val idsToken = command.taskIds?.sorted()?.joinToString(",") ?: ""
        val canonical =
            listOf(
                AdminOperationAction.TASK_DLQ_REPLAY.name,
                command.taskType.orEmpty(),
                command.limit.toString(),
                command.resetRetryCount.toString(),
                command.reason,
                idsToken,
            ).joinToString(separator = "") { value -> "${value.length}:$value" }
        return HexFormat.of().formatHex(
            MessageDigest
                .getInstance("SHA-256")
                .digest(canonical.toByteArray(StandardCharsets.UTF_8)),
        )
    }

    private fun searchFingerprint(
        action: AdminOperationAction,
        key: SearchRuntimeControlKey,
        value: SearchRuntimeControlValue,
        reason: String,
    ): String {
        val canonical =
            listOf(action.name, key.name, value.name, reason)
                .joinToString(separator = "") { item -> "${item.length}:$item" }
        return HexFormat.of().formatHex(
            MessageDigest
                .getInstance("SHA-256")
                .digest(canonical.toByteArray(StandardCharsets.UTF_8)),
        )
    }

    private fun ensureSameCommand(
        receipt: AdminOperationReceipt,
        actorId: Long,
        fingerprint: String,
    ) {
        if (receipt.actorId != actorId || receipt.fingerprint != fingerprint) throw AppException(ErrorCode.ADMIN_OPERATION_CONFLICT)
    }

    private fun AdminOperationReceipt.toResult() =
        OperationResult(
            operationId = operationId,
            actorId = actorId,
            sessionRowId = sessionRowId,
            action = action,
            target = controlKey?.name ?: taskType?.ifBlank { "ALL_FAILED_TASKS" } ?: "ALL_FAILED_TASKS",
            reason = reason,
            status = status,
            resultCode = resultCode,
            selectedCount = selectedCount,
            replayedCount = replayedCount,
            quarantinedCount = quarantinedCount,
            createdAt = createdAt,
            modifiedAt = modifiedAt,
            controlKey = controlKey,
            controlValue = controlValue,
            controlVersion = controlVersion,
        )

    companion object {
        private val COLLAPSE_WHITESPACE_REGEX = Regex("\\s+")
    }
}
