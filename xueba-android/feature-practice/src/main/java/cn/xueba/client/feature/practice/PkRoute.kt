package cn.xueba.client.feature.practice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.PracticeStart
import cn.xueba.client.core.network.ErrorAction
import cn.xueba.client.core.network.Settlement
import cn.xueba.client.core.network.Vocabulary
import cn.xueba.client.core.network.Word
import cn.xueba.client.core.ui.*
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** Installed above the navigation destinations. Leaving a quiz does not stop delivery. */
@Composable
fun PkSyncHost(journal: PkJournal, onboardingOnly: Boolean = false, onSettled: suspend (sessionId: String, result: Settlement) -> Unit) {
    val deliver by rememberUpdatedState(onSettled)
    LaunchedEffect(journal, onboardingOnly) {
        while (true) {
            val retry = journal.sync()
            val queued = withContext(Dispatchers.IO) { journal.receipts() }
            for (entry in queued) {
                if (onboardingOnly && entry.session.type != "onboarding") continue
                deliver(entry.id, checkNotNull(entry.result))
                withContext(Dispatchers.IO) { journal.acknowledge(entry.id) }
            }
            if (retry) delay(3_000) else journal.wake.receive()
        }
    }
}

internal class PkViewModel : ViewModel() {
    var opened by mutableStateOf<PkEntry?>(null)
        private set
    var error by mutableIntStateOf(0)
        private set
    var requestId by mutableStateOf<String?>(null)
        private set

    var guideWords by mutableStateOf(emptyList<Word>())
        private set

    suspend fun open(journal: PkJournal, request: PracticeStart, restoredSessionId: String?, bookId: String?,
        firstVisit: Boolean = false, unit: Vocabulary? = null, onStartUnavailable: (suspend () -> Unit)? = null,
        onPlanBlocked: (() -> Unit)?) {
        opened = null
        error = 0
        requestId = null
        try {
            val entry = journal.open(request, restoredSessionId, bookId)
            guideWords = journal.vocabGuideWords(entry, firstVisit, unit)
            opened = entry
        } catch (e: ApiFailure) {
            if (e.action == ErrorAction.COMPLETE_PLAN && onPlanBlocked != null) onPlanBlocked()
            if (e.status == 400 && e.code == "BAD_REQUEST") onStartUnavailable?.invoke()
            error = e.messageRes
            requestId = e.requestId
        } catch (_: IOException) {
            error = cn.xueba.client.core.ui.R.string.ui_offline
        }
    }
}

@Composable
fun PkRoute(journal: PkJournal, profile: Profile, replay: Boolean, onHome: () -> Unit, onChangeSprite: () -> Unit,
    onOpenAlbum: () -> Unit = onChangeSprite) {
    var type by rememberSaveable { mutableStateOf(if (replay) "replayPk" else "dailyPk") }
    var visit by rememberSaveable { mutableIntStateOf(0) }
    key(type, visit) {
        PracticeRoute(journal, profile, PracticeStart(type), onHome, onHome, onChangeSprite, onOpenAlbum,
            onAgain = { result ->
                if (result.valid) type = "replayPk"
                visit++
            })
    }
}

@Composable
fun OnboardingPracticeRoute(journal: PkJournal, profile: Profile, onExit: () -> Unit,
    onContinue: () -> Unit, onStartUnavailable: suspend () -> Unit) {
    PracticeRoute(journal, profile, PracticeStart("onboarding"), onExit, onExit, onExit, onExit,
        onAgain = { onContinue() }, onStartUnavailable = onStartUnavailable)
}

@Composable
internal fun PracticeRoute(
    journal: PkJournal, profile: Profile, request: PracticeStart,
    onExit: () -> Unit, onHome: () -> Unit, onChangeSprite: () -> Unit, onOpenAlbum: () -> Unit,
    onAgain: (Settlement) -> Unit, onPlanBlocked: (() -> Unit)? = null, firstVocabVisit: Boolean = false,
    vocabulary: Vocabulary? = null, onStartUnavailable: (suspend () -> Unit)? = null
) {
    var visit by rememberSaveable { mutableIntStateOf(0) }
    val isVocab = request.type == "vocab"
    val isOnboarding = request.type == "onboarding"
    val model = viewModel<PkViewModel>()
    // Keep a fresh route empty until its own start response arrives.
    var loaded by remember(journal, request, visit) { mutableStateOf(false) }
    var restoredSessionId by rememberSaveable(request.type, request.unitId, request.levelNo, visit) { mutableStateOf<String?>(null) }
    LaunchedEffect(journal, request, visit) {
        model.open(journal, request, restoredSessionId, profile.bookId.takeIf { isVocab }, firstVocabVisit, vocabulary,
            onStartUnavailable = onStartUnavailable, onPlanBlocked = onPlanBlocked)
        restoredSessionId = model.opened?.id
        loaded = true
    }
    val initial = if (loaded) model.opened else null
    BackHandler(onBack = onExit)
    if (initial == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Image(painterResource(Art.drawable.art_bg_quiz), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (loaded && model.error != 0) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    NetworkErrorState({ visit++ }, requestId = model.requestId, message = stringResource(model.error))
                    if (!isOnboarding) PkButton(R.string.pk_home, "f04_result_home", onClick = onExit)
                }
            } else LoadingState()
        }
        return
    }
    key(initial.id) {
        var leaving by rememberSaveable { mutableStateOf(false) }
        var finished by rememberSaveable { mutableStateOf(initial.finished) }
        val revision by journal.revision.collectAsState()
        val current = remember(revision) { journal.entry(initial.id) }
        val failure = current?.failure?.apiError()
        if (failure != null) {
            val home = { if (!isOnboarding) journal.dismiss(initial.id); onHome() }
            BackHandler(onBack = home)
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    NetworkErrorState({ visit++ }, requestId = failure.requestId, message = stringResource(failure.messageRes))
                    if (!isOnboarding) PkButton(R.string.pk_home, "f04_result_home", onClick = home)
                }
            }
        } else if (finished) {
            val receipt = current?.result
            val home = { if (!isOnboarding) journal.dismiss(initial.id, waitingForResult = receipt == null); onHome() }
            BackHandler(onBack = home)
            SettlementScreen(journal, profile, receipt, home, {
                if (!isOnboarding) journal.dismiss(initial.id)
                receipt?.let(onAgain)
            }, { journal.dismiss(initial.id); if (receipt?.spriteUnavailable == true) onOpenAlbum() else onChangeSprite() },
                isVocab = isVocab, isOnboarding = isOnboarding)
        } else {
            val guideWords = model.guideWords
            var guiding by rememberSaveable { mutableStateOf(guideWords.isNotEmpty()) }
            if (guiding && guideWords.isNotEmpty()) {
                VocabFlipGuide(journal.accountScope, initial.session, guideWords, onExit = { leaving = true },
                    paused = leaving, onDone = { guiding = false })
            } else PracticeScreen(initial.session, onExit = { leaving = true }, onFinished = { finished = true },
                trainerId = profile.trainerId ?: "blue", skinId = profile.skinId ?: "classic",
                cardNo = profile.activeSprite?.cardNo?.takeUnless { profile.experimentGroup == "control" },
                savedSteps = initial.steps, onStep = { journal.append(initial.id, it) }, paused = leaving)
            if (leaving) Dialog(onDismissRequest = { leaving = false }) {
                val layout = xuebaLayout()
                XuebaCard(Modifier.widthIn(max = layout.buttonHeight * 8).testTag("f04_exit_confirm")) {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        Title(stringResource(R.string.pk_exit_confirm))
                        Label(stringResource(R.string.pk_kept))
                        Row(horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                            PkButton(R.string.pk_continue, "f04_continue", primary = true) { leaving = false }
                            PkButton(R.string.pk_exit, "f04_confirm_exit") {
                                journal.confirmExit(initial.id, onExit)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** When the learner left the pending screen, present the delivered result before any home check-in. */
@Composable
fun HomeWithPkResult(
    journal: PkJournal, profile: Profile, onHome: () -> Unit, onPractice: (String) -> Unit,
    onChangeSprite: () -> Unit, onOpenAlbum: () -> Unit, onVocab: (String, Int) -> Unit = { _, _ -> onHome() },
    homeContent: @Composable () -> Unit
) {
    val revision by journal.revision.collectAsState()
    val pending = remember(journal, revision) { journal.nextHomeResult() }
    if (pending == null) {
        homeContent()
        return
    }
    val result = requireNotNull(pending.result)
    key(pending.id) {
        val close = { journal.dismiss(pending.id); onHome() }
        BackHandler(onBack = close)
        SettlementScreen(journal, profile, result, close, {
            journal.dismiss(pending.id)
            if (pending.session.type == "vocab") onVocab(pending.session.unitId, requireNotNull(pending.session.levelNo))
            else onPractice(if (result.valid) "replayPk" else pending.session.type)
        }, {
            journal.dismiss(pending.id)
            if (result.spriteUnavailable) onOpenAlbum() else onChangeSprite()
        }, isVocab = pending.session.type == "vocab", returnToLevels = pending.session.type == "vocab")
    }
}
