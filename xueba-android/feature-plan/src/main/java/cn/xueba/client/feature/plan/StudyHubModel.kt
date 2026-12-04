package cn.xueba.client.feature.plan

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.ErrorAction
import cn.xueba.client.core.network.PlanUnit
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.network.Sprite
import cn.xueba.client.core.network.TodayPlan
import cn.xueba.client.core.network.Vocabulary
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal enum class TeacherGuide(val message: Int, val art: Int) {
    NotStarted(R.string.hub_guide_new, Art.drawable.art_character_teacher_guide),
    InProgress(R.string.hub_guide_progress, Art.drawable.art_character_teacher_encourage),
    Completed(R.string.hub_guide_done, Art.drawable.art_character_teacher_celebrate),
    NearLevel(R.string.hub_guide_near, Art.drawable.art_character_teacher_encourage),
    MaxLevel(R.string.hub_guide_max, Art.drawable.art_character_teacher_celebrate)
}

private const val MAX_SPRITE_LEVEL = 10 // SPR-02
private const val NEAR_LEVEL_FRACTION = 0.8

internal fun teacherGuide(plan: TodayPlan, hasDailySession: Boolean, sprite: Sprite?): TeacherGuide = when {
    sprite != null && sprite.level >= MAX_SPRITE_LEVEL -> TeacherGuide.MaxLevel
    sprite != null && sprite.xpToNextLevel > 0 && sprite.xp >= sprite.xpToNextLevel * NEAR_LEVEL_FRACTION -> TeacherGuide.NearLevel
    plan.completedToday || plan.bookCompleted -> TeacherGuide.Completed
    hasDailySession -> TeacherGuide.InProgress
    else -> TeacherGuide.NotStarted
}

internal data class StudyHubData(
    val plan: TodayPlan, val vocabulary: Vocabulary?, val active: Sprite?, val dailyStarted: Boolean
)

internal sealed interface VocabularyEntry {
    data class Open(val unit: PlanUnit) : VocabularyEntry
    data object PlanNotDone : VocabularyEntry
}

internal class StudyHubModel(private val api: ProfileApi, private val showSprites: Boolean) : ViewModel() {
    var data by mutableStateOf<StudyHubData?>(null)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    var canResumeOffline by mutableStateOf(false)
        private set
    private val requests = Mutex()

    private fun updatePlan(plan: TodayPlan) {
        data = data?.let { previous ->
            previous.copy(plan = plan, vocabulary = previous.vocabulary?.takeIf {
                previous.plan.textbook.bookId == plan.textbook.bookId && it.unitId == plan.unit?.unitId
            })
        }
    }

    private suspend fun recordFailure(failure: Exception, hasUnfinishedVocabulary: (TodayPlan) -> Boolean) {
        val cached = data
        val unavailable = failure is IOException || (failure is ApiFailure && failure.status in 500..599)
        canResumeOffline = unavailable && cached?.plan?.completedToday == true && cached.vocabulary != null &&
            withContext(Dispatchers.IO) { hasUnfinishedVocabulary(cached.plan) }
        error = failure
    }

    suspend fun refresh(hasDailySession: (TodayPlan) -> Boolean = { false },
                        hasUnfinishedVocabulary: (TodayPlan) -> Boolean = { false }) = requests.withLock {
        try {
            data = coroutineScope {
                val active = async {
                    if (showSprites) api.sprites().sprites.firstOrNull { it.active } else null
                }
                val plan = api.today()
                updatePlan(plan)
                val vocabulary = plan.unit?.let { api.vocabulary(it.unitId) }
                val started = withContext(Dispatchers.IO) { hasDailySession(plan) }
                StudyHubData(plan, vocabulary, active.await(), started)
            }
            error = null
            canResumeOffline = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            recordFailure(failure, hasUnfinishedVocabulary)
        }
    }

    // A second device or a change of study day can invalidate the plan shown on screen.
    suspend fun vocabularyEntry(hasDailySession: (TodayPlan) -> Boolean = { false },
                                hasUnfinishedVocabulary: (TodayPlan) -> Boolean = { false }): VocabularyEntry? = requests.withLock {
        val current = data ?: return@withLock null
        try {
            val plan = api.today()
            updatePlan(plan)
            val unit = plan.unit
            val vocabulary = when {
                unit == null -> null
                unit.unitId == data?.vocabulary?.unitId -> data?.vocabulary
                else -> api.vocabulary(unit.unitId)
            }
            val started = withContext(Dispatchers.IO) { hasDailySession(plan) }
            data = current.copy(plan = plan, vocabulary = vocabulary, dailyStarted = started)
            error = null
            canResumeOffline = false
            when {
                !plan.completedToday -> VocabularyEntry.PlanNotDone
                unit == null -> null
                else -> VocabularyEntry.Open(unit)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if ((failure as? ApiFailure)?.action == ErrorAction.COMPLETE_PLAN) {
                updatePlan(current.plan.copy(completedToday = false))
                canResumeOffline = false
                error = null
                VocabularyEntry.PlanNotDone
            } else {
                recordFailure(failure, hasUnfinishedVocabulary)
                if (canResumeOffline) data?.plan?.unit?.let(VocabularyEntry::Open) else null
            }
        }
    }
}
