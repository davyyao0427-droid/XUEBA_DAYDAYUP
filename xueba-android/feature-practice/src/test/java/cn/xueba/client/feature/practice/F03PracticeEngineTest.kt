package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.FlipCard
import cn.xueba.client.core.network.Opponent
import cn.xueba.client.core.network.PracticeSession
import cn.xueba.client.core.network.Question
import cn.xueba.client.core.network.Step
import org.junit.Assert.*
import org.junit.Test

class F03PracticeEngineTest {
    private fun makeQuestion(index: Int, kind: Int): Question {
        val options = listOf("a", "b", "c")
        return Question(
            questionId = "session-$index", type = "PK-T$kind", itemId = "item-$index",
            cards = if (kind == 1) listOf(FlipCard("boat"), FlipCard("boat", "小船")) else emptyList(),
            left = if (kind in listOf(3, 5)) listOf("甲", "乙", "丙") else emptyList(),
            options = options,
            answer = when (kind) {
                1 -> emptyList()
                3, 5, 7 -> listOf("b", "c", "a")
                else -> listOf("b")
            }
        )
    }

    private fun session(size: Int) = PracticeSession(
        "round", "dailyPk", "book", "unit", completedSteps = 0, nextStepNo = 1,
        questions = List(size) { i -> makeQuestion(i + 1, i % 7 + 1) },
        opponent = Opponent("小林", 3, listOf(1, 3, 2))
    )

    @Test fun f03FixedRoundUsesSnapshotIdentityNumberVerdictAndTimeAtEveryStep() {
        val issued = session(20)
        val engine = PracticeEngine(issued)
        val mistakes = listOf(2, 10, 19)
        for ((index, q) in issued.questions.withIndex()) {
            val number = index + 1
            assertEquals(20, engine.totalBase)
            assertEquals(index, engine.completedBase)
            assertEquals(number.toLong(), engine.nextStepNo)
            assertEquals(q, engine.question)
            assertFalse(engine.isRepeat)
            val correct = if (q.type == "PK-T1") null else number !in mistakes
            val input = if (correct == false) listOf("incorrect") else q.answer
            val expected = Step(number.toLong(), q.questionId, q.type, q.itemId, correct, number * 99L, false)
            assertEquals(expected, engine.submit(input, number * 99L))
        }
        // A second mistake during a repeat does not add a fourth repeat.
        for ((index, number) in mistakes.withIndex()) {
            val q = issued.questions[number - 1]
            assertEquals(20, engine.completedBase)
            assertEquals(q, engine.question)
            assertTrue(engine.isRepeat)
            val input = if (index == 1) emptyList() else q.answer
            val expected = Step(21L + index, q.questionId, q.type, q.itemId, index != 1, 300L, true)
            assertEquals(expected, engine.submit(input, 300L))
        }
        assertNull(engine.question)
        assertEquals(23, engine.steps.size)
        assertEquals(24L, engine.nextStepNo)
        assertFalse(engine.isRepeat)
        assertThrows(IllegalStateException::class.java) { engine.submit(emptyList(), 0) }
    }

    @Test fun f03AllQuestionTypesUseWireAnswersInOrderAndFlipIsUngraded() {
        for (kind in 1..7) {
            val q = makeQuestion(1, kind)
            val issued = session(1).copy(questions = listOf(q))
            fun verdict(answer: List<String>) = PracticeEngine(issued).submit(answer, 200L).isCorrect
            if (kind == 1) {
                assertNull(verdict(emptyList()))
            } else {
                assertEquals(true, verdict(q.answer))
                assertEquals(false, verdict(emptyList()))
                assertEquals(false, verdict(listOf("a")))
                assertEquals(false, verdict(q.answer + "extra"))
                if (q.answer.size > 1) assertEquals(false, verdict(q.answer.reversed()))
            }
        }
    }

    @Test fun f03RestoringAfterEveryAttemptIncludingRepeatsMatchesUninterruptedRound() {
        val issued = session(7)
        val engine = PracticeEngine(issued)
        fun answer(e: PracticeEngine): Step {
            val q = requireNotNull(e.question)
            val wrong = e.nextStepNo in listOf(2L, 3L, 7L, 9L)
            val input = if (wrong) listOf("incorrect") else q.answer
            return e.submit(input, 100 * e.nextStepNo)
        }
        while (engine.question != null) answer(engine)
        val reference = engine.steps
        for (cut in 0..reference.size) {
            val prefix = reference.take(cut)
            val currentServer = issued.copy(completedSteps = prefix.count { !it.isRepeat }, nextStepNo = cut + 1L)
            for (server in listOf(issued, currentServer)) {
                val resumed = PracticeEngine(server, prefix)
                while (resumed.question != null) answer(resumed)
                assertEquals("cut $cut server ${server.nextStepNo}", reference, resumed.steps)
            }
        }
    }

    @Test fun f03ServerCursorCanDifferFromBasicPositionAndLocalRetriesKeepIdentity() {
        val server = session(7).copy(completedSteps = 4, nextStepNo = 7)
        val remoteOnly = PracticeEngine(server)
        assertEquals(server.questions[4], remoteOnly.question)
        val step = remoteOnly.submit(emptyList(), 997)
        assertEquals(7L, step.stepNo)
        val restored = PracticeEngine(server, listOf(step))
        assertEquals(listOf(step), restored.steps)
        assertEquals(server.questions[5], restored.question)
        assertEquals(8L, restored.nextStepNo)
        assertEquals(5, restored.completedBase)
    }

    @Test fun f03ServerConfirmedRepeatIsNotPresentedAgainAfterLocalCheckpoint() {
        val issued = session(7)
        val engine = PracticeEngine(issued)
        issued.questions.forEach { q -> engine.submit(if (q.type in listOf("PK-T2", "PK-T5")) emptyList() else q.answer, 10L) }
        val server = issued.copy(completedSteps = 7, nextStepNo = 9)
        val resumed = PracticeEngine(server, engine.steps)
        assertEquals(issued.questions[4], resumed.question)
        assertEquals(9L, resumed.submit(issued.questions[4].answer, 50).stepNo)
        assertNull(resumed.question)
        assertNull(PracticeEngine(server.copy(nextStepNo = 10), resumed.steps).question)
    }

    @Test fun f03ResumeCountsOnlyRepeatsAfterTheLastBasicAgainstTheServerTail() {
        val issued = session(7)
        val steps = buildList<Step> {
            for ((index, q) in issued.questions.withIndex()) {
                val correct = if (q.type == "PK-T1") null else index !in listOf(1, 4, 6)
                add(Step(size + 1L, q.questionId, q.type, q.itemId, correct, 100, false))
                // An existing server session can include a repeat between basic questions.
                if (index == 1) add(last().copy(stepNo = size + 1L, isCorrect = true, isRepeat = true))
            }
        }
        // Attempt 8 was the last basic. Attempt 9 reviewed question 5 on another device.
        val resumed = PracticeEngine(issued.copy(completedSteps = 7, nextStepNo = 10), steps)
        assertEquals(issued.questions[6], resumed.question)
        assertEquals(10L, resumed.submit(issued.questions[6].answer, 100).stepNo)
        assertNull(resumed.question)
    }

    @Test fun f03OpponentUsesCumulativeSecondsWithoutCappingAtPlayerPosition() {
        val issued = session(7)
        val engine = PracticeEngine(issued)
        val times = listOf(0L, 999L, 1000L, 3999L, 4000L, 5999L, 6000L, 90000L)
        assertEquals(listOf(0, 0, 1, 1, 2, 2, 3, 3), times.map(engine::opponentCompleted))
        assertEquals(0, engine.completedBase)
        assertEquals(0, PracticeEngine(issued.copy(opponent = null)).opponentCompleted(90000L))
    }

    @Test fun f03WrongSessionOrInvalidTimeFailsBeforeMutatingProgress() {
        val issued = session(1)
        val engine = PracticeEngine(issued)
        assertThrows(IllegalArgumentException::class.java) { engine.submit(emptyList(), -1) }
        assertEquals(1L, engine.nextStepNo)
        val step = engine.submit(emptyList(), 0)
        assertThrows(IllegalArgumentException::class.java) {
            PracticeEngine(issued, listOf(step.copy(questionId = "other-session")))
        }
        assertThrows(IllegalArgumentException::class.java) { PracticeEngine(issued, listOf(step, step)) }
    }
}
