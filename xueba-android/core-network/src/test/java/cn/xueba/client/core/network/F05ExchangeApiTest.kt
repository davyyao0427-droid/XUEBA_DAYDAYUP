package cn.xueba.client.core.network

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F05ExchangeApiTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun F05_lost_exchange_response_can_be_retried_after_restart_without_a_second_debit() = runBlocking {
        val file = File(folder.root, "profile.json")
        fun launch() = ProfileApi.fake(FakeScenario.RETURNING, studyFile = file)
        val api = launch()
        val before = api.sprites().sprites
        val ids = before.filter { !it.active && it.cardNo == 129 }.map { it.spriteId }
        val order = ExchangeOrder.confirmed(ids, 130)
        val first = api.exchange(order)
        val restarted = launch()
        assertEquals(first, restarted.exchange(ExchangeOrder.restore(ids, 130, order.key)))
        assertEquals(before.size - 2, restarted.sprites().sprites.size)
        assertEquals("owned", restarted.dex().cards.first { it.cardNo == 130 }.state)
        assertEquals("MATERIAL_CONSUMED", (runCatching {
            restarted.exchange(ExchangeOrder.confirmed(ids, 130))
        }.exceptionOrNull() as ApiFailure).code)
        assertEquals("IDEMPOTENCY_CONFLICT", (runCatching {
            restarted.exchange(ExchangeOrder.restore(ids, 132, order.key))
        }.exceptionOrNull() as ApiFailure).code)
    }
}
