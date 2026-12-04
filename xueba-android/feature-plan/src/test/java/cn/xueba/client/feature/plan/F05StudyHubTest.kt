package cn.xueba.client.feature.plan

import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F05StudyHubTest {
    private val api = ProfileApi.fake(FakeScenario.RETURNING)
    private val plan = runBlocking { api.today().copy(completedToday = false) }
    private val sprite = runBlocking { api.sprites().sprites.first { it.active } }
    private val firstLevel = sprite.copy(level = 1, xp = 0, xpToNextLevel = 100)

    @Test fun F05_not_started_teacher_encourages_today_plan() {
        assertEquals(TeacherGuide.NotStarted, teacherGuide(plan, false, firstLevel))
    }

    @Test fun F05_active_daily_PK_shows_the_continue_guide_without_a_companion() {
        assertEquals(TeacherGuide.InProgress, teacherGuide(plan, true, null))
    }

    @Test fun F05_completed_plan_uses_the_completion_guide_even_with_a_local_daily_session() {
        assertEquals(TeacherGuide.Completed, teacherGuide(plan.copy(completedToday = true), true, firstLevel))
    }

    @Test fun F05_near_level_uses_the_active_sprites_server_XP_threshold() {
        val near = firstLevel.copy(level = 3, xpToNextLevel = 250)
        assertEquals(TeacherGuide.NotStarted, teacherGuide(plan, false, near.copy(xp = 199)))
        assertEquals(TeacherGuide.NearLevel, teacherGuide(plan, false, near.copy(xp = 200)))
        assertEquals(TeacherGuide.InProgress, teacherGuide(plan, true, near.copy(xp = 200, xpToNextLevel = 0)))
    }

    @Test fun F05_max_level_recommends_changing_sprite_even_after_plan_completion() {
        assertEquals(TeacherGuide.MaxLevel, teacherGuide(plan.copy(completedToday = true), false,
            firstLevel.copy(level = 10, xp = 0, xpToNextLevel = 0)))
    }

    @Test fun F05_vocabulary_click_rechecks_current_plan_and_stays_on_hub_after_day_change() = runBlocking {
        var completed = true
        val source = object : ProfileApi by api {
            override suspend fun today() = plan.copy(completedToday = completed)
        }
        val hub = StudyHubModel(source, true)
        hub.refresh()
        val visible = requireNotNull(hub.data)
        assertTrue(visible.plan.completedToday)
        assertEquals(plan.unit!!.unitId, visible.vocabulary!!.unitId)
        assertEquals(sprite.spriteId, visible.active!!.spriteId)
        completed = false
        assertEquals(VocabularyEntry.PlanNotDone, hub.vocabularyEntry())
        assertFalse(hub.data!!.plan.completedToday)
        assertNull(hub.error)
        completed = true
        assertEquals(VocabularyEntry.Open(plan.unit!!), hub.vocabularyEntry())
    }

    @Test fun F05_plan_not_done_receipt_shows_gate_message_other_errors_offer_retry() = runBlocking {
        var failure: ApiFailure? = null
        val source = object : ProfileApi by api {
            override suspend fun today(): TodayPlan {
                failure?.let { throw it }
                return plan
            }
        }
        val hub = StudyHubModel(source, true)
        hub.refresh()
        failure = ApiFailure(409, "PLAN_NOT_DONE", "plan")
        assertEquals(VocabularyEntry.PlanNotDone, hub.vocabularyEntry())
        assertNull(hub.error)
        failure = ApiFailure(503, "UNAVAILABLE", "busy")
        assertNull(hub.vocabularyEntry())
        assertSame(failure, hub.error)
        failure = null
        hub.refresh()
        assertNull(hub.error)
    }

    @Test fun F05_control_group_and_finished_book_skip_absent_endpoints() = runBlocking {
        val source = object : ProfileApi by api {
            override suspend fun today() = plan.copy(bookCompleted = true, completedToday = true, unit = null)
            override suspend fun sprites(): SpriteList = error("Control group should not fetch sprites")
            override suspend fun vocabulary(unitId: String): Vocabulary = error("No unit to fetch")
        }
        val hub = StudyHubModel(source, false)
        hub.refresh()
        assertTrue(requireNotNull(hub.data).plan.bookCompleted)
        assertNull(hub.data!!.vocabulary)
        assertNull(hub.vocabularyEntry())
        assertNull(hub.error)
    }

    @Test fun F05_offline_hub_resumes_only_current_units_saved_vocabulary_and_honors_fresh_409() = runBlocking {
        var failure: Exception? = null
        var completed = true
        val source = object : ProfileApi by api {
            override suspend fun today(): TodayPlan {
                failure?.let { throw it }
                return plan.copy(completedToday = completed)
            }
        }
        val hub = StudyHubModel(source, true)
        hub.refresh()
        val unit = requireNotNull(plan.unit)
        for (unavailable in listOf(IOException("offline"), ApiFailure(503, "UNAVAILABLE", "retry"))) {
            failure = unavailable
            hub.refresh(hasUnfinishedVocabulary = { it.unit?.unitId == unit.unitId })
            assertTrue(hub.canResumeOffline)
            assertEquals(VocabularyEntry.Open(unit), hub.vocabularyEntry(hasUnfinishedVocabulary = { true }))
            assertNull(hub.vocabularyEntry(hasUnfinishedVocabulary = { false }))
            assertFalse(hub.canResumeOffline)
        }
        failure = ApiFailure(409, "PLAN_NOT_DONE", "gate")
        assertEquals(VocabularyEntry.PlanNotDone, hub.vocabularyEntry(hasUnfinishedVocabulary = { true }))
        failure = IOException("offline")
        assertNull(hub.vocabularyEntry(hasUnfinishedVocabulary = { true }))
        assertFalse(hub.canResumeOffline)
        failure = null
        completed = false
        hub.refresh()
        assertEquals(VocabularyEntry.PlanNotDone, hub.vocabularyEntry(hasUnfinishedVocabulary = { true }))
    }
}
