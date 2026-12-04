package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.PracticeSession
import cn.xueba.client.core.network.Question
import cn.xueba.client.core.network.Step

/**
 * One issued session, in server order. A failed basic question gets one more
 * attempt after the basic round. The UI measures active answering time and
 * supplies it here, so transitions, feedback and process downtime are excluded.
 */
class PracticeEngine(
    session: PracticeSession,
    savedSteps: List<Step> = emptyList()
) {
    private val questions = session.questions.toList()
    private val history = savedSteps.sortedBy { it.stepNo }.toMutableList()
    private val repeats = ArrayDeque<Question>()
    private val opponentFinishes = session.opponent?.stepSeconds.orEmpty()
        .runningFold(0L) { elapsed, seconds ->
            require(seconds >= 0)
            elapsed + seconds * 1000L
        }.drop(1)

    val totalBase: Int get() = questions.size
    var completedBase: Int = session.completedSteps
        private set
    var nextStepNo: Long = session.nextStepNo
        private set
    val question: Question? get() = questions.getOrNull(completedBase) ?: repeats.firstOrNull()
    val isRepeat: Boolean get() = completedBase == totalBase && repeats.isNotEmpty()
    val steps: List<Step> get() = history.toList()

    init {
        require(completedBase in 0..totalBase && nextStepNo > completedBase)
        val byId = questions.withIndex().associateBy { it.value.questionId }
        require(byId.size == totalBase) { "Duplicate issued question ID" }
        val wrong = linkedSetOf<Question>()
        var previousNumber = 0L
        var firstRepeatNumber = totalBase + 1L
        for (step in history) {
            require(step.stepNo > previousNumber && step.elapsedMs >= 0)
            previousNumber = step.stepNo
            val issued = requireNotNull(byId[step.questionId]) { "Step outside issued session" }
            val q = issued.value
            require(step.type == q.type && step.itemId == q.itemId)
            require((step.isCorrect == null) == (q.type == "PK-T1"))
            if (step.isRepeat) {
                wrong.remove(q)
            } else {
                require(issued.index <= completedBase) { "Missing basic attempt" }
                completedBase = maxOf(completedBase, issued.index + 1)
                firstRepeatNumber = step.stepNo + (totalBase - issued.index)
                if (step.isCorrect == false) wrong.add(q)
            }
        }
        nextStepNo = maxOf(nextStepNo, previousNumber + 1)
        // If another device advanced past our last local record, the server
        // cursor includes the extra repeats it has already received.
        if (completedBase == totalBase) {
            val knownTailRepeats = history.count { it.isRepeat && it.stepNo >= firstRepeatNumber }
            val missingRepeats = (nextStepNo - firstRepeatNumber - knownTailRepeats).coerceIn(0L, wrong.size.toLong())
            repeats.addAll(wrong.drop(missingRepeats.toInt()))
        } else {
            repeats.addAll(wrong)
        }
    }

    /** T1 is submitted once all cards have been opened. Pairs are in left-column order. */
    fun submit(selection: List<String>, elapsedMs: Long): Step {
        require(elapsedMs >= 0)
        val q = checkNotNull(question) { "Session already complete" }
        val correct = when (q.type) {
            "PK-T1" -> null
            "PK-T2", "PK-T4", "PK-T6" -> selection.size == 1 && selection.first() == q.answer.first()
            "PK-T3", "PK-T5", "PK-T7" -> selection == q.answer
            else -> error("Unsupported question type ${q.type}")
        }
        val step = Step(nextStepNo, q.questionId, q.type, q.itemId, correct, elapsedMs, isRepeat)
        if (step.isRepeat) {
            repeats.removeFirst()
        } else {
            completedBase++
            if (correct == false) repeats.addLast(q)
        }
        history.add(step)
        nextStepNo++
        return step
    }

    /** Number of opponent steps that finished at or before this elapsed time. */
    fun opponentCompleted(totalElapsedMs: Long): Int =
        opponentFinishes.count { it <= totalElapsedMs }
}
