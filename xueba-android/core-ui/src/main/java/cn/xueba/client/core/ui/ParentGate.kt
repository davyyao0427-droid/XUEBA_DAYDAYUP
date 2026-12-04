package cn.xueba.client.core.ui
import cn.xueba.client.core.network.Analytics

internal data class Attempts(val failures: Int = 0, val unlockAt: Long = 0)

internal enum class PressResult { Next, Verified, Wrong, Locked, Ignored }

/** Only failure history is shared between challenges. Each opening gets a new instruction. */
internal class ParentGate(
    initial: Attempts,
    private val now: () -> Long,
    private val persist: (Attempts) -> Unit
) {
    companion object {
        const val LOCK_MS = 30_000L
        const val MAX_FAILURES = 3
    }

    init { Analytics.verificationStarted() }

    val instruction = (1..9).shuffled().take(3)
    var matched = 0
        private set
    private var attempts = initial
    private var verified = false

    private fun save(value: Attempts) {
        attempts = value
        persist(value)
    }

    fun remainingSeconds(): Int {
        if (attempts.unlockAt == 0L) return 0
        val left = (attempts.unlockAt - now()).coerceAtLeast(0L)
        if (left == 0L) save(Attempts())
        return ((left + 999) / 1000).toInt()
    }

    fun press(digit: Int): PressResult {
        if (verified || digit !in 1..9 || remainingSeconds() > 0) return PressResult.Ignored
        if (digit != instruction[matched]) {
            Analytics.verificationFailed()
            matched = 0
            val failures = attempts.failures + 1
            if (failures >= MAX_FAILURES) {
                save(Attempts(failures, now() + LOCK_MS))
                return PressResult.Locked
            }
            save(Attempts(failures))
            return PressResult.Wrong
        }
        matched++
        if (matched < instruction.size) return PressResult.Next
        verified = true
        Analytics.verificationPassed()
        save(Attempts())
        return PressResult.Verified
    }
}
