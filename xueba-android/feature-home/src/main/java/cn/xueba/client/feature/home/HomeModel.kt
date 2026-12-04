package cn.xueba.client.feature.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

enum class HomeDestination { FUN, STUDY, ALBUM, PARENT, TEXTBOOK, SETTINGS, PROMOTION, PRACTICE_PREVIEW }

internal data class HomeData(
    val profile: Profile,
    val plan: TodayPlan,
    val streak: Streak,
    val promotionVisible: Boolean,
    val sprites: List<Sprite>,
    val permission: FunPermission?,
    val balls: Balls? = null,
    val dex: Dex? = null
) {
    val active: Sprite? get() = sprites.find { it.spriteId == profile.activeSprite?.spriteId }
        ?: sprites.find { it.active }
    val showCompanions: Boolean get() = profile.experimentGroup != "control"
}

internal class HomeModel(private val api: ProfileApi) : ViewModel() {
    var data by mutableStateOf<HomeData?>(null)
        private set
    var error by mutableStateOf<Exception?>(null)
        private set
    val usingCachedPlan: Boolean get() = data != null && (error is IOException || (error as? ApiFailure)?.status == 503)
    val visibleData: HomeData? get() = when {
        error == null -> data
        usingCachedPlan -> data?.copy(permission = null)
        else -> null
    }
    var selectionError by mutableStateOf<Exception?>(null)
        private set
    var selecting by mutableStateOf(false)
        private set
    private val lock = Mutex()

    suspend fun refresh(afterForest: Boolean = false): HomeData? = lock.withLock {
        try {
            val updated = coroutineScope {
                val plan = async { api.today() }
                val streak = async { api.streak() }
                val promotion = async { api.config().promotion.visible }
                val profile = api.profile().profile
                // The control group does not have access to either of these endpoints.
                val fetchForestAssets = afterForest && profile.experimentGroup != "control"
                val balls = async { if (fetchForestAssets) api.balls() else data?.balls }
                val dex = async { if (fetchForestAssets) api.dex() else data?.dex }
                val sprites = async { if (profile.experimentGroup == "control") emptyList() else api.sprites().sprites }
                val permission = if (profile.experimentGroup == "control") null else api.permission()
                HomeData(profile, plan.await(), streak.await(), promotion.await(), sprites.await(), permission, balls.await(), dex.await())
            }
            data = updated
            error = null
            updated
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
            null
        }
    }

    suspend fun checkFunPermission(): FunPermission? = lock.withLock {
        val current = visibleData?.takeIf { it.showCompanions } ?: return@withLock null
        try {
            val fresh = api.entryPermission()
            data = current.copy(permission = fresh)
            fresh
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
            null
        }
    }

    suspend fun selectSprite(id: String): Boolean = lock.withLock {
        val current = data ?: return@withLock false
        val selected = current.sprites.find { it.spriteId == id } ?: return@withLock false
        if (current.active?.spriteId == id) return@withLock true
        selecting = true
        try {
            val receipt = api.selectSprite(SpriteSelection(id))
            check(receipt.spriteId == id)
            Analytics.spriteSelected()
            // A successful PUT acknowledges exactly this instance. Publish all consumers together.
            val active = ActiveSprite(id, selected.cardNo, selected.level, selected.xp, selected.questions)
            data = current.copy(profile = current.profile.copy(activeSprite = active),
                sprites = current.sprites.map { it.copy(active = it.spriteId == id) })
            selectionError = null
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            selectionError = failure
            false
        } finally {
            selecting = false
        }
    }
}
