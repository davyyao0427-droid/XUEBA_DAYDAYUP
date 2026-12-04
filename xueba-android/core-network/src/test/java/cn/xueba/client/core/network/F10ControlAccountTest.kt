package cn.xueba.client.core.network

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F10ControlAccountTest {
    @Test fun f10OnlyFourOnboardingWritesThenStudyAndCheckInWithoutSpriteRewards() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER, "control")
        val first = api.profile().profile
        assertFalse(first.companionsEnabled)
        assertEquals(0, first.onboardingStep)
        assertEquals(1, api.onboard(1, OnboardingInput(role = "student", grade = 4)).profile.onboardingStep)
        val book = api.textbooks().textbooks.first { it.open }.bookId
        assertEquals(2, api.onboard(2, OnboardingInput(bookId = book)).profile.onboardingStep)
        val identity = OnboardingInput(trainerId = "blue", skinId = "classic", nickname = "小禾")
        assertEquals(4, api.onboard(3, identity).profile.onboardingStep)
        assertTrue(finish(api, PracticeStart("onboarding")).valid)
        assertEquals(6, api.onboard(5, OnboardingInput()).profile.onboardingStep)
        val plan = api.today()
        assertEquals(RewardPreview(0, 0), plan.rewardPreview)
        assertFalse(plan.completedToday)
        assertTrue(finish(api, PracticeStart("dailyPk")).checkedIn)
        assertTrue(api.today().completedToday)
        assertTrue(api.streak().milestones.isEmpty())
        assertTrue(api.streak().week.any { it.checkedIn })
        val unit = plan.unit!!.unitId
        assertTrue(finish(api, PracticeStart("vocab", unit, api.vocabulary(unit).completedLevels + 1)).valid)
        assertTrue(api.report().today.questionCount > 0)
        assertTrue(api.report().today.topCompanions.isEmpty())
        assertNull(api.profile().profile.activeSprite)
    }

    private suspend fun finish(api: ProfileApi, request: PracticeStart): Settlement {
        val session = api.startPractice(request)
        val steps = session.questions.mapIndexed { index, q ->
            Step(index + 1L, q.questionId, q.type, q.itemId, true.takeUnless { q.type == "PK-T1" }, 3000, false)
        }
        api.progress(session.sessionId, ProgressInput(steps))
        return api.settle(session.sessionId).also {
            assertEquals(0, it.advancedBalls)
            assertEquals(0L, it.xp)
            assertNull(it.spriteId)
            assertTrue(it.milestoneRewards.isEmpty())
        }
    }

    @Test fun f10ControlRefusesAllGameEndpointsAndFiltersSeededReportForReturningUsers() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING, "control")
        val gameCalls = listOf<suspend () -> Any>(
            { api.onboard(4, OnboardingInput(cardNo = 129)) }, { api.onboard(6, OnboardingInput()) },
            { api.sprites() }, { api.selectSprite(SpriteSelection("missing")) }, { api.dex() },
            { api.exchange(ExchangeOrder.confirmed(listOf("missing"), 129)) }, { api.balls() },
            { api.permission() }, { api.startRun() }, { api.capture("missing", CaptureInput(0, "normal")) },
            { api.finish("missing", FinishInput(false)) }
        )
        for (call in gameCalls) {
            val failure = runCatching { call() }.exceptionOrNull() as? ApiFailure
            assertEquals(403, failure?.status)
            assertEquals("FEATURE_NOT_AVAILABLE", failure?.code)
        }
        val report = api.report()
        for (period in listOf(report.today, report.last7Days)) {
            assertTrue(period.questionCount > 0)
            assertTrue(period.newSprites.isEmpty())
            assertTrue(period.topCompanions.isEmpty())
            assertEquals(0L, period.funMs)
        }
    }
}
