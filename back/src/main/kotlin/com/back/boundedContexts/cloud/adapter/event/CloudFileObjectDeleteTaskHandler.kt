package com.back.boundedContexts.cloud.adapter.event

import com.back.boundedContexts.cloud.dto.CloudFileObjectDeletePayload
import com.back.global.storage.application.port.output.CloudStoragePort
import com.back.global.task.annotation.TaskHandler
import org.springframework.stereotype.Component

@Component
class CloudFileObjectDeleteTaskHandler(
    private val cloudStoragePort: CloudStoragePort,
) {
    @TaskHandler
    fun handle(payload: CloudFileObjectDeletePayload) {
        cloudStoragePort.delete(payload.objectKey)
    }
}
