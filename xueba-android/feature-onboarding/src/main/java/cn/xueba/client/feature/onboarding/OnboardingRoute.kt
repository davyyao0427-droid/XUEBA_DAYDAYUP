package cn.xueba.client.feature.onboarding

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.feature.practice.OnboardingPracticeRoute
import cn.xueba.client.feature.practice.PkJournal
import cn.xueba.client.feature.practice.PkSyncHost
import cn.xueba.client.feature.settings.TrainerPicker
import cn.xueba.client.feature.settings.normalizedNickname
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun OnboardingRoute(api: ProfileApi, initialProfile: Profile, config: AppConfig, accountScope: String,
    onComplete: (Profile) -> Unit) = key(accountScope, api) {
    val context = LocalContext.current
    val journal = remember(api, accountScope) { PkJournal(context.applicationContext, api, accountScope) }
    DisposableEffect(journal) { onDispose { journal.close() } }
    PkSyncHost(journal, onboardingOnly = true) { _, _ -> }
    val model = viewModel<OnboardingModel>(key = "onboarding-$accountScope-${System.identityHashCode(api)}") {
        OnboardingModel(api, initialProfile)
    }
    val scope = rememberCoroutineScope()
    val complete by rememberUpdatedState(onComplete)
    val profile = model.profile
    val page = model.page
    val visibleStep = model.reviewing ?: page
    LaunchedEffect(model, visibleStep, model.celebrating != null) {
        if (model.celebrating == null) Analytics.onboardingArrived(visibleStep.step)
    }
    LaunchedEffect(model, page) {
        when (page) {
            OnboardingPage.BOOK -> model.loadBooks()
            OnboardingPage.STARTER -> model.loadStarters(config)
            OnboardingPage.BALLS, OnboardingPage.FINISHED -> {
                withContext(Dispatchers.IO) { journal.clearConfirmedOnboarding() }
                if (page == OnboardingPage.BALLS) model.submit(6, OnboardingInput()) else complete(profile)
            }
            else -> Unit
        }
    }

    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
        val celebrate = model.celebrating
        val visible = model.reviewing ?: page
        BackHandler(enabled = model.reviewing != null, onBack = model::cancelReview)
        if (celebrate != null && page == OnboardingPage.PRACTICE) {
            Celebration(celebrate, profile, model::startFirstPractice)
        } else when (visible) {
            OnboardingPage.PRACTICE -> OnboardingPracticeRoute(journal, profile,
                onExit = { context.activity()?.finish() },
                onContinue = { scope.launch { model.submit(5, OnboardingInput()) } },
                onStartUnavailable = model::recoverRefusedQuiz)
            OnboardingPage.BALLS, OnboardingPage.FINISHED -> {
                Image(painterResource(Art.drawable.art_bg_home), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                LoadingState(Modifier.align(Alignment.Center))
            }
            else -> SetupFrame(visible, profile, config) {
                when (visible) {
                    OnboardingPage.IDENTITY -> {
                        IdentitySheet(profile, model.busy) { role, grade -> scope.launch { model.saveIdentity(role, grade) } }
                    }
                    OnboardingPage.BOOK -> {
                        BackHandler(onBack = model::backToIdentity)
                        val books = model.textbooks
                        if (books == null) LoadingState() else BookSheet(books, profile, model.busy, model::backToIdentity) {
                            scope.launch { model.submit(2, OnboardingInput(bookId = it)) }
                        }
                    }
                    OnboardingPage.TRAINER -> TrainerSheet(profile, model.busy) {
                        scope.launch { model.saveTrainer(it) }
                    }
                    OnboardingPage.STARTER -> {
                        val cards = model.starters
                        BackHandler(onBack = model::backToTrainer)
                        if (cards == null) LoadingState() else StarterCards(cards, model.busy, model::backToTrainer) {
                            scope.launch { model.submit(4, OnboardingInput(cardNo = it)) }
                        }
                    }
                    else -> Unit
                }
            }
        }
        model.failure?.let { error ->
            val failure = error as? ApiFailure
            Dialog(onDismissRequest = {}) {
                XuebaCard(Modifier.testTag("f09_onboarding_error")) {
                    NetworkErrorState({ scope.launch { model.retry() } }, requestId = failure?.requestId,
                        message = stringResource(failure?.messageRes ?: Theme.string.ui_offline))
                }
            }
        }
    }
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

@Composable
private fun SetupFrame(page: OnboardingPage, profile: Profile, config: AppConfig, content: @Composable () -> Unit) {
    val layout = xuebaLayout()
    val form = page == OnboardingPage.IDENTITY || page == OnboardingPage.BOOK
    Box(Modifier.fillMaxSize()) {
        Image(painterResource(if (page == OnboardingPage.TRAINER) Art.drawable.art_bg_home else Art.drawable.art_bg_album),
            null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        if (form) {
            Box(Modifier.fillMaxSize().clearAndSetSemantics {}) {
                TrainerPlayer("blue", "classic", SpriteMotion.Idle, "",
                    Modifier.align(Alignment.BottomStart).fillMaxWidth(.19f).fillMaxHeight(.60f))
                if (profile.experimentGroup != "control") config.starterCards.getOrNull(1)?.let {
                    SpritePlayer(it, SpriteMotion.Idle, "", Modifier.align(Alignment.BottomEnd).fillMaxWidth(.16f).fillMaxHeight(.46f))
                }
            }
        }
        XuebaSafeArea {
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                val total = 4
                val desc = stringResource(R.string.onboard_step, page.step, total)
                Row(Modifier.semantics { contentDescription = desc }, horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                    verticalAlignment = Alignment.CenterVertically) {
                    repeat(total) { i ->
                        Spacer(Modifier.size(dimensionResource(if (i + 1 == page.step) Theme.dimen.spacing_lg else Theme.dimen.spacing_md))
                            .background(colorResource(if (i + 1 == page.step) Theme.color.design_accent else Theme.color.design_surface), CircleShape))
                    }
                }
                BoxWithConstraints(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    val wide = maxWidth > maxHeight * 1.65f
                    val width = if (form && wide) .72f else if (form) .91f else .98f
                    Box(Modifier.fillMaxWidth(width).fillMaxHeight(), contentAlignment = Alignment.Center) { content() }
                }
            }
        }
    }
}

@Composable
internal fun OnboardHeading(text: String, modifier: Modifier = Modifier) {
    val size = xuebaLayout().titleSize
    Text(text, modifier, fontSize = size, lineHeight = size * 1.12f, fontWeight = FontWeight.Black,
        textAlign = TextAlign.Center, color = colorResource(Theme.color.design_text))
}

@Composable
internal fun OnboardLabel(text: String, modifier: Modifier = Modifier, small: Boolean = false, bold: Boolean = false) {
    val size = with(LocalDensity.current) {
        dimensionResource(if (small) Theme.dimen.typography_label else Theme.dimen.typography_body).toSp()
    }
    Text(text, modifier, fontSize = size, lineHeight = size * 1.18f,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        textAlign = TextAlign.Center, color = colorResource(Theme.color.design_text))
}

@Composable
private fun TrainerSheet(profile: Profile, busy: Boolean, submit: (OnboardingInput) -> Unit) {
    val layout = xuebaLayout()
    val defaultName = stringResource(R.string.onboard_name_default)
    var trainer by rememberSaveable { mutableStateOf(profile.trainerId ?: "blue") }
    var skin by rememberSaveable { mutableStateOf(profile.skinId ?: "classic") }
    var name by rememberSaveable { mutableStateOf(profile.nickname ?: defaultName) }
    Column(Modifier.fillMaxSize().testTag("f09_onboarding_trainer"), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Surface(shape = CircleShape, color = colorResource(Theme.color.design_surface)) {
            OnboardHeading(stringResource(R.string.onboard_trainer), Modifier.padding(horizontal = layout.cardPadding))
        }
        TrainerPicker(trainer, skin, name, { trainer = it }, { skin = it }, { name = it },
            Modifier.fillMaxWidth().weight(1f))
        val normalized = normalizedNickname(name)
        XuebaPrimaryButton(stringResource(R.string.onboard_confirm), {
            normalized?.let { submit(OnboardingInput(trainerId = trainer, skinId = skin, nickname = it)) }
        }, Modifier.align(Alignment.End).testTag("f09_trainer_confirm"), enabled = !busy && normalized != null)
    }
}
