package cn.xueba.client.feature.onboarding

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal enum class OnboardingPage(val step: Int) {
    IDENTITY(1), BOOK(2), TRAINER(3), STARTER(4), PRACTICE(5), BALLS(6), FINISHED(0)
}

internal fun preferredBook(books: List<Textbook>, semester: String, selectedId: String?): Textbook? {
    val available = books.filter { it.open && it.semester == semester }
    return available.firstOrNull { it.bookId == selectedId } ?: available.firstOrNull { it.current } ?: available.firstOrNull()
}

internal class OnboardingModel(private val api: ProfileApi, initial: Profile) : ViewModel() {
    var profile by mutableStateOf(initial)
        private set
    val page: OnboardingPage get() = when (profile.onboardingStep) {
        0 -> OnboardingPage.IDENTITY
        1 -> OnboardingPage.BOOK
        2 -> OnboardingPage.TRAINER
        3 -> OnboardingPage.STARTER
        4 -> OnboardingPage.PRACTICE
        5 -> OnboardingPage.BALLS
        else -> OnboardingPage.FINISHED
    }
    var failure by mutableStateOf<Exception?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    private var pending: (suspend () -> Unit)? = null
    var textbooks by mutableStateOf<List<Textbook>?>(null)
        private set
    var starters by mutableStateOf<List<DexCard>?>(null)
        private set
    var celebrating by mutableStateOf<DexCard?>(null)
        private set
    var reviewing by mutableStateOf<OnboardingPage?>(null)
        private set
    val editingIdentity get() = reviewing == OnboardingPage.IDENTITY

    fun backToIdentity() {
        if (!busy && page == OnboardingPage.BOOK) reviewing = OnboardingPage.IDENTITY
    }

    fun backToTrainer() {
        if (!busy && page == OnboardingPage.STARTER) reviewing = OnboardingPage.TRAINER
    }

    fun cancelReview() { reviewing = null }
    fun startFirstPractice() { celebrating = null }

    suspend fun saveIdentity(role: String, grade: Int) {
        if (!editingIdentity) {
            submit(1, OnboardingInput(role = role, grade = grade))
            return
        }
        revise(ProfileUpdate(role = role, grade = grade), role != profile.role || grade != profile.grade)
    }

    suspend fun saveTrainer(input: OnboardingInput) {
        if (reviewing != OnboardingPage.TRAINER) {
            submit(3, input)
            return
        }
        revise(ProfileUpdate(trainerId = input.trainerId, skinId = input.skinId, nickname = input.nickname),
            input.trainerId != profile.trainerId || input.skinId != profile.skinId || input.nickname != profile.nickname)
    }

    private suspend fun revise(settings: ProfileUpdate, changed: Boolean) = perform {
        // Replaying an earlier step returns its historic receipt. Edits belong to profile settings.
        profile = withContext(Dispatchers.IO) {
            if (changed) api.updateProfile(settings)
            api.profile().profile
        }
        reviewing = null
    }

    suspend fun loadBooks() {
        if (textbooks == null) perform { textbooks = withContext(Dispatchers.IO) { api.textbooks().textbooks } }
    }

    suspend fun loadStarters(config: AppConfig) {
        if (starters == null) perform {
            starters = withContext(Dispatchers.IO) {
                val cards = api.dex().cards.associateBy { it.cardNo }
                config.starterCards.map { cards[it] ?: throw IOException("Starter missing from catalog") }
            }
        }
    }

    suspend fun submit(step: Int, input: OnboardingInput) {
        if (step != page.step) return
        perform {
            profile = confirm(step, input)
            if (step == 4 && page == OnboardingPage.PRACTICE) {
                celebrating = starters?.firstOrNull { it.cardNo == profile.activeSprite?.cardNo }
            }
        }
    }

    // The service rejects a new start after the only onboarding settlement, even on a fresh
    // device without a journal. Only step 5 can confirm whether a settled round exists.
    suspend fun recoverRefusedQuiz() {
        if (page != OnboardingPage.PRACTICE) return
        perform {
            try { profile = confirm(5, OnboardingInput()) }
            catch (e: ApiFailure) { if (e.status != 400 || e.code != "BAD_REQUEST") throw e }
        }
    }

    private suspend fun confirm(step: Int, input: OnboardingInput): Profile = withContext(Dispatchers.IO) {
        val error = try {
            api.onboard(step, input)
            null
        } catch (e: IOException) { e }
        catch (e: ApiFailure) {
            if (e.status == 401 || e.status == 403) throw e
            e
        }
        // Step replies are idempotent snapshots; another device may have advanced further.
        val latest = api.profile().profile
        if (latest.onboardingStep < step) throw error ?: IOException("Unconfirmed onboarding step")
        Analytics.onboardingCompleted(step)
        latest
    }

    suspend fun retry() { pending?.let { perform(it) } }

    private suspend fun perform(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        pending = action
        failure = null
        try {
            action()
            pending = null
        } catch (e: IOException) {
            failure = e
        } catch (e: ApiFailure) {
            failure = e
        } finally {
            busy = false
        }
    }
}
