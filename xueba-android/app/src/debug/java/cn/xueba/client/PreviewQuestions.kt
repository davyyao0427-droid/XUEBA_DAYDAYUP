package cn.xueba.client

import cn.xueba.client.core.network.PracticeSession
import kotlinx.serialization.json.Json

/** A short, local-only preview assembled from the captured daily PK issued questions. */
internal fun previewSession(): PracticeSession {
    val snapshot = requireNotNull(PracticeSession::class.java.getResourceAsStream("/xueba-samples/practice_dailyPk.json"))
        .bufferedReader(Charsets.UTF_8).use { Json.decodeFromString(PracticeSession.serializer(), it.readText()) }
    val questions = (1..7).map { type -> snapshot.questions.first { it.type == "PK-T$type" } }
    return snapshot.copy(sessionId = "question-preview", questions = questions,
        opponent = snapshot.opponent?.let { it.copy(stepSeconds = it.stepSeconds.take(questions.size)) })
}
