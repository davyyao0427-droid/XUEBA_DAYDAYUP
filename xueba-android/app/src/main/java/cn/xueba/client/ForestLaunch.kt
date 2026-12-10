package cn.xueba.client

import android.app.Activity
import android.app.ActivityManager
import android.content.Intent
import android.os.Build
import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.ForestFakeEndpoint
import cn.xueba.client.core.network.Identity
import cn.xueba.client.game.LaunchStore
import cn.xueba.client.game.Preparation
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.util.Locale

internal class ForestLaunch(private val services: ClientServices) : ViewModel() {
    private var endpoint: ForestFakeEndpoint? = null
    var playing by mutableStateOf(false)
        private set

    suspend fun prepare(activity: Activity, team: Preparation): Intent? {
        if (playing) return null
        playing = true
        services.usage.beginGame()
        val device = deviceInfo(activity)
        return withContext(Dispatchers.IO) {
            val identity = services.identity.current()
            val simulated = if (services.source.simulated) ForestFakeEndpoint(services.api) else null
            endpoint = simulated
            val payload = forestPayload(team, identity, simulated?.baseUrl ?: services.source.baseUrl, simulated?.session, device)
            forestIntent(activity, payload, services.usage) {
                simulated?.session ?: when (identity) {
                    is Identity.Local -> identity.userId
                    is Identity.Bearer -> (services.identity.refresh() as? Identity.Bearer)
                        ?.takeIf { it.accountId == identity.accountId }?.session
                        ?: run { services.expireSession(); error("Session expired") }
                }
            }
        }
    }

    fun end(activity: Activity) {
        LaunchStore(activity.filesDir).clear()
        endpoint?.close()
        endpoint = null
        playing = false
        services.usage.endGame()
    }

    override fun onCleared() { endpoint?.close(); services.usage.endGame() }
}

internal fun forestPayload(team: Preparation, identity: Identity, apiBase: String, simulatedSession: String?,
                           device: JsonObject): JsonObject = buildJsonObject {
    val sprite = requireNotNull(team.profile.activeSprite)
    val local = identity as? Identity.Local
    val bearer = identity as? Identity.Bearer
    put("userId", local?.userId ?: requireNotNull(bearer).accountId)
    put("session", simulatedSession ?: local?.userId ?: requireNotNull(bearer).session)
    put("authMode", if (simulatedSession == null && local != null) "local" else "bearer")
    put("apiBase", apiBase)
    put("entry", "plaza")
    put("trainerId", team.profile.trainerId ?: "blue")
    put("skinId", team.profile.skinId ?: "classic")
    putJsonObject("activeSprite") { put("cardNo", sprite.cardNo); put("level", sprite.level) }
    team.balls?.let { putJsonObject("balls") { put("advanced", it.advanced); put("master", it.master) } }
    device.forEach { (key, value) -> put(key, value) }
}

@Suppress("DEPRECATION")
internal fun deviceInfo(activity: Activity): JsonObject {
    val ram = ActivityManager.MemoryInfo().also { activity.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
    val unit = 1L shl 30
    val insets = activity.window.decorView.rootWindowInsets
    val cutout = if (Build.VERSION.SDK_INT >= 28) insets?.displayCutout else null
    return buildJsonObject {
        put("deviceTier", when { ram.totalMem < 4 * unit -> "low"; ram.totalMem <= 8 * unit -> "medium"; else -> "high" })
        put("displayDensity", activity.resources.displayMetrics.density)
        putJsonObject("safeArea") {
            put("left", maxOf(insets?.stableInsetLeft ?: 0, cutout?.safeInsetLeft ?: 0))
            put("right", maxOf(insets?.stableInsetRight ?: 0, cutout?.safeInsetRight ?: 0))
            put("top", maxOf(insets?.stableInsetTop ?: 0, cutout?.safeInsetTop ?: 0))
            put("bottom", maxOf(insets?.stableInsetBottom ?: 0, cutout?.safeInsetBottom ?: 0))
        }
        put("locale", Locale.getDefault().toLanguageTag())
        put("buildInfo", BuildConfig.VERSION_NAME)
    }
}
