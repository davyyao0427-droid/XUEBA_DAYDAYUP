package cn.xueba.client.feature.settings

import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as ThemeR
import kotlinx.coroutines.launch

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun SettingsRoute(
    api: ProfileApi, accountKey: String, onBack: () -> Unit,
    onAccountSecurity: () -> Unit, onSignOut: () -> Unit, onProfileChanged: (Profile) -> Unit = {}
) {
    val context = LocalContext.current.applicationContext
    val version = remember(context) {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    }
    val scope = rememberCoroutineScope()
    val serviceKey = "$accountKey-${System.identityHashCode(api)}"
    val trainer = viewModel<TrainerModel>(key = "settings-trainer-$serviceKey") { TrainerModel(api) }
    val feedback = viewModel<FeedbackModel>(key = "settings-feedback-$serviceKey") { FeedbackModel(api) }
    val cache = viewModel<CacheModel>(key = "settings-cache") { CacheModel(SettingsCache(context.cacheDir)) }
    var page by rememberSaveable(accountKey) { mutableStateOf<SettingEntry?>(null) }
    var confirmation by rememberSaveable(accountKey) { mutableStateOf<SettingEntry?>(null) }
    var group by rememberSaveable(accountKey) { mutableStateOf(SettingGroup.ACCOUNT) }
    val listState = rememberLazyListState()
    val goBack = { if (page == null) onBack() else page = null }
    BackHandler(onBack = goBack)
    LaunchedEffect(page, serviceKey) {
        when (page) {
            null -> cache.refresh()
            SettingEntry.TRAINER -> trainer.load()
            else -> Unit
        }
    }
    val snackbar = remember { SnackbarHostState() }
    val cacheNotice = when {
        cache.failure != null -> stringResource(R.string.settings_cache_error)
        cache.cleared -> stringResource(R.string.settings_cache_done)
        else -> null
    }
    LaunchedEffect(cacheNotice) { if (cacheNotice != null && page == null) snackbar.showSnackbar(cacheNotice) }
    val background = lerp(colorResource(ThemeR.color.design_surface), colorResource(ThemeR.color.design_text), .065f)
    Box(Modifier.fillMaxSize().background(background).semantics { testTagsAsResourceId = true }.testTag("f09_settings")) {
        XuebaSafeArea {
            val item = page
            when (item) {
                null -> SettingsList(group, listState, version,
                    cache.bytes?.let { Formatter.formatShortFileSize(context, it) }, cache.busy, goBack,
                    onGroup = { next ->
                        group = next
                        scope.launch { listState.animateScrollToItem(SettingEntry.entries.indexOfFirst { it.group == next }) }
                    },
                    onEntry = { destination ->
                        when (destination) {
                            SettingEntry.SECURITY -> onAccountSecurity()
                            SettingEntry.CACHE, SettingEntry.LOGOUT -> confirmation = destination
                            else -> {
                                if (destination == SettingEntry.FEEDBACK) feedback.reset()
                                page = destination
                            }
                        }
                    })
                SettingEntry.TRAINER -> TrainerPage(trainer, goBack) { result ->
                    onProfileChanged(result)
                    page = null
                }
                SettingEntry.FEEDBACK -> FeedbackPage(feedback, goBack)
                else -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
                    SettingsHeader(stringResource(item.label), goBack)
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        XuebaCard(Modifier.fillMaxWidth(.68f)) {
                            if (item == SettingEntry.VERSION) {
                                Text(context.applicationInfo.loadLabel(context.packageManager).toString(),
                                    fontWeight = FontWeight.Bold, fontSize = xuebaLayout().titleSize)
                                Text(stringResource(R.string.settings_version_value, version))
                            } else {
                                Text(stringResource(R.string.settings_privacy_pending),
                                    Modifier.padding(xuebaLayout().panelGap), fontSize = settingType(ThemeR.dimen.typography_body))
                            }
                        }
                    }
                }
            }
            SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
        }
    }
    confirmation?.let { action ->
        XuebaDialog(stringResource(action.label), onDismiss = { confirmation = null }) {
            Text(stringResource(if (action == SettingEntry.CACHE) R.string.settings_cache_confirm else R.string.settings_logout_confirm),
                Modifier.padding(xuebaLayout().panelGap), fontSize = settingType(ThemeR.dimen.typography_body))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
                XuebaSecondaryButton(stringResource(R.string.settings_cancel), { confirmation = null }, Modifier.weight(1f))
                XuebaPrimaryButton(stringResource(R.string.settings_confirm), {
                    if (confirmation == action) {
                        confirmation = null
                        if (action == SettingEntry.CACHE) scope.launch { cache.refresh(clear = true) }
                        else onSignOut()
                    }
                }, Modifier.weight(1f))
            }
        }
    }
}

@Composable
internal fun SettingsHeader(title: String, onBack: () -> Unit) {
    val layout = xuebaLayout()
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        IconButton(onClick = onBack,
            modifier = Modifier.size(layout.buttonHeight).background(colorResource(ThemeR.color.design_accent),
                RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_button)))) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.settings_back))
        }
        Text(title, fontWeight = FontWeight.Bold, fontSize = layout.titleSize, color = colorResource(ThemeR.color.design_text))
    }
}

@Composable
internal fun SettingsLoading(failure: Exception?, retry: () -> Unit) {
    if (failure == null) LoadingState()
    else NetworkErrorState(retry, requestId = (failure as? ApiFailure)?.requestId,
        message = stringResource((failure as? ApiFailure)?.messageRes ?: ThemeR.string.ui_offline))
}

@Composable
internal fun SettingsErrorLabel(failure: Exception) {
    val apiError = failure as? ApiFailure
    Text(stringResource(apiError?.messageRes ?: ThemeR.string.ui_offline), color = colorResource(ThemeR.color.design_error),
        fontSize = settingType(ThemeR.dimen.typography_label))
    if (!apiError?.requestId.isNullOrBlank()) {
        Text(stringResource(ThemeR.string.ui_request_id, apiError.requestId), fontSize = settingType(ThemeR.dimen.typography_caption))
    }
}
