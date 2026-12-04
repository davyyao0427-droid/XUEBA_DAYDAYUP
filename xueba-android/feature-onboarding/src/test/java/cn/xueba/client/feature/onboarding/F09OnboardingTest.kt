package cn.xueba.client.feature.onboarding

import cn.xueba.client.core.network.*
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F09OnboardingTest {
    @get:Rule val temp = TemporaryFolder()

    private suspend fun settleQuiz(api: ProfileApi) {
        val issued = api.startPractice(PracticeStart("onboarding"))
        val answers = issued.questions.mapIndexed { i, q ->
            Step(i + 1L, q.questionId, q.type, q.itemId, true, 3500, false)
        }
        api.progress(issued.sessionId, ProgressInput(answers))
        api.settle(issued.sessionId)
    }

    @Test fun f09RelaunchAtEveryFullAndControlStepKeepsOneStarterAndTheCorrectBallBalance() = runBlocking {
        for (group in listOf("full", "control")) {
            val state = File(temp.root, "$group.json")
            fun connect() = ProfileApi.fake(FakeScenario.NEW_USER, group, state)
            val expected = if (group == "full") listOf(1, 2, 3, 4, 5, 6) else listOf(1, 2, 3, 5)
            val actual = mutableListOf<Int>()
            for (step in expected) {
                val api = connect()
                val model = OnboardingModel(api, api.profile().profile)
                actual += model.page.step
                val input = when (step) {
                    1 -> OnboardingInput(role = "parent", grade = 2)
                    2 -> OnboardingInput(bookId = api.textbooks().textbooks.first { it.open }.bookId)
                    3 -> OnboardingInput(trainerId = "purple", skinId = "knight", nickname = "小河")
                    4 -> OnboardingInput(cardNo = api.config().starterCards[1])
                    5 -> { settleQuiz(api); OnboardingInput() }
                    else -> OnboardingInput()
                }
                model.submit(step, input)
                assertNull(model.failure)
                assertEquals(connect().profile().profile, model.profile)
            }
            val api = connect()
            val profile = api.profile().profile
            assertEquals(expected, actual)
            assertEquals(OnboardingPage.FINISHED, OnboardingModel(api, profile).page)
            assertEquals("parent", profile.role)
            if (group == "full") {
                assertEquals(130, profile.activeSprite?.cardNo)
                assertEquals(1, api.sprites().sprites.count { it.active })
                assertEquals(2, api.balls().advanced)
            } else assertNull(profile.activeSprite)
        }
    }

    @Test fun f09LostAndOldMutationReceiptsAlwaysUseTheLatestReadProfile() = runBlocking {
        val server = ProfileApi.fake(FakeScenario.NEW_USER)
        val initial = server.profile().profile
        val old = server.onboard(1, OnboardingInput(grade = 2))
        val book = server.textbooks().textbooks.first { it.open }.bookId
        server.onboard(2, OnboardingInput(bookId = book))
        for (lost in listOf(false, true)) {
            val transport = object : ProfileApi by server {
                override suspend fun onboard(step: Int, input: OnboardingInput): ProfileResult =
                    if (lost) throw IOException("reply lost") else old
            }
            val model = OnboardingModel(transport, initial)
            model.submit(1, OnboardingInput(grade = 2))
            assertNull(model.failure)
            assertEquals(OnboardingPage.TRAINER, model.page)
            assertEquals(book, model.profile.bookId)
        }
    }

    @Test fun f09UserCannotSkipSettlementAndALostUncommittedMutationRemainsRetryable() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val initial = api.profile().profile
        var offline = true
        val transport = object : ProfileApi by api {
            override suspend fun onboard(step: Int, input: OnboardingInput): ProfileResult {
                if (offline) throw IOException("not received")
                return api.onboard(step, input)
            }
        }
        val model = OnboardingModel(transport, initial)
        model.submit(1, OnboardingInput(role = "parent", grade = 4))
        assertNotNull(model.failure)
        assertEquals(OnboardingPage.IDENTITY, model.page)
        offline = false
        model.retry()
        assertEquals(OnboardingPage.BOOK, model.page)
        model.submit(2, OnboardingInput(bookId = api.textbooks().textbooks.first { it.open }.bookId))
        model.submit(3, OnboardingInput(trainerId = "blue", skinId = "classic", nickname = "小石头"))
        model.submit(4, OnboardingInput(cardNo = api.config().starterCards.first()))
        model.submit(5, OnboardingInput())
        assertNotNull(model.failure)
        assertEquals(4, model.profile.onboardingStep)
        assertEquals(0, api.balls().advanced)
        settleQuiz(api)
        model.retry()
        assertNull(model.failure)
        assertEquals(OnboardingPage.BALLS, model.page)
    }

    @Test fun f09DoubleTapDuringPostOnlySubmitsOnce() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val entered = CompletableDeferred<Unit>()
        val allow = CompletableDeferred<Unit>()
        var requests = 0
        val service = object : ProfileApi by api {
            override suspend fun onboard(step: Int, input: OnboardingInput): ProfileResult {
                requests++
                entered.complete(Unit)
                allow.await()
                return api.onboard(step, input)
            }
        }
        val model = OnboardingModel(service, api.profile().profile)
        val first = launch { model.submit(1, OnboardingInput(grade = 4)) }
        entered.await()
        model.submit(1, OnboardingInput(grade = 5))
        allow.complete(Unit)
        first.join()
        assertEquals(1, requests)
        assertEquals(4, model.profile.grade)
    }

    @Test fun f09ChangingSavedIdentityFromBooksPreservesProgressAndShowsOpenBookForADifferentGrade() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val model = OnboardingModel(api, api.profile().profile)
        model.saveIdentity("student", 4)
        model.backToIdentity()
        model.saveIdentity("parent", 2)
        assertFalse(model.editingIdentity)
        assertEquals(OnboardingPage.BOOK, model.page)
        assertEquals("parent", api.profile().profile.role)
        assertEquals(2, api.profile().profile.grade)
        model.loadBooks()
        val catalog = requireNotNull(model.textbooks)
        assertEquals("example-walk-and-lunch", preferredBook(catalog, "上学期", null)?.bookId)
        assertNull(preferredBook(catalog, "下学期", null))
        val selected = catalog.first().copy(bookId = "chosen", current = false)
        assertEquals("chosen", preferredBook(catalog + selected, "上学期", selected.bookId)?.bookId)
        assertNull(preferredBook(listOf(selected.copy(open = false)), "上学期", "chosen"))
    }

    @Test fun f09UsesConfiguredStarterOrderAndRecoversRemoteSettlementWithoutALocalJournal() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val model = OnboardingModel(api, api.profile().profile)
        model.saveIdentity("student", 4)
        model.submit(2, OnboardingInput(bookId = api.textbooks().textbooks.first { it.open }.bookId))
        model.submit(3, OnboardingInput(trainerId = "blue", skinId = "knight", nickname = "小禾"))
        model.backToTrainer()
        model.saveTrainer(OnboardingInput(trainerId = "green", skinId = "classic", nickname = "小春"))
        assertEquals(OnboardingPage.STARTER, model.page)
        assertEquals("green", api.profile().profile.trainerId)
        assertEquals("小春", api.profile().profile.nickname)
        model.loadStarters(api.config().copy(starterCards = listOf(132, 129, 130)))
        assertEquals(listOf("铁甲熊", "金角甲", "齿轮蛙"), model.starters?.map { it.name })
        model.submit(4, OnboardingInput(cardNo = 129))
        assertEquals("金角甲", model.celebrating?.name)
        val reopened = OnboardingModel(api, api.profile().profile)
        assertNull(reopened.celebrating)
        reopened.recoverRefusedQuiz()
        assertEquals(OnboardingPage.PRACTICE, reopened.page)
        assertNull(reopened.failure)
        settleQuiz(api)
        reopened.recoverRefusedQuiz()
        assertEquals(OnboardingPage.BALLS, reopened.page)
    }
}
