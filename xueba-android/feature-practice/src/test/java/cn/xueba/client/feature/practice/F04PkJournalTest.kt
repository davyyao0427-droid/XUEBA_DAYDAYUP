package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.*
import java.io.File
import java.io.IOException
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F04PkJournalTest {
    @get:Rule val temp = TemporaryFolder()

    // Recreate the journal and deserialize its actual persisted schema on every read.
    private class FileRows(private val directory: File) : PkStore {
        override fun all() = directory.listFiles().orEmpty().map {
            Json.decodeFromString(PkEntry.serializer(), it.readText())
        }
        override fun put(entry: PkEntry) {
            File(directory, entry.id).writeText(Json.encodeToString(PkEntry.serializer(), entry))
        }
        override fun delete(id: String) { File(directory, id).delete() }
        override fun close() = Unit
    }

    private val rows get() = FileRows(temp.root)
    private val sample = ProfileApi.fake(FakeScenario.NEW_USER)

    private class Endpoint(private val base: ProfileApi) : ProfileApi by base {
        val issued = mutableMapOf<String, PracticeSession>()
        val progressBatches = mutableListOf<Pair<String, List<Step>>>()
        val settled = mutableListOf<String>()
        var offline = false
        var stale: String? = null
        var dropProgressResponse = false
        var dropSettlementResponse = false
        var serial = 0
        var starts = 0
        private val receipts = mutableMapOf<String, Settlement>()
        private val steps = mutableMapOf<String, MutableMap<Long, Step>>()
        private fun online() { if (offline) throw IOException("local test offline") }

        override suspend fun startPractice(input: PracticeStart): PracticeSession {
            online()
            starts++
            return issued.getOrPut(input.type) {
                val id = "session-${++serial}"
                PracticeSession(id, input.type, "book", "park", completedSteps = 0, nextStepNo = 1,
                    questions = List(20) { i -> Question("$id-q$i", if (i == 0) "PK-T1" else "PK-T4",
                        "word-$i", answer = listOf("a")) })
            }
        }

        override suspend fun progress(id: String, input: ProgressInput): ProgressCursor {
            online()
            progressBatches += id to input.steps
            if (id == stale) throw ApiFailure(400, "BAD_REQUEST", "test-request")
            val session = issued.values.single { it.sessionId == id }
            val received = steps.getOrPut(id) { mutableMapOf() }
            input.steps.forEach { step ->
                val old = received.putIfAbsent(step.stepNo, step)
                check(old == null || old == step)
            }
            val cursor = ProgressCursor(received.values.count { !it.isRepeat }, received.size + 1L)
            issued[session.type] = session.copy(completedSteps = cursor.completedSteps, nextStepNo = cursor.nextStepNo)
            if (dropProgressResponse) {
                dropProgressResponse = false
                throw IOException("lost acknowledgement")
            }
            return cursor
        }

        override suspend fun settle(id: String): Settlement {
            online()
            settled += id
            val result = receipts.getOrPut(id) {
                check(steps.getValue(id).values.count { !it.isRepeat } == 20)
                val daily = issued.values.single { it.sessionId == id }.type == "dailyPk"
                Settlement(true, .95, 40000, 100, 2, "sprite", 1, 2, 80, 80,
                    false, false, false, daily, if (daily) listOf(Milestone(3, 2, 0, 0)) else emptyList(), true)
            }
            if (dropSettlementResponse) {
                dropSettlementResponse = false
                throw IOException("lost receipt")
            }
            return result
        }
    }

    private fun answers(journal: PkJournal, session: PracticeSession, count: Int, wrongAt: Long = -1) {
        val local = journal.entry(session.sessionId)!!
        val engine = PracticeEngine(local.session, local.steps)
        repeat(count) {
            val q = engine.question!!
            journal.append(local.id, engine.submit(if (engine.nextStepNo == wrongAt) listOf("wrong") else q.answer,
                1900 + engine.nextStepNo))
        }
    }

    @Test fun f04RestartOnQuestionSevenRestoresOfflineAndResumesWithLargerServerCursor() = runBlocking {
        val api = Endpoint(sample)
        val first = PkJournal(api, rows)
        val initial = first.open("dailyPk")
        answers(first, initial.session, 6)
        api.offline = true
        val restarted = PkJournal(api, rows)
        val resumed = restarted.open("dailyPk")
        val local = PracticeEngine(resumed.session, resumed.steps)
        assertEquals(7L, local.nextStepNo)
        assertEquals(initial.session.questions[6], local.question)
        api.offline = false
        restarted.sync()
        val otherDevice = PracticeEngine(api.startPractice(PracticeStart("dailyPk")))
        api.progress(initial.id, ProgressInput(List(3) { otherDevice.submit(otherDevice.question!!.answer, 2500) }))
        val newer = restarted.open("dailyPk")
        val merged = PracticeEngine(newer.session, newer.steps)
        assertEquals(10L, merged.nextStepNo)
        assertEquals(initial.session.questions[9], merged.question)
    }

    @Test fun f04OfflineTwentyStepsAndRepeatPersistThenUploadInOrderAndSettleOnce() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val entry = journal.open("dailyPk")
        api.offline = true
        answers(journal, entry.session, 20, wrongAt = 2)
        assertFalse(journal.entry(entry.id)!!.finished)
        answers(journal, entry.session, 1)
        assertTrue(journal.entry(entry.id)!!.finished)
        assertTrue(journal.sync())
        assertTrue(journal.receipts().isEmpty())
        assertTrue(api.settled.isEmpty())

        journal.dismiss(entry.id)
        val afterExit = PkJournal(api, rows)
        api.offline = false
        coroutineScope { List(8) { launch { afterExit.sync() } }.joinAll() }
        val batch = api.progressBatches.single().second
        assertEquals((1L..21L).toList(), batch.map { it.stepNo })
        assertEquals(null, batch.first().isCorrect)
        assertEquals(batch[1].questionId, batch.last().questionId)
        assertTrue(batch.last().isRepeat)
        assertEquals(listOf(entry.id), api.settled)
        val delivery = afterExit.receipts().single()
        assertTrue(delivery.result!!.checkedIn)
        assertEquals(3, delivery.result.milestoneRewards.single().day)
        afterExit.acknowledge(entry.id)
        assertTrue(PkJournal(api, rows).receipts().isEmpty())
    }

    @Test fun f04ReopeningDismissedPendingRoundKeepsReceiptOnScreenAfterBackgroundDelivery() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val entry = journal.open("dailyPk")
        api.offline = true
        answers(journal, entry.session, 20)
        journal.dismiss(entry.id, waitingForResult = true)
        assertTrue(journal.open("dailyPk").finished)
        assertFalse(journal.entry(entry.id)!!.dismissed)
        api.offline = false
        journal.sync()
        journal.acknowledge(entry.id)
        assertNotNull(journal.entry(entry.id)!!.result)
        assertNull(journal.nextHomeResult())
        journal.dismiss(entry.id)
        assertNull(journal.entry(entry.id))
    }

    @Test fun f04RestoringResultScreenKeepsReceiptButNewDailyEntryRequestsTodaysSession() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val first = journal.open("dailyPk")
        answers(journal, first.session, 20)
        journal.sync()
        journal.acknowledge(first.id)
        api.issued.clear() // The server will issue a new session for today's plan.

        val reopened = PkJournal(api, rows)
        assertNotNull(reopened.open("dailyPk", restoredSessionId = first.id).result)
        assertEquals(1, api.starts)
        api.offline = true
        val offline = runCatching { reopened.open("dailyPk") }.exceptionOrNull()
        assertTrue(offline is IOException)
        api.offline = false
        val nextDay = reopened.open("dailyPk")
        assertEquals(2, api.starts)
        assertNotEquals(first.id, nextDay.id)
        assertEquals(0, nextDay.session.completedSteps)
        assertNull(reopened.entry(first.id))
    }

    @Test fun f04ReplayRewardAfterLeavingOfflineResultPersistsDespiteCheckInDeliveryAndShowsOnce() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val replay = journal.open("replayPk")
        api.offline = true
        answers(journal, replay.session, 20)
        journal.dismiss(replay.id, waitingForResult = true)
        assertTrue(journal.sync())
        assertNull(journal.nextHomeResult())

        api.offline = false
        journal.sync()
        journal.acknowledge(replay.id)
        val relaunched = PkJournal(api, rows)
        val pending = requireNotNull(relaunched.nextHomeResult())
        assertEquals(replay.id, pending.id)
        assertFalse(pending.result!!.checkedIn)
        assertTrue(pending.result.milestoneRewards.isEmpty())
        assertEquals(100L, pending.result.xp)
        assertEquals(2, pending.result.advancedBalls)
        relaunched.dismiss(pending.id)
        assertNull(PkJournal(api, rows).nextHomeResult())
        assertEquals(listOf(replay.id), api.settled)
    }

    @Test fun f04ReceiptArrivingDuringPendingReturnKeepsBothResultAndCheckInDeliveries() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val daily = journal.open("dailyPk")
        answers(journal, daily.session, 20)
        journal.sync() // UI was still showing the pending frame when the user tapped Return.
        journal.acknowledge(daily.id)
        journal.dismiss(daily.id, waitingForResult = true)
        assertTrue(journal.nextHomeResult()!!.result!!.checkedIn)
        journal.dismiss(daily.id)
        assertNull(journal.nextHomeResult())
        assertTrue(journal.receipts().isEmpty())
    }

    @Test fun f04TimeoutRetriesSameStepPayloadAndSameSettlementId() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val entry = journal.open("dailyPk")
        answers(journal, entry.session, 20)
        api.dropProgressResponse = true
        assertTrue(journal.sync())
        assertNull(journal.entry(entry.id)!!.result)
        api.dropSettlementResponse = true
        assertTrue(journal.sync())
        assertEquals(api.progressBatches[0], api.progressBatches[1])
        assertNull(journal.entry(entry.id)!!.result)
        assertFalse(journal.sync())
        assertEquals(listOf(entry.id, entry.id), api.settled)
        assertEquals(2, api.progressBatches.size)
        assertNotNull(journal.entry(entry.id)!!.result)
    }

    @Test fun f04ExpiredRoundDoesNotBlockAnotherRoundOrRetryForever() = runBlocking {
        val api = Endpoint(sample)
        val journal = PkJournal(api, rows)
        val daily = journal.open("dailyPk")
        answers(journal, daily.session, 6)
        val replay = journal.open("replayPk")
        answers(journal, replay.session, 20)
        api.stale = daily.id
        assertFalse(journal.sync())
        assertEquals("test-request", journal.entry(daily.id)!!.failure!!.requestId)
        assertNotNull(journal.entry(replay.id)!!.result)
        assertFalse(journal.sync())
        assertEquals(1, api.progressBatches.count { it.first == daily.id })
        api.issued.remove("dailyPk")
        val fresh = journal.open("dailyPk")
        assertTrue(fresh.steps.isEmpty())
        assertNotEquals(daily.id, fresh.id)
        assertNull(journal.entry(daily.id))
    }

    @Test fun f04SettlementVariantsUseReceiptOutcomeAndControlHidesSpriteExperience() {
        val r = Settlement(true, 1.0, 1234, 100, 2, "sprite", 2, 3, 50, 40,
            false, false, false, true, emptyList(), false)
        assertEquals(R.string.pk_complete, resultDisplay(r, true).title)
        assertEquals(R.string.pk_win, resultDisplay(r.copy(won = true), true).title)
        assertEquals(R.string.pk_invalid, resultDisplay(r.copy(valid = false), true).message)
        assertEquals(R.string.pk_cap, resultDisplay(r.copy(dailyCapReached = true), true).message)
        assertEquals(R.string.pk_change, resultDisplay(r.copy(maxLevel = true), true).changeSprite)
        assertEquals(R.string.pk_album, resultDisplay(r.copy(spriteUnavailable = true), true).changeSprite)
        assertFalse(resultDisplay(r.copy(maxLevel = true), false).showXp)
        assertNull(resultDisplay(r.copy(spriteUnavailable = true), false).changeSprite)
    }

    @Test fun F10_offlineAttemptsExitResumeAndSettlementReportOnceWithoutQuestionOrSessionIds() = runBlocking {
        val previous = Analytics.reporter
        val events = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(events::add)
        try {
            val api = Endpoint(sample)
            val journal = PkJournal(api, rows)
            val round = journal.open("dailyPk")
            api.offline = true
            answers(journal, round.session, 6, wrongAt = 2)
            var exited = false
            journal.confirmExit(round.id) { exited = true }
            assertTrue(exited)
            val resumed = journal.open("dailyPk")
            answers(journal, resumed.session, 15)
            assertTrue(journal.sync())
            assertFalse(events.any { it.startsWith("pk_complete") })
            api.offline = false
            api.dropSettlementResponse = true
            assertTrue(journal.sync())
            assertFalse(journal.sync())
            assertFalse(journal.sync())
            assertEquals(1, events.count { it == "pk_start type=dailyPk" })
            assertEquals(1, events.count { it == "pk_exit type=dailyPk" })
            assertEquals(21, events.count { it.startsWith("pk_step ") })
            assertTrue("pk_step type=dailyPk step=2 result=incorrect elapsedMs=1902 repeat=false" in events)
            assertEquals(1, events.count { it == "pk_complete type=dailyPk valid=true" })
            assertTrue(events.none { round.id in it || "word-" in it || "wrong" in it })
        } finally { Analytics.reporter = previous }
    }
}
