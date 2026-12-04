package cn.xueba.client

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import cn.xueba.client.core.auth.CompanyLoginGateway
import cn.xueba.client.core.auth.LoginGateway

@Composable
internal fun VariantLogin(sdkUnavailable: Boolean, signIn: (LoginGateway) -> Unit) {
    if (sdkUnavailable) {
        StartupPoster(R.string.start_login_unavailable, { signIn(CompanyLoginGateway()) })
    } else {
        LaunchedEffect(Unit) { signIn(CompanyLoginGateway()) }
    }
}

internal fun configuredSource(@Suppress("UNUSED_PARAMETER") context: Context) = SourceSettings()
