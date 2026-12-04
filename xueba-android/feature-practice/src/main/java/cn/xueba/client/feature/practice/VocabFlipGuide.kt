package cn.xueba.client.feature.practice

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.PracticeSession
import cn.xueba.client.core.network.Word
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout

/** The local guide uses no server step number. Key by word ID so a reissued round can reorder its words. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun VocabFlipGuide(account: String, session: PracticeSession, words: List<Word>, onExit: () -> Unit,
    paused: Boolean, onDone: () -> Unit) {
    val prefs = LocalContext.current.getSharedPreferences("vocab-guide", Context.MODE_PRIVATE)
    val key = listOf(account, session.bookId, session.unitId).joinToString { "${it.length}:$it" }
    var seen by remember(key) { mutableStateOf(prefs.getStringSet(key, emptySet()).orEmpty().toSet()) }
    val word = words.firstOrNull { it.wordId !in seen }
    if (word == null) {
        LaunchedEffect(Unit) { onDone() }
        return
    }
    val audio = rememberPracticeAudio()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, audio, word.wordId, paused) {
        val observer = object : DefaultLifecycleObserver {
            override fun onResume(owner: LifecycleOwner) { if (!paused) audio.play(word.audioPath) }
            override fun onPause(owner: LifecycleOwner) { audio.stop() }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); audio.stop() }
    }
    val layout = xuebaLayout()
    val remaining = words.count { it.wordId !in seen }
    val turn = remember(word.wordId) { Animatable(-75f) }
    LaunchedEffect(turn) { turn.animateTo(0f, tween(220)) }
    BackHandler(onBack = onExit)
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("f05_vocab_guide")) {
        Image(painterResource(Art.drawable.art_bg_quiz), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    PkButton(R.string.practice_exit, "f05_guide_exit", onClick = onExit)
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Title(stringResource(R.string.vocab_guide)) }
                    Label(stringResource(R.string.practice_progress, words.size - remaining + 1, words.size))
                }
                Tile(Modifier.fillMaxWidth(.76f).weight(1f).graphicsLayer { rotationY = turn.value }) {
                    Row(Modifier.fillMaxSize().padding(layout.cardPadding), verticalAlignment = Alignment.CenterVertically) {
                        PrintedImage(word.imagePath, word.english, Modifier.fillMaxHeight().weight(1f))
                        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                            Title(word.english)
                            Label(word.chinese)
                            Label(word.phonetic, small = true)
                            Speaker({ audio.play(word.audioPath) })
                        }
                    }
                }
                PkButton(if (remaining == 1) R.string.vocab_begin_questions else R.string.vocab_next_word,
                    "f05_guide_next", primary = true) {
                    seen = seen + word.wordId
                    prefs.edit().putStringSet(key, seen).apply()
                }
            }
        }
    }
}
