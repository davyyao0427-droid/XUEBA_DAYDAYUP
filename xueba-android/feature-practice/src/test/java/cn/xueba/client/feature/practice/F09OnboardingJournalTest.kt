package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.*
import java.io.File
import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F09OnboardingJournalTest {
    @get:Rule val temp = TemporaryFolder()

    private class Rows(private val dir: File) : PkStore {
        override fun all() = dir.listFiles().orEmpty().map { Json.decodeFromString<PkEntry>(it.readText()) }
        override fun put(entry: PkEntry) {
            File(dir, entry.id).writeText(Json.encodeToString(PkEntry.serializer(), entry))
        }
        override fun delete(id: String) { File(dir, id).delete() }
        override fun close() = Unit
    }

    @Test fun f09KillAfterEachQuestionAndLostSettlementStillRecoversOneTimeReceiptBeforeStepFive() = runBlocking {
        val rowDir = temp.newFolder("rounds")
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        api.onboard(1, OnboardingInput(grade = 4))
        api.onboard(2, OnboardingInput(bookId = api.textbooks().textbooks.first { it.open }.bookId))
        api.onboard(3, OnboardingInput(trainerId = "blue", skinId = "classic", nickname = "小禾"))
        api.onboard(4, OnboardingInput(cardNo = api.config().starterCards.first()))
        var settled = false
        var dropReceipt = true
        val service = object : ProfileApi by api {
            override suspend fun startPractice(input: PracticeStart): PracticeSession {
                if (settled) throw ApiFailure(400, "BAD_REQUEST", "once-only")
                return api.startPractice(input)
            }

            override suspend fun settle(id: String): Settlement {
                val result = api.settle(id)
                settled = true
                if (dropReceipt) {
                    dropReceipt = false
                    throw IOException("server settled, connection lost")
                }
                return result
            }
        }
        fun reopen() = PkJournal(service, Rows(rowDir))
        val session = reopen().open("onboarding").session
        assertEquals(3, session.questions.size)
        for (index in 0..2) {
            val journal = reopen()
            val resumed = journal.open("onboarding")
            val engine = PracticeEngine(resumed.session, resumed.steps)
            assertEquals(session.questions[index].questionId, engine.question?.questionId)
            val q = requireNotNull(engine.question)
            journal.append(session.sessionId, engine.submit(q.answer, 3500L))
            assertEquals(index == 2, journal.sync())
            journal.close()
        }

        // Process dies with an unknown settlement outcome. Use the saved session id to resolve it.
        val recovering = reopen()
        assertTrue(recovering.open("onboarding").finished)
        assertFalse(recovering.sync())
        val receipt = requireNotNull(recovering.entry(session.sessionId)?.result)
        assertEquals(30L, receipt.xp)
        recovering.acknowledge(session.sessionId)
        recovering.close()

        // No Android saved-instance state survives the next cold launch. The server rejects a second start.
        val beforeAck = reopen().open("onboarding")
        assertEquals(session.sessionId, beforeAck.id)
        assertEquals(receipt, beforeAck.result)
        assertEquals(4, service.profile().profile.onboardingStep)
        assertEquals(5, service.onboard(5, OnboardingInput()).profile.onboardingStep)
        reopen().clearConfirmedOnboarding()
        assertNull(reopen().entry(session.sessionId))
    }

    @Test fun f09FirstSettlementDisplaysRealExperienceWithoutAnEarlyBallGrant() {
        val result = Settlement(true, 1.0, 10500, 30, 0, "first", 1, 1, 0, 30,
            false, false, false, false, emptyList())
        val full = resultDisplay(result, full = true, isOnboarding = true)
        assertEquals(R.string.pk_onboarding_complete, full.title)
        assertTrue(full.showXp)
        assertFalse(full.showRewardPanel)
        val invalid = resultDisplay(result.copy(valid = false, xp = 0, xpAfter = 0), full = true, isOnboarding = true)
        assertEquals(R.string.pk_invalid, invalid.message)
        assertFalse(invalid.showXp)
        val control = resultDisplay(result.copy(spriteId = null, xp = 0), full = false, isOnboarding = true)
        assertFalse(control.showXp)
        assertFalse(control.showRewardPanel)
    }
}
