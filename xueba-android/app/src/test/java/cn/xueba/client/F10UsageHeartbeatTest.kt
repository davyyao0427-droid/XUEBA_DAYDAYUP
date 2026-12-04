package cn.xueba.client

import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.*
import org.junit.Test

class F10UsageHeartbeatTest {
    @Test fun F10_foreground_polls_immediately_and_at_configured_interval_background_stops() = runBlocking {
        var calls = 0
        var now = 0L
        val ticks = Channel<Unit>()
        val waits = mutableListOf<Long>()
        val usage = UsageHeartbeat(this, 7, {
            calls++
            now += 120
            if (calls == 2) throw IOException()
            calls != 3
        }, { waits += it; ticks.receive() }, { now })
        usage.nativeVisible(true)
        yield()
        usage.nativeVisible(true)
        assertEquals(1, calls)
        assertTrue(usage.showRest)
        ticks.send(Unit)
        yield()
        assertTrue(usage.showRest)
        assertEquals(listOf(6880L, 6880L), waits)
        usage.nativeVisible(false)
        yield()
        assertTrue(ticks.trySend(Unit).isFailure)
        usage.nativeVisible(true)
        yield()
        assertEquals(3, calls)
        assertFalse(usage.showRest)
        usage.nativeVisible(false)
    }

    @Test fun F10_main_timer_continues_in_game_defers_rest_and_stops_if_game_backgrounds() = runBlocking {
        val ticks = Channel<Unit>()
        var calls = 0
        val usage = UsageHeartbeat(this, 2, { ++calls >= 2 }, { ticks.receive() })
        usage.nativeVisible(true)
        yield()
        usage.beginGame()
        usage.gameVisible(true)
        usage.nativeVisible(false)
        yield()
        assertEquals(1, calls)
        ticks.send(Unit)
        yield()
        assertTrue(usage.needsRest)
        assertFalse(usage.showRest)
        usage.gameVisible(false)
        yield()
        assertTrue(ticks.trySend(Unit).isFailure)
        usage.gameVisible(true)
        yield()
        assertEquals(3, calls)
        usage.nativeVisible(true)
        usage.endGame()
        assertTrue(usage.showRest)
        usage.nativeVisible(false)
    }

    @Test fun F10_an_older_heartbeat_cannot_restore_a_lock_after_parent_extension() = runBlocking {
        val stale = CompletableDeferred<Boolean>()
        val wait = CompletableDeferred<Unit>()
        val usage = UsageHeartbeat(this, 1, { stale.await() }, { wait.await() })
        usage.nativeVisible(true)
        yield()
        usage.extended()
        stale.complete(true)
        yield()
        assertFalse(usage.needsRest)
        usage.nativeVisible(false)
    }

    @Test fun F10_expired_account_cannot_resume_polling_from_late_game_callbacks() = runBlocking {
        var calls = 0
        val usage = UsageHeartbeat(this, 1, { ++calls > 0 }, { CompletableDeferred<Unit>().await() })
        usage.beginGame()
        usage.gameVisible(true)
        yield()
        usage.close()
        usage.nativeVisible(true)
        usage.beginGame()
        usage.gameVisible(true)
        yield()
        assertFalse(usage.gameInFlight)
        assertEquals(1, calls)
    }

    @Test fun F10_rest_receipt_returns_from_finished_game_once_even_if_it_arrives_on_results() = runBlocking {
        val ticks = Channel<Unit>()
        var calls = 0
        var exits = 0
        val usage = UsageHeartbeat(this, 2, {
            if (++calls == 1) throw IllegalArgumentException("invalid receipt")
            true
        }, { ticks.receive() })
        usage.beginGame()
        usage.gameVisible(true)
        usage.resultScreen { exits++ }
        yield()
        assertEquals(0, exits)
        ticks.send(Unit)
        yield()
        assertEquals(1, exits)
        ticks.send(Unit)
        yield()
        assertEquals(1, exits)
        usage.endGame()
        assertTrue(usage.showRest)
    }
}
