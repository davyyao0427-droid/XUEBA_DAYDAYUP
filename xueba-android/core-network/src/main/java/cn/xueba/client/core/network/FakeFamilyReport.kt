package cn.xueba.client.core.network

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** Project the simulated service's persisted settlements into the same two periods as GET parent/report. */
internal fun familyReport(today: LocalDate, sprites: List<Sprite>, sessions: Map<String, PracticeSession>,
                          receipts: Map<String, Settlement>, attempts: Map<String, Map<Long, Step>>,
                          days: Map<String, String>, funMs: Map<String, Long>): ParentReport {
    val weekStart = today.minusDays(6).toString()
    val end = today.toString()
    val byId = sprites.associateBy { it.spriteId }
    fun period(start: String): PeriodReport {
        val ids = days.filterValues { it in start..end }.keys
        val steps = ids.flatMap { attempts[it].orEmpty().values }
        val answers = steps.mapNotNull { it.isCorrect }
        val credited = ids.mapNotNull(receipts::get)
        val companions = ids.groupBy { receipts[it]?.spriteId }.mapNotNull { (id, sessionsWithCompanion) ->
            val sprite = byId[id] ?: return@mapNotNull null
            ReportSprite(sprite.spriteId, sprite.cardNo, sessionsWithCompanion.sumOf { attempts[it].orEmpty().size.toLong() })
        }.sortedByDescending { it.questions }.take(5)
        val acquired = sprites.filter {
            val date = Instant.parse(it.obtainedAt).atZone(ZoneId.of("Asia/Shanghai")).toLocalDate()
            date.toString() in start..end
        }.sortedByDescending { it.obtainedAt }.map { ReportSprite(it.spriteId, it.cardNo) }
        return PeriodReport(credited.sumOf { it.elapsedMs }, funMs.filterKeys { it in start..end }.values.sum(),
            ids.filter { receipts[it]?.checkedIn == true }.map { days[it] }.distinct().size, steps.size.toLong(),
            if (answers.isEmpty()) 0.0 else answers.count { it }.toDouble() / answers.size, acquired, companions)
    }
    val wrong = days.filterValues { it in weekStart..end }.keys.flatMap { id ->
        val session = sessions.getValue(id)
        val questions = session.questions.associateBy { it.questionId }
        attempts[id].orEmpty().values.filter { it.isCorrect == false }.mapNotNull {
            val q = questions[it.questionId] ?: return@mapNotNull null
            val english = q.word?.english ?: q.sentence?.english ?: return@mapNotNull null
            Mistake(session.bookId, if (q.sentence != null) "sentence" else "word", q.itemId, english, 1)
        }
    }.groupingBy { it }.eachCount().map { (item, count) -> item.copy(wrongCount = count) }
        .sortedWith(compareByDescending<Mistake> { it.wrongCount }.thenBy { it.itemId }).take(10)
    return ParentReport(period(end), period(weekStart), wrong)
}
