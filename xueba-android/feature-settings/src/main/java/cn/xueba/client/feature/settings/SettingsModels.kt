package cn.xueba.client.feature.settings

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.FeedbackInput
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.network.ProfileUpdate
import kotlinx.coroutines.CancellationException

internal val trainerIds = listOf("blue", "orange", "green", "purple")
internal val skinIds = listOf("classic", "knight")
internal const val FEEDBACK_LIMIT = 500
internal fun String.codePointsCount() = codePointCount(0, length)

fun normalizedNickname(value: String): String? =
    value.trim().takeIf { it.codePointsCount() in 1..12 }

internal class TrainerModel(private val api: ProfileApi) : ViewModel() {
    var profile by mutableStateOf<Profile?>(null)
        private set
    var trainerId by mutableStateOf(trainerIds.first())
    var skinId by mutableStateOf(skinIds.first())
    var nickname by mutableStateOf("")
    var saving by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Exception?>(null)
        private set
    private fun changedFields(): ProfileUpdate? {
        val previous = profile ?: return null
        val name = normalizedNickname(nickname) ?: return null
        if (trainerId !in trainerIds || skinId !in skinIds) return null
        val changes = ProfileUpdate(
            trainerId = trainerId.takeIf { it != previous.trainerId },
            skinId = skinId.takeIf { it != previous.skinId },
            nickname = name.takeIf { it != previous.nickname }
        )
        return changes.takeIf { it.trainerId != null || it.skinId != null || it.nickname != null }
    }
    val canSave get() = !saving && changedFields() != null

    private fun show(value: Profile) {
        profile = value
        trainerId = value.trainerId ?: trainerIds.first()
        skinId = value.skinId ?: skinIds.first()
        nickname = value.nickname.orEmpty()
    }

    suspend fun load() {
        profile = null
        failure = null
        try {
            show(api.profile().profile)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            failure = e
        }
    }

    suspend fun save(): Profile? {
        if (saving) return null
        val change = changedFields() ?: return null
        saving = true
        failure = null
        return try {
            api.updateProfile(change).profile.also(::show)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            failure = e
            null
        } finally {
            saving = false
        }
    }
}

internal class FeedbackModel(private val api: ProfileApi) : ViewModel() {
    var text by mutableStateOf("")
        private set
    var sending by mutableStateOf(false)
        private set
    var sent by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Exception?>(null)
        private set
    val canSend get() = !sending && !sent && text.isNotBlank() && text.codePointsCount() in 1..FEEDBACK_LIMIT

    fun edit(value: String) {
        if (sending || sent) return
        text = if (value.codePointsCount() > FEEDBACK_LIMIT) value.substring(0, value.offsetByCodePoints(0, FEEDBACK_LIMIT))
            else value
        failure = null
    }

    fun reset() {
        text = ""
        failure = null
        sent = false
    }

    suspend fun send(): Boolean {
        if (!canSend) return false
        sending = true
        failure = null
        return try {
            api.feedback(FeedbackInput(text))
            sent = true
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            failure = e
            false
        } finally {
            sending = false
        }
    }
}
