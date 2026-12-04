package cn.xueba.client.core.network

import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F09FamilyAccountTest {
    @get:Rule val temp = TemporaryFolder()

    @Test fun F09_parent_controls_and_extension_survive_a_new_process() = runBlocking {
        val snapshot = File(temp.root, "account.json")
        fun open() = ProfileApi.fake(FakeScenario.PARENT_LIMITED, studyFile = snapshot)
        val first = open()
        val custom = first.parentControl().copy(funDailyMinutes = 45, weekend = Weekend(15, true))
        first.updateParentControl(custom)
        assertEquals(custom, open().parentControl())
        assertTrue(first.heartbeat().needsRest)
        first.extend(ExtendInput(15))
        assertFalse(open().heartbeat().needsRest)
        val next = open()
        next.updateParentControl(next.parentControl().copy(appDailyMinutes = 90))
        assertEquals(custom.copy(appDailyMinutes = 90), open().parentControl())
    }

    @Test fun F09_new_report_counts_three_scored_answers_once_and_keeps_the_seven_day_window() = runBlocking {
        var now = Instant.parse("2026-12-04T02:00:00Z").toEpochMilli()
        val api = FakeProfileApi(FakeScenario.NEW_USER, "full", File(temp.root, "report.json"), { now })
        assertEquals(0L, api.report().today.questionCount)
        api.onboard(1, OnboardingInput(grade = 4))
        api.onboard(2, OnboardingInput(bookId = "example-walk-and-lunch"))
        api.onboard(3, OnboardingInput(nickname = "小禾", trainerId = "blue", skinId = "classic"))
        api.onboard(4, OnboardingInput(cardNo = 130))
        val session = api.startPractice(PracticeStart("onboarding"))
        val answers = session.questions.mapIndexed { i, q -> Step(i + 1L, q.questionId, q.type, q.itemId, i != 1, 2200, false) }
        api.progress(session.sessionId, ProgressInput(answers))
        repeat(2) { api.settle(session.sessionId) }
        val second = runCatching { api.startPractice(PracticeStart("onboarding")) }.exceptionOrNull()
        assertEquals("BAD_REQUEST", (second as? ApiFailure)?.code)
        val today = api.report().today
        assertEquals(3L, today.questionCount)
        assertEquals(6600L, today.studyMs)
        assertEquals(2.0 / 3, today.accuracy, 0.0001)
        assertEquals(130, today.newSprites.single().cardNo)
        assertEquals(3L, today.topCompanions.single().questions)
        assertEquals("bench", api.report().topMistakes.single().english)
        now += 86_400_000L
        assertEquals(0L, api.report().today.questionCount)
        assertEquals(today, api.report().last7Days)
    }

    @Test fun F09_changed_mode_applies_to_the_next_run_using_the_simulated_service_clock() = runBlocking {
        var now = Instant.parse("2026-12-04T15:30:00Z").toEpochMilli() // Friday evening in Shanghai
        val api = FakeProfileApi(FakeScenario.NEW_USER, "full", null, { now })
        val free = api.parentControl()
        api.updateParentControl(free.copy(learningMode = "weekdayStudy"))
        assertEquals("STRICT_DAY", api.permission().reason)
        val denied = runCatching { api.startRun() }.exceptionOrNull() as ApiFailure
        assertEquals("STRICT_DAY", denied.code)
        val custom = free.copy(learningMode = "custom", allowedWindow = AllowedWindow("23:00", "01:00"),
            studyBeforePlay = true, separateWeekend = true, weekend = Weekend(0, false))
        api.updateParentControl(custom)
        assertEquals("STUDY_FIRST", api.permission().reason)
        now = Instant.parse("2026-12-04T16:30:00Z").toEpochMilli() // Saturday 00:30, weekend controls
        assertTrue(api.permission().allowed)
        api.updateParentControl(free)
        assertTrue(api.permission().allowed)
    }
}
