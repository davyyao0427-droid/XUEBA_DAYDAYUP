package cn.xueba.client.game

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.*
import kotlinx.coroutines.CancellationException
import java.io.IOException

data class Preparation(val profile: Profile, val sprites: List<Sprite>, val balls: Balls?) {
    val active get() = sprites.find { it.spriteId == profile.activeSprite?.spriteId }
}

internal class PreparationModel(private val api: ProfileApi) : ViewModel() {
    var data by mutableStateOf<Preparation?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var offline by mutableStateOf(false)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    var restriction by mutableStateOf<String?>(null)
        private set

    suspend fun load(initial: Profile) = operate {
        restriction = null
        offline = false
        data = Preparation(initial, emptyList(), null)
        if (!allowed()) return@operate
        val profile = api.profile().profile
        val sprites = api.sprites().sprites
        data = Preparation(profile, sprites, null)
        data = Preparation(profile, sprites, api.balls())
    }

    suspend fun select(id: String): Boolean {
        val current = data ?: return false
        val sprite = current.sprites.find { it.spriteId == id } ?: return false
        return operate {
            check(api.selectSprite(SpriteSelection(id)).spriteId == id)
            if (current.profile.activeSprite?.spriteId != id) Analytics.spriteSelected()
            val active = ActiveSprite(id, sprite.cardNo, sprite.level, sprite.xp, sprite.questions)
            data = current.copy(profile = current.profile.copy(activeSprite = active),
                sprites = current.sprites.map { it.copy(active = it.spriteId == id) })
        }
    }

    // Both entry points checked permission before navigating here. A later transport failure
    // requires an explicit press on the visible offline state before launching.
    suspend fun start(): Preparation? {
        val current = data?.takeIf { it.profile.activeSprite != null } ?: return null
        if (busy || restriction != null) return null
        val acknowledged = offline
        var launch = false
        val ok = operate { launch = allowed() }
        restriction?.let(Analytics::plazaPreflightDenied)
        return current.takeIf { (ok && launch) || (!ok && acknowledged && offline && restriction == null && error == null) }
    }

    private suspend fun allowed(): Boolean {
        val permission = api.entryPermission()
        restriction = if (permission.allowed) null else permission.reason.orEmpty()
        return permission.allowed
    }

    private suspend fun operate(work: suspend () -> Unit): Boolean {
        if (busy) return false
        busy = true
        error = null
        return try {
            work()
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            when {
                failure is ApiFailure && failure.action == ErrorAction.SHOW_RESTRICTION -> restriction = failure.code
                failure is IOException || (failure as? ApiFailure)?.status == 503 -> offline = true
                else -> error = failure
            }
            false
        } finally {
            busy = false
        }
    }
}

fun shouldHighlightPlan(reason: String?) = reason == "study"
