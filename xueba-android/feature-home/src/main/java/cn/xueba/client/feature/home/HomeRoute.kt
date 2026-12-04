package cn.xueba.client.feature.home

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import kotlinx.coroutines.launch

private enum class HomePanel { CARD, PICKER, WEEK, RESTRICTION, OFFLINE, GATE }

@Composable
fun HomeRoute(
    api: ProfileApi,
    accountKey: String,
    onNavigate: (HomeDestination) -> Unit,
    planCard: @Composable (TodayPlan) -> Unit,
    refreshKey: Int = 0,
    bookId: String? = null,
    welcomeStage: WelcomeStage = WelcomeStage.None,
    onParentHintDismiss: () -> Unit = {},
    reloadForestAssets: Boolean = false,
    highlightPlan: Boolean = false,
    onPlanHighlightDismiss: () -> Unit = {},
    onStreakLoaded: (Streak) -> Unit = {},
    openSpritePicker: Boolean = false,
    showPracticePreview: Boolean = false,
    onOpenSpriteDetails: (String) -> Unit,
    onProfileLoaded: (Profile) -> Unit = {}
) {
    val model = viewModel<HomeModel>(key = "home-$accountKey-$bookId-${System.identityHashCode(api)}") { HomeModel(api) }
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val sendStreak by rememberUpdatedState(onStreakLoaded)
    val sendProfile by rememberUpdatedState(onProfileLoaded)
    var retry by remember(model) { mutableIntStateOf(0) }
    LaunchedEffect(model, lifecycle, refreshKey, retry) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            model.refresh(reloadForestAssets)?.let { latest ->
                sendProfile(latest.profile)
                sendStreak(latest.streak)
            }
        }
    }
    val data = model.visibleData
    val prefs = LocalContext.current.getSharedPreferences("home_gestures", Context.MODE_PRIVATE)
    var guide by rememberSaveable(accountKey) { mutableStateOf(!prefs.getBoolean(accountKey, false)) }
    var panel by rememberSaveable(accountKey, openSpritePicker) {
        mutableStateOf(if (openSpritePicker) HomePanel.PICKER else null)
    }
    val planHintsAllowed = welcomeStage == WelcomeStage.None || welcomeStage == WelcomeStage.Plan
    val showGuide = planHintsAllowed && (guide || highlightPlan) && data != null && panel == null && (!data.plan.bookCompleted || highlightPlan)
    LaunchedEffect(showGuide) {
        if (showGuide) prefs.edit().putBoolean(accountKey, true).apply()
    }
    var checkingFun by remember(model) { mutableStateOf(false) }
    val clearHighlight by rememberUpdatedState(onPlanHighlightDismiss)
    val title = stringResource(R.string.home_title)
    Box(Modifier.fillMaxSize().semantics { contentDescription = title }.pointerInput(accountKey) {
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            waitForUpOrCancellation(pass = PointerEventPass.Final)
            guide = false
            clearHighlight()
        }
    }) {
        Image(painterResource(Art.drawable.art_bg_home), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            if (data == null) {
                val failure = model.error
                if (failure == null) LoadingState(Modifier.align(Alignment.Center))
                else NetworkErrorState({ retry++ }, Modifier.align(Alignment.Center),
                    (failure as? ApiFailure)?.requestId,
                    stringResource((failure as? ApiFailure)?.messageRes ?: cn.xueba.client.core.ui.R.string.ui_offline))
            } else {
                HomePlaza(data, showGuide, highlightPlan, showPracticePreview, planCard, model.usingCachedPlan, { retry++ },
                    showParentHint = welcomeStage == WelcomeStage.Parent, dismissParentHint = onParentHintDismiss,
                    onNavigate = { destination ->
                        Analytics.homeEntry(destination.name.lowercase())
                        guide = false
                        if (destination == HomeDestination.PARENT) panel = HomePanel.GATE
                        else onNavigate(destination)
                    },
                    onSprite = { Analytics.homeEntry("sprite"); panel = HomePanel.CARD },
                    onWeek = { Analytics.homeEntry("week"); panel = HomePanel.WEEK },
                    onFun = {
                        Analytics.homeEntry("fun")
                        if (model.usingCachedPlan) panel = HomePanel.OFFLINE
                        else if (!checkingFun) {
                            checkingFun = true
                            scope.launch {
                                try {
                                    when (model.checkFunPermission()?.allowed) {
                                        true -> onNavigate(HomeDestination.FUN)
                                        false -> panel = HomePanel.RESTRICTION
                                        null -> if (model.usingCachedPlan) panel = HomePanel.OFFLINE
                                    }
                                } finally {
                                    checkingFun = false
                                }
                            }
                        }
                    })
                val dismiss = { panel = null }
                when (panel) {
                    HomePanel.CARD -> data.active?.let { active ->
                        SpriteCard(active, dismiss, { panel = HomePanel.PICKER },
                            { dismiss(); onOpenSpriteDetails(active.spriteId) })
                    }
                    HomePanel.PICKER -> if (data.showCompanions) SpritePicker(data.sprites, model.selecting, model.selectionError, dismiss) { id ->
                        scope.launch {
                            if (model.selectSprite(id)) {
                                model.data?.let { sendProfile(it.profile) }
                                dismiss()
                            }
                        }
                    }
                    HomePanel.WEEK -> XuebaDialog(stringResource(R.string.home_streak), dismiss) {
                        Text(stringResource(R.string.home_total, data.streak.totalDays))
                        Text(stringResource(R.string.home_consecutive, data.streak.consecutiveDays))
                        WeekRow(data.streak.week, showDates = true)
                    }
                    HomePanel.OFFLINE -> XuebaDialog(stringResource(R.string.home_fun), dismiss) {
                        Text(stringResource(R.string.home_offline_fun))
                        XuebaPrimaryButton(stringResource(cn.xueba.client.core.ui.R.string.ui_retry), { dismiss(); retry++ })
                    }
                    HomePanel.RESTRICTION -> FunRestrictionDialog(data.permission?.reason.orEmpty(), dismiss,
                        { panel = HomePanel.GATE }, { dismiss(); onNavigate(HomeDestination.STUDY) })
                    HomePanel.GATE -> ParentVerificationDialog(dismiss) { dismiss(); onNavigate(HomeDestination.PARENT) }
                    null -> Unit
                }
            }
        }
    }
}
