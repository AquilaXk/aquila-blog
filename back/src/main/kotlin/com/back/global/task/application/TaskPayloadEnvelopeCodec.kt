package com.back.global.task.application

import com.back.global.task.annotation.TaskPayloadSensitivity
import com.back.standard.dto.ExpiringTaskPayload
import com.back.standard.dto.TaskPayload
import org.springframework.stereotype.Component
import tools.jackson.core.StreamReadFeature
import tools.jackson.databind.DeserializationFeature
import tools.jackson.databind.ObjectMapper
import java.time.Clock
import java.time.Instant
import java.util.UUID

data class TaskPayloadEnvelope(
    val schemaVersion: Int,
    val taskType: String,
    val sensitivity: TaskPayloadSensitivity,
    val createdAtEpochMs: Long,
    val expiresAtEpochMs: Long?,
    val payloadJson: String,
)

data class StoredTaskPayloadMetadata(
    val uid: UUID,
    val aggregateType: String,
    val aggregateId: Long,
    val taskType: String,
)

enum class TaskQuarantineReason {
    UNKNOWN_TASK_TYPE,
    MALFORMED_ENVELOPE,
    UNKNOWN_SCHEMA_VERSION,
    METADATA_MISMATCH,
    SENSITIVITY_MISMATCH,
    MALFORMED_PAYLOAD,
    EXPIRED_PAYLOAD,
}

class TaskPayloadQuarantineException(
    val reason: TaskQuarantineReason,
) : RuntimeException("Task payload quarantined: ${reason.name}")

@Component
class TaskPayloadEnvelopeCodec(
    private val objectMapper: ObjectMapper,
    private val clock: Clock,
) {
    private val strictEnvelopeReader =
        objectMapper
            .readerFor(TaskPayloadEnvelope::class.java)
            .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .with(StreamReadFeature.STRICT_DUPLICATE_DETECTION)

    fun encode(
        payload: TaskPayload,
        entry: TaskHandlerEntry,
    ): String {
        if (!entry.payloadClass.isInstance(payload)) {
            throw IllegalArgumentException("Task payload class does not match registered handler entry")
        }
        val now = Instant.now(clock)
        val expiresAtEpochMs = expirationForEnqueue(payload, entry.sensitivity, now)
        val envelope =
            TaskPayloadEnvelope(
                schemaVersion = entry.schemaVersion,
                taskType = entry.taskType,
                sensitivity = entry.sensitivity,
                createdAtEpochMs = now.toEpochMilli(),
                expiresAtEpochMs = expiresAtEpochMs,
                payloadJson = objectMapper.writeValueAsString(payload),
            )
        return objectMapper.writeValueAsString(envelope)
    }

    fun decode(
        rawEnvelope: String,
        storedMetadata: StoredTaskPayloadMetadata,
        entry: TaskHandlerEntry,
    ): TaskPayload {
        val envelope = parseEnvelope(rawEnvelope)
        validateEnvelopeMetadata(envelope, storedMetadata, entry)
        if (envelope.schemaVersion != entry.schemaVersion) {
            throw quarantineException(TaskQuarantineReason.UNKNOWN_SCHEMA_VERSION)
        }
        val payload = decodePayload(envelope.payloadJson, entry.payloadClass)
        validatePayloadMetadata(payload, storedMetadata)
        validateExpiration(envelope, payload, entry.sensitivity)
        return payload
    }

    private fun parseEnvelope(rawEnvelope: String): TaskPayloadEnvelope =
        try {
            strictEnvelopeReader.readValue(rawEnvelope)
        } catch (_: Exception) {
            throw quarantineException(TaskQuarantineReason.MALFORMED_ENVELOPE)
        }

    private fun validateEnvelopeMetadata(
        envelope: TaskPayloadEnvelope,
        storedMetadata: StoredTaskPayloadMetadata,
        entry: TaskHandlerEntry,
    ) {
        if (envelope.taskType != storedMetadata.taskType || envelope.taskType != entry.taskType) {
            throw quarantineException(TaskQuarantineReason.METADATA_MISMATCH)
        }
        if (envelope.sensitivity != entry.sensitivity) {
            throw quarantineException(TaskQuarantineReason.SENSITIVITY_MISMATCH)
        }
        val nowEpochMs = Instant.now(clock).toEpochMilli()
        if (
            envelope.createdAtEpochMs <= 0 ||
            envelope.createdAtEpochMs > nowEpochMs + MAX_ACCEPTED_CLOCK_SKEW_MS
        ) {
            throw quarantineException(TaskQuarantineReason.METADATA_MISMATCH)
        }
    }

    private fun decodePayload(
        payloadJson: String,
        payloadClass: Class<out TaskPayload>,
    ): TaskPayload =
        try {
            val decoded: TaskPayload =
                objectMapper
                    .readerFor(payloadClass)
                    .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                    .with(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                    .readValue(payloadJson)
            decoded
        } catch (_: Exception) {
            throw quarantineException(TaskQuarantineReason.MALFORMED_PAYLOAD)
        }

    private fun validatePayloadMetadata(
        payload: TaskPayload,
        storedMetadata: StoredTaskPayloadMetadata,
    ) {
        if (
            payload.uid != storedMetadata.uid ||
            payload.aggregateType != storedMetadata.aggregateType ||
            payload.aggregateId != storedMetadata.aggregateId
        ) {
            throw quarantineException(TaskQuarantineReason.METADATA_MISMATCH)
        }
    }

    private fun validateExpiration(
        envelope: TaskPayloadEnvelope,
        payload: TaskPayload,
        sensitivity: TaskPayloadSensitivity,
    ) {
        val payloadExpiry = (payload as? ExpiringTaskPayload)?.expiresAt?.toEpochMilli()
        when (sensitivity) {
            TaskPayloadSensitivity.PUBLIC,
            TaskPayloadSensitivity.INTERNAL,
            TaskPayloadSensitivity.PERSONAL,
            -> {
                if (payloadExpiry != null || envelope.expiresAtEpochMs != null) {
                    throw quarantineException(TaskQuarantineReason.SENSITIVITY_MISMATCH)
                }
                return
            }
            TaskPayloadSensitivity.EXPIRING_SECRET -> Unit
        }

        val exactPayloadExpiry =
            payloadExpiry
                ?: throw quarantineException(TaskQuarantineReason.SENSITIVITY_MISMATCH)
        if (envelope.expiresAtEpochMs != exactPayloadExpiry) {
            throw quarantineException(TaskQuarantineReason.METADATA_MISMATCH)
        }

        if (exactPayloadExpiry <= Instant.now(clock).toEpochMilli()) {
            throw quarantineException(TaskQuarantineReason.EXPIRED_PAYLOAD)
        }
    }

    private fun expirationForEnqueue(
        payload: TaskPayload,
        sensitivity: TaskPayloadSensitivity,
        now: Instant,
    ): Long? {
        val expiringPayload = payload as? ExpiringTaskPayload
        when (sensitivity) {
            TaskPayloadSensitivity.PUBLIC,
            TaskPayloadSensitivity.INTERNAL,
            TaskPayloadSensitivity.PERSONAL,
            -> {
                require(expiringPayload == null) { "Only EXPIRING_SECRET task payloads may declare expiresAt" }
                return null
            }
            TaskPayloadSensitivity.EXPIRING_SECRET -> Unit
        }

        val expiresAt = requireNotNull(expiringPayload) { "EXPIRING_SECRET task payload must declare expiresAt" }.expiresAt
        require(expiresAt.isAfter(now)) { "Cannot enqueue an expired task payload" }
        return expiresAt.toEpochMilli()
    }

    private fun quarantineException(reason: TaskQuarantineReason): TaskPayloadQuarantineException = TaskPayloadQuarantineException(reason)

    private companion object {
        // 임의·조정 가능 값: 인큐 노드의 시계 오차를 허용하는 5초 한계로 실측 근거 없이 NTP 오차 여유로 정했다.
        const val MAX_ACCEPTED_CLOCK_SKEW_MS = 5_000L
    }
}
