package cn.xueba.client

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import cn.xueba.client.core.auth.LoginGateway
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.ProfileResult
import java.io.IOException
import kotlinx.coroutines.launch

internal sealed interface StartupState {
    data class Login(val sdkUnavailable: Boolean = false) : StartupState
    data object Loading : StartupState
    data class Error(val message: Int, val requestId: String? = null) : StartupState
    data class Onboarding(val profile: Profile) : StartupState
    data class Home(val profile: Profile) : StartupState
}

private const val ONBOARDING_COMPLETE = 6

internal suspend fun loadStartup(loadConfig: suspend () -> Unit, readProfile: suspend () -> ProfileResult): StartupState {
    return try {
        loadConfig()
        val profile = readProfile().profile
        if (profile.onboardingStep >= ONBOARDING_COMPLETE) StartupState.Home(profile)
        else StartupState.Onboarding(profile)
    } catch (failure: ApiFailure) {
        if (failure.status == 401) StartupState.Login() else StartupState.Error(failure.messageRes, failure.requestId)
    } catch (_: IOException) {
        StartupState.Error(R.string.start_offline)
    } catch (_: IllegalArgumentException) {
        StartupState.Error(R.string.start_invalid_response)
    }
}

internal class StartupViewModel(app: Application) : AndroidViewModel(app) {
    var state by mutableStateOf<StartupState>(StartupState.Login())
        private set
    private var login: LoginGateway? = null
    var services: ClientServices? = null
        private set

    fun signIn(gateway: LoginGateway) {
        if (state !is StartupState.Login) return
        state = StartupState.Loading
        viewModelScope.launch {
            val identity = gateway.signIn()
            if (identity == null) {
                state = StartupState.Login(sdkUnavailable = true)
                return@launch
            }
            lateinit var client: ClientServices
            client = ClientServices(getApplication(), identity) {
                // A late 401 for a previous user must not dismiss the current session.
                viewModelScope.launch {
                    if (services === client) {
                        client.close()
                        services = null
                        login = null
                        state = StartupState.Login()
                    }
                }
            }
            login = gateway
            services = client
            load(client)
        }
    }

    fun openAccountSecurity(activity: android.app.Activity): Boolean = login?.openAccountSecurity(activity) == true

    fun signOut() {
        services?.close()
        login?.signOut()
        login = null
        services = null
        state = StartupState.Login()
    }

    fun onboardingFinished(profile: Profile) {
        if (state !is StartupState.Onboarding || profile.onboardingStep < ONBOARDING_COMPLETE) return
        services?.guide?.arrive(profile.experimentGroup != "control", profile.role == "parent")
        state = StartupState.Home(profile)
    }

    override fun onCleared() { services?.close() }

    fun retry() {
        val client = services ?: return
        if (state !is StartupState.Error) return
        state = StartupState.Loading
        viewModelScope.launch { load(client) }
    }

    private suspend fun load(client: ClientServices) {
        val result = loadStartup(client::loadConfig, client.api::profile)
        if (services !== client) return
        if (result is StartupState.Login) {
            client.close()
            services = null
            login = null
        }
        if (result is StartupState.Onboarding) client.guide.begin()
        if (result is StartupState.Home) client.guide.arrive(result.profile.experimentGroup != "control", result.profile.role == "parent")
        state = result
    }
}
