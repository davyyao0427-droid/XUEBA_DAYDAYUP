package cn.xueba.client

import android.content.Context
import cn.xueba.client.feature.home.FirstHomeGuide
import cn.xueba.client.core.config.ConfigRepository
import cn.xueba.client.core.network.AppConfig
import cn.xueba.client.core.network.FakeScenario
import cn.xueba.client.core.network.Identity
import cn.xueba.client.core.network.IdentityProvider
import cn.xueba.client.core.network.ProfileApi
import java.io.File
import java.security.MessageDigest

data class SourceSettings(
    val simulated: Boolean = BuildConfig.USE_FAKE_DATA,
    val baseUrl: String = BuildConfig.API_BASE_URL,
    val scenario: FakeScenario = FakeScenario.NEW_USER,
)

class ClientServices(context: Context, internal val identity: IdentityProvider, private val sessionExpired: () -> Unit = {}) {
    internal val source = configuredSource(context)
    private val sourceKey = if (source.simulated) "fake-${source.scenario.name}" else source.baseUrl
    val accountScope = accountScope(sourceKey, identity.current())
    private val guidePrefs = context.getSharedPreferences("first_home_guide", Context.MODE_PRIVATE)
    val guide = FirstHomeGuide(guidePrefs.getString(accountScope, null)) {
        guidePrefs.edit().putString(accountScope, it).apply()
    }
    val api = if (source.simulated) {
        ProfileApi.fake(source.scenario, (identity.current() as? Identity.Local)?.experimentGroup ?: "full",
            File(context.filesDir, "fake-study-$accountScope.json"))
    } else {
        ProfileApi.live(source.baseUrl, identity, sessionExpired)
    }

    internal fun expireSession() = sessionExpired()

    lateinit var activeConfig: AppConfig
        private set

    private val usageDelegate = lazy {
        UsageHeartbeat(kotlinx.coroutines.MainScope(), activeConfig.heartbeatSeconds, { api.heartbeat().needsRest })
    }

    internal val usage by usageDelegate
    internal fun close() {
        if (usageDelegate.isInitialized()) usage.close()
    }

    suspend fun loadConfig() {
        activeConfig = config.load()
    }

    val config = ConfigRepository(api, File(context.filesDir, "config-${digest(sourceKey)}.json"))
}

private fun digest(value: String): String = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
    .joinToString("") { "%02x".format(it) }

internal fun accountScope(source: String, identity: Identity): String {
    val owner = when (identity) {
        is Identity.Local -> "local/${identity.userId}/${identity.experimentGroup.orEmpty()}"
        is Identity.Bearer -> "sdk/${identity.accountId}"
    }
    return digest("$source\u0000$owner")
}
