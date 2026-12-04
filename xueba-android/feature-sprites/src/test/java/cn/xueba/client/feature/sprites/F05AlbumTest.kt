package cn.xueba.client.feature.sprites

import androidx.lifecycle.SavedStateHandle
import cn.xueba.client.core.network.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.net.SocketTimeoutException

class F05AlbumTest {
    private val backend = ProfileApi.fake(FakeScenario.RETURNING)

    private suspend fun load(api: ProfileApi = backend) = AlbumModel(api).apply { refresh(); requireNotNull(data) }

    private fun choose(data: AlbumData, exchange: ExchangeModel) {
        val candidates = data.sprites.filter { !it.active && it.cardNo == 129 && it.level == 1 && it.xp == 0L }
        candidates.take(data.ratios.getValue("R")).forEach { exchange.toggle(it, data) }
        exchange.chooseTarget(data.dex.cards.first { it.rarity == "R" && it.state == "seen" })
        exchange.ask(data)
        assertTrue(exchange.confirming)
        assertNull(exchange.pending)
    }

    @Test fun F05_materials_exclude_trained_active_and_the_last_remaining_copy_in_the_selection() = runBlocking {
        val data = requireNotNull(load().data)
        val base = data.sprites.first().copy(level = 1, xp = 0, active = false, rarity = "R")
        val pair = listOf(base.copy(spriteId = "a"), base.copy(spriteId = "b"))
        val forbidden = listOf(
            base.copy(spriteId = "level", level = 2) to "MATERIAL_LEVEL",
            base.copy(spriteId = "xp", xp = 1) to "MATERIAL_XP",
            base.copy(spriteId = "active", active = true) to "MATERIAL_ACTIVE",
            base.copy(spriteId = "only", cardNo = 912) to "MATERIAL_LAST_COPY",
            base.copy(spriteId = "other", rarity = "SSR") to "MATERIAL_RARITY")
        val inventory = data.copy(sprites = pair + forbidden.map { it.first.copy(cardNo = if (it.first.cardNo == 912) 912 else 911) })
        val model = ExchangeModel(SavedStateHandle())
        for ((sprite, reason) in forbidden) {
            assertEquals(reason, ExchangeChoices(inventory, "R", emptyList()).reason(inventory.sprites.first { it.spriteId == sprite.spriteId }))
            model.toggle(inventory.sprites.first { it.spriteId == sprite.spriteId }, inventory)
        }
        assertTrue(model.materials.isEmpty())
        model.toggle(pair.first(), inventory)
        assertEquals("MATERIAL_LAST_COPY", ExchangeChoices(inventory, "R", model.materials).reason(pair.last()))
        model.toggle(pair.last(), inventory)
        assertEquals(listOf("a"), model.materials)
        model.toggle(pair.first(), inventory)
        model.toggle(pair.last(), inventory)
        assertEquals(listOf("b"), model.materials)
    }

    @Test fun F05_shortage_counts_eligible_instances_after_reserving_each_species_and_is_stable_when_slots_are_full() = runBlocking {
        val data = load().data!!
        val base = data.sprites.first().copy(level = 1, xp = 0, active = false)
        val rows = listOf(base.copy(spriteId = "a"), base.copy(spriteId = "b"), base.copy(spriteId = "c"),
            base.copy(spriteId = "d", cardNo = 912), base.copy(spriteId = "trained", cardNo = 912, level = 3))
        val inventory = data.copy(sprites = rows)
        val full = ExchangeChoices(inventory, base.rarity, listOf("a", "b", "d"))
        assertEquals(3, full.available)
        assertEquals(0, full.shortage)
        assertTrue(full.ready(data.dex.cards.first { it.rarity == base.rarity && it.state == "seen" }.cardNo))
        val partial = ExchangeChoices(inventory.copy(sprites = rows.filterNot { it.spriteId == "b" }), base.rarity, emptyList())
        assertEquals(2, partial.available)
        assertEquals(1, partial.shortage)
        val none = ExchangeChoices(inventory.copy(sprites = listOf(rows.first())), base.rarity, emptyList())
        assertEquals(0, none.available)
        assertEquals(3, none.shortage)
    }

    @Test fun F05_collection_refresh_rechecks_previously_chosen_materials_and_target_before_confirming() = runBlocking {
        val data = load().data!!
        val model = ExchangeModel(SavedStateHandle())
        choose(data, model)
        val oldIds = model.materials
        val change = data.copy(sprites = data.sprites.filterNot { it.spriteId == oldIds.first() }.map {
            if (it.spriteId == oldIds[1]) it.copy(xp = 10) else it
        }, dex = data.dex.copy(cards = data.dex.cards.map { if (it.cardNo == model.target) it.copy(state = "owned") else it }))
        model.reconcile(change)
        assertEquals(listOf(oldIds.last()), model.materials)
        assertNull(model.target)
        assertFalse(model.confirming)
        assertNull(model.pending)
    }

    @Test fun F05_staged_exchange_requires_current_rarity_ratio_and_a_seen_unowned_target() = runBlocking {
        val album = requireNotNull(load().data)
        val data = album.copy(ratios = mapOf("R" to 2, "SR" to 4, "SSR" to 5))
        val model = ExchangeModel(SavedStateHandle())
        val first = data.sprites.first { !it.active && it.cardNo == 129 && it.xp == 0L && it.level == 1 }
        val second = data.sprites.first { it.spriteId != first.spriteId && it.cardNo == 129 && !it.active && it.xp == 0L && it.level == 1 }
        val target = data.dex.cards.first { it.rarity == "R" && it.state == "seen" }
        model.toggle(first, data)
        model.chooseTarget(target.copy(state = "owned"))
        model.chooseTarget(target.copy(state = "unseen"))
        model.chooseTarget(target.copy(rarity = "SR"))
        assertNull(model.target)
        model.chooseTarget(target)
        model.ask(data)
        assertFalse(model.confirming)
        model.toggle(second, data)
        assertTrue(ExchangeChoices(data, "R", model.materials).ready(model.target))
        model.ask(data)
        model.dismiss()
        assertNull(model.pending)
        model.chooseRarity("SR")
        assertTrue(model.materials.isEmpty())
        assertNull(model.target)
        assertTrue(ExchangeChoices(data.copy(sprites = emptyList()), "R", emptyList()).materials.isEmpty())
        assertTrue(ExchangeChoices(data.copy(dex = data.dex.copy(cards = listOf(target.copy(state = "unseen")))), "R", emptyList()).targets.isEmpty())
    }

    @Test fun F05_exchange_timeout_keeps_original_key_and_payload_after_saved_state_restore_even_when_materials_are_gone() = runBlocking {
        val requests = mutableListOf<ExchangeOrder>()
        val api = object : ProfileApi by backend {
            override suspend fun exchange(order: ExchangeOrder): AwardedSprite {
                requests += order
                val result = backend.exchange(order)
                if (requests.size == 1) throw SocketTimeoutException("receipt lost")
                return result
            }
        }
        val album = load(api)
        val before = requireNotNull(album.data)
        val saved = SavedStateHandle()
        val first = ExchangeModel(saved)
        choose(before, first)
        first.submit(api, album)
        assertTrue(first.error is SocketTimeoutException)
        first.chooseRarity("SR")
        assertEquals("R", first.rarity)
        val restored = ExchangeModel(SavedStateHandle(saved.keys().associateWith { saved.get<Any>(it) }))
        album.refresh()
        assertTrue(requests.first().input.materialSpriteIds.none { id -> album.data!!.sprites.any { it.spriteId == id } })
        restored.submit(api, album)
        assertEquals(2, requests.size)
        assertEquals(requests.first().key, requests.last().key)
        assertEquals(requests.first().input, requests.last().input)
        assertEquals(before.sprites.size - 2, album.data!!.sprites.size)
        assertEquals("owned", album.data!!.dex.cards.first { it.cardNo == restored.receipt!!.cardNo }.state)
        assertNull(restored.pending)
    }

    @Test fun F05_double_confirm_in_flight_only_sends_one_exchange() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        var calls = 0
        val api = object : ProfileApi by backend {
            override suspend fun exchange(order: ExchangeOrder): AwardedSprite {
                calls++
                entered.complete(Unit)
                release.await()
                return backend.exchange(order)
            }
        }
        val album = load(api)
        val model = ExchangeModel(SavedStateHandle())
        choose(album.data!!, model)
        val first = async { model.submit(api, album) }
        entered.await()
        model.submit(api, album)
        release.complete(Unit)
        first.await()
        assertEquals(1, calls)
        assertNotNull(model.receipt)
        assertNull(model.pending)
    }

    @Test fun F05_eleven_server_rejections_show_distinct_reasons_refresh_collection_and_clear_failed_order() = runBlocking {
        val reasons = listOf("MATERIAL_NOT_OWNED", "MATERIAL_CONSUMED", "MATERIAL_LEVEL", "MATERIAL_XP", "MATERIAL_ACTIVE",
            "MATERIAL_RARITY", "MATERIAL_COUNT", "MATERIAL_LAST_COPY", "TARGET_RARITY", "TARGET_UNSEEN", "TARGET_OWNED")
        val messages = mutableSetOf<Int>()
        for (reason in reasons) {
            var loads = 0
            val api = object : ProfileApi by backend {
                override suspend fun sprites(): SpriteList { loads++; return backend.sprites() }
                override suspend fun exchange(order: ExchangeOrder): AwardedSprite = throw ApiFailure(400, reason, "test")
            }
            val album = load(api)
            val model = ExchangeModel(SavedStateHandle())
            choose(album.data!!, model)
            model.submit(api, album)
            val failure = model.error as ApiFailure
            assertEquals(reason, failure.code)
            messages += failure.messageRes
            assertEquals(2, loads)
            assertNull(model.pending)
            assertTrue(model.materials.isEmpty())
        }
        assertEquals(11, messages.size)
    }

    @Test fun F05_set_active_updates_exact_instance_in_list_without_another_read() = runBlocking {
        var reads = 0
        val api = object : ProfileApi by backend {
            override suspend fun sprites(): SpriteList { reads++; return backend.sprites() }
        }
        val album = load(api)
        val data = requireNotNull(album.data)
        val selected = data.sprites.first { !it.active }
        SpriteDetailModel().activate(selected, album)
        assertEquals(listOf(selected.spriteId), album.filtered.filter { it.active }.map { it.spriteId })
        assertEquals(1, reads)
        assertEquals(selected.spriteId, backend.profile().profile.activeSprite?.spriteId)
    }

    @Test fun F05_sort_and_filter_keep_individuals_with_repeated_species_and_handle_timestamp_offsets() = runBlocking {
        val base = backend.sprites().sprites.first()
        val rows = listOf(
            base.copy(spriteId = "old", rarity = "R", level = 4, attribute = "水", obtainedAt = "2026-11-10T12:55:00+08:00"),
            base.copy(spriteId = "new", rarity = "SSR", level = 1, attribute = "钢", obtainedAt = "2026-11-10T05:15:00Z"),
            base.copy(spriteId = "mid", rarity = "SR", level = 3, attribute = "水", obtainedAt = "2026-11-10T05:00:00Z"))
        val model = load(object : ProfileApi by backend { override suspend fun sprites() = SpriteList(rows) })
        fun ids() = model.filtered.map { it.spriteId }
        assertEquals(listOf("new", "mid", "old"), ids())
        model.sort = AlbumSort.LEVEL
        assertEquals(listOf("old", "mid", "new"), ids())
        model.sort = AlbumSort.RECENT
        assertEquals(listOf("new", "mid", "old"), ids())
        model.attribute = "水"
        assertEquals(listOf("mid", "old"), ids())
        model.rarity = "SR"
        assertEquals(listOf("mid"), ids())
    }

    @Test fun F10_exchangeAndActiveIndividualEmitOnlyAfterConfirmedOperations() = runBlocking {
        val previous = Analytics.reporter
        val events = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(events::add)
        try {
            val album = load()
            val exchange = ExchangeModel(SavedStateHandle())
            choose(requireNotNull(album.data), exchange)
            assertTrue(events.isEmpty())
            exchange.submit(backend, album)
            exchange.submit(backend, album)
            val award = requireNotNull(exchange.receipt)
            album.activate(award.spriteId)
            assertEquals(listOf("exchange cardNo=" + award.cardNo, "sprite_selected"), events)
        } finally { Analytics.reporter = previous }
    }
}
