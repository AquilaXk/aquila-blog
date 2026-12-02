package com.back.global.task.adapter.persistence

import com.back.global.task.application.port.output.TaskQueueInsertPort
import com.back.global.task.application.port.output.TaskQueueInsertResult
import com.back.global.task.domain.Task
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Repository
import org.springframework.transaction.annotation.Transactional
import java.sql.Timestamp
import java.util.UUID

internal object TaskAtomicInsertSql {
    private const val COLUMNS =
        """
        uid,
        aggregate_type,
        aggregate_id,
        task_type,
        payload,
        payload_expires_at,
        status,
        retry_count,
        max_retries,
        next_retry_at,
        error_message,
        execution_lease_token,
        created_at,
        modified_at
        """

    private const val VALUE_ROW = "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"

    private const val INSERT_IF_ABSENT =
        """
        INSERT INTO task (
            $COLUMNS
        ) VALUES $VALUE_ROW
        ON CONFLICT (uid) DO NOTHING
        """

    @JvmStatic
    fun statement(): String = INSERT_IF_ABSENT

    @JvmStatic
    fun batchInsertReturningUidStatement(rowCount: Int): String {
        require(rowCount > 0) { "Batch insert row count must be positive, actual=$rowCount" }
        val valuesClause = List(rowCount) { VALUE_ROW }.joinToString(separator = ", ")
        return """
            INSERT INTO task (
                $COLUMNS
            ) VALUES $valuesClause
            ON CONFLICT (uid) DO NOTHING
            RETURNING uid
            """.trimIndent()
    }
}

@Repository
class TaskAtomicInsertStore(
    private val jdbcTemplate: JdbcTemplate,
) : TaskQueueInsertPort {
    @Transactional
    override fun insertIfAbsent(task: Task): TaskQueueInsertResult {
        val insertedRows =
            jdbcTemplate.update(
                TaskAtomicInsertSql.statement(),
                task.uid,
                task.aggregateType,
                task.aggregateId,
                task.taskType,
                task.payload,
                task.payloadExpiresAt?.let(Timestamp::from),
                task.status.name,
                task.retryCount,
                task.maxRetries,
                Timestamp.from(task.nextRetryAt),
                task.errorMessage,
                task.executionLeaseToken,
            )
        check(insertedRows == 0 || insertedRows == 1) {
            "Atomic task insert must affect zero or one row, actual=$insertedRows"
        }
        return if (insertedRows == 1) TaskQueueInsertResult.INSERTED else TaskQueueInsertResult.DUPLICATE
    }

    @Transactional
    override fun insertAllIfAbsent(tasks: List<Task>): List<TaskQueueInsertResult> {
        if (tasks.isEmpty()) return emptyList()
        if (tasks.size == 1) return listOf(insertIfAbsent(tasks.first()))

        val insertedUids = HashSet<UUID>(tasks.size)
        tasks.chunked(BATCH_INSERT_MAX_ROWS).forEach { chunk ->
            val args = ArrayList<Any?>(chunk.size * PARAMS_PER_ROW)
            chunk.forEach { task ->
                args.add(task.uid)
                args.add(task.aggregateType)
                args.add(task.aggregateId)
                args.add(task.taskType)
                args.add(task.payload)
                args.add(task.payloadExpiresAt?.let(Timestamp::from))
                args.add(task.status.name)
                args.add(task.retryCount)
                args.add(task.maxRetries)
                args.add(Timestamp.from(task.nextRetryAt))
                args.add(task.errorMessage)
                args.add(task.executionLeaseToken)
            }
            val sql = TaskAtomicInsertSql.batchInsertReturningUidStatement(chunk.size)
            jdbcTemplate
                .query(
                    sql,
                    { rs, _ -> rs.getObject("uid", UUID::class.java) },
                    *args.toTypedArray(),
                ).forEach { uid ->
                    insertedUids.add(uid)
                }
        }
        val seenInsertedUids = HashSet<UUID>(insertedUids.size)
        return tasks.map { task ->
            if (task.uid in insertedUids && seenInsertedUids.add(task.uid)) {
                TaskQueueInsertResult.INSERTED
            } else {
                TaskQueueInsertResult.DUPLICATE
            }
        }
    }

    private companion object {
        // 임의·조정 가능 값(실측 근거 없음): PostgreSQL JDBC 파라미터 상한(32,767)을 여유 있게 피하기 위한 배치 크기다.
        const val BATCH_INSERT_MAX_ROWS = 100
        const val PARAMS_PER_ROW = 12
    }
}
