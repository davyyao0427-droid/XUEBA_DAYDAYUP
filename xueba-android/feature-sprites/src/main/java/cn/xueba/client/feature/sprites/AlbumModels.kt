package cn.xueba.client.feature.sprites

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Instant

internal enum class AlbumSort(val label: Int) {
    RARITY(R.string.album_rarity), LEVEL(R.string.album_level_label), RECENT(R.string.album_obtained)
}

internal data class AlbumData(val sprites: List<Sprite>, val dex: Dex, val balls: Balls,
                              val ratios: Map<String, Int>, val profile: Profile)

internal class AlbumModel(private val api: ProfileApi) : ViewModel() {
    var data by mutableStateOf<AlbumData?>(null)
        private set
    var loadError by mutableStateOf<Exception?>(null)
        private set
    var sort by mutableStateOf(AlbumSort.RARITY)
    var rarity by mutableStateOf<String?>(null)
    var attribute by mutableStateOf<String?>(null)
    private val changes = Mutex()

    val filtered: List<Sprite> get() {
        val rows = data?.sprites.orEmpty().filter {
            (rarity == null || it.rarity == rarity) && (attribute == null || it.attribute == attribute)
        }
        return when (sort) {
            AlbumSort.RARITY -> rows.sortedByDescending { listOf("R", "SR", "SSR").indexOf(it.rarity) }
            AlbumSort.LEVEL -> rows.sortedByDescending { it.level }
            AlbumSort.RECENT -> rows.sortedByDescending { Instant.parse(it.obtainedAt) }
        }
    }

    suspend fun refresh() = changes.withLock {
        try {
            data = coroutineScope {
                val sprites = async { api.sprites().sprites }
                val dex = async { api.dex() }
                val balls = async { api.balls() }
                val ratios = async { api.config().exchangeRatio }
                AlbumData(sprites.await(), dex.await(), balls.await(), ratios.await(), api.profile().profile)
            }
            loadError = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            loadError = failure
        }
    }

    suspend fun activate(id: String) = changes.withLock {
        val current = requireNotNull(data)
        require(current.sprites.any { it.spriteId == id })
        val receipt = api.selectSprite(SpriteSelection(id))
        check(receipt.spriteId == id)
        if (current.sprites.none { it.active && it.spriteId == id }) Analytics.spriteSelected()
        data = current.copy(sprites = current.sprites.map { it.copy(active = it.spriteId == id) })
    }
}

internal class SpriteDetailModel : ViewModel() {
    var saving by mutableStateOf(false)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set

    suspend fun activate(sprite: Sprite, album: AlbumModel) {
        if (saving || sprite.active) return
        saving = true
        error = null
        try { album.activate(sprite.spriteId) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) { error = failure }
        finally { saving = false }
    }
    fun clearError() { error = null }
}

internal class DexModel : ViewModel() {
    var showRules by mutableStateOf(false)
}
