package cn.xueba.client.feature.practice

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.Vocabulary
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import cn.xueba.client.core.ui.R as Theme

internal enum class LevelState(val text: Int, val playable: Boolean) {
    Current(R.string.vocab_start, true), Cleared(R.string.vocab_cleared, false),
    Locked(R.string.vocab_locked, false), Replay(R.string.vocab_replay, true)
}

internal fun Vocabulary.levelState(level: Int): LevelState = when {
    level !in 1..totalLevels -> LevelState.Locked
    unitCompleted -> LevelState.Replay
    level <= completedLevels -> LevelState.Cleared
    level == completedLevels + 1 -> LevelState.Current
    else -> LevelState.Locked
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun VocabLevels(page: VocabPage, unitNo: Int?, profile: Profile, onBack: () -> Unit, onLevel: (Int) -> Unit) {
    val layout = xuebaLayout()
    val vocab = page.vocab
    val full = profile.experimentGroup != "control"
    val surface = colorResource(Theme.color.design_surface)
    val accent = colorResource(Theme.color.design_accent)
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("f05_vocab")) {
        Image(painterResource(Art.drawable.art_bg_study), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    val back = stringResource(R.string.pk_home)
                    Tile(Modifier.size(layout.buttonHeight).testTag("f05_vocab_back").semantics { contentDescription = back },
                        onClick = onBack) { Title(stringResource(R.string.vocab_back_symbol)) }
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        Tile(outline = accent) {
                            Column(Modifier.padding(horizontal = layout.cardPadding, vertical = gap),
                                horizontalAlignment = Alignment.CenterHorizontally) {
                                Title(if (unitNo != null) stringResource(R.string.vocab_title, unitNo)
                                    else stringResource(R.string.vocab_generic_title))
                                Label(if (vocab.unitCompleted) stringResource(R.string.vocab_completed)
                                    else stringResource(R.string.vocab_level_count, vocab.completedLevels, vocab.totalLevels), small = true)
                            }
                        }
                    }
                    if (full) Tile(outline = accent) {
                        Column(Modifier.padding(horizontal = layout.cardPadding, vertical = gap),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            Label(stringResource(R.string.vocab_today), small = true)
                            if (vocab.unitCompleted) Label(stringResource(R.string.vocab_no_replay_reward), small = true)
                            else Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
                                Label(if (page.reward.dailyLimit == 1) stringResource(R.string.vocab_first_clear, page.reward.xp)
                                    else stringResource(R.string.vocab_daily_clears, page.reward.dailyLimit, page.reward.xp), small = true)
                                Image(painterResource(Art.drawable.art_icon_reward_advanced_ball), null, Modifier.size(layout.cardPadding * 1.5f))
                                Label(stringResource(R.string.pk_balls, page.reward.advancedBalls), small = true)
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(.19f).fillMaxHeight()) {
                        TrainerPlayer(profile.trainerId ?: "blue", profile.skinId ?: "classic", SpriteMotion.Happy,
                            stringResource(R.string.practice_me), Modifier.align(Alignment.Center).fillMaxWidth().fillMaxHeight(.92f))
                        if (full) profile.activeSprite?.let {
                            SpritePlayer(it.cardNo, SpriteMotion.Idle, stringResource(R.string.practice_sprite),
                                Modifier.align(Alignment.BottomStart).fillMaxWidth(.72f).fillMaxHeight(.45f))
                        }
                    }
                    LevelPath(vocab, Modifier.weight(.81f).fillMaxHeight(), onLevel)
                }
                Tile(Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth().padding(layout.cardPadding), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        Label(stringResource(R.string.vocab_words, vocab.wordCount), Modifier.background(
                            colorResource(Theme.color.design_secondary).copy(.60f), CircleShape).padding(horizontal = layout.cardPadding))
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally)) {
                            vocab.words.forEach { word ->
                                val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button))
                                Label(word.english, Modifier.background(lerp(surface, accent, .30f), shape)
                                    .border(1.dp, accent, shape).padding(horizontal = layout.panelGap, vertical = gap))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LevelPath(vocab: Vocabulary, modifier: Modifier, onLevel: (Int) -> Unit) {
    val layout = xuebaLayout()
    val count = vocab.totalLevels
    val ink = colorResource(Theme.color.design_text)
    val surface = colorResource(Theme.color.design_surface)
    val green = colorResource(Theme.color.design_success)
    val accent = colorResource(Theme.color.design_accent)
    val trail = lerp(colorResource(Theme.color.design_secondary), ink, .42f)
    BoxWithConstraints(modifier) {
        if (count <= 0) return@BoxWithConstraints
        val node = minOf(maxWidth / count * .74f, maxHeight * .48f)
        fun heightAt(i: Int): Float = if (i % 2 == 0) .54f else .41f
        Canvas(Modifier.fillMaxSize()) {
            val dx = size.width / count
            val path = Path().apply {
                moveTo(dx / 2, size.height * heightAt(0))
                for (i in 1 until count) {
                    val x = dx * i
                    cubicTo(x, size.height * heightAt(i - 1), x, size.height * heightAt(i),
                        x + dx / 2, size.height * heightAt(i))
                }
            }
            drawPath(path, surface, style = Stroke(width = 6.dp.toPx(), cap = StrokeCap.Round))
            drawPath(path, trail, style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(7.dp.toPx(), 5.dp.toPx()))))
        }
        for (i in 0 until count) {
            val n = i + 1
            val state = vocab.levelState(n)
            val diameter = if (state == LevelState.Current) node else node * .80f
            val centerX = maxWidth * ((i + .5f) / count)
            val centerY = maxHeight * heightAt(i)
            val fill = when (state) {
                LevelState.Current -> accent
                LevelState.Locked -> lerp(surface, ink, .32f)
                else -> green
            }
            val number = stringResource(R.string.vocab_level_number, n)
            val desc = number + " " + stringResource(state.text)
            Box(Modifier.offset(x = centerX - diameter / 2, y = centerY - diameter / 2)
                .size(diameter).shadow(if (state == LevelState.Current) 7.dp else 3.dp, CircleShape)
                .clip(CircleShape).background(fill).border(3.dp, surface, CircleShape)
                .testTag("f05_level_$n").semantics { contentDescription = desc }
                .clickable(enabled = state.playable, role = Role.Button) { onLevel(n) }, contentAlignment = Alignment.Center) {
                when (state) {
                    LevelState.Current -> Label(stringResource(state.text))
                    LevelState.Locked -> Canvas(Modifier.size(diameter * .43f)) {
                        val w = size.width
                        val h = size.height
                        drawArc(ink, 180f, 180f, false, Offset(w*.24f, h*.10f), Size(w*.52f, h*.66f),
                            style = Stroke(w*.11f))
                        drawRoundRect(ink, Offset(w*.10f, h*.40f), Size(w*.80f, h*.56f), CornerRadius(w*.12f))
                        drawCircle(surface, w*.075f, Offset(w*.50f, h*.66f))
                    }
                    else -> Title(stringResource(R.string.vocab_check_symbol))
                }
            }
            Box(Modifier.offset(x = centerX - maxWidth / count / 2, y = centerY + diameter / 2)
                .width(maxWidth / count), contentAlignment = Alignment.Center) {
                Label(number, Modifier.background(surface.copy(.85f), CircleShape).padding(horizontal = layout.panelGap), small = true)
            }
        }
    }
}
