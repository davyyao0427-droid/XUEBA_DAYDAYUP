package cn.xueba.client.core.network

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F04FakePracticeTest {
    @get:Rule val folder = TemporaryFolder()

    private fun steps(round: PracticeSession, elapsed: Long) = round.questions.mapIndexed { i, q ->
        Step(i + 1L, q.questionId, q.type, q.itemId, if (q.type == "PK-T1") null else true, elapsed, false)
    }

    @Test fun F04_fake_server_resumes_same_round_after_restart_and_replays_settlement_once() = runBlocking {
        val store = File(folder.root, "profile.json")
        fun launch() = ProfileApi.fake(FakeScenario.RETURNING, "full", store)
        val input = PracticeStart("replayPk")
        val first = launch()
        val session = first.startPractice(input)
        val steps = steps(session, 2500)
        first.progress(session.sessionId, ProgressInput(steps.take(6)))
        val next = launch()
        val resumed = next.startPractice(input)
        assertEquals(session.sessionId, resumed.sessionId)
        assertEquals(7L, resumed.nextStepNo)
        next.progress(session.sessionId, ProgressInput(steps.drop(6)))
        val receipt = next.settle(session.sessionId)
        assertEquals(40L, receipt.xp)
        val again = launch()
        assertEquals(receipt, again.settle(session.sessionId))
        assertEquals(next.profile(), again.profile())
        assertNotEquals(session.sessionId, again.startPractice(input).sessionId)
    }

    @Test fun F04_fake_quick_answers_do_not_check_in_or_consume_the_daily_reward() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        suspend fun complete(elapsed: Long): Settlement {
            val session = api.startPractice(PracticeStart("dailyPk"))
            api.progress(session.sessionId, ProgressInput(steps(session, elapsed)))
            return api.settle(session.sessionId)
        }
        val quick = complete(100)
        assertFalse(quick.valid)
        assertFalse(quick.checkedIn)
        assertEquals(0, quick.advancedBalls)
        assertFalse(api.today().completedToday)
        val retry = complete(2000)
        assertTrue(retry.valid)
        assertTrue(retry.checkedIn)
        assertEquals(2, retry.advancedBalls)
        assertTrue(api.today().completedToday)
    }
}
