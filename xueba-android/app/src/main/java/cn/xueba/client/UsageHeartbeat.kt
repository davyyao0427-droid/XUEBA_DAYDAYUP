package cn.xueba.client

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import cn.xueba.client.core.network.ApiFailure
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

/** Both Activity lifecycles feed this account's single timer on the main thread. */
internal class UsageHeartbeat(
    private val scope: CoroutineScope,
    intervalSeconds: Int,
    private val send: suspend () -> Boolean,
    private val sleep: suspend (Long) -> Unit = { delay(it) },
    private val clockMs: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    private val intervalMs = (intervalSeconds.takeIf { it > 0 } ?: 60) * 1000L
    private var nativeVisible = false
    private var gameVisible = false
    private var timer: Job? = null
    private var revision = 0L
    private var closed = false
    private var leaveResult: (() -> Unit)? = null
    var needsRest by mutableStateOf(false)
        private set
    var gameInFlight by mutableStateOf(false)
        private set
    val showRest get() = needsRest && !gameInFlight

    fun nativeVisible(visible: Boolean) {
        nativeVisible = visible
        updateTimer()
    }

    fun beginGame() { if (!closed) gameInFlight = true }

    fun gameVisible(visible: Boolean) {
        gameVisible = gameInFlight && visible
        returnIfDue()
        updateTimer()
    }

    fun endGame() {
        gameInFlight = false
        leaveResult = null
        gameVisible(false)
    }

    fun resultScreen(onReturn: (() -> Unit)?) {
        if (!gameInFlight) return
        leaveResult = onReturn
        returnIfDue()
    }

    private fun returnIfDue() {
        if (gameVisible && needsRest) {
            val leave = leaveResult
            leaveResult = null
            leave?.invoke()
        }
    }

    fun close() {
        closed = true
        nativeVisible = false
        endGame()
    }

    fun extended() {
        // An earlier heartbeat response must not undo a newer extension receipt.
        revision++
        needsRest = false
    }

    private fun updateTimer() {
        if (closed || (!nativeVisible && !gameVisible)) {
            timer?.cancel()
            timer = null
        } else if (timer == null) {
            timer = scope.launch {
                while (true) {
                    val started = clockMs()
                    val requestedAt = revision
                    try {
                        val required = send()
                        currentCoroutineContext().ensureActive()
                        if (requestedAt == revision) {
                            needsRest = required
                            returnIfDue()
                        }
                    } catch (_: IOException) {
                        // Keep the last known decision until the service is reachable.
                    } catch (_: IllegalArgumentException) {
                        // A malformed receipt is retried at the next scheduled beat.
                    } catch (_: ApiFailure) {
                        // Authentication failures are routed by ClientServices.
                    }
                    sleep((intervalMs - (clockMs() - started)).coerceAtLeast(1L))
                }
            }
        }
    }
}
