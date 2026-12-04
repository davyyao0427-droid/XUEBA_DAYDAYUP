package cn.xueba.client.feature.streak

import android.content.Context
import cn.xueba.client.core.network.Milestone
import cn.xueba.client.core.network.Settlement
import cn.xueba.client.core.network.Streak
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class InboxState(
    val receiptIds: Set<String> = emptySet(),
    val pendingCheckIn: Boolean = false,
    val shownDates: Set<String> = emptySet(),
    val announcedMilestones: Set<Int> = emptySet(),
    val pendingRewards: List<Milestone> = emptyList()
)

internal sealed interface Celebration {
    data class CheckIn(val streak: Streak) : Celebration
    data class Reward(val milestone: Milestone) : Celebration
}

/** Durable, account-scoped handoff between successful settlement and the home screen. */
class CheckInInbox internal constructor(directory: File, accountKey: String) {
    constructor(context: Context, accountKey: String) : this(context.filesDir, accountKey)

    private val file: File
    init {
        require(accountKey.isNotBlank())
        val digest = MessageDigest.getInstance("SHA-256").digest(accountKey.toByteArray(Charsets.UTF_8))
        val suffix = digest.joinToString("") { "%02x".format(it) }
        file = File(directory, "checkins-$suffix.json")
    }

    /** Call on the settlement worker before acknowledging delivery of its receipt. */
    fun record(sessionId: String, receipt: Settlement) {
        if (!receipt.checkedIn && receipt.milestoneRewards.isEmpty()) return
        synchronized(lock) {
            val state = read()
            if (sessionId in state.receiptIds) return
            val rewards = receipt.milestoneRewards.distinctBy { it.day }.filter { it.day !in state.announcedMilestones }
            write(state.copy(
                receiptIds = state.receiptIds + sessionId,
                pendingCheckIn = state.pendingCheckIn || receipt.checkedIn,
                announcedMilestones = state.announcedMilestones + rewards.map { it.day },
                pendingRewards = state.pendingRewards + rewards
            ))
            changes.update { it + 1 }
        }
    }

    internal fun takeNext(streak: Streak, companionsEnabled: Boolean = true): Celebration? = synchronized(lock) {
        var state = read()
        if (state.pendingCheckIn) {
            // The response has no 'today' field. Its most recent checked day is the only dated stamp available.
            val lastDate = streak.week.lastOrNull { it.checkedIn }?.date
            val key = lastDate ?: "total-${streak.totalDays}"
            state = state.copy(pendingCheckIn = false)
            if (key !in state.shownDates) {
                write(state.copy(shownDates = state.shownDates + key))
                return Celebration.CheckIn(streak)
            }
            write(state)
        }
        if (!companionsEnabled) {
            if (state.pendingRewards.isNotEmpty()) write(state.copy(pendingRewards = emptyList()))
            return null
        }
        val reward = state.pendingRewards.firstOrNull() ?: return null
        write(state.copy(pendingRewards = state.pendingRewards.drop(1)))
        Celebration.Reward(reward)
    }

    private fun read() = if (file.exists()) json.decodeFromString(InboxState.serializer(), file.readText()) else InboxState()

    private fun write(state: InboxState) {
        val temporary = File(file.parentFile, file.name + ".tmp")
        FileOutputStream(temporary).use { stream ->
            stream.write(json.encodeToString(InboxState.serializer(), state).toByteArray(Charsets.UTF_8))
            stream.fd.sync()
        }
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }

    internal companion object {
        // A settlement worker and a newly recreated activity may open the same account simultaneously.
        private val lock = Any()
        private val json = Json { ignoreUnknownKeys = true }
        val changes = MutableStateFlow(0L)
    }
}
