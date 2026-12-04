package cn.xueba.client

import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.feature.onboarding.OnboardingRoute
import cn.xueba.client.core.assets.R as ArtR
import cn.xueba.client.core.ui.R as ThemeR
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout

@Composable
internal fun StartupRoute(model: StartupViewModel = viewModel()) {
    when (val state = model.state) {
        is StartupState.Login -> VariantLogin(state.sdkUnavailable, model::signIn)
        StartupState.Loading -> StartupPoster(null, model::retry)
        is StartupState.Error -> StartupPoster(state.message, model::retry, state.requestId)
        is StartupState.Home -> model.services?.let { services ->
            CompositionLocalProvider(LocalCompanionsEnabled provides state.profile.companionsEnabled) {
                RestGuard(services) { StudyHome(services, state.profile, model::openAccountSecurity, model::signOut) }
            }
        }
        is StartupState.Onboarding -> model.services?.let { services ->
            CompositionLocalProvider(LocalCompanionsEnabled provides state.profile.companionsEnabled) {
                RestGuard(services) {
                    OnboardingRoute(services.api, state.profile, services.activeConfig, services.accountScope, model::onboardingFinished)
                }
            }
        }
    }
}

@Composable
internal fun StartupPoster(error: Int?, retry: () -> Unit, requestId: String? = null) {
    Box(Modifier.fillMaxSize()) {
        Image(painterResource(ArtR.drawable.art_bg_loading), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            if (requestId != null) {
                Text(stringResource(R.string.start_request_id, requestId),
                    Modifier.align(Alignment.BottomEnd).background(MaterialTheme.colorScheme.surface, CircleShape)
                        .padding(horizontal = dimensionResource(ThemeR.dimen.spacing_sm)),
                    style = MaterialTheme.typography.labelSmall)
            }
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
                Image(painterResource(ArtR.drawable.art_logo_app), stringResource(R.string.app_name),
                    Modifier.fillMaxWidth(.36f).fillMaxHeight(.58f), contentScale = ContentScale.Fit)
                if (error == null) {
                    LinearProgressIndicator(Modifier.fillMaxWidth(.42f).height(dimensionResource(ThemeR.dimen.spacing_md)),
                        color = MaterialTheme.colorScheme.tertiary, trackColor = MaterialTheme.colorScheme.surface)
                }
                Text(stringResource(error ?: R.string.start_loading),
                    Modifier.background(MaterialTheme.colorScheme.surface, CircleShape)
                        .padding(horizontal = dimensionResource(ThemeR.dimen.spacing_lg), vertical = dimensionResource(ThemeR.dimen.spacing_xs)))
                if (error != null) {
                    XuebaPrimaryButton(stringResource(R.string.start_retry), retry, Modifier.fillMaxWidth(.30f))
                }
            }
        }
    }
}
