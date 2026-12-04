package cn.xueba.client.feature.sprites

import androidx.compose.runtime.*
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.*
import kotlinx.coroutines.CancellationException

internal class ExchangeChoices(private val album: AlbumData, val rarity: String, val selected: List<String>) {
    val required = album.ratios[rarity] ?: 0
    val materials = album.sprites.filter { it.rarity == rarity }
    val targets = album.dex.cards.filter { it.rarity == rarity && it.state == "seen" }
    private val copies = materials.groupingBy { it.cardNo }.eachCount()
    private val used = materials.filter { it.spriteId in selected }.groupingBy { it.cardNo }.eachCount()

    // A trained or active copy can itself meet the requirement to retain one of its species.
    val available = materials.groupBy { it.cardNo }.values.sumOf { group ->
        minOf(group.size - 1, group.count { !it.active && it.level == 1 && it.xp == 0L })
    }
    val shortage = (required - available).coerceAtLeast(0)

    fun reason(sprite: Sprite): String? = when {
        sprite.rarity != rarity -> "MATERIAL_RARITY"
        sprite.active -> "MATERIAL_ACTIVE"
        sprite.level != 1 -> "MATERIAL_LEVEL"
        sprite.xp != 0L -> "MATERIAL_XP"
        copies.getOrDefault(sprite.cardNo, 0) - used.getOrDefault(sprite.cardNo, 0) +
            (if (sprite.spriteId in selected) 1 else 0) <= 1 -> "MATERIAL_LAST_COPY"
        sprite.spriteId !in selected && selected.size >= required -> "MATERIAL_COUNT"
        else -> null
    }

    fun ready(target: Int?) = required > 0 && selected.size == required &&
        selected.distinct().size == required &&
        selected.all { id -> materials.any { it.spriteId == id && reason(it) == null } } &&
        targets.any { it.cardNo == target }
}

/** A saved order is a confirmed write with an unknown outcome. Never replace its payload on retry. */
internal class ExchangeModel(private val saved: SavedStateHandle) : ViewModel() {
    companion object { private const val ORDER = "confirmedExchange" }
    private val restored = saved.get<ArrayList<String>>(ORDER)
    var pending by mutableStateOf(restored?.let { ExchangeOrder.restore(it.drop(2), it[1].toInt(), it[0]) })
        private set
    var rarity by mutableStateOf("R")
        private set
    var materials by mutableStateOf<List<String>>(emptyList())
        private set
    var target by mutableStateOf<Int?>(null)
        private set
    var confirming by mutableStateOf(false)
        private set
    var sending by mutableStateOf(false)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    var receipt by mutableStateOf<AwardedSprite?>(null)
        private set

    fun chooseRarity(value: String) {
        if (pending != null || value == rarity) return
        rarity = value
        resetDraft()
    }
    fun toggle(sprite: Sprite, data: AlbumData) {
        if (pending != null || confirming) return
        if (sprite.spriteId in materials) materials = materials - sprite.spriteId
        else if (ExchangeChoices(data, rarity, materials).reason(sprite) == null) materials = materials + sprite.spriteId
    }
    fun chooseTarget(card: DexCard) {
        if (pending == null && !confirming && card.rarity == rarity && card.state == "seen") target = card.cardNo
    }
    fun reconcile(data: AlbumData) {
        if (pending != null || sending) return
        val kept = mutableListOf<String>()
        for (id in materials) {
            val sprite = data.sprites.firstOrNull { it.spriteId == id } ?: continue
            if (ExchangeChoices(data, rarity, kept).reason(sprite) == null) kept += id
        }
        val choices = ExchangeChoices(data, rarity, kept)
        val validTarget = target?.takeIf { number -> choices.targets.any { it.cardNo == number } }
        if (materials != kept || target != validTarget || !choices.ready(validTarget)) confirming = false
        materials = kept
        target = validTarget
    }
    fun ask(data: AlbumData) {
        if (pending == null && ExchangeChoices(data, rarity, materials).ready(target)) confirming = true
    }
    fun dismiss() { confirming = false }
    fun clearMessage() { error = null; receipt = null }

    suspend fun submit(api: ProfileApi, album: AlbumModel) {
        if (sending) return
        val order = pending ?: run {
            val data = album.data ?: return
            if (!confirming || !ExchangeChoices(data, rarity, materials).ready(target)) return
            ExchangeOrder.confirmed(materials, requireNotNull(target)).also {
                saved[ORDER] = arrayListOf(it.key, it.input.targetCardNo.toString()).apply { addAll(it.input.materialSpriteIds) }
                pending = it
            }
        }
        confirming = false
        sending = true
        error = null
        try {
            receipt = api.exchange(order).also { Analytics.exchanged(it.cardNo) }
            forgetOrder()
            album.refresh()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
            if (failure is ApiFailure && failure.action == ErrorAction.REFRESH_COLLECTION) {
                forgetOrder()
                album.refresh()
            }
        } finally { sending = false }
    }

    private fun forgetOrder() {
        saved.remove<ArrayList<String>>(ORDER)
        pending = null
        resetDraft()
    }
    private fun resetDraft() {
        confirming = false
        materials = emptyList()
        target = null
    }
}
