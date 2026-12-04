package cn.xueba.client.core.network

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F02FakeTest {
    @Test fun F03_flip_progress_accepts_only_an_ungraded_basic_attempt() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val start = PracticeStart("dailyPk")
        val session = api.startPractice(start)
        val q = session.questions.first()
        assertEquals("PK-T1", q.type)
        val flip = Step(1, q.questionId, q.type, q.itemId, null, 500, false)
        for (invalid in listOf(flip.copy(isCorrect = false), flip.copy(isRepeat = true), flip.copy(elapsedMs = -1))) {
            val failure = runCatching { api.progress(session.sessionId, ProgressInput(listOf(invalid))) }.exceptionOrNull()
            assertEquals("BAD_REQUEST", (failure as ApiFailure).code)
            assertEquals(1L, api.startPractice(start).nextStepNo)
        }
        val receipt = api.progress(session.sessionId, ProgressInput(listOf(flip)))
        assertEquals(1, receipt.completedSteps)
        assertEquals(2L, receipt.nextStepNo)
        assertEquals(receipt, api.progress(session.sessionId, ProgressInput(listOf(flip))))
    }

    @Test fun F02_all_fake_operations_return_typed_results_and_writes_are_observable() = runBlocking {
        var now = 0L
        val api = FakeProfileApi(FakeScenario.RETURNING, "full", null, { now })
        assertFalse(api.profile().newUser)
        assertEquals("小安", api.updateProfile(ProfileUpdate(nickname = "小安")).profile.nickname)
        assertEquals("小安", api.profile().profile.nickname)
        assertEquals(6, api.onboard(1, OnboardingInput(grade=4)).profile.onboardingStep)
        assertEquals(60, api.config().heartbeatSeconds)
        assertTrue(api.textbooks().textbooks.first().open)
        assertEquals(5, api.today().unit!!.days.size)
        val session = api.startPractice(PracticeStart("dailyPk"))
        val steps = session.questions.mapIndexed { i,q -> Step(i+1L,q.questionId,q.type,q.itemId, if(q.type=="PK-T1") null else true,3000,false) }
        val cursor = api.progress(session.sessionId,ProgressInput(steps))
        assertEquals(21L, cursor.nextStepNo)
        assertEquals(cursor,api.progress(session.sessionId,ProgressInput(steps)))
        val receipt = api.settle(session.sessionId)
        assertTrue(receipt.valid)
        assertEquals(receipt, api.settle(session.sessionId))
        val next = api.startPractice(PracticeStart("dailyPk"))
        assertNotEquals(session.sessionId, next.sessionId)
        assertNotEquals(session.questions.first().questionId, next.questions.first().questionId)
        assertEquals(30, api.startPractice(PracticeStart("vocab","park",1)).questions.size)
        assertNotEquals(api.startPractice(PracticeStart("vocab","park",1)).sessionId,
            api.startPractice(PracticeStart("vocab","kitchen",1)).sessionId)
        assertEquals(10, api.vocabulary("park").words.size)
        assertEquals(7,api.streak().week.size)
        val sprites = api.sprites().sprites
        assertEquals(sprites.first().spriteId,api.selectSprite(SpriteSelection(sprites.first().spriteId)).spriteId)
        assertEquals(96,api.dex().total)
        val order = ExchangeOrder.confirmed(sprites.filter { !it.active && it.cardNo == 129 }.map { it.spriteId },130)
        val award = api.exchange(order)
        assertEquals(130,award.cardNo)
        assertEquals(award,api.exchange(order))
        assertEquals(2,api.balls().advanced)
        assertTrue(api.permission().allowed)
        val run = api.startRun()
        now += 30_000
        val caught = api.capture(run.runId,CaptureInput(0,"normal"))
        assertEquals(caught,api.capture(run.runId,CaptureInput(0,"normal")))
        assertEquals(caught.spriteId,api.finish(run.runId,FinishInput(null)).sprites.single().spriteId)
        val control = api.parentControl().copy(appDailyMinutes=30)
        assertEquals(control,api.updateParentControl(control))
        assertEquals(control,api.parentControl())
        assertFalse(api.heartbeat().needsRest)
        assertFalse(api.extend(ExtendInput(15)).needsRest)
        assertTrue(api.report().today.questionCount > 0)
        api.feedback(FeedbackInput("示例"))
    }

    @Test fun F02_new_returning_and_parent_limited_scenarios_have_distinct_behaviour() = runBlocking {
        val fresh = ProfileApi.fake(FakeScenario.NEW_USER)
        assertTrue(fresh.profile().newUser)
        assertTrue(fresh.sprites().sprites.isEmpty())
        assertFalse(fresh.today().completedToday)
        assertEquals("PLAN_NOT_DONE",(runCatching { fresh.startPractice(PracticeStart("vocab","park",1)) }.exceptionOrNull() as ApiFailure).code)
        assertEquals(3,fresh.startPractice(PracticeStart("onboarding")).questions.size)
        val old = ProfileApi.fake(FakeScenario.RETURNING)
        assertEquals(20,old.startPractice(PracticeStart("replayPk")).questions.size)
        assertEquals(30,old.startPractice(PracticeStart("vocab","park",1)).questions.size)
        val limited = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
        assertTrue(limited.heartbeat().needsRest)
        assertFalse(limited.permission().allowed)
        assertEquals("OUT_OF_WINDOW",(runCatching { limited.startRun() }.exceptionOrNull() as ApiFailure).code)
        assertFalse(limited.extend(ExtendInput(15)).needsRest)
    }
}
