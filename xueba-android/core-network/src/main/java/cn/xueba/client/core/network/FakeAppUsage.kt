package cn.xueba.client.core.network

import java.time.LocalDate
import java.time.ZonedDateTime
import kotlinx.serialization.Serializable

/** Mirrors the service's free-tier 90-second cap and Shanghai daily allowance. */
@Serializable
internal class FakeAppUsage(
    private val usedMs: MutableMap<String, Long> = mutableMapOf(),
    private var lastHeartbeatMs: Long? = null,
    private var extensionDay: String? = null,
    private var extendedMinutes: Long = 0L,
) {
    fun seedLimit(day: String, minutes: Int) {
        usedMs[day] = minutes * 60_000L
    }

    private fun credit(day: LocalDate, durationMs: Long) {
        val key = day.toString()
        usedMs[key] = usedMs.getOrDefault(key, 0L) + durationMs
    }

    fun heartbeat(now: ZonedDateTime, limit: Int): UsageStatus {
        val day = now.toLocalDate()
        val end = now.toInstant().toEpochMilli()
        val previous = lastHeartbeatMs ?: end
        val start = previous.coerceIn(end - 90_000L, end)
        val midnight = day.atStartOfDay(now.zone).toInstant().toEpochMilli()
        if (start < midnight) credit(day.minusDays(1), midnight - start)
        credit(day, end - maxOf(start, midnight))
        lastHeartbeatMs = maxOf(end, previous)
        return status(day, limit)
    }

    fun extend(day: LocalDate, limit: Int, minutes: Int): UsageStatus {
        if (extensionDay != day.toString()) extendedMinutes = 0
        extensionDay = day.toString()
        extendedMinutes += minutes
        return status(day, limit)
    }

    private fun status(day: LocalDate, limit: Int): UsageStatus {
        val key = day.toString()
        val bonus = if (extensionDay == key) extendedMinutes else 0L
        return UsageStatus(limit > 0 && usedMs.getOrDefault(key, 0L) >= (limit + bonus) * 60_000L)
    }
}
