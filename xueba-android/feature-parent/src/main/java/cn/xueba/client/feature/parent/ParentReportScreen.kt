package cn.xueba.client.feature.parent

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.PeriodReport
import cn.xueba.client.core.network.ReportSprite
import cn.xueba.client.core.network.Sprite
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.XuebaSegments
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun ParentReportScreen(model: ParentReportModel, back: () -> Unit) {
    val layout = xuebaLayout()
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(model, refresh) { model.load() }
    val page = model.page
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        ParentHeader(R.string.parent_report, back) {
            XuebaSegments(listOf(stringResource(R.string.parent_today), stringResource(R.string.parent_week)),
                model.period.ordinal, { model.select(ReportPeriod.entries[it]) }, Modifier.width(layout.buttonHeight * 4.5f))
            if (page?.empty == true) ParentText(stringResource(R.string.parent_no_activity), size = Theme.dimen.typography_label, muted = true)
        }
        if (page == null) {
            ParentLoad(model.error, { refresh++ }, Modifier.fillMaxSize())
        } else {
            val period = page.selected
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    Metric(R.string.parent_study_time, duration(period.studyMs), Art.drawable.art_icon_top_textbook, Modifier.weight(1f))
                    if (model.companionsEnabled) Metric(R.string.parent_fun_time, duration(period.funMs), Art.drawable.art_character_state_celebrate, Modifier.weight(1f))
                    Metric(R.string.parent_plans, stringResource(R.string.parent_days, period.completedPlanDays),
                        if (model.companionsEnabled) Art.drawable.art_icon_reward_xp else Art.drawable.art_icon_top_textbook,
                        Modifier.weight(1f))
                    Metric(R.string.parent_questions, stringResource(R.string.parent_answer_count, period.questionCount),
                        Art.drawable.art_icon_top_album, Modifier.weight(1f), stringResource(R.string.parent_accuracy, page.percent))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    ReportCard(if (model.companionsEnabled) R.string.parent_compare else R.string.parent_study_time,
                        Modifier.weight(1.12f)) { Comparison(page, model.companionsEnabled) }
                    if (model.companionsEnabled) ReportCard(R.string.parent_companions, Modifier.weight(1f)) {
                        if (page.companions.isEmpty()) EmptyLine(R.string.parent_no_companion)
                        page.companions.forEach { sprite ->
                            val own = model.sprites[sprite.spriteId]
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
                                ReportPortrait(sprite.cardNo, Modifier.size(layout.buttonHeight * .67f))
                                ParentText(spriteName(sprite, own), Modifier.weight(1f), size = Theme.dimen.typography_label, bold = true)
                                own?.let { ParentText(stringResource(R.string.parent_level, it.level), size = Theme.dimen.typography_caption) }
                                sprite.questions?.let { ParentText(stringResource(R.string.parent_practiced, it), size = Theme.dimen.typography_label) }
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    if (model.companionsEnabled) ReportCard(R.string.parent_new_sprites, Modifier.weight(1f)) {
                        if (period.newSprites.isEmpty()) EmptyLine(R.string.parent_no_new_sprites)
                        else LazyRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                            items(period.newSprites, key = { it.spriteId }) { sprite ->
                                Column(Modifier.width(layout.buttonHeight * 1.5f), horizontalAlignment = Alignment.CenterHorizontally) {
                                    ReportPortrait(sprite.cardNo, Modifier.size(layout.buttonHeight))
                                    ParentText(spriteName(sprite, model.sprites[sprite.spriteId]), size = Theme.dimen.typography_caption, center = true)
                                }
                            }
                        }
                    }
                    ReportCard(R.string.parent_mistakes, Modifier.weight(1.12f),
                        if (model.period == ReportPeriod.Today && page.mistakes.isNotEmpty()) stringResource(R.string.parent_week) else null) {
                        if (page.mistakes.isEmpty()) EmptyLine(R.string.parent_no_mistakes)
                        page.mistakes.forEach { mistake ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                                verticalAlignment = Alignment.CenterVertically) {
                                ParentText(mistake.english, Modifier.weight(1f), size = Theme.dimen.typography_label, bold = true)
                                ParentText(stringResource(R.string.parent_wrong_count, mistake.wrongCount),
                                    size = Theme.dimen.typography_label)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun duration(ms: Long): String {
    val t = ReportTime.fromMs(ms)
    return when {
        t.hours > 0 -> stringResource(R.string.parent_hours_minutes, t.hours, t.minutes)
        t.minutes > 0 || ms <= 0 -> stringResource(R.string.parent_minutes, t.minutes)
        t.seconds == 0 -> stringResource(R.string.parent_short_time)
        else -> stringResource(R.string.parent_seconds, t.seconds)
    }
}

@Composable
private fun Metric(title: Int, value: String, icon: Int, modifier: Modifier, extra: String? = null) {
    val layout = xuebaLayout()
    ParentSurface(modifier) {
        Row(Modifier.fillMaxWidth().heightIn(min = layout.buttonHeight * 1.58f).padding(layout.panelGap),
            horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs)),
            verticalAlignment = Alignment.CenterVertically) {
            Image(painterResource(icon), null, Modifier.size(if (layout.compact) layout.buttonHeight * .70f else layout.buttonHeight * .86f))
            Column(Modifier.weight(1f)) {
                ParentText(stringResource(title), size = Theme.dimen.typography_label, bold = true)
                ParentText(value, size = if (layout.compact) Theme.dimen.typography_button else Theme.dimen.typography_title, bold = true)
                extra?.let { ParentText(it, size = Theme.dimen.typography_caption) }
            }
        }
    }
}

@Composable
private fun ReportCard(title: Int, modifier: Modifier, note: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val layout = xuebaLayout()
    ParentSurface(modifier) {
        Column(Modifier.fillMaxWidth().padding(horizontal = layout.cardPadding, vertical = layout.panelGap),
            verticalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                Box(Modifier.size(width = dimensionResource(Theme.dimen.spacing_xs), height = dimensionResource(Theme.dimen.spacing_lg))
                    .background(colorResource(Theme.color.design_secondary), CircleShape))
                ParentText(stringResource(title), size = Theme.dimen.typography_body, bold = true)
                note?.let { ParentText(it, size = Theme.dimen.typography_caption, muted = true) }
            }
            content()
        }
    }
}

@Composable
private fun EmptyLine(id: Int) {
    ParentText(stringResource(id), modifier = Modifier.padding(vertical = dimensionResource(Theme.dimen.spacing_sm)),
        size = Theme.dimen.typography_label, muted = true)
}

@Composable
private fun Comparison(page: ReportPage, companionsEnabled: Boolean) {
    if (companionsEnabled) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_sm))) {
        listOf(R.string.parent_study_legend to Theme.color.design_primary, R.string.parent_fun_legend to Theme.color.design_accent).forEach { (title, color) ->
            Box(Modifier.size(dimensionResource(Theme.dimen.spacing_sm)).background(colorResource(color), CircleShape))
            ParentText(stringResource(title), size = Theme.dimen.typography_caption)
        }
    }
    BarGroup(R.string.parent_today, page.report.today, page, companionsEnabled)
    BarGroup(R.string.parent_week, page.report.last7Days, page, companionsEnabled)
}

@Composable
private fun BarGroup(title: Int, period: PeriodReport, page: ReportPage, companionsEnabled: Boolean) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
        ParentText(stringResource(title), Modifier.width(xuebaLayout().buttonHeight * 1.15f),
            size = Theme.dimen.typography_label, bold = true)
        Column(Modifier.weight(1f)) {
            DurationBar(period.studyMs, Theme.color.design_primary, page.fraction(period.studyMs))
            if (companionsEnabled) DurationBar(period.funMs, Theme.color.design_accent, page.fraction(period.funMs))
        }
    }
}

@Composable
private fun DurationBar(ms: Long, fill: Int, fraction: Float) {
    val background = colorResource(Theme.color.design_background)
    val active = colorResource(fill)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_sm))) {
        Canvas(Modifier.weight(.68f).height(dimensionResource(Theme.dimen.spacing_sm))) {
            val radius = CornerRadius(size.height / 2)
            drawRoundRect(background, cornerRadius = radius)
            if (fraction > 0f) drawRoundRect(active, size = Size(size.width * fraction, size.height), cornerRadius = radius)
        }
        ParentText(duration(ms), Modifier.weight(.32f), size = Theme.dimen.typography_caption)
    }
}

@Composable
private fun spriteName(sprite: ReportSprite, inventory: Sprite?) = inventory?.name ?: stringResource(R.string.parent_card_no, sprite.cardNo)

@Composable
private fun ReportPortrait(cardNo: Int, modifier: Modifier) {
    val assets = LocalContext.current.assets
    val bitmap by produceState<ImageBitmap?>(null, assets, cardNo) {
        value = withContext(Dispatchers.IO) { PackagedMedia(assets).spriteThumbnail(cardNo).asImageBitmap() }
    }
    Box(modifier.clip(CircleShape).background(colorResource(Theme.color.design_background)), contentAlignment = Alignment.Center) {
        bitmap?.let { Image(it, null, Modifier.fillMaxSize()) }
    }
}
