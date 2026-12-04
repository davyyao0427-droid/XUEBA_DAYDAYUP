package cn.xueba.client.feature.parent

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.ExtendInput
import cn.xueba.client.core.network.ProfileApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex

internal enum class RestPhase { Locked, Verifying, Choosing, Sending, CheckStatus, Released }

internal class RestModel(
    val minutes: List<Int>, private val saved: SavedStateHandle
) : ViewModel() {
    private val request = Mutex()
    private val pending = "parent_extension_in_flight"
    var phase by mutableStateOf(if (saved.get<Boolean>(pending) == true) RestPhase.CheckStatus else RestPhase.Locked)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    var checking by mutableStateOf(false)
        private set

    fun openGate() {
        if (phase == RestPhase.Locked) phase = RestPhase.Verifying
    }

    fun verified() {
        if (phase == RestPhase.Verifying) phase = RestPhase.Choosing
    }

    fun cancel() {
        if (phase == RestPhase.Verifying || phase == RestPhase.Choosing) phase = RestPhase.Locked
    }

    fun leaveScreen() {
        cancel()
        consumeRelease()
    }

    fun consumeRelease() {
        if (phase == RestPhase.Released) phase = RestPhase.Locked
    }

    private fun acceptStatus(needsRest: Boolean) {
        saved.remove<Boolean>(pending)
        phase = if (needsRest) RestPhase.Locked else RestPhase.Released
        error = null
    }

    suspend fun extend(minutes: Int, api: ProfileApi) {
        if (phase != RestPhase.Choosing || minutes !in this.minutes || !request.tryLock()) return
        phase = RestPhase.Sending
        error = null
        saved[pending] = true
        try {
            acceptStatus(api.extend(ExtendInput(minutes)).needsRest)
        } catch (cancelled: CancellationException) {
            phase = RestPhase.CheckStatus
            throw cancelled
        } catch (failure: Exception) {
            error = failure
            phase = RestPhase.CheckStatus
        } finally {
            request.unlock()
        }
    }

    suspend fun checkStatus(api: ProfileApi) {
        if (phase != RestPhase.CheckStatus || !request.tryLock()) return
        checking = true
        try {
            // A timeout can follow a committed POST. Only read needsRest until a fresh parent verification.
            acceptStatus(api.heartbeat().needsRest)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        } finally {
            checking = false
            request.unlock()
        }
    }
}
