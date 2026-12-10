package cn.xueba.client.game

import cn.xueba.client.core.network.*
import cn.xueba.client.core.network.R as NetworkR
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class F08PreparationTest {
    private val backend = ProfileApi.fake(FakeScenario.RETURNING)

    @Test fun F08_preparation_reads_team_and_balls_and_switches_the_instance_used_by_start() = runBlocking {
        val model = PreparationModel(backend)
        assertTrue(model.load(backend.profile().profile))
        assertEquals(backend.balls(), model.data?.balls)
        val other = model.data!!.sprites.first { !it.active }
        assertTrue(model.select(other.spriteId))
        val launch = model.start()!!
        assertEquals(other.spriteId, launch.profile.activeSprite?.spriteId)
        assertEquals(other.name, launch.active?.name)
        assertEquals(backend.profile().profile.activeSprite, launch.profile.activeSprite)
    }

    @Test fun F08_permission_revoked_between_preparation_and_start_prevents_all_four_launches_and_has_distinct_copy() = runBlocking {
        val messages = mapOf("STRICT_DAY" to NetworkR.string.network_strict_day,
            "OUT_OF_WINDOW" to NetworkR.string.network_out_of_window,
            "FUN_TIME_USED_UP" to NetworkR.string.network_fun_time_used_up,
            "STUDY_FIRST" to NetworkR.string.network_study_first)
        for ((reason, message) in messages) {
            var blocked = false
            val api = object : ProfileApi by backend {
                override suspend fun permission() = FunPermission(!blocked, if (blocked) reason else null)
            }
            val model = PreparationModel(api)
            assertTrue(model.load(backend.profile().profile))
            blocked = true
            assertNull(model.start())
            assertEquals(reason, model.restriction)
            assertEquals(message, ApiFailure(403, model.restriction!!, "r").messageRes)
            assertNull(model.start())
        }
    }

    @Test fun Plaza08_blockedPressReportsTheAdmissionThatNeverReachesTheGame() = runBlocking {
        val previous = Analytics.reporter
        val events = mutableListOf<Pair<String, Map<String, String>>>()
        Analytics.reporter = EventReporter { name, fields -> events += name to fields }
        try {
            var allowed = true
            val api = object : ProfileApi by backend {
                override suspend fun permission() = FunPermission(allowed, if (allowed) null else "STUDY_FIRST")
            }
            val model = PreparationModel(api)
            model.load(api.profile().profile)
            assertNotNull(model.start())
            assertTrue(events.isEmpty())
            allowed = false
            assertNull(model.start())
            assertEquals(listOf(
                "plaza_join_request" to emptyMap(),
                "plaza_join_result" to mapOf("result" to "denied", "reason" to "STUDY_FIRST", "count" to "0")
            ), events.filter { it.first.startsWith("plaza_") })
        } finally {
            Analytics.reporter = previous
        }
    }

    @Test fun F08_transient_failure_needs_an_acknowledged_offline_state_before_start() = runBlocking {
        var failure: Exception? = null
        val api = object : ProfileApi by backend {
            override suspend fun permission(): FunPermission {
                failure?.let { throw it }
                return FunPermission(true)
            }
        }
        val model = PreparationModel(api)
        model.load(backend.profile().profile)
        failure = IOException()
        assertNull(model.start())
        assertTrue(model.offline)
        assertNotNull(model.start())
        failure = ApiFailure(403, "STRICT_DAY", "r")
        assertNull(model.start())
        assertEquals("STRICT_DAY", model.restriction)
    }

    @Test fun F08_start_checks_once_while_pending_and_without_an_active_sprite_never_launches() = runBlocking {
        var wait = false
        var checks = 0
        val permission = CompletableDeferred<FunPermission>()
        val api = object : ProfileApi by backend {
            override suspend fun permission(): FunPermission {
                checks++
                return if (wait) permission.await() else FunPermission(true)
            }
        }
        val model = PreparationModel(api)
        model.load(backend.profile().profile)
        wait = true
        val first = async(start = CoroutineStart.UNDISPATCHED) { model.start() }
        assertNull(model.start())
        permission.complete(FunPermission(true))
        assertNotNull(first.await())
        assertEquals(2, checks)
        val noSprite = ProfileApi.fake(FakeScenario.NEW_USER)
        val empty = PreparationModel(noSprite)
        empty.load(noSprite.profile().profile)
        assertNull(empty.start())
    }

    @Test fun F08_only_the_study_exit_highlights_the_daily_plan() {
        assertTrue(shouldHighlightPlan("study"))
        for (reason in listOf("normal", "exit", null)) assertFalse(shouldHighlightPlan(reason))
    }
}
