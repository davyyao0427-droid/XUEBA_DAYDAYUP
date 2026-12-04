package cn.xueba.client.feature.plan

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.Vocabulary
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.xuebaLayout

@Composable
internal fun HubPracticePanel(vocabulary: Vocabulary?, profile: Profile, modifier: Modifier, onVocabulary: () -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val layout = xuebaLayout()
    val white = colorResource(Theme.color.design_surface)
    val sky = colorResource(Theme.color.design_primary)
    val corners = dimensionResource(Theme.dimen.radii_card)
    Column(modifier) {
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
            listOf(R.string.hub_basic, R.string.hub_school, R.string.hub_advanced).forEachIndexed { i, label ->
                Column(Modifier.weight(1f).heightIn(min = dimensionResource(Theme.dimen.layout_min_touch_dp))
                    .clip(RoundedCornerShape(topStart = corners, topEnd = corners))
                    .background(if (i == tab) colorResource(Theme.color.design_accent) else lerp(sky, white, .75f))
                    .selectable(i == tab, role = Role.Tab) { tab = i }.testTag("f05_hub_tab_$i"),
                    verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(stringResource(label), fontSize = hubType(if (layout.compact) Theme.dimen.typography_body else Theme.dimen.typography_button),
                        fontWeight = FontWeight.Black, lineHeight = hubType(Theme.dimen.typography_button))
                    if (i != 0) Text(stringResource(R.string.hub_soon),
                        fontSize = hubType(Theme.dimen.typography_caption), lineHeight = hubType(Theme.dimen.typography_label))
                }
            }
        }
        Surface(Modifier.fillMaxSize(), shape = RoundedCornerShape(corners), color = lerp(sky, white, .65f),
            contentColor = colorResource(Theme.color.design_text), shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
            if (tab == 0) {
                val gap = dimensionResource(Theme.dimen.spacing_xs)
                Row(Modifier.fillMaxSize().padding(if (layout.compact) gap else layout.panelGap),
                    horizontalArrangement = Arrangement.spacedBy(if (layout.compact) gap else layout.panelGap / 2)) {
                    VocabularyCard(vocabulary, profile, Modifier.weight(1.1f).fillMaxHeight(), onVocabulary)
                    for (label in listOf(R.string.hub_review, R.string.hub_lesson, R.string.hub_read)) {
                        UpcomingCard(label, Modifier.weight(1f).fillMaxHeight())
                    }
                }
            } else {
                Column(Modifier.fillMaxSize().padding(layout.cardPadding), verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Image(painterResource(Art.drawable.art_cover_upcoming), null, Modifier.height(layout.buttonHeight * 1.5f))
                    Text(stringResource(R.string.hub_soon), fontSize = layout.titleSize, fontWeight = FontWeight.Black)
                    Text(stringResource(if (tab == 1) R.string.hub_school_preview else R.string.hub_advanced_preview),
                        textAlign = TextAlign.Center, fontSize = hubType(Theme.dimen.typography_body))
                }
            }
        }
    }
}

@Composable
private fun VocabularyCard(vocabulary: Vocabulary?, profile: Profile, modifier: Modifier, onClick: () -> Unit) {
    val white = colorResource(Theme.color.design_surface)
    val mint = colorResource(Theme.color.design_secondary)
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card))
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    Column(modifier.clip(shape).background(Brush.verticalGradient(listOf(white, white, lerp(white, mint, .7f))))
        .border(gap / 2, white, shape)
        .clickable(enabled = vocabulary != null, role = Role.Button, onClick = onClick).testTag("f05_hub_vocab")
        .padding(gap), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(xuebaLayout().panelGap))
        PracticeTitle(R.string.hub_vocab)
        vocabulary?.let { words ->
            val progress = if (words.unitCompleted) stringResource(R.string.hub_unit_done)
                else stringResource(R.string.hub_level_count, words.completedLevels, words.totalLevels)
            Text(progress, Modifier.background(colorResource(Theme.color.design_accent), CircleShape).padding(horizontal = gap * 2),
                fontSize = hubType(Theme.dimen.typography_label), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(stringResource(R.string.hub_word_count, words.wordCount), textAlign = TextAlign.Center,
                fontSize = hubType(Theme.dimen.typography_caption), fontWeight = FontWeight.SemiBold)
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(gap / 2),
                horizontalAlignment = Alignment.CenterHorizontally) {
                words.words.forEach { word ->
                    Text(word.english, Modifier.background(mint.copy(alpha = .3f), CircleShape).padding(horizontal = gap * 2),
                        fontSize = hubType(Theme.dimen.typography_label), fontWeight = FontWeight.Medium,
                        lineHeight = hubType(Theme.dimen.typography_body))
                }
            }
        } ?: Spacer(Modifier.weight(1f))
        if (profile.experimentGroup == "control") {
            Image(painterResource(Art.drawable.art_cover_example), null, Modifier.fillMaxWidth().weight(.65f))
        } else {
            Row(Modifier.fillMaxWidth().weight(.65f), horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.Bottom) {
                Image(painterResource(Art.drawable.art_character_teacher_encourage), null, Modifier.weight(1f).fillMaxHeight())
                Image(painterResource(Art.drawable.art_sprite_129), null, Modifier.weight(.8f).fillMaxHeight())
            }
        }
    }
}

@Composable
private fun PracticeTitle(label: Int) {
    val layout = xuebaLayout()
    val type = hubType(if (layout.compact) Theme.dimen.typography_button else Theme.dimen.typography_title)
    Text(stringResource(label), fontSize = type, lineHeight = type * 1.05f, fontWeight = FontWeight.Black,
        textAlign = TextAlign.Center)
}

@Composable
private fun UpcomingCard(label: Int, modifier: Modifier) {
    val white = colorResource(Theme.color.design_surface)
    val ink = colorResource(Theme.color.design_text)
    val gray = lerp(white, ink, .09f)
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    val layout = xuebaLayout()
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
        color = gray, contentColor = lerp(white, ink, .72f)) {
        Column(Modifier.fillMaxSize().padding(gap), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(layout.panelGap))
            PracticeTitle(label)
            Spacer(Modifier.height(gap))
            Text(stringResource(R.string.hub_soon), Modifier.background(lerp(white, ink, .18f), CircleShape).padding(horizontal = gap),
                fontSize = hubType(Theme.dimen.typography_caption), fontWeight = FontWeight.Bold)
            Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                UpcomingArt(label, Modifier.fillMaxWidth(.84f).fillMaxHeight(.72f))
            }
        }
    }
}

@Composable
private fun UpcomingArt(label: Int, modifier: Modifier) {
    val mono = remember { ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }) }
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_small))
    val ink = colorResource(Theme.color.design_text)
    val white = colorResource(Theme.color.design_surface)
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    Box(modifier, contentAlignment = Alignment.Center) {
        when (label) {
            R.string.hub_review -> {
                Image(painterResource(Art.drawable.art_card_back), null, Modifier.fillMaxSize(.84f).rotate(11f), colorFilter = mono)
                Image(painterResource(Art.drawable.art_cover_upcoming), null, Modifier.fillMaxSize(.78f).rotate(-12f))
            }
            R.string.hub_lesson -> Column(Modifier.fillMaxWidth().aspectRatio(1.35f)
                .clip(shape).background(lerp(white, ink, .25f)).padding(gap), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.weight(1f).fillMaxWidth().background(white, shape), contentAlignment = Alignment.Center) {
                    Image(painterResource(Art.drawable.art_cover_upcoming), null, Modifier.fillMaxSize())
                }
                Row(Modifier.fillMaxWidth().padding(top = gap), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(gap)) {
                    Canvas(Modifier.size(dimensionResource(Theme.dimen.spacing_sm))) {
                        val play = Path().apply { moveTo(0f, 0f); lineTo(size.width, size.height / 2); lineTo(0f, size.height); close() }
                        drawPath(play, white)
                    }
                    Spacer(Modifier.weight(1f).height(gap).background(white, CircleShape))
                }
            }
            else -> Image(painterResource(Art.drawable.art_icon_top_textbook), null,
                Modifier.fillMaxSize(), colorFilter = mono)
        }
    }
}
