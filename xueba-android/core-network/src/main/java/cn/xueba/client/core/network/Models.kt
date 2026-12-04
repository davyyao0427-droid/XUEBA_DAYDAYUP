package cn.xueba.client.core.network

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal val wireJson = Json { ignoreUnknownKeys = true }

@Serializable
data class ProfileResult(val newUser: Boolean, val profile: Profile)

@Serializable
data class Profile(
    val role: String, val grade: Int?, val bookId: String?, val trainerId: String?,
    val skinId: String?, val nickname: String?, val onboardingStep: Int, val experimentGroup: String,
    val membershipTier: String?, val membershipExpiresAt: String?, val activeSprite: ActiveSprite?
) {
    val companionsEnabled get() = experimentGroup != "control"
}

@Serializable
data class ActiveSprite(
    val spriteId: String, @SerialName("speciesNo") val cardNo: Int, val level: Int, val xp: Long, val questions: Long
)

@Serializable
data class ProfileUpdate(
    val role: String? = null, val grade: Int? = null, val bookId: String? = null,
    val trainerId: String? = null, val skinId: String? = null, val nickname: String? = null
)

@Serializable
data class OnboardingInput(
    val role: String? = null, val grade: Int? = null, val bookId: String? = null,
    val trainerId: String? = null, val skinId: String? = null, val nickname: String? = null,
    val cardNo: Int? = null
)

@Serializable
data class AppConfig(
    val version: Int, val contentVersion: Int, val rewards: Rewards, val dailyXpCap: Int,
    val capture: CaptureRules, val exchangeRatio: Map<String, Int>, val milestones: List<Milestone>,
    val starterCards: List<Int>, val onboardingAdvancedBalls: Int, val parentOptions: ParentOptions,
    val promotion: Promotion, val heartbeatSeconds: Int
) {
    fun toJson() = wireJson.encodeToString(serializer(), this)
    companion object {
        fun fromJson(value: String) = wireJson.decodeFromString(serializer(), value)
    }
}

@Serializable
data class Rewards(val dailyPk: Reward, val replayPk: Reward, val vocabulary: Reward, val onboardingXp: Int)

@Serializable
data class Reward(val xp: Int, val advancedBalls: Int, val dailyLimit: Int)

@Serializable
data class RewardPreview(val xp: Int, val advancedBalls: Int)

@Serializable
data class CaptureRules(
    val base: Map<String, Double>, val ballMultiplier: Map<String, Double>, val minProbability: Double,
    val maxProbability: Double, val pityMisses: Int, val pityRule: String? = null
)

@Serializable
data class Milestone(val day: Int, val advancedBalls: Int, val masterBalls: Int, val cardNo: Int, val claimed: Boolean? = null)

@Serializable
data class ParentOptions(
    val learningModes: List<String>, val funDailyMinutes: List<Int>, val separateWeekend: List<Boolean>,
    val studyBeforePlay: List<Boolean>, val appDailyMinutes: List<Int>, val extensionMinutes: List<Int>
)

@Serializable
data class Promotion(val visible: Boolean)

@Serializable
data class Textbooks(val textbooks: List<Textbook>)

@Serializable
data class Textbook(
    val bookId: String, val name: String, val grade: Int, val semester: String, val coverPath: String,
    val wordCount: Int, val open: Boolean, val current: Boolean
)

@Serializable
data class TodayPlan(
    val textbook: Textbook, val unit: PlanUnit?, val dayNo: Int, val completedToday: Boolean,
    val bookCompleted: Boolean, val rewardPreview: RewardPreview
)

@Serializable
data class PlanUnit(val unitId: String, val unitNo: Int, val name: String, val days: List<PlanDay>)

@Serializable
data class PlanDay(val dayNo: Int, val words: List<Word>, val sentences: List<Sentence>)

@Serializable
data class Word(
    val wordId: String, val english: String, val chinese: String, val phonetic: String,
    val imagePath: String, val audioPath: String, val phrase: String? = null, val phraseChinese: String? = null
)

@Serializable
data class Sentence(
    val sentenceId: String, val english: String, val chinese: String, val audioPath: String, val chunks: List<String>
)

@Serializable
data class PracticeStart(val type: String, val unitId: String? = null, val levelNo: Int? = null)

@Serializable
data class PracticeSession(
    val sessionId: String, val type: String, val bookId: String, val unitId: String,
    val dayNo: Int? = null, val levelNo: Int? = null, val completedSteps: Int, val nextStepNo: Long,
    val questions: List<Question>, val opponent: Opponent? = null
)

@Serializable
data class Opponent(val nickname: String, val avatarNo: Int, val stepSeconds: List<Int>)

@Serializable
data class Question(
    val questionId: String, val type: String, val itemId: String, val word: Word? = null,
    val sentence: Sentence? = null, val cards: List<FlipCard> = emptyList(), val left: List<String> = emptyList(),
    val options: List<String> = emptyList(), val answer: List<String> = emptyList()
)

@Serializable
data class FlipCard(val english: String, val chinese: String? = null, val imagePath: String? = null)

@Serializable
data class Step(
    val stepNo: Long, val questionId: String, val type: String, val itemId: String,
    val isCorrect: Boolean?, val elapsedMs: Long, val isRepeat: Boolean
)

@Serializable
data class ProgressInput(val steps: List<Step>)

@Serializable
data class ProgressCursor(val completedSteps: Int, val nextStepNo: Long)

@Serializable
data class Settlement(
    val valid: Boolean, val accuracy: Double, val elapsedMs: Long, val xp: Long, val advancedBalls: Int,
    val spriteId: String? = null, val levelBefore: Int? = null, val levelAfter: Int? = null,
    val xpBefore: Long, val xpAfter: Long, val maxLevel: Boolean, val spriteUnavailable: Boolean,
    val dailyCapReached: Boolean, val checkedIn: Boolean, val milestoneRewards: List<Milestone>, val won: Boolean? = null
)

@Serializable
data class Vocabulary(
    val unitId: String, val wordCount: Int, val words: List<Word>, val completedLevels: Int,
    val totalLevels: Int, val unitCompleted: Boolean
)

@Serializable
data class Streak(val consecutiveDays: Int, val totalDays: Int, val week: List<WeekDay>, val milestones: List<Milestone>)

@Serializable
data class WeekDay(val date: String, val checkedIn: Boolean)

@Serializable
data class SpriteList(val sprites: List<Sprite>)

@Serializable
data class Sprite(
    val spriteId: String, @SerialName("speciesNo") val cardNo: Int, val level: Int, val xp: Long,
    val questions: Long, val sourceType: String, val obtainedAt: String, val active: Boolean,
    val name: String, val rarity: String, val attribute: String, val skillName: String? = null,
    val introduction: String, val xpToNextLevel: Int, val levelMultiplier: Double, val stats: Map<String, Double>? = null
)

@Serializable
data class SpriteSelection(val spriteId: String)

@Serializable
data class Dex(val cards: List<DexCard>, val owned: Int, val total: Int, val capture: CaptureRules)

@Serializable
data class DexCard(
    @SerialName("no") val cardNo: Int, val name: String, val rarity: String, val attribute: String,
    val skillName: String? = null, val introduction: String, val state: String, val pityMisses: Int
)

@Serializable
data class ExchangeInput(val materialSpriteIds: List<String>, val targetCardNo: Int)

@Serializable
data class AwardedSprite(val spriteId: String, val cardNo: Int)

@Serializable
data class Balls(val advanced: Int, val master: Int)

@Serializable
data class FunPermission(val allowed: Boolean, val reason: String? = null)

@Serializable
data class FunRun(val runId: String, val levelMultiplier: Double, val rulesVersion: Int, val encounters: List<Encounter>)

@Serializable
data class Encounter(val slot: Int, val kind: String, val cardNo: Int, val rarity: String, val guaranteed: Boolean)

@Serializable
data class CaptureInput(val slot: Int, val ballKind: String)

@Serializable
data class CaptureResult(
    val slot: Int, val ballKind: String, val probability: Double, val roll: Double, val pity: Boolean,
    val hit: Boolean, val spriteId: String?
)

@Serializable
data class FinishInput(val won: Boolean?)

@Serializable
data class FinishResult(val won: Boolean?, val elapsedMs: Long, val sprites: List<AwardedSprite>)

@Serializable
data class ParentControl(
    val learningMode: String, val funDailyMinutes: Int,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault val allowedWindow: AllowedWindow? = null,
    val studyBeforePlay: Boolean, val separateWeekend: Boolean, val weekend: Weekend, val appDailyMinutes: Int
)

@Serializable
data class AllowedWindow(val start: String, val end: String)

@Serializable
data class Weekend(val funDailyMinutes: Int, val studyBeforePlay: Boolean)

@Serializable
data class UsageStatus(val needsRest: Boolean)

@Serializable
data class ExtendInput(val minutes: Int)

@Serializable
data class ParentReport(val today: PeriodReport, val last7Days: PeriodReport, val topMistakes: List<Mistake>)

@Serializable
data class PeriodReport(
    val studyMs: Long, val funMs: Long, val completedPlanDays: Int, val questionCount: Long,
    val accuracy: Double, val newSprites: List<ReportSprite>, val topCompanions: List<ReportSprite>
)

/** A control account's report exposes only the study metrics, including when replaying cached fixtures. */
fun ParentReport.studyOnly(): ParentReport {
    fun PeriodReport.learning() = copy(funMs = 0, newSprites = emptyList(), topCompanions = emptyList())
    return copy(today = today.learning(), last7Days = last7Days.learning())
}

@Serializable
data class ReportSprite(val spriteId: String, @SerialName("speciesNo") val cardNo: Int, val questions: Long? = null)

@Serializable
data class Mistake(val bookId: String, val itemType: String, val itemId: String, val english: String, val wrongCount: Int)

@Serializable
data class FeedbackInput(val text: String)
