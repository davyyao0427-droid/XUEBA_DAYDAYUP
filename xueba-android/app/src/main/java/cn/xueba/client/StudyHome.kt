package cn.xueba.client

import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.game.PreparationRoute
import cn.xueba.client.game.shouldHighlightPlan
import cn.xueba.client.feature.`fun`.R as FunR
import kotlinx.coroutines.CancellationException
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.entryPermission
import cn.xueba.client.feature.settings.BookSwitchDialog
import cn.xueba.client.feature.settings.SettingsRoute
import cn.xueba.client.feature.parent.ParentCenterRoute
import cn.xueba.client.feature.sprites.SpriteAlbumRoute
import cn.xueba.client.core.ui.XuebaDialog
import kotlinx.coroutines.launch
import cn.xueba.client.core.network.Streak
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import cn.xueba.client.feature.home.WelcomeStage
import cn.xueba.client.feature.onboarding.OnboardingFunPrompt
import cn.xueba.client.feature.home.HomeDestination
import cn.xueba.client.feature.home.FunRestrictionDialog
import cn.xueba.client.core.ui.ParentVerificationDialog
import cn.xueba.client.feature.home.HomeRoute
import cn.xueba.client.feature.practice.HomeWithPkResult
import cn.xueba.client.feature.practice.PkJournal
import cn.xueba.client.feature.practice.VocabRoute
import cn.xueba.client.feature.practice.PkRoute
import cn.xueba.client.feature.practice.PkSyncHost
import cn.xueba.client.feature.plan.StudyHubRoute
import cn.xueba.client.feature.plan.TodayPlanCard
import cn.xueba.client.feature.streak.CheckInCelebrations
import cn.xueba.client.feature.streak.CheckInInbox
import cn.xueba.client.core.network.ApiFailure
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal fun HomeDestination?.visibleFor(profile: Profile) = takeUnless {
    !profile.companionsEnabled && (it == HomeDestination.FUN || it == HomeDestination.ALBUM)
}

@Composable
internal fun StudyHome(services: ClientServices, initialProfile: Profile, onAccountSecurity: (Activity) -> Boolean,
                       onSignOut: () -> Unit) = key(services.accountScope) {
    val context = LocalContext.current.applicationContext
    val journal = remember(services) { PkJournal(context, services.api, services.accountScope) }
    DisposableEffect(journal) { onDispose { journal.close() } }
    val inbox = remember(services) { CheckInInbox(context, services.accountScope) }
    var practiceType by rememberSaveable { mutableStateOf<String?>(null) }
    val guide = services.guide
    var homeReady by remember(services) { mutableStateOf(false) }
    var destination by rememberSaveable {
        mutableStateOf(if (guide.stage == WelcomeStage.Preparing) HomeDestination.FUN else null)
    }
    // Verification is scoped to this visit. Android can restore a destination after process death.
    var parentVerified by remember(services) { mutableStateOf(false) }
    val openParent: () -> Unit = { parentVerified = true; destination = HomeDestination.PARENT }
    var bookPicker by rememberSaveable { mutableStateOf(false) }
    var accountUnavailable by rememberSaveable { mutableStateOf(false) }
    val chooseBook: () -> Unit = { bookPicker = true }
    var openPicker by rememberSaveable { mutableStateOf(false) }
    var detailId by rememberSaveable { mutableStateOf<String?>(null) }
    var unitId by rememberSaveable { mutableStateOf<String?>(null) }
    var unitNo by rememberSaveable { mutableStateOf<Int?>(null) }
    var planBlocked by rememberSaveable { mutableStateOf(false) }
    var profile by remember { mutableStateOf(initialProfile) }
    var streak by remember { mutableStateOf<Streak?>(null) }
    var refresh by remember { mutableIntStateOf(0) }
    var highlightPlan by rememberSaveable { mutableStateOf(false) }
    var reloadForestAssets by rememberSaveable { mutableStateOf(false) }
    var forestMessage by rememberSaveable { mutableIntStateOf(0) }
    val forest = viewModel<ForestLaunch>(key = "forest-${services.accountScope}-${System.identityHashCode(services)}") { ForestLaunch(services) }
    val activity = LocalContext.current as Activity
    val scope = rememberCoroutineScope()
    val home: () -> Unit = {
        guide.leavePreparation(profile.role == "parent")
        parentVerified = false
        practiceType = null
        unitId = null
        detailId = null
        planBlocked = false
        destination = null
        openPicker = false
        streak = null
        refresh++
    }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        forest.end(activity)
        reloadForestAssets = true
        val ok = result.resultCode == Activity.RESULT_OK
        highlightPlan = ok && shouldHighlightPlan(result.data?.getStringExtra("reason"))
        if (!ok) forestMessage = FunR.string.fun_interrupted
        home()
    }

    PkSyncHost(journal) { sessionId, receipt ->
        streak = null
        withContext(Dispatchers.IO) { inbox.record(sessionId, receipt) }
        refresh++
    }

    val changeSprite = { home(); openPicker = true }
    val openAlbum = { home(); destination = HomeDestination.ALBUM }
    val selected = destination.visibleFor(profile)
    val hub: () -> Unit = {
        destination = HomeDestination.STUDY
        unitId = null
        practiceType = null
        refresh++
    }
    val vocabUnit = unitId
    when {
        practiceType != null -> PkRoute(journal, profile, practiceType == "replayPk",
            if (selected == HomeDestination.STUDY) hub else home, changeSprite, openAlbum)
        selected == HomeDestination.STUDY && vocabUnit != null ->
            VocabRoute(services.api, journal, profile, vocabUnit, unitNo, hub, home, changeSprite, openAlbum,
                onPlanBlocked = { planBlocked = true; hub() })
        selected == HomeDestination.STUDY -> {
            key(profile.bookId) {
                StudyHubRoute(services.api, services.accountScope, profile, journal::hasDailySession, home,
                    onSwitchBook = chooseBook, onParent = openParent,
                    onPractice = { practiceType = it },
                    onVocabulary = { unit -> unitNo = unit.unitNo; unitId = unit.unitId },
                    planBlockedOnReturn = planBlocked, onPlanBlockShown = { planBlocked = false },
                    hasUnfinishedVocabulary = journal::hasUnfinishedVocabulary)
            }
            LaunchedEffect(services, refresh) {
                streak = try { services.api.streak() } catch (_: IOException) { null } catch (_: ApiFailure) { null }
            }
            streak?.let { CheckInCelebrations(inbox, it) }
        }
        selected == HomeDestination.ALBUM -> AlbumDestination(services, detailId, home, onStudy = hub,
            onParent = openParent) { currentProfile ->
            profile = currentProfile
            destination = HomeDestination.FUN
        }
        selected == HomeDestination.FUN -> PreparationRoute(services.api, services.accountScope, profile, forest.playing,
            onBack = home, onParent = openParent, onStudy = hub) { team ->
            scope.launch {
                try {
                    forest.prepare(activity, team)?.let {
                        launcher.launch(it)
                        guide.enterForest()
                    }
                } catch (cancelled: CancellationException) {
                    forest.end(activity)
                    throw cancelled
                } catch (_: Exception) {
                    forest.end(activity)
                    forestMessage = FunR.string.fun_launch_error
                }
            }
        }
        selected == HomeDestination.SETTINGS -> SettingsRoute(services.api, services.accountScope, home,
            onAccountSecurity = { if (!onAccountSecurity(activity)) accountUnavailable = true },
            onSignOut = onSignOut, onProfileChanged = { profile = it; refresh++ })
        selected == HomeDestination.PARENT -> {
            if (parentVerified) ParentCenterRoute(services.api, services.accountScope, services.activeConfig.parentOptions,
                BuildConfig.SUPPORT_CONTACT.takeIf(String::isNotBlank), home)
            else ParentVerificationDialog(home, openParent)
        }
        selected == HomeDestination.PRACTICE_PREVIEW -> VariantPracticePreview(profile, home)
        selected != null -> FutureDestination(selected, home)
        else -> HomeWithPkResult(journal, profile, home, { practiceType = it }, changeSprite, openAlbum,
            onVocab = { id, _ ->
                if (unitId != id) unitNo = null
                unitId = id
                destination = HomeDestination.STUDY
            }) {
            HomeRoute(api = services.api, accountKey = services.accountScope, bookId = profile.bookId, refreshKey = refresh,
                openSpritePicker = openPicker && profile.companionsEnabled, showPracticePreview = BuildConfig.DEBUG,
                reloadForestAssets = reloadForestAssets, highlightPlan = highlightPlan || guide.stage == WelcomeStage.Plan,
                welcomeStage = guide.stage, onParentHintDismiss = guide::dismissParent,
                onPlanHighlightDismiss = { highlightPlan = false; guide.dismissPlan() },
                onProfileLoaded = { profile = it; reloadForestAssets = false; homeReady = true }, onStreakLoaded = { streak = it },
                onOpenSpriteDetails = { id -> detailId = id; destination = HomeDestination.ALBUM },
                onNavigate = {
                    when (it) {
                        HomeDestination.PARENT -> openParent()
                        HomeDestination.TEXTBOOK -> chooseBook()
                        else -> destination = it
                    }
                }, planCard = { plan ->
                    TodayPlanCard(plan, onPractice = { Analytics.homeEntry("plan"); practiceType = it },
                        onSwitchBook = { Analytics.homeEntry("plan"); chooseBook() },
                        modifier = Modifier.fillMaxSize(), showRewards = profile.experimentGroup != "control")
                })
            streak?.let { CheckInCelebrations(inbox, it) }
        }
    }
    if (profile.companionsEnabled && homeReady && destination == null && guide.stage == WelcomeStage.Offer) {
        OnboardingFunPrompt(services.activeConfig.onboardingAdvancedBalls) {
            guide.openPreparation()
            destination = HomeDestination.FUN
        }
    }
    if (bookPicker) BookSwitchDialog(services.api, services.accountScope, { bookPicker = false }) {
        profile = it
        bookPicker = false
        refresh++
    }
    if (accountUnavailable) XuebaDialog(stringResource(R.string.f09_account_security), { accountUnavailable = false }) {
        Text(stringResource(R.string.f09_sdk_unavailable))
        XuebaPrimaryButton(stringResource(cn.xueba.client.feature.home.R.string.home_understand), { accountUnavailable = false })
    }
    if (forestMessage != 0) XuebaDialog(stringResource(R.string.f04_fun), { forestMessage = 0 }) {
        Text(stringResource(forestMessage))
        XuebaPrimaryButton(stringResource(if (forestMessage == FunR.string.fun_interrupted) FunR.string.fun_home
            else cn.xueba.client.feature.home.R.string.home_understand), {
            forestMessage = 0
        })
    }
}

@Composable
private fun AlbumDestination(services: ClientServices, detailId: String?, onHome: () -> Unit, onStudy: () -> Unit,
                             onParent: () -> Unit, onFun: (Profile) -> Unit) {
    val scope = rememberCoroutineScope()
    var checking by remember { mutableStateOf(false) }
    var message by remember { mutableIntStateOf(0) }
    var denial by rememberSaveable { mutableStateOf<String?>(null) }
    var gate by rememberSaveable { mutableStateOf(false) }
    val openFun = {
        if (!checking) {
            checking = true
            scope.launch {
                try {
                    val permission = services.api.entryPermission()
                    if (permission.allowed) onFun(services.api.profile().profile)
                    else denial = permission.reason.orEmpty()
                } catch (error: ApiFailure) {
                    message = error.messageRes
                } catch (_: IOException) {
                    message = cn.xueba.client.feature.home.R.string.home_offline_fun
                } finally {
                    checking = false
                }
            }
        }
        Unit
    }
    SpriteAlbumRoute(services.api, services.accountScope, onHome, openFun, initialSpriteId = detailId)
    if (gate) ParentVerificationDialog({ gate = false }) { gate = false; onParent() }
    else denial?.let { FunRestrictionDialog(it, { denial = null }, { gate = true }, onStudy) }
    if (message != 0) XuebaDialog(stringResource(R.string.f04_fun), { message = 0 }) {
        Text(stringResource(message))
    }
}

@Composable
private fun FutureDestination(destination: HomeDestination, onBack: () -> Unit) {
    val title = when (destination) {
        HomeDestination.FUN -> R.string.f04_fun
        HomeDestination.STUDY -> R.string.f04_study
        HomeDestination.ALBUM -> R.string.f04_album
        HomeDestination.PARENT -> R.string.f04_parent
        HomeDestination.TEXTBOOK -> R.string.f04_textbook
        HomeDestination.SETTINGS -> R.string.f04_settings
        HomeDestination.PROMOTION -> R.string.f04_promotion
        HomeDestination.PRACTICE_PREVIEW -> error("Preview has its own route")
    }
    BackHandler(onBack = onBack)
    XuebaSafeArea {
        Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
            Text(stringResource(title), fontSize = xuebaLayout().titleSize)
            XuebaPrimaryButton(stringResource(R.string.f04_return), onBack)
        }
    }
}
