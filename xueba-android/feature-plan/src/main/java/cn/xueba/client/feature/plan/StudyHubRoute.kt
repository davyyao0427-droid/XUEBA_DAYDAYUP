package cn.xueba.client.feature.plan

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun StudyHubRoute(
    api: ProfileApi, accountKey: String, profile: Profile, hasDailySession: (TodayPlan) -> Boolean,
    onBack: () -> Unit, onSwitchBook: () -> Unit, onParent: () -> Unit, onPractice: (String) -> Unit,
    onVocabulary: (PlanUnit) -> Unit, planBlockedOnReturn: Boolean = false, onPlanBlockShown: () -> Unit = {},
    hasUnfinishedVocabulary: (TodayPlan) -> Boolean = { false }
) {
    val showSprites = profile.experimentGroup != "control"
    val model = viewModel<StudyHubModel>(key = "hub-$accountKey-${System.identityHashCode(api)}-$showSprites") {
        StudyHubModel(api, showSprites)
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var retry by remember(model) { mutableIntStateOf(0) }
    LaunchedEffect(model, lifecycle, retry) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { model.refresh(hasDailySession, hasUnfinishedVocabulary) }
    }
    var checking by remember(model) { mutableStateOf(false) }
    var notice by rememberSaveable(accountKey) { mutableIntStateOf(0) }
    LaunchedEffect(planBlockedOnReturn) {
        if (planBlockedOnReturn) {
            notice++
            onPlanBlockShown()
        }
    }
    LaunchedEffect(notice) {
        if (notice > 0) {
            delay(3500)
            notice = 0
        }
    }
    val scope = rememberCoroutineScope()
    var parentGate by rememberSaveable(accountKey) { mutableStateOf(false) }
    val title = stringResource(R.string.hub_title)
    BackHandler(onBack = onBack)
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true; contentDescription = title }.testTag("f05_hub")) {
        Image(painterResource(Art.drawable.art_bg_study), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            val layout = xuebaLayout()
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                HubHeader(onBack, onSwitchBook, { parentGate = true }, model.canResumeOffline) { retry++ }
                val data = model.data
                val error = model.error
                if ((error != null && !model.canResumeOffline) || data == null) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        if (error == null) LoadingState()
                        else NetworkErrorState({ retry++ }, requestId = (error as? ApiFailure)?.requestId,
                            message = stringResource((error as? ApiFailure)?.messageRes ?: Theme.string.ui_offline))
                    }
                } else {
                    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        val planWeight = if (layout.compact) .39f else .36f
                        TodayPlanCard(data.plan, onPractice, onSwitchBook, Modifier.weight(planWeight).fillMaxHeight(), showSprites) {
                            val guide = teacherGuide(data.plan, data.dailyStarted, data.active)
                            Teacher(guide, data.plan.bookCompleted)
                        }
                        HubPracticePanel(data.vocabulary, profile, Modifier.weight(1f - planWeight).fillMaxHeight()) {
                            if (!checking) {
                                checking = true
                                scope.launch {
                                    try {
                                        when (val entry = model.vocabularyEntry(hasDailySession, hasUnfinishedVocabulary)) {
                                            VocabularyEntry.PlanNotDone -> notice++
                                            is VocabularyEntry.Open -> onVocabulary(entry.unit)
                                            null -> Unit
                                        }
                                    } finally { checking = false }
                                }
                            }
                        }
                    }
                }
            }
            if (notice > 0) XuebaNotice(stringResource(R.string.hub_plan_blocked),
                Modifier.align(Alignment.BottomCenter).testTag("f05_hub_blocked"))
        }
        if (parentGate) ParentVerificationDialog({ parentGate = false }) { parentGate = false; onParent() }
    }
}

@Composable
internal fun hubType(resource: Int) = with(LocalDensity.current) { dimensionResource(resource).toSp() }

@Composable
private fun HubHeader(onBack: () -> Unit, onBook: () -> Unit, onParent: () -> Unit,
                      offlineResume: Boolean, onRetry: () -> Unit) {
    val layout = xuebaLayout()
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        val back = stringResource(R.string.hub_back)
        Box(Modifier.size(dimensionResource(Theme.dimen.layout_min_touch_dp)).clip(CircleShape)
            .background(colorResource(Theme.color.design_accent)).clickable(role = Role.Button, onClickLabel = back, onClick = onBack)
            .semantics { contentDescription = back }, contentAlignment = Alignment.Center) {
            Text(stringResource(R.string.hub_arrow), fontSize = hubType(Theme.dimen.typography_title), fontWeight = FontWeight.Black)
        }
        HubHeaderButton(R.string.plan_switch_book, Art.drawable.art_icon_top_textbook, onBook)
        if (offlineResume) XuebaSecondaryButton(stringResource(R.string.hub_retry_plan), onRetry)
        Spacer(Modifier.weight(1f))
        Text(stringResource(R.string.hub_free), Modifier.background(colorResource(Theme.color.design_accent), CircleShape)
            .padding(horizontal = layout.cardPadding, vertical = dimensionResource(Theme.dimen.spacing_xs)),
            fontSize = hubType(Theme.dimen.typography_label), fontWeight = FontWeight.Bold)
        HubHeaderButton(R.string.hub_parent, Art.drawable.art_icon_top_parent, onParent)
    }
}

@Composable
private fun HubHeaderButton(label: Int, icon: Int, onClick: () -> Unit) {
    val layout = xuebaLayout()
    Row(Modifier.heightIn(min = dimensionResource(Theme.dimen.layout_min_touch_dp)).clip(CircleShape)
        .background(colorResource(Theme.color.design_surface)).clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = layout.cardPadding), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
        Image(painterResource(icon), null, Modifier.size(dimensionResource(Theme.dimen.spacing_xl)))
        Text(stringResource(label), fontSize = hubType(Theme.dimen.typography_body), fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun Teacher(guide: TeacherGuide, bookCompleted: Boolean) {
    val layout = xuebaLayout()
    val small = dimensionResource(Theme.dimen.spacing_xs)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Image(painterResource(guide.art), null,
            Modifier.size(if (layout.compact) layout.buttonHeight else layout.buttonHeight * 1.55f))
        val label = if (bookCompleted && guide == TeacherGuide.Completed) R.string.hub_guide_book_done else guide.message
        Text(stringResource(label), Modifier.weight(1f).border(small / 3, colorResource(Theme.color.design_primary), CircleShape)
            .padding(horizontal = small * 2, vertical = small), fontSize = hubType(Theme.dimen.typography_label),
            lineHeight = hubType(Theme.dimen.typography_body), fontWeight = FontWeight.SemiBold)
    }
}
