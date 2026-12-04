package cn.xueba.client

import android.app.Activity
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.platform.LocalContext
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.LifecycleEventObserver
import cn.xueba.client.feature.parent.RestRoute

@Composable
internal fun RestGuard(services: ClientServices, content: @Composable () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val usage = services.usage
    DisposableEffect(usage, lifecycle) {
        val observer = LifecycleEventObserver { _, _ ->
            usage.nativeVisible(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            usage.nativeVisible(false)
        }
    }
    val screenState = rememberSaveableStateHolder()
    if (!usage.showRest) {
        screenState.SaveableStateProvider(services.accountScope) { content() }
    } else {
        val window = (LocalContext.current as Activity).window
        DisposableEffect(window) {
            val bars = WindowCompat.getInsetsController(window, window.decorView)
            val previousBehavior = bars.systemBarsBehavior
            val insets = androidx.core.view.ViewCompat.getRootWindowInsets(window.decorView)
            val statusVisible = insets?.isVisible(WindowInsetsCompat.Type.statusBars()) != false
            val navigationVisible = insets?.isVisible(WindowInsetsCompat.Type.navigationBars()) != false
            bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(WindowInsetsCompat.Type.systemBars())
            onDispose {
                bars.systemBarsBehavior = previousBehavior
                if (statusVisible) bars.show(WindowInsetsCompat.Type.statusBars())
                if (navigationVisible) bars.show(WindowInsetsCompat.Type.navigationBars())
            }
        }
        RestRoute(services.api, services.accountScope, services.activeConfig.parentOptions, usage::extended)
    }
}
