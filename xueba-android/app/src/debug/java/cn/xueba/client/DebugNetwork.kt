package cn.xueba.client

import android.app.Application
import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.R as ThemeR
import java.io.IOException
import java.net.URI
import kotlinx.coroutines.launch

internal fun configuredSource(context: Context) = DebugSources(context).settings()

internal class DebugSources(private val context: Context) {
    private val prefs = context.getSharedPreferences("debug_sources", Context.MODE_PRIVATE)
    fun settings() = SourceSettings(
        prefs.getBoolean("fake", BuildConfig.USE_FAKE_DATA),
        prefs.getString("url", BuildConfig.API_BASE_URL) ?: BuildConfig.API_BASE_URL,
        FakeScenario.entries.firstOrNull { it.name == prefs.getString("scenario", null) } ?: FakeScenario.NEW_USER,
    )

    fun apply(settings: SourceSettings): ClientServices {
        prefs.edit().putBoolean("fake", settings.simulated).putString("url", settings.baseUrl)
            .putString("scenario", settings.scenario.name).apply()
        return ClientServices(context, object : IdentityProvider {
            override fun current() = Identity.Local("20201")
            override fun refresh(): Identity? = null
        })
    }
}

private fun localEndpoint(value: String): Boolean {
    val uri = runCatching { URI(value) }.getOrNull() ?: return false
    return uri.scheme in setOf("http", "https") &&
        uri.host in setOf("localhost", "127.0.0.1", "[::1]", "10.0.2.2") &&
        (uri.port == -1 || uri.port in 1..65535) && uri.rawAuthority?.endsWith(":") == false &&
        uri.userInfo == null && uri.query == null && uri.fragment == null && uri.path in setOf("", "/")
}

internal class DebugNetworkViewModel(app: Application) : AndroidViewModel(app) {
    private val sources = DebugSources(app)
    var selection by mutableStateOf(sources.settings())
        private set
    var result by mutableStateOf("")
        private set
    var pending by mutableStateOf(false)
        private set
    val validUrl get() = localEndpoint(selection.baseUrl.trim())

    fun select(value: SourceSettings) {
        selection = value
        result = ""
    }

    fun apply() {
        if (pending || (!selection.simulated && !validUrl)) return
        val endpoint = if (validUrl) selection.baseUrl.trim().trimEnd('/') else sources.settings().baseUrl
        val settings = selection.copy(baseUrl = endpoint)
        pending = true
        result = ""
        viewModelScope.launch {
            val context = getApplication<Application>()
            try {
                val config = sources.apply(settings).config.load()
                result = context.getString(R.string.debug_success, config.version)
            } catch (error: ApiFailure) {
                result = context.getString(error.messageRes) + " · " + error.requestId
            } catch (_: IOException) {
                result = context.getString(R.string.debug_offline)
            } catch (_: IllegalArgumentException) {
                result = context.getString(R.string.debug_invalid_response)
            } finally {
                pending = false
            }
        }
    }
}

@Composable
internal fun DebugNetwork(model: DebugNetworkViewModel = viewModel()) {
    val selection = model.selection
    val pending = model.pending
    val valid = model.validUrl
    val gap = dimensionResource(ThemeR.dimen.spacing_sm)
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(gap)) {
        Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
            listOf(false to R.string.debug_live, true to R.string.debug_fake).forEach { (option, label) ->
                FilterChip(selected = selection.simulated == option, enabled = !pending, onClick = { model.select(selection.copy(simulated = option)) },
                    label = { Text(stringResource(label)) })
            }
        }
        if (selection.simulated) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                listOf(FakeScenario.NEW_USER to R.string.debug_new, FakeScenario.RETURNING to R.string.debug_returning,
                    FakeScenario.PARENT_LIMITED to R.string.debug_limited).forEach { (value, label) ->
                    FilterChip(selected = selection.scenario == value, enabled = !pending,
                        onClick = { model.select(selection.copy(scenario = value)) }, label = { Text(stringResource(label)) })
                }
            }
        } else {
            OutlinedTextField(selection.baseUrl, { model.select(selection.copy(baseUrl = it)) }, enabled = !pending, singleLine = true,
                isError = !valid, label = { Text(stringResource(R.string.debug_url)) },
                supportingText = if (!valid) ({ Text(stringResource(R.string.debug_bad_url)) }) else null)
        }
        Button(enabled = !pending && (selection.simulated || valid), onClick = model::apply) {
            Text(stringResource(R.string.debug_apply))
        }
        if (model.result.isNotEmpty()) Text(model.result)
    }
}
