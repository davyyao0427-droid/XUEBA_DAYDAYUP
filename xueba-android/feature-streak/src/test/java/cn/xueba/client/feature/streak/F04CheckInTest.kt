package cn.xueba.client.feature.streak

import cn.xueba.client.core.network.Milestone
import cn.xueba.client.core.network.Settlement
import cn.xueba.client.core.network.Streak
import cn.xueba.client.core.network.WeekDay
import java.util.concurrent.Executors
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F04CheckInTest {
    @get:Rule val directory = TemporaryFolder()
    private fun inbox(account: String = "learner") = CheckInInbox(directory.root, account)
    private val week = (1..7).map { day -> WeekDay("2038-02-0$day", day == 2) }
    private val streak = Streak(1, 7, week, emptyList())
    private val milestone = Milestone(7, 5, 0, 205)
    private val receipt = Settlement(valid = true, accuracy = 1.0, elapsedMs = 12000, xp = 45, advancedBalls = 2,
        xpBefore = 0, xpAfter = 45, maxLevel = false, spriteUnavailable = false, dailyCapReached = false,
        checkedIn = true, milestoneRewards = listOf(milestone))

    @Test fun F04_server_receipt_survives_restart_shows_calendar_then_rewards_and_is_idempotent() {
        inbox().record("session-1", receipt)
        assertEquals(Celebration.CheckIn(streak), inbox().takeNext(streak))
        inbox().record("session-1", receipt)
        assertEquals(Celebration.Reward(milestone), inbox().takeNext(streak))
        assertNull(inbox().takeNext(streak))
        inbox().record("session-1", receipt)
        assertNull(inbox().takeNext(streak))
    }

    @Test fun F04_daily_animation_uses_server_week_across_sessions_and_account_isolation() {
        inbox("one").record("a", receipt.copy(milestoneRewards = emptyList()))
        assertEquals(Celebration.CheckIn(streak), inbox("one").takeNext(streak))
        inbox("one").record("b", receipt.copy(milestoneRewards = emptyList()))
        assertNull(inbox("one").takeNext(streak))

        assertNull(inbox("two").takeNext(streak))
        inbox("two").record("a", receipt.copy(milestoneRewards = emptyList()))
        assertEquals(Celebration.CheckIn(streak), inbox("two").takeNext(streak))

        val tomorrow = streak.copy(consecutiveDays = 2, totalDays = 8,
            week = week.mapIndexed { index, day -> if (index == 2) day.copy(checkedIn = true) else day })
        inbox("one").record("c", receipt.copy(milestoneRewards = emptyList()))
        assertEquals(Celebration.CheckIn(tomorrow), inbox("one").takeNext(tomorrow))
    }

    @Test fun F10_control_keeps_the_check_in_and_discards_queued_sprite_prizes_after_restart() {
        inbox().record("saved", receipt.copy(checkedIn = true, milestoneRewards = listOf(milestone)))
        assertEquals(Celebration.CheckIn(streak), inbox().takeNext(streak, companionsEnabled = false))
        assertNull(inbox().takeNext(streak, companionsEnabled = false))
        assertNull(inbox().takeNext(streak))
    }

    @Test fun F04_milestones_are_independent_of_check_in_and_show_server_fields_once_per_tier() {
        val master = Milestone(30, 0, 1, 243)
        inbox().record("empty", receipt.copy(checkedIn = false, milestoneRewards = emptyList()))
        assertNull(inbox().takeNext(streak))
        val rewardsOnly = receipt.copy(checkedIn = false, milestoneRewards = listOf(milestone, master, milestone))
        inbox().record("reward", rewardsOnly)
        inbox().record("other-receipt", rewardsOnly)
        assertEquals(Celebration.Reward(milestone), inbox().takeNext(streak))
        assertEquals(Celebration.Reward(master), inbox().takeNext(streak))
        assertNull(inbox().takeNext(streak))
    }

    @Test fun F04_concurrent_settlement_retries_and_home_recreation_reserve_each_celebration_once() {
        val workers = Executors.newFixedThreadPool(4)
        try {
            val posts = (1..8).map { workers.submit { inbox().record("retry", receipt) } }
            posts.forEach { it.get() }
            val outcomes = (1..8).map { workers.submit<Celebration?> { inbox().takeNext(streak) } }.mapNotNull { it.get() }
            assertEquals(2, outcomes.size)
            assertEquals(setOf(Celebration.CheckIn(streak), Celebration.Reward(milestone)), outcomes.toSet())
        } finally {
            workers.shutdownNow()
        }
    }
}
