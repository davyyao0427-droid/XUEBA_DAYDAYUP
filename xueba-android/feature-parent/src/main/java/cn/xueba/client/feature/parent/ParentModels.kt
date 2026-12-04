package cn.xueba.client.feature.parent

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.AllowedWindow
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.ParentControl
import cn.xueba.client.core.network.ParentOptions
import cn.xueba.client.core.network.ProfileApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private val clockTime = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

internal fun AllowedWindow.isValid() = start != end && clockTime.matches(start) && clockTime.matches(end)

internal class ParentControlsModel(private val api: ProfileApi, val options: ParentOptions) : ViewModel() {
    var control by mutableStateOf<ParentControl?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    private val requests = Mutex()

    suspend fun load() = requests.withLock {
        busy = true
        control = null
        error = null
        try {
            control = api.parentControl()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        } finally {
            busy = false
        }
    }

    fun edit(change: (ParentControl) -> ParentControl) {
        if (!busy) {
            control = control?.let(change)
            error = null
        }
    }

    fun canSave(mode: String): Boolean {
        val draft = control ?: return false
        return mode in options.learningModes && draft.funDailyMinutes in options.funDailyMinutes &&
            draft.weekend.funDailyMinutes in options.funDailyMinutes && draft.appDailyMinutes in options.appDailyMinutes &&
            draft.separateWeekend in options.separateWeekend && draft.studyBeforePlay in options.studyBeforePlay &&
            draft.weekend.studyBeforePlay in options.studyBeforePlay && draft.allowedWindow?.isValid() != false
    }

    suspend fun save(mode: String): Boolean {
        if (!canSave(mode) || !requests.tryLock()) return false
        busy = true
        error = null
        try {
            // PUT replaces the complete object, including the currently inactive weekend limits.
            val draft = requireNotNull(control)
            val saved = api.updateParentControl(draft.copy(learningMode = mode))
            control = saved
            if (saved.learningMode != draft.learningMode) Analytics.modeChanged(saved.learningMode)
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
            return false
        } finally {
            busy = false
            requests.unlock()
        }
    }
}
