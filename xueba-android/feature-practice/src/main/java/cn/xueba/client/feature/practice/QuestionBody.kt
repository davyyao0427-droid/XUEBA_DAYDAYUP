package cn.xueba.client.feature.practice

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Question
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.xuebaLayout

internal data class QuestionInteraction(
    val question: Question,
    val feedback: Feedback?,
    val audio: PracticeAudio,
    val submit: (List<String>) -> Unit
) {
    val open get() = feedback == null
}

@Composable internal fun QuestionBody(input: QuestionInteraction) {
    when (input.question.type) {
        "PK-T1" -> FlipCards(input)
        "PK-T2" -> ListenAndChoose(input)
        "PK-T3" -> MatchPictures(input)
        "PK-T4" -> NameThePicture(input)
        "PK-T5" -> MatchMeanings(input)
        "PK-T6" -> TranslateSentence(input)
        "PK-T7" -> OrderChunks(input)
    }
}

@Composable private fun FlipCards(input: QuestionInteraction) {
    val q = input.question
    var shown by rememberSaveable { mutableIntStateOf(1) }
    val layout = xuebaLayout()
    LaunchedEffect(q.questionId) {
        if (input.open && shown == 1) input.audio.play(q.word?.audioPath)
    }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding)) {
            q.cards.forEachIndexed { i, card ->
                val front = i < shown
                Tile(Modifier.weight(1f).fillMaxHeight().testTag("f03_flip_$i"),
                    enabled = input.open && i <= shown,
                    onClick = {
                        input.audio.play(q.word?.audioPath)
                        shown = maxOf(shown, i + 1)
                        if (shown == q.cards.size) input.submit(emptyList())
                    }) {
                    if (!front) Image(painterResource(Art.drawable.art_card_back), stringResource(R.string.practice_flip_card, i+1),
                        Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
                    else {
                        Column(Modifier.fillMaxSize().padding(layout.cardPadding),
                            verticalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterVertically),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            if (card.imagePath != null) PrintedImage(card.imagePath, null, Modifier.fillMaxWidth().weight(1f))
                            Label(card.english, Modifier.fillMaxWidth().background(colorResource(Theme.color.design_accent).copy(.48f), CircleShape))
                            card.chinese?.let { Label(it) }
                        }
                        if (i == 0) Speaker({ input.audio.play(q.word?.audioPath) }, Modifier.align(Alignment.TopEnd))
                    }
                }
            }
        }
        Title(stringResource(R.string.practice_flip))
    }
}

@Composable private fun ListenAndChoose(input: QuestionInteraction) {
    val q = input.question
    LaunchedEffect(q.questionId) { input.audio.play(q.word?.audioPath) }
    val layout = xuebaLayout()
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Speaker({ input.audio.play(q.word?.audioPath) }, Modifier.size(layout.buttonHeight * 1.35f))
        Title(stringResource(R.string.practice_listen))
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            q.options.forEachIndexed { i, option ->
                Choice(input, i, Modifier.weight(1f).fillMaxHeight()) {
                    PrintedImage(option, stringResource(R.string.practice_image_option, i+1, option.substringAfterLast('/').substringBeforeLast('.')),
                        Modifier.fillMaxSize(.92f))
                }
            }
        }
    }
}

@Composable private fun NameThePicture(input: QuestionInteraction) {
    val layout = xuebaLayout()
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Title(stringResource(R.string.practice_name_image))
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding)) {
            Tile(Modifier.weight(1f).fillMaxHeight()) {
                PrintedImage(input.question.word?.imagePath, stringResource(R.string.practice_name_image), Modifier.fillMaxSize(.9f))
            }
            ChoiceColumn(input, Modifier.weight(1f).fillMaxHeight())
        }
    }
}

@Composable private fun TranslateSentence(input: QuestionInteraction) {
    val layout = xuebaLayout()
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Title(stringResource(R.string.practice_translate))
        Tile(Modifier.fillMaxWidth()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = layout.panelGap),
                verticalAlignment = Alignment.CenterVertically) {
                Label(input.question.sentence?.english.orEmpty(), Modifier.weight(1f))
                Speaker({ input.audio.play(input.question.sentence?.audioPath) })
            }
        }
        ChoiceColumn(input, Modifier.fillMaxWidth(.9f).weight(1f))
    }
}

@Composable private fun ChoiceColumn(input: QuestionInteraction, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
        input.question.options.forEachIndexed { i, option ->
            Choice(input, i, Modifier.fillMaxWidth().weight(1f)) { Label(option) }
        }
    }
}

@Composable private fun Choice(input: QuestionInteraction, index: Int, modifier: Modifier,
    content: @Composable BoxScope.() -> Unit) {
    val value = input.question.options[index]
    val correct = input.feedback != null && value == input.question.answer.firstOrNull()
    val wrong = !correct && value == input.feedback?.selection?.firstOrNull()
    val outline = when {
        correct -> colorResource(Theme.color.design_success)
        wrong -> colorResource(Theme.color.design_error)
        else -> null
    }
    val surface = colorResource(Theme.color.design_surface)
    Tile(modifier.testTag("f03_option_$index"), color = outline?.copy(alpha = .38f) ?: surface,
        outline = outline, enabled = input.open, onClick = { input.submit(listOf(value)) }) {
        content()
        if (correct || wrong) Label(if (correct) "✓" else "×",
            Modifier.align(Alignment.CenterEnd).padding(end = dimensionResource(Theme.dimen.spacing_sm)))
    }
}

@Composable private fun MatchPictures(input: QuestionInteraction) = MatchColumns(input, pictures = true)
@Composable private fun MatchMeanings(input: QuestionInteraction) = MatchColumns(input, pictures = false)

@Composable private fun MatchColumns(input: QuestionInteraction, pictures: Boolean) {
    val q = input.question
    val right = q.options.ifEmpty { q.answer.reversed() }
    var left by rememberSaveable { mutableIntStateOf(-1) }
    var pickedRight by rememberSaveable { mutableIntStateOf(-1) }
    // Right column indexes, stored by left index, allow pairs to be made in any order.
    var pairs by rememberSaveable { mutableStateOf(IntArray(q.left.size) { -1 }) }
    fun pair(l: Int, r: Int) {
        val next = pairs.clone()
        next[l] = r
        pairs = next
        left = -1
        pickedRight = -1
        if (right[r] != q.answer[l] || next.all { it >= 0 }) {
            input.submit(next.map { right.getOrNull(it).orEmpty() })
        }
    }
    val layout = xuebaLayout()
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    val green = colorResource(Theme.color.design_success)
    val red = colorResource(Theme.color.design_error)
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Title(stringResource(if (pictures) R.string.practice_match_image else R.string.practice_match_words))
        Row(Modifier.fillMaxWidth(.92f).weight(1f)) {
            Column(Modifier.weight(.39f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(gap)) {
                q.left.forEachIndexed { i, value ->
                    val target = pairs[i]
                    PairTile(i, true, target >= 0, target >= 0 && right[target] != q.answer[i],
                        left == i, input.open, Modifier.weight(1f).fillMaxWidth(), {
                            if (pickedRight >= 0) pair(i, pickedRight) else left = i
                        }) {
                        if (pictures) PrintedImage(value, stringResource(R.string.practice_image_option, i+1, value.substringAfterLast('/').substringBeforeLast('.')),
                            Modifier.fillMaxSize(.94f))
                        else Label(value)
                    }
                }
            }
            Canvas(Modifier.weight(.22f).fillMaxHeight()) {
                val g = gap.toPx()
                fun middle(index: Int, count: Int): Float {
                    val h = (size.height - (count - 1) * g) / count
                    return index * (h + g) + h / 2
                }
                pairs.forEachIndexed { l, r ->
                    if (r >= 0) drawLine(if (right[r] == q.answer[l]) green else red,
                        Offset(0f,middle(l, q.left.size)), Offset(size.width,middle(r, right.size)),
                        strokeWidth = 3.dp.toPx(), cap = StrokeCap.Round)
                }
            }
            Column(Modifier.weight(.39f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(gap)) {
                right.forEachIndexed { r, value ->
                    val l = pairs.indexOf(r)
                    PairTile(r, false, l >= 0, l >= 0 && value != q.answer[l], pickedRight == r, input.open,
                        Modifier.weight(1f).fillMaxWidth(), {
                            if (left >= 0) pair(left, r) else pickedRight = r
                        }) { Label(value) }
                }
            }
        }
    }
}

@Composable private fun PairTile(index: Int, isLeft: Boolean, matched: Boolean, wrong: Boolean,
    selected: Boolean, open: Boolean, modifier: Modifier, click: () -> Unit, content: @Composable BoxScope.() -> Unit) {
    val outline = when {
        wrong -> colorResource(Theme.color.design_error)
        matched -> colorResource(Theme.color.design_success)
        selected -> colorResource(Theme.color.design_primary)
        else -> null
    }
    val tag = if (isLeft) "f03_left_$index" else "f03_right_$index"
    Tile(modifier.testTag(tag), color = if (selected) colorResource(Theme.color.design_background)
        else colorResource(Theme.color.design_surface), outline = outline,
        enabled = open && !matched, onClick = click, content = content)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun OrderChunks(input: QuestionInteraction) {
    val q = input.question
    val layout = xuebaLayout()
    val options = q.options.ifEmpty { q.answer.reversed() }
    var chosen by rememberSaveable { mutableStateOf(intArrayOf()) }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Title(stringResource(R.string.practice_sort))
        Label(q.sentence?.chinese.orEmpty(), Modifier.background(colorResource(Theme.color.design_secondary).copy(.4f),
            CircleShape).padding(horizontal = layout.cardPadding))
        Row(Modifier.fillMaxWidth().weight(1f), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Tile(Modifier.weight(1f).fillMaxHeight(.84f), outline = colorResource(Theme.color.design_primary)) {
                val chip = RoundedCornerShape(dimensionResource(Theme.dimen.radii_small))
                FlowRow(Modifier.fillMaxWidth().padding(horizontal = layout.panelGap),
                    horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally),
                    verticalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
                    chosen.forEach { index ->
                        Label(options[index], Modifier.background(colorResource(Theme.color.design_background), chip)
                            .border(1.dp, colorResource(Theme.color.design_primary), chip)
                            .padding(horizontal = layout.panelGap), small = true)
                    }
                    if (chosen.size < options.size) Label(stringResource(R.string.practice_empty_slot),
                        Modifier.border(1.dp, colorResource(Theme.color.design_secondary), chip)
                            .padding(horizontal = layout.cardPadding), small = true)
                }
            }
            Tile(Modifier.testTag("f03_undo").height(layout.buttonHeight), color = colorResource(Theme.color.design_accent),
                enabled = chosen.isNotEmpty() && input.open, onClick = { chosen = chosen.copyOf(chosen.size - 1) }) {
                Label(stringResource(R.string.practice_undo), Modifier.padding(horizontal = layout.panelGap))
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val minWidth = layout.buttonHeight + layout.cardPadding + layout.panelGap
            val count = ((maxWidth + layout.panelGap) / (minWidth + layout.panelGap)).toInt().coerceAtLeast(1)
            Column(verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                options.indices.chunked(count).forEach { group ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        group.forEach { index ->
                            val used = index in chosen
                            Tile(Modifier.weight(1f).height(layout.buttonHeight).testTag("f03_token_$index"),
                                color = if (used) colorResource(Theme.color.design_surface) else colorResource(Theme.color.design_accent),
                                enabled = !used && input.open,
                                onClick = {
                                    chosen += index
                                    if (chosen.size == options.size) input.submit(chosen.map { options[it] })
                                }) { Label(options[index], small = true) }
                        }
                    }
                }
            }
        }
    }
}
