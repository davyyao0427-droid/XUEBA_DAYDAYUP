package cn.xueba.client.feature.practice

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.SpriteMotion
import cn.xueba.client.core.assets.SpritePlayer
import cn.xueba.client.core.assets.TrainerPlayer
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import cn.xueba.client.core.ui.R as Theme
import kotlinx.coroutines.delay
import java.util.UUID

internal data class Feedback(val question: Question, val step: Step, val selection: List<String>)

internal class PracticeViewModel(private val now: () -> Long = SystemClock::elapsedRealtime) : ViewModel() {
    private var active: PracticeRound? = null

    fun open(visit: String, session: PracticeSession, saved: List<Step>): PracticeRound {
        active?.let { if (it.visit == visit) return it }
        return PracticeRound(visit, session, saved, now).also { active = it }
    }

    fun close(round: PracticeRound) {
        if (active === round) active = null
    }
}

internal class PracticeRound(val visit: String, session: PracticeSession, saved: List<Step>, private val now: () -> Long) {
    val engine = PracticeEngine(session, saved)
    var feedback by mutableStateOf<Feedback?>(null)
        private set
    var question by mutableStateOf(engine.question)
        private set
    private var resumed = false
    private var activeSince: Long? = null
    private var answerTime = 0L
    val startedAt = now() - saved.sumOf { it.elapsedMs }

    fun resume() {
        resumed = true
        if (feedback == null && activeSince == null) activeSince = now()
    }

    fun pause() {
        resumed = false
        collectAnswerTime()
    }

    private fun collectAnswerTime() {
        activeSince?.let { answerTime += now() - it }
        activeSince = null
    }

    fun answer(selection: List<String>): Step? {
        if (feedback != null) return null
        val current = question ?: return null
        collectAnswerTime()
        val step = engine.submit(selection, answerTime)
        feedback = Feedback(current, step, selection)
        return step
    }

    fun advance() {
        question = engine.question
        feedback = null
        answerTime = 0L
        if (resumed) activeSince = now()
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun PracticeScreen(
    session: PracticeSession,
    onExit: () -> Unit,
    onFinished: (List<Step>) -> Unit,
    cardNo: Int? = null,
    trainerId: String = "blue",
    skinId: String = "classic",
    savedSteps: List<Step> = emptyList(),
    onStep: (Step) -> Unit = {},
    paused: Boolean = false
) {
    val visit = rememberSaveable(session.sessionId) { UUID.randomUUID().toString() }
    val owner = viewModel<PracticeViewModel> { PracticeViewModel() }
    val model = remember(owner, visit) { owner.open(visit, session, savedSteps) }
    val engine = model.engine
    val result = model.feedback
    val question = model.question
    val audio = rememberPracticeAudio()
    val finished by rememberUpdatedState(onFinished)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, model, paused) {
        val observer = object : DefaultLifecycleObserver {
            override fun onResume(owner: LifecycleOwner) { if (!paused) model.resume() }
            override fun onPause(owner: LifecycleOwner) {
                model.pause()
                audio.stop()
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            model.pause()
        }
    }
    val exit = onExit
    BackHandler(onBack = exit)
    LaunchedEffect(result, paused) {
        if (result != null && !paused) {
            result.step.isCorrect?.let { audio.result(it) }
            delay(if (result.step.isCorrect == false) 2200L else 1000L)
            model.advance()
        }
    }
    if (question == null) {
        LaunchedEffect(model) {
            owner.close(model)
            finished(engine.steps)
        }
        return
    }
    val motion = when (result?.step?.isCorrect) {
        true -> SpriteMotion.Happy
        false -> SpriteMotion.Encourage
        null -> SpriteMotion.Idle
    }
    val arrangement = xuebaLayout()
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
        Image(painterResource(Art.drawable.art_bg_quiz), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            Column(verticalArrangement = Arrangement.spacedBy(arrangement.panelGap)) {
                RaceHeader(session.opponent, engine.completedBase, engine, model.startedAt, trainerId, skinId, exit)
                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(arrangement.panelGap)) {
                    Box(Modifier.weight(0.18f).fillMaxHeight()) {
                        TrainerPlayer(trainerId, skinId, SpriteMotion.Idle, stringResource(R.string.practice_me),
                            Modifier.align(Alignment.Center).fillMaxWidth().fillMaxHeight(.82f))
                        if (cardNo != null) SpritePlayer(cardNo, motion, stringResource(R.string.practice_sprite),
                            Modifier.align(Alignment.BottomStart).fillMaxWidth(.85f).fillMaxHeight(.36f))
                    }
                    Column(Modifier.weight(.82f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(arrangement.panelGap)) {
                        // Keep the submitted prompt visible until its feedback has finished.
                        val promptNo = result?.step?.stepNo ?: engine.nextStepNo
                        key(session.sessionId, promptNo) {
                            val tag = "f03_question_" + question.type.substringAfterLast('-')
                            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().testTag(tag),
                                contentAlignment = Alignment.Center) {
                                // Center the landscape question on taller tablets so cards keep their proportions.
                                val height = if (arrangement.compact) maxHeight else minOf(maxHeight, maxWidth * 9 / 16)
                                Box(Modifier.fillMaxWidth().height(height)) {
                                    QuestionBody(QuestionInteraction(question, result, audio) { answers ->
                                        model.answer(answers)?.let(onStep)
                                    })
                                }
                            }
                        }
                        if (result?.step?.isCorrect != null) FeedbackBar(result, session.questions)
                    }
                }
            }
        }
    }
}

private val opponentAvatars = intArrayOf(
    Art.drawable.art_avatar_opponent_0, Art.drawable.art_avatar_opponent_1,
    Art.drawable.art_avatar_opponent_2, Art.drawable.art_avatar_opponent_3,
    Art.drawable.art_avatar_opponent_4, Art.drawable.art_avatar_opponent_5
)

@Composable
private fun RaceHeader(opponent: Opponent?, completedBase: Int, engine: PracticeEngine, startedAt: Long,
                       trainerId: String, skinId: String, onExit: () -> Unit) {
    val layout = xuebaLayout()
    val avatar = opponentAvatars[Math.floorMod(opponent?.avatarNo ?: 0, opponentAvatars.size)]
    val trackHeight = dimensionResource(Theme.dimen.spacing_sm)
    val face = dimensionResource(Theme.dimen.spacing_xxl)
    val assets = LocalContext.current.assets
    val me = remember(assets, trainerId, skinId) { PackagedMedia(assets).trainerThumbnail(trainerId, skinId).asImageBitmap() }
    val myLabel = stringResource(R.string.practice_me)
    val otherLabel = stringResource(R.string.practice_opponent)
    var opponentCount by remember(engine) { mutableIntStateOf(engine.opponentCompleted(SystemClock.elapsedRealtime() - startedAt)) }
    LaunchedEffect(engine, opponent) {
        if (opponent != null) while (opponentCount < opponent.stepSeconds.size) {
            delay(250)
            opponentCount = engine.opponentCompleted(SystemClock.elapsedRealtime() - startedAt)
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding),
        verticalAlignment = Alignment.CenterVertically) {
        Tile(Modifier.testTag("f03_exit").height(layout.buttonHeight), color = colorResource(Theme.color.design_accent),
            onClick = onExit) { Label(stringResource(R.string.practice_exit), Modifier.padding(horizontal = layout.cardPadding)) }
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
            val progress = completedBase.toFloat() / engine.totalBase.coerceAtLeast(1)
            val other = opponentCount.toFloat() / engine.totalBase.coerceAtLeast(1)
            BoxWithConstraints(Modifier.fillMaxWidth().height(face), contentAlignment = Alignment.CenterStart) {
                Box(Modifier.fillMaxWidth().height(trackHeight).background(colorResource(Theme.color.design_surface), CircleShape))
                if (progress > 0f) Box(Modifier.fillMaxWidth(progress).height(trackHeight)
                    .background(colorResource(Theme.color.design_success), CircleShape))
                val travel = maxWidth - face
                // The two racers occupy separate vertical lanes when they reach the same point.
                Image(me, myLabel, Modifier.offset(x = travel * progress).size(face).clip(CircleShape)
                    .background(colorResource(Theme.color.design_accent)))
                if (opponent != null) Image(painterResource(avatar), otherLabel,
                    Modifier.align(Alignment.BottomStart).offset(x = travel * other.coerceIn(0f, 1f) + face * .48f)
                        .size(face * .64f).clip(CircleShape))
            }
            Label(stringResource(R.string.practice_progress, completedBase, engine.totalBase), small = true)
        }
        if (opponent != null) Row(Modifier.clip(CircleShape).background(colorResource(Theme.color.design_surface))
            .padding(end = layout.cardPadding), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Image(painterResource(avatar), otherLabel, Modifier.size(layout.buttonHeight).clip(CircleShape))
            Label(opponent.nickname)
        }
    }
}

@Composable
private fun FeedbackBar(result: Feedback, questions: List<Question>) {
    val q = result.question
    val correct = result.step.isCorrect == true
    val meaning = when (q.type) {
        "PK-T3" -> {
            val meanings = remember(questions) {
                buildMap {
                    for (issued in questions) {
                        issued.word?.let { put(it.english, it.chinese) }
                        if (issued.type == "PK-T5") putAll(issued.left.zip(issued.answer))
                    }
                }
            }
            q.answer.joinToString(" · ") { word -> meanings[word]?.let { "$word $it" } ?: word }
        }
        "PK-T5" -> q.left.zip(q.answer).joinToString(" · ") { (english, chinese) -> "$english $chinese" }
        else -> q.word?.let { it.english + " " + it.chinese }
            ?: q.sentence?.let { it.english + " " + it.chinese } ?: q.answer.joinToString(" ")
    }
    val message = when {
        correct -> R.string.practice_correct
        result.step.isRepeat -> R.string.practice_incorrect
        else -> R.string.practice_wrong_revisit
    }
    Box(Modifier.fillMaxWidth().testTag(if (correct) "f03_feedback_correct" else "f03_feedback_wrong")
        .background(colorResource(if (correct) Theme.color.design_success else Theme.color.design_accent), CircleShape)
        .padding(horizontal = xuebaLayout().cardPadding, vertical = dimensionResource(Theme.dimen.spacing_xs)),
        contentAlignment = Alignment.Center) {
        Label(stringResource(message, meaning), small = true)
    }
}
