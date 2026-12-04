package cn.xueba.client.core.network

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F05VocabularyApiTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun F05_finish_in_order_reward_only_first_valid_new_level_and_resume_after_restart() = runBlocking {
        val file = File(folder.root, "profile.json")
        fun launch() = ProfileApi.fake(FakeScenario.RETURNING, studyFile = file)
        var api = launch()
        suspend fun finish(level: Int, elapsed: Long): Settlement {
            val session = api.startPractice(PracticeStart("vocab", "park", level))
            val steps = session.questions.mapIndexed { i, q -> Step(i + 1L, q.questionId, q.type, q.itemId, true, elapsed, false) }
            api.progress(session.sessionId, ProgressInput(steps))
            val result = api.settle(session.sessionId)
            assertEquals(result, api.settle(session.sessionId))
            return result
        }
        val outOfOrder = runCatching { api.startPractice(PracticeStart("vocab", "park", 2)) }.exceptionOrNull()
        assertEquals("BAD_REQUEST", (outOfOrder as ApiFailure).code)
        assertFalse(finish(1, 200).valid)
        assertEquals(0, api.vocabulary("park").completedLevels)
        val first = finish(1, 2400)
        assertTrue(first.xp > 0 && first.advancedBalls > 0)
        api = launch()
        for (level in 2..5) {
            assertEquals(level - 1, api.vocabulary("park").completedLevels)
            val again = finish(level, 2400)
            assertTrue(again.valid)
            assertEquals(0L, again.xp)
            assertEquals(0, again.advancedBalls)
        }
        assertTrue(launch().vocabulary("park").unitCompleted)
        assertEquals(0, api.vocabulary("kitchen").completedLevels)
        assertEquals(0L, finish(2, 2400).xp)
    }

    @Test fun F05_selected_unit_supplies_all_question_words_images_and_answers() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val session = api.startPractice(PracticeStart("vocab", "kitchen", 1))
        val words = api.vocabulary("kitchen").words
        assertEquals(setOf("PK-T2", "PK-T4", "PK-T5"), session.questions.map { it.type }.toSet())
        assertEquals(30, session.questions.size)
        val choices = words.flatMap { listOf(it.imagePath, it.english, it.chinese) }.toSet()
        for (q in session.questions) {
            assertTrue(q.word in words)
            assertTrue(q.options.all { it in choices } && q.answer.all { it in q.options })
        }
    }
}
