package com.back.boundedContexts.cloud.dto

import com.back.global.task.annotation.Task
import com.back.global.task.annotation.TaskPayloadSensitivity
import com.back.standard.dto.TaskPayload
import java.nio.charset.StandardCharsets
import java.util.UUID

@Task(
    type = CloudFileObjectDeletePayload.TASK_TYPE,
    schemaVersion = 2,
    sensitivity = TaskPayloadSensitivity.INTERNAL,
    label = "클라우드 스토리지 객체 삭제 재시도",
    maxRetries = 5,
    baseDelaySeconds = 10,
    backoffMultiplier = 2.0,
    maxDelaySeconds = 300,
)
data class CloudFileObjectDeletePayload(
    override val uid: UUID,
    override val aggregateType: String,
    override val aggregateId: Long,
    val objectKey: String,
) : TaskPayload {
    companion object {
        const val TASK_TYPE = "cloud.file.object-delete"
        const val AGGREGATE_TYPE = "CloudFile"

        fun create(
            fileId: Long,
            objectKey: String,
        ): CloudFileObjectDeletePayload =
            CloudFileObjectDeletePayload(
                uid =
                    UUID.nameUUIDFromBytes(
                        "$TASK_TYPE:$fileId:$objectKey".toByteArray(StandardCharsets.UTF_8),
                    ),
                aggregateType = AGGREGATE_TYPE,
                aggregateId = fileId,
                objectKey = objectKey,
            )
    }
}
