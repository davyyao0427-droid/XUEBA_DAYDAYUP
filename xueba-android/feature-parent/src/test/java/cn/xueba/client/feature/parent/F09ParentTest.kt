package cn.xueba.client.feature.parent

import androidx.lifecycle.SavedStateHandle
import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F09ParentTest {
    @Test fun F09_mode_switch_and_single_field_edit_preserve_every_other_control_on_reopen() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val options = api.config().parentOptions
        val initial = ParentControl("custom", 45, AllowedWindow("21:45", "06:15"), true, true, Weekend(30, false), 90)
        api.updateParentControl(initial)
        val modes = ParentControlsModel(api, options)
        modes.load()
        assertTrue(modes.save("weekdayStudy"))
        val custom = ParentControlsModel(api, options)
        custom.load()
        assertEquals(initial.copy(learningMode = "weekdayStudy"), custom.control)
        custom.edit { it.copy(appDailyMinutes = 120) }
        assertTrue(custom.save("custom"))
        modes.load()
        assertEquals(initial.copy(appDailyMinutes = 120), modes.control)
    }

    @Test fun F09_custom_keeps_inactive_weekend_fields_and_can_explicitly_clear_a_time_window() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val controls = ParentControlsModel(api, api.config().parentOptions)
        controls.load()
        controls.edit { it.copy(funDailyMinutes = 15, allowedWindow = AllowedWindow("18:00", "20:00"),
            separateWeekend = true, weekend = Weekend(60, true), studyBeforePlay = true, appDailyMinutes = 30) }
        assertTrue(controls.save("custom"))
        controls.edit { it.copy(allowedWindow = null, separateWeekend = false, studyBeforePlay = false,
            funDailyMinutes = 0, appDailyMinutes = 0) }
        assertTrue(controls.save("free"))
        assertEquals(ParentControl("free", 0, null, false, false, Weekend(60, true), 0), api.parentControl())
    }

    @Test fun F09_invalid_window_and_unoffered_values_are_blocked_locally_overnight_is_valid() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val options = api.config().parentOptions.copy(funDailyMinutes = listOf(0, 45))
        val model = ParentControlsModel(api, options)
        model.load()
        val initial = api.parentControl()
        for (w in listOf(AllowedWindow("18:00", "18:00"), AllowedWindow("28:00", "06:30"))) {
            model.edit { it.copy(allowedWindow = w) }
            assertFalse(model.save("custom"))
        }
        model.edit { it.copy(funDailyMinutes = 15, allowedWindow = AllowedWindow("22:30", "06:30")) }
        assertFalse(model.save("custom"))
        assertEquals(initial, api.parentControl())
        model.edit { it.copy(funDailyMinutes = 45) }
        assertTrue(model.save("custom"))
    }

    @Test fun F09_put_error_keeps_the_edited_draft_for_retry() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        var offline = true
        val api = object : ProfileApi by backend {
            override suspend fun updateParentControl(input: ParentControl): ParentControl {
                if (offline) throw IOException()
                return backend.updateParentControl(input)
            }
        }
        val model = ParentControlsModel(api, api.config().parentOptions)
        model.load()
        model.edit { it.copy(weekend = Weekend(30, true)) }
        assertFalse(model.save("custom"))
        assertTrue(model.error is IOException)
        assertEquals(Weekend(30, true), model.control?.weekend)
        offline = false
        assertTrue(model.save("custom"))
        assertEquals(Weekend(30, true), api.parentControl().weekend)
    }

    @Test fun F09_new_user_report_keeps_zero_metrics_and_empty_sections_in_both_periods() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val model = ParentReportModel(api)
        model.load()
        for (period in ReportPeriod.entries) {
            model.select(period)
            val page = requireNotNull(model.page)
            assertTrue(page.empty)
            assertEquals(0L, page.selected.studyMs)
            assertEquals(0L, page.selected.funMs)
            assertEquals(0, page.selected.completedPlanDays)
            assertEquals(0L, page.selected.questionCount)
            assertEquals(0, page.percent)
            assertTrue(page.companions.isEmpty())
            assertTrue(page.selected.newSprites.isEmpty())
            assertTrue(page.mistakes.isEmpty())
            assertEquals(0f, page.fraction(0), 0f)
        }
    }

    @Test fun F09_period_switch_uses_two_api_totals_for_bars_and_seven_day_english_mistakes() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        val helpers = (1..6).map { ReportSprite("id-$it", 128 + it, 12L - it) }
        val mistakes = (1..11).map { Mistake("book", "word", "word-$it", "word $it", 12 - it) }
        val today = PeriodReport(6_600, 0, 0, 3, 2.0/3, helpers.take(1), helpers.take(1))
        val week = PeriodReport(7_800_000, 3_900_000, 5, 320, .86, helpers.take(3), helpers)
        val api = object : ProfileApi by backend {
            override suspend fun report() = ParentReport(today, week, mistakes)
            override suspend fun sprites(): SpriteList = throw IOException("inventory offline")
        }
        val model = ParentReportModel(api)
        model.load()
        var page = requireNotNull(model.page)
        assertFalse(page.empty)
        assertEquals(week, page.selected)
        assertEquals(86, page.percent)
        assertEquals(helpers.take(5), page.companions)
        assertEquals(helpers.take(3), page.selected.newSprites)
        assertEquals(1f, page.fraction(week.studyMs), 0f)
        assertEquals(.5f, page.fraction(week.funMs), 0f)
        model.select(ReportPeriod.Today)
        page = requireNotNull(model.page)
        assertEquals(today, page.selected)
        assertEquals(67, page.percent)
        assertEquals("word 10", page.mistakes.last().english)
        assertEquals(10, page.mistakes.size)
        assertEquals(6, ReportTime.fromMs(page.selected.studyMs).seconds)
        assertEquals(ReportTime(2, 10, 0), ReportTime.fromMs(week.studyMs))
        assertNull(model.error)
    }

    @Test fun F09_extension_requires_verification_and_double_tap_sends_only_one_request() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        val entered = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        val amounts = mutableListOf<Int>()
        val api = object : ProfileApi by backend {
            override suspend fun extend(input: ExtendInput): UsageStatus {
                amounts += input.minutes
                entered.complete(Unit)
                resume.await()
                return backend.extend(input)
            }
        }
        val model = RestModel(listOf(15, 30), SavedStateHandle())
        model.verified()
        model.extend(15, api)
        assertTrue(amounts.isEmpty())
        model.openGate()
        model.cancel()
        model.verified()
        model.extend(15, api)
        assertTrue(amounts.isEmpty())
        model.openGate()
        model.verified()
        model.extend(90, api)
        assertTrue(amounts.isEmpty())
        val pending = async(start = CoroutineStart.UNDISPATCHED) { model.extend(30, api) }
        assertEquals(RestPhase.Sending, model.phase)
        entered.await()
        model.extend(30, api)
        model.extend(15, api)
        resume.complete(Unit)
        pending.await()
        model.extend(30, api)
        assertEquals(listOf(30), amounts)
        assertEquals(RestPhase.Released, model.phase)
    }

    @Test fun F10_periodic_unlock_dismissing_rest_screen_consumes_previous_extension() = runBlocking {
        val model = RestModel(listOf(15, 30), SavedStateHandle())
        model.openGate()
        model.verified()
        model.extend(15, ProfileApi.fake(FakeScenario.PARENT_LIMITED))
        assertEquals(RestPhase.Released, model.phase)
        model.leaveScreen()
        assertEquals(RestPhase.Locked, model.phase)
    }

    @Test fun F09_missing_extension_receipt_is_resolved_using_heartbeat_even_after_recreation() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        var extensions = 0
        var checks = 0
        val api = object : ProfileApi by backend {
            override suspend fun extend(input: ExtendInput): UsageStatus {
                extensions++
                backend.extend(input)
                throw IOException("response lost")
            }
            override suspend fun heartbeat(): UsageStatus {
                checks++
                if (checks == 1) throw IOException("offline")
                return backend.heartbeat()
            }
        }
        val saved = SavedStateHandle()
        val model = RestModel(listOf(15, 30), saved)
        model.openGate()
        model.verified()
        model.extend(15, api)
        assertEquals(RestPhase.CheckStatus, model.phase)
        val recreated = RestModel(listOf(15, 30), saved)
        recreated.openGate()
        recreated.verified()
        recreated.extend(15, api)
        recreated.checkStatus(api)
        assertEquals(RestPhase.CheckStatus, recreated.phase)
        recreated.checkStatus(api)
        assertEquals(RestPhase.Released, recreated.phase)
        assertEquals(1, extensions)
        assertEquals(2, checks)
    }

    @Test fun F09_successful_extension_that_still_requires_rest_needs_a_new_verification() = runBlocking {
        val backend = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        var extensions = 0
        val api = object : ProfileApi by backend {
            override suspend fun extend(input: ExtendInput): UsageStatus {
                extensions++
                return UsageStatus(true)
            }
        }
        val model = RestModel(listOf(15), SavedStateHandle())
        model.openGate()
        model.verified()
        model.extend(15, api)
        assertEquals(RestPhase.Locked, model.phase)
        model.extend(15, api)
        assertEquals(1, extensions)
    }

    @Test fun F09_relogin_to_the_same_account_checks_pending_extension_with_the_current_session() = runBlocking {
        val current = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        val previous = object : ProfileApi by current {
            override suspend fun extend(input: ExtendInput): UsageStatus {
                current.extend(input)
                throw IOException("old session lost the response")
            }
            override suspend fun heartbeat(): UsageStatus = error("used the signed-out session")
        }
        val model = RestModel(listOf(15), SavedStateHandle())
        model.openGate()
        model.verified()
        model.extend(15, previous)
        assertEquals(RestPhase.CheckStatus, model.phase)
        model.checkStatus(current)
        assertEquals(RestPhase.Released, model.phase)
    }
}
