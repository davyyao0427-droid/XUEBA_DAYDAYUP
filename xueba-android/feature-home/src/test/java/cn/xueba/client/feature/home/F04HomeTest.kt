package cn.xueba.client.feature.home

import cn.xueba.client.core.network.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class F04HomeTest {
    @Test fun F04_switch_publishes_one_instance_to_the_actor_reward_recipient_and_launch_profile() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val model = HomeModel(api)
        val first = requireNotNull(model.refresh()).active!!
        val next = api.sprites().sprites.first { it.cardNo != first.cardNo }
        assertTrue(model.selectSprite(next.spriteId))
        val data = requireNotNull(model.data)
        assertEquals(next.spriteId, data.active!!.spriteId)
        assertEquals(next.cardNo, data.active!!.cardNo)
        assertEquals(listOf(next.spriteId), data.sprites.filter { it.active }.map { it.spriteId })
        assertEquals(next.spriteId, data.profile.activeSprite!!.spriteId)
        assertEquals(api.profile().profile.activeSprite, data.profile.activeSprite)
        assertEquals(next.spriteId, model.refresh()!!.active!!.spriteId)
    }

    @Test fun F04_rejected_switch_preserves_original_and_can_be_retried() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        var attempts = 0
        val api = object : ProfileApi by backend {
            override suspend fun selectSprite(input: SpriteSelection): SpriteSelection {
                attempts++
                if (attempts == 1) throw IOException("offline")
                return backend.selectSprite(input)
            }
        }
        val model = HomeModel(api)
        val before = requireNotNull(model.refresh())
        val next = before.sprites.first { !it.active }.spriteId
        assertFalse(model.selectSprite("missing"))
        assertFalse(model.selectSprite(next))
        assertSame(before, model.data)
        assertFalse(model.selecting)
        assertTrue(model.selectionError is IOException)
        assertTrue(model.selectSprite(next))
        assertNull(model.selectionError)
        assertTrue(model.selectSprite(next))
        assertEquals(2, attempts)
    }

    @Test fun F04_refresh_cannot_overwrite_a_confirmed_concurrent_change() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        val entered = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        val api = object : ProfileApi by backend {
            override suspend fun selectSprite(input: SpriteSelection): SpriteSelection {
                entered.complete(Unit)
                resume.await()
                return backend.selectSprite(input)
            }
        }
        val model = HomeModel(api)
        val next = model.refresh()!!.sprites.first { !it.active }.spriteId
        val write = async { model.selectSprite(next) }
        entered.await()
        val refreshed = async { model.refresh() }
        resume.complete(Unit)
        assertTrue(write.await())
        assertEquals(next, refreshed.await()!!.active!!.spriteId)
    }

    @Test fun F04_control_uses_study_and_streak_without_forbidden_game_endpoints() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING, "control")
        val api = object : ProfileApi by backend {
            override suspend fun sprites(): SpriteList = error("control cannot read sprites")
            override suspend fun permission(): FunPermission = error("control cannot enter the game")
        }
        val data = requireNotNull(HomeModel(api).refresh())
        assertFalse(data.showCompanions)
        assertNull(data.active)
        assertNull(data.permission)
        assertEquals(backend.today(), data.plan)
        assertEquals(backend.streak(), data.streak)
    }

    @Test fun F04_reentry_reloads_visible_promotion_permission_and_server_ordered_checkins() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        val ordered = backend.streak().week.mapIndexed { index, day -> day.copy(checkedIn = index == 6) }
        var visible = false
        val api = object : ProfileApi by backend {
            override suspend fun streak() = backend.streak().copy(week = ordered)
            override suspend fun config() = backend.config().copy(promotion = Promotion(visible))
            override suspend fun permission() = if (visible) FunPermission(true) else backend.permission()
        }
        val model = HomeModel(api)
        val first = model.refresh()!!
        assertFalse(first.promotionVisible)
        assertEquals("OUT_OF_WINDOW", first.permission!!.reason)
        assertEquals(ordered, first.streak.week)
        visible = true
        val latest = model.refresh()!!
        assertTrue(latest.promotionVisible)
        assertTrue(latest.permission!!.allowed)
        visible = false
        assertEquals("OUT_OF_WINDOW", model.checkFunPermission()!!.reason)
        assertFalse(model.visibleData!!.permission!!.allowed)
    }

    @Test fun F04_offline_refresh_returns_no_fresh_streak_and_retry_recovers() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        var offline = false
        val api = object : ProfileApi by backend {
            override suspend fun streak(): Streak {
                if (offline) throw IOException()
                return backend.streak()
            }
        }
        val model = HomeModel(api)
        val original = model.refresh()
        offline = true
        assertNull(model.refresh())
        assertSame(original, model.data)
        assertTrue(model.error is IOException)
        offline = false
        assertEquals(backend.streak(), model.refresh()!!.streak)
        assertNull(model.error)
    }

    @Test fun F04_offline_return_keeps_the_loaded_plan_for_practice_but_never_reuses_game_permission() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        var failure: Exception? = null
        val api = object : ProfileApi by backend {
            override suspend fun today(): TodayPlan {
                failure?.let { throw it }
                return backend.today()
            }
        }
        val model = HomeModel(api)
        val plan = model.refresh()!!.plan
        for (offline in listOf(IOException(), ApiFailure(503, "UNAVAILABLE", "retry"))) {
            failure = offline
            assertNull(model.refresh())
            assertSame(plan, model.visibleData!!.plan)
            assertTrue(model.usingCachedPlan)
            assertNull(model.visibleData!!.permission)
        }
        failure = ApiFailure(403, "BANNED", "banned")
        assertNull(model.refresh())
        assertFalse(model.usingCachedPlan)
        assertNull(model.visibleData)
    }
}
