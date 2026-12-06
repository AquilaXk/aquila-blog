package com.back.global.storage.health

import io.micrometer.core.instrument.MeterRegistry
import org.springframework.boot.health.contributor.Health
import org.springframework.boot.health.contributor.HealthIndicator
import org.springframework.stereotype.Component

@Component
class StorageDependencyHealthIndicator(
    private val storageDependencyProbePort: StorageDependencyProbePort,
    private val meterRegistry: MeterRegistry,
) : HealthIndicator {
    override fun health(): Health {
        val probe = storageDependencyProbePort.probeStorageDependency()
        probe.reason?.let {
            meterRegistry.counter(STORAGE_DEPENDENCY_FAILURES_METRIC, "reason", it.wireValue).increment()
        }

        val builder =
            when (probe.state) {
                StorageDependencyState.DISABLED,
                StorageDependencyState.READY,
                -> Health.up()
                StorageDependencyState.DOWN -> Health.down()
            }

        builder.withDetail("state", probe.state.wireValue)
        probe.reason?.let { builder.withDetail("reason", it.wireValue) }
        probe.credentialVersion?.let { builder.withDetail("credentialVersion", it) }
        return builder.build()
    }

    companion object {
        const val STORAGE_DEPENDENCY_FAILURES_METRIC = "storage.dependency.failures"
    }
}
