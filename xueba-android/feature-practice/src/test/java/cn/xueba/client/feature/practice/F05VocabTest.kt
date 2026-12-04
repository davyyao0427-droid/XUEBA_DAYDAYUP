package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class F05VocabTest {
    private class Rows : PkStore {
        private val entries = mutableMapOf<String, PkEntry>()
        override fun all() = entries.values.toList()
        override fun put(entry: PkEntry) { entries[entry.id] = entry }
        override fun delete(id: String) { entries.remove(id) }
        override fun close() = Unit
    }

    @Test fun f05PathUnlocksOnlyNextUntilUnitCompletedThenAllowsEveryReplay() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val unit = api.vocabulary("park")
        val partial = unit.copy(completedLevels = 2)
        assertEquals(listOf(LevelState.Cleared, LevelState.Cleared, LevelState.Current, LevelState.Locked, LevelState.Locked),
            (1..5).map(partial::levelState))
        assertEquals(listOf(3), (1..5).filter { partial.levelState(it).playable })
        val complete = partial.copy(completedLevels = 5, unitCompleted = true)
        assertEquals(List(5) { LevelState.Replay }, (1..5).map(complete::levelState))
        assertFalse(complete.levelState(6).playable)
    }

    @Test fun f05BothLevelsRunThroughJournalAndSecondSettlementHidesRewardAndExperience() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val journal = PkJournal(api, Rows())
        suspend fun complete(no: Int): Settlement {
            val round = journal.open(PracticeStart("vocab", "park", no))
            val engine = PracticeEngine(round.session)
            while (engine.question != null) journal.append(round.id, engine.submit(engine.question!!.answer, 2400))
            assertFalse(journal.sync())
            return checkNotNull(journal.entry(round.id)?.result)
        }
        val first = complete(1)
        assertTrue(resultDisplay(first, full = true, isVocab = true).showRewardPanel)
        assertTrue(resultDisplay(first, full = true, isVocab = true).showXp)
        val second = complete(2)
        assertTrue(second.valid)
        assertEquals(2, api.vocabulary("park").completedLevels)
        assertEquals(0, second.advancedBalls)
        assertEquals(0L, second.xp)
        val display = resultDisplay(second, full = true, isVocab = true)
        assertFalse(display.showRewardPanel)
        assertFalse(display.showXp)
        assertFalse(resultDisplay(first, full = false, isVocab = true).showRewardPanel)
    }

    @Test fun f05OfflineResumeUsesExactBookUnitAndLevelAndKeepsNextQuestion() = runBlocking {
        val base = ProfileApi.fake(FakeScenario.RETURNING)
        var offline = false
        val api = object : ProfileApi by base {
            override suspend fun startPractice(input: PracticeStart): PracticeSession {
                if (offline) throw IOException()
                return base.startPractice(input)
            }
        }
        val rows = Rows()
        val journal = PkJournal(api, rows)
        val request = PracticeStart("vocab", "park", 1)
        val round = journal.open(request)
        val engine = PracticeEngine(round.session)
        journal.append(round.id, engine.submit(engine.question!!.answer, 2000))
        offline = true
        val relaunched = PkJournal(api, rows)
        val resumed = relaunched.open(request, bookId = round.session.bookId)
        assertEquals(round.id, resumed.id)
        assertEquals(round.session.questions[1], PracticeEngine(resumed.session, resumed.steps).question)
        for (other in listOf(request.copy(unitId = "kitchen"), request.copy(levelNo = 2))) {
            assertTrue(runCatching { relaunched.open(other) }.exceptionOrNull() is IOException)
        }
        assertTrue(runCatching { relaunched.open(request, bookId = "another") }.exceptionOrNull() is IOException)
        offline = false
        assertFalse(relaunched.sync())
        assertEquals(2L, relaunched.open(request).session.nextStepNo)
    }

    @Test fun f05FirstGuideContainsEachIssuedWordWithMediaAndPreservesEveryQuestionNumber() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val journal = PkJournal(api, Rows())
        val round = journal.open(PracticeStart("vocab", "park", 1))
        val words = journal.vocabGuideWords(round, true)
        assertEquals(api.vocabulary("park").words.map { it.wordId }.toSet(), words.map { it.wordId }.toSet())
        assertEquals(words.size, words.distinctBy { it.wordId }.size)
        assertTrue(words.all { it.english.isNotBlank() && it.imagePath.endsWith(".png") && it.audioPath.endsWith(".mp3") })
        assertTrue(journal.vocabGuideWords(round, false).isEmpty())
        val engine = PracticeEngine(round.session)
        val firstStep = engine.submit(engine.question!!.answer, 2000)
        assertEquals(1L, firstStep.stepNo)
        assertTrue(journal.vocabGuideWords(round.copy(steps = listOf(firstStep)), true).isEmpty())
        assertTrue(journal.vocabGuideWords(round.copy(session = round.session.copy(completedSteps = 1, nextStepNo = 2)), true).isEmpty())
    }

    @Test fun f05MatchingSecondaryWordsUseTheFullP22CatalogAndSurviveOfflineProcessRestart() = runBlocking {
        val base = ProfileApi.fake(FakeScenario.RETURNING)
        val unit = base.vocabulary("park").let { it.copy(words = it.words.take(3), wordCount = 3) }
        val words = unit.words
        val request = PracticeStart("vocab", unit.unitId, 1)
        val issued = base.startPractice(request).let { s ->
            val pair = Question("match", "PK-T5", words[0].wordId, word = words[0],
                left = words.map { it.english }, answer = words.map { it.chinese })
            s.copy(questions = listOf(pair))
        }
        var offline = false
        var catalogReads = 0
        val api = object : ProfileApi by base {
            override suspend fun startPractice(input: PracticeStart): PracticeSession {
                if (offline) throw IOException()
                return issued
            }
            override suspend fun vocabulary(unitId: String): Vocabulary {
                catalogReads++
                if (offline) throw IOException()
                return unit
            }
        }
        val rows = Rows()
        val journal = PkJournal(api, rows)
        val model = PkViewModel()
        model.open(journal, request, null, issued.bookId, firstVisit = true, unit = unit, onPlanBlocked = null)
        assertEquals(words, model.guideWords)
        assertEquals(0, catalogReads)
        val persisted = Json.encodeToString(PkEntry.serializer(), journal.entry(issued.sessionId)!!)
        rows.put(Json.decodeFromString(PkEntry.serializer(), persisted))
        offline = true
        val resumed = PkViewModel()
        resumed.open(PkJournal(api, rows), request, issued.sessionId, issued.bookId, firstVisit = true, onPlanBlocked = null)
        assertEquals(words, resumed.guideWords)
        assertEquals(0, catalogReads)
        assertEquals(1L, resumed.opened!!.session.nextStepNo)

        // Legacy JSON lacked vocabWords. Recover media online before continuing a partial guide.
        val legacy = Json.decodeFromString(PkEntry.serializer(), """{"session":${Json.encodeToString(PracticeSession.serializer(), issued)}}""")
        rows.put(legacy)
        assertTrue(runCatching { journal.vocabGuideWords(legacy, true) }.exceptionOrNull() is IOException)
        offline = false
        assertEquals(words, journal.vocabGuideWords(legacy, true))
        assertEquals(words, journal.entry(issued.sessionId)!!.vocabWords)
        assertEquals(2, catalogReads)
        offline = true
        val withStep = legacy.copy(steps = listOf(PracticeEngine(issued).submit(issued.questions.single().answer, 2000)))
        assertTrue(journal.vocabGuideWords(withStep, true).isEmpty())
        assertEquals(2, catalogReads)
    }

    @Test fun f05ServerPlanNotDoneReturnsToHubWithoutOpeningQuestionsOrGuide() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val rows = Rows()
        var blocked = false
        val model = PkViewModel()
        model.open(PkJournal(api, rows), PracticeStart("vocab", "park", 1), null, null) { blocked = true }
        assertTrue(blocked)
        assertNull(model.opened)
        assertTrue(rows.all().isEmpty())
        assertEquals(cn.xueba.client.core.network.R.string.network_plan_not_done, model.error)
    }

    @Test fun f05HubOfflineResumeRequiresAnUnsettledVocabRoundInTheSelectedUnitAndBook() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val plan = api.today()
        val rows = Rows()
        val journal = PkJournal(api, rows)
        journal.open("replayPk")
        assertFalse(journal.hasUnfinishedVocabulary(plan))
        val entry = journal.open(PracticeStart("vocab", plan.unit!!.unitId, 1))
        assertTrue(journal.hasUnfinishedVocabulary(plan))
        assertFalse(journal.hasUnfinishedVocabulary(plan.copy(textbook = plan.textbook.copy(bookId = "another-book"))))
        assertFalse(journal.hasUnfinishedVocabulary(plan.copy(unit = null)))
        assertFalse(journal.hasUnfinishedVocabulary(plan.copy(unit = plan.unit!!.copy(unitId = "kitchen"))))
        rows.put(entry.copy(failure = PkFailure(409, "PLAN_NOT_DONE", "test")))
        assertFalse(journal.hasUnfinishedVocabulary(plan))
        rows.put(entry)
        val engine = PracticeEngine(entry.session)
        while (engine.question != null) journal.append(entry.id, engine.submit(engine.question!!.answer, 2200))
        assertTrue(journal.hasUnfinishedVocabulary(plan))
        journal.sync()
        assertFalse(journal.hasUnfinishedVocabulary(plan))
    }

    @Test fun f05HubDailySessionBelongsToTheMatchingBookUnitAndPlanDay() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.NEW_USER)
        val rows = Rows()
        val journal = PkJournal(api, rows)
        val plan = api.today()
        assertFalse(journal.hasDailySession(plan))
        val entry = journal.open("dailyPk")
        assertTrue(journal.hasDailySession(plan))
        assertFalse(journal.hasDailySession(plan.copy(completedToday = true)))
        assertFalse(journal.hasDailySession(plan.copy(textbook = plan.textbook.copy(bookId = "other"))))
        assertFalse(journal.hasDailySession(plan.copy(unit = plan.unit!!.copy(unitId = "kitchen"))))
        assertFalse(journal.hasDailySession(plan.copy(dayNo = 2)))
        rows.put(entry.copy(finished = true))
        assertFalse(journal.hasDailySession(plan))
    }

    @Test fun F10_vocabularyLevelEmitsItsOwnStartAndConfirmedCompletion() = runBlocking {
        val previous = Analytics.reporter
        val events = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(events::add)
        try {
            val journal = PkJournal(ProfileApi.fake(FakeScenario.RETURNING), Rows())
            val round = journal.open(PracticeStart("vocab", "park", 1))
            val engine = PracticeEngine(round.session)
            while (engine.question != null) journal.append(round.id, engine.submit(engine.question!!.answer, 2400))
            journal.sync()
            assertTrue(journal.entry(round.id)!!.result!!.valid)
            assertEquals(listOf("vocab_start", "vocab_complete valid=true"), events)
        } finally { Analytics.reporter = previous }
    }
}
