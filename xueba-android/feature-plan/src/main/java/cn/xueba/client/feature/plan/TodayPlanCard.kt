package cn.xueba.client.feature.plan

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.PlanDay
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.RewardPreview
import cn.xueba.client.core.network.TodayPlan
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.xuebaLayout

@Composable
fun TodayPlanCard(
    plan: TodayPlan, onPractice: (String) -> Unit, onSwitchBook: () -> Unit,
    modifier: Modifier = Modifier, showRewards: Boolean = true,
    assistant: (@Composable () -> Unit)? = null
) {
    val layout = xuebaLayout()
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    var selectedDay by rememberSaveable(plan.textbook.bookId, plan.unit?.unitId, plan.dayNo) { mutableIntStateOf(plan.dayNo) }
    val preview = plan.preview(selectedDay)
    LaunchedEffect(plan.textbook.bookId, plan.unit?.unitId, plan.dayNo) { Analytics.planViewed(plan.dayNo) }
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
        color = colorResource(Theme.color.design_surface), contentColor = colorResource(Theme.color.design_text),
        shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
        Column(Modifier.fillMaxSize().padding(if (layout.compact) dimensionResource(Theme.dimen.spacing_sm) else layout.cardPadding),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(R.string.plan_title), Modifier.background(colorResource(Theme.color.design_secondary), CircleShape)
                .padding(horizontal = layout.cardPadding), fontWeight = FontWeight.Black,
                fontSize = labelSize(if (layout.compact) Theme.dimen.typography_button else Theme.dimen.typography_title))
            val book = stringResource(R.string.plan_book, plan.textbook.name, plan.textbook.grade, plan.textbook.semester)
            val unit = plan.unit?.let { stringResource(R.string.plan_unit, it.unitNo, it.name) }
            Text(listOfNotNull(book, unit).joinToString("　"), fontSize = labelSize(Theme.dimen.typography_caption),
                textAlign = TextAlign.Center, lineHeight = labelSize(Theme.dimen.typography_label))
            if (preview.action == PlanAction.SwitchBook) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    Text(stringResource(R.string.plan_finished), fontSize = layout.titleSize, fontWeight = FontWeight.Bold)
                }
                assistant?.invoke()
                XuebaPrimaryButton(stringResource(R.string.plan_switch_book), {
                    Analytics.planClicked(selectedDay, PlanAction.SwitchBook.name)
                    onSwitchBook()
                })
                return@Column
            }
            Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                preview.days.forEach { day ->
                    val selected = day.dayNo == selectedDay
                    Box(Modifier.weight(1f).height(dimensionResource(Theme.dimen.layout_min_touch_dp))
                        .selectable(selected, role = Role.Tab) {
                            Analytics.planClicked(day.dayNo, PlanAction.Preview.name)
                            selectedDay = day.dayNo
                        }, contentAlignment = Alignment.Center) {
                        Text(if (day.dayNo == plan.dayNo) stringResource(R.string.plan_today) else stringResource(R.string.plan_day, day.dayNo),
                            Modifier.fillMaxWidth().background(
                                if (selected) colorResource(Theme.color.design_accent) else colorResource(Theme.color.design_secondary).copy(alpha = .24f),
                                CircleShape).padding(vertical = gap), textAlign = TextAlign.Center,
                            fontWeight = FontWeight.Bold, fontSize = labelSize(Theme.dimen.typography_label))
                    }
                }
            }
            key(selectedDay) {
                Box(Modifier.fillMaxWidth().weight(1f)) {
                    preview.selected?.let { DayContents(it, selectedDay == plan.dayNo, shortLabels = assistant != null) }
                }
            }
            assistant?.invoke()
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(gap, Alignment.End)) {
                if (preview.action == PlanAction.ReplayPk) {
                    val ink = colorResource(Theme.color.design_error)
                    Text(stringResource(R.string.plan_completed), Modifier.rotate(-5f)
                        .background(colorResource(Theme.color.design_surface).copy(alpha = .92f))
                        .border(1.dp, ink).padding(horizontal = gap), color = ink,
                        fontSize = labelSize(Theme.dimen.typography_label), fontWeight = FontWeight.Black)
                }
                if (showRewards && preview.action == PlanAction.DailyPk) {
                    RewardPreviewRow(plan.rewardPreview, Modifier.weight(1f))
                }
                val actionLabel = when (preview.action) {
                    PlanAction.DailyPk -> R.string.plan_go
                    PlanAction.ReplayPk -> R.string.plan_replay
                    else -> R.string.plan_preview
                }
                XuebaPrimaryButton(stringResource(actionLabel), {
                    Analytics.planClicked(selectedDay, preview.action.name)
                    when (preview.action) {
                        PlanAction.DailyPk -> onPractice("dailyPk")
                        PlanAction.ReplayPk -> onPractice("replayPk")
                        else -> Unit
                    }
                }, enabled = preview.action != PlanAction.Preview)
            }
        }
    }
}

@Composable
private fun labelSize(token: Int) = with(androidx.compose.ui.platform.LocalDensity.current) { dimensionResource(token).toSp() }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DayContents(day: PlanDay, isToday: Boolean, shortLabels: Boolean) {
    val layout = xuebaLayout()
    val small = dimensionResource(Theme.dimen.spacing_xs)
    val wordsLabel = stringResource(if (isToday && !shortLabels) R.string.plan_words_today else R.string.plan_words)
    val sentencesLabel = stringResource(if (isToday && !shortLabels) R.string.plan_sentences_today else R.string.plan_sentences)
    if (layout.compact) {
        // Keep the words and their label on one line. The sentence gets the whole width below it.
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(small / 2)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(small)) {
                SectionLabel(wordsLabel, compact = true)
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(small / 2)) {
                    day.words.forEach { WordChip(it.english, compact = true, narrow = shortLabels) }
                }
            }
            SectionLabel(sentencesLabel, compact = true, modifier = Modifier.fillMaxWidth())
            day.sentences.forEach { SentenceLine(it.english, compact = true) }
        }
        return
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight),
            verticalArrangement = Arrangement.spacedBy(layout.cardPadding, Alignment.CenterVertically)) {
            Column(verticalArrangement = Arrangement.spacedBy(layout.panelGap / 2)) {
                SectionLabel(wordsLabel, compact = false, modifier = Modifier.fillMaxWidth())
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(small, Alignment.CenterHorizontally),
                    verticalArrangement = Arrangement.spacedBy(small)) {
                    day.words.forEach { WordChip(it.english, compact = false) }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(layout.panelGap / 2)) {
                SectionLabel(sentencesLabel, compact = false, modifier = Modifier.fillMaxWidth())
                day.sentences.forEach { SentenceLine(it.english, compact = false) }
            }
        }
    }
}

@Composable
private fun WordChip(word: String, compact: Boolean, narrow: Boolean = false) {
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    val type = labelSize(if (compact) Theme.dimen.typography_label else Theme.dimen.typography_button)
    Text(word, Modifier.clip(RoundedCornerShape(gap)).background(colorResource(Theme.color.design_accent).copy(alpha = .42f))
        .padding(horizontal = if (narrow) gap / 2 else if (compact) gap else gap * 2, vertical = if (compact) 0.dp else gap),
        maxLines = 1, fontSize = type, lineHeight = type * 1.15f, fontWeight = FontWeight.Bold)
}

@Composable
private fun SentenceLine(sentence: String, compact: Boolean) {
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    val type = labelSize(if (compact) Theme.dimen.typography_label else Theme.dimen.typography_button)
    Text(sentence, Modifier.fillMaxWidth().background(colorResource(Theme.color.design_background), RoundedCornerShape(gap))
        .padding(horizontal = gap * 2, vertical = if (compact) 0.dp else gap),
        fontSize = type, lineHeight = type * 1.2f, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
}

@Composable
private fun SectionLabel(label: String, compact: Boolean, modifier: Modifier = Modifier) {
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    val type = labelSize(if (compact) Theme.dimen.typography_caption else Theme.dimen.typography_button)
    Text(label, modifier.background(colorResource(Theme.color.design_secondary).copy(alpha = .20f), CircleShape)
        .padding(horizontal = if (compact) gap else gap * 2, vertical = if (compact) 0.dp else gap),
        fontWeight = FontWeight.Bold, fontSize = type, lineHeight = type * 1.15f)
}

@Composable
private fun RewardPreviewRow(preview: RewardPreview, modifier: Modifier) {
    val gap = dimensionResource(Theme.dimen.spacing_xs)
    Column(modifier) {
        Text(stringResource(R.string.plan_earned), fontSize = labelSize(Theme.dimen.typography_caption))
        Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
            val icon = dimensionResource(Theme.dimen.spacing_lg)
            Image(painterResource(Art.drawable.art_icon_reward_xp), stringResource(R.string.plan_xp_description), Modifier.size(icon))
            Text(stringResource(R.string.plan_xp, preview.xp), fontSize = labelSize(Theme.dimen.typography_label), fontWeight = FontWeight.Bold)
            Image(painterResource(Art.drawable.art_icon_reward_advanced_ball), stringResource(R.string.plan_ball_description), Modifier.size(icon))
            Text(stringResource(R.string.plan_balls, preview.advancedBalls), fontSize = labelSize(Theme.dimen.typography_label), fontWeight = FontWeight.Bold)
        }
    }
}
