package cn.xueba.client.feature.plan

import cn.xueba.client.core.network.FakeScenario
import cn.xueba.client.core.network.ProfileApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F04PlanTest {
    private val sample = runBlocking { ProfileApi.fake(FakeScenario.NEW_USER).today() }

    @Test fun F04_unfinished_server_day_allows_daily_practice_and_all_five_days_preview_their_own_content() {
        val plan = sample.copy(dayNo = 3)
        val days = plan.unit!!.days
        assertEquals(5, days.size)
        days.forEach { day ->
            val preview = plan.preview(day.dayNo)
            assertEquals(days.map { it.dayNo }, preview.days.map { it.dayNo })
            assertEquals(day.words.map { it.english }, preview.selected!!.words.map { it.english })
            assertEquals(day.sentences.map { it.english }, preview.selected.sentences.map { it.english })
            assertEquals(if (day.dayNo == 3) PlanAction.DailyPk else PlanAction.Preview, preview.action)
        }
        assertEquals(PlanAction.Preview, plan.preview(0).action)
    }

    @Test fun F04_completed_today_selects_replay_only_on_the_current_day_even_after_a_book_change() {
        val completed = sample.copy(dayNo = 1, completedToday = true)
        assertEquals(PlanAction.ReplayPk, completed.preview(1).action)
        assertEquals(PlanAction.Preview, completed.preview(2).action)
    }

    @Test fun F04_completed_book_takes_precedence_over_cross_book_daily_flag_and_accepts_missing_unit() {
        listOf(true, false).forEach { today ->
            val plan = sample.copy(unit = null, dayNo = 0, completedToday = today, bookCompleted = true)
            assertEquals(PlanPreview(emptyList(), null, PlanAction.SwitchBook), plan.preview(0))
        }
    }
}
