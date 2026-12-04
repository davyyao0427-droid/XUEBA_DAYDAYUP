package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.PracticeSession
import cn.xueba.client.core.network.Question
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class F03PracticeVisitTest {
    @Test fun f03ScreenRecreationRetainsTheVisitAndTimesOnlyForegroundAnswers() {
        val firstQuestion = Question("q1", "PK-T4", "boat", options = listOf("boat", "bridge"), answer = listOf("boat"))
        val secondQuestion = firstQuestion.copy(questionId = "q2")
        val session = PracticeSession("round", "dailyPk", "book", "park", completedSteps = 0,
            nextStepNo = 1, questions = listOf(firstQuestion, secondQuestion))
        var now = 0L
        val model = PracticeViewModel { now }
        val round = model.open("visit", session, emptyList())

        now = 100
        round.resume()
        now = 250
        round.pause()
        now = 10_000
        assertSame(round, model.open("visit", session, emptyList()))
        round.resume()
        now = 10_200
        assertEquals(350L, requireNotNull(round.answer(firstQuestion.answer)).elapsedMs)
        assertNull(round.answer(firstQuestion.answer))

        // Feedback expires in the background. Time for the next question starts on return.
        now = 10_300
        round.pause()
        now = 12_000
        round.advance()
        now = 20_000
        round.resume()
        now = 20_400
        assertEquals(400L, requireNotNull(round.answer(secondQuestion.answer)).elapsedMs)

        model.close(round)
        val reopened = model.open("visit", session, emptyList())
        assertNotSame(round, reopened)
        assertEquals(firstQuestion, reopened.question)
        assertEquals(0, reopened.engine.completedBase)
    }
}
