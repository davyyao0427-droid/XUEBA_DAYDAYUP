package cn.xueba.client.core.network

import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F10FakeUsageTest {
    @get:Rule val temp = TemporaryFolder()
    private var time = Instant.parse("2026-12-04T03:00:00Z").toEpochMilli()
    private val file get() = File(temp.root, "family.json")
    private fun open(scenario: FakeScenario = FakeScenario.NEW_USER) =
        FakeProfileApi(scenario, "full", file, { time })

    @Test fun F10_countsOnlyCappedIntervalsAcrossRestartAndClockRollbackAtTheExactLimit() = runBlocking {
        val first = open()
        first.updateParentControl(first.parentControl().copy(appDailyMinutes = 30))
        assertFalse(first.heartbeat().needsRest)
        time += 3_600_000
        assertFalse(first.heartbeat().needsRest) // Only the last 90 seconds count.
        time -= 2000
        first.heartbeat()
        time += 2000
        val next = open()
        next.heartbeat()
        repeat(18) { time += 90_000; assertFalse(next.heartbeat().needsRest) }
        time += 89_999
        assertFalse(next.heartbeat().needsRest)
        time++
        assertTrue(next.heartbeat().needsRest)
        assertTrue(open().heartbeat().needsRest)
        next.updateParentControl(next.parentControl().copy(appDailyMinutes = 0))
        assertFalse(next.heartbeat().needsRest)
    }

    @Test fun F10_aCappedIntervalStraddlingShanghaiMidnightSplitsBetweenDatesAndExtensionsExpire() = runBlocking {
        time = Instant.parse("2026-12-04T15:50:00Z").toEpochMilli()
        val api = open()
        api.updateParentControl(api.parentControl().copy(appDailyMinutes = 30))
        api.heartbeat()
        api.extend(ExtendInput(30))
        time = Instant.parse("2026-12-04T16:00:20Z").toEpochMilli()
        api.heartbeat()
        val persisted = Json.parseToJsonElement(file.readText()).jsonObject.getValue("appUsage").jsonObject
        val daily = persisted.getValue("usedMs").jsonObject
        assertEquals(70_000L, daily.getValue("2026-12-04").jsonPrimitive.long)
        assertEquals(20_000L, daily.getValue("2026-12-05").jsonPrimitive.long)
        val next = open()
        repeat(19) { time += 90_000; assertFalse(next.heartbeat().needsRest) }
        time += 69_999
        assertFalse(next.heartbeat().needsRest)
        time++
        assertTrue(next.heartbeat().needsRest)
    }

    @Test fun F10_dayExtensionsAreAdditivePersistAndCanStillLeaveAnOverLimitAccountLocked() = runBlocking {
        val api = open()
        api.heartbeat()
        repeat(40) { time += 90_000; assertFalse(api.heartbeat().needsRest) } // Unlimited, 60 minutes used.
        api.updateParentControl(api.parentControl().copy(appDailyMinutes = 30))
        assertTrue(api.extend(ExtendInput(15)).needsRest)
        val next = open()
        assertTrue(next.heartbeat().needsRest)
        assertTrue(next.extend(ExtendInput(15)).needsRest)
        assertFalse(next.extend(ExtendInput(15)).needsRest)
        assertFalse(open().heartbeat().needsRest)
    }

    @Test fun F10_preseededLockAndLegacySnapshotsRetainDayAndReleaseOnExtension() = runBlocking {
        val limited = open(FakeScenario.PARENT_LIMITED)
        assertTrue(limited.heartbeat().needsRest)
        val legacy = Json.parseToJsonElement(file.readText()).jsonObject.toMutableMap()
        legacy.remove("appUsage")
        legacy["needsRest"] = JsonPrimitive(true)
        file.writeText(JsonObject(legacy).toString())
        val migrated = open(FakeScenario.PARENT_LIMITED)
        assertTrue(migrated.heartbeat().needsRest)
        assertFalse(migrated.extend(ExtendInput(15)).needsRest)
        repeat(10) { time += 90_000; migrated.heartbeat() }
        assertTrue(open(FakeScenario.PARENT_LIMITED).heartbeat().needsRest)
    }
}
