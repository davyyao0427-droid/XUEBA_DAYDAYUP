package cn.xueba.client.feature.streak

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Milestone
import cn.xueba.client.core.network.Streak
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun CheckInCelebrations(inbox: CheckInInbox, streak: Streak) {
    val companionsEnabled = LocalCompanionsEnabled.current
    var current by remember(inbox, companionsEnabled) { mutableStateOf<Celebration?>(null) }
    val revision by CheckInInbox.changes.collectAsState()
    LaunchedEffect(inbox, streak, revision, current, companionsEnabled) {
        if (current == null) current = withContext(Dispatchers.IO) { inbox.takeNext(streak, companionsEnabled) }
    }
    val event = current ?: return
    Dialog(onDismissRequest = { current = null }, properties = DialogProperties(
        usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false)) {
        val layout = xuebaLayout()
        val gap = dimensionResource(Theme.dimen.spacing_sm)
        Box(Modifier.fillMaxSize().background(colorResource(Theme.color.design_text).copy(alpha = .50f)),
            contentAlignment = Alignment.Center) {
            Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(layout.pagePadding),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(gap)) {
                CelebrationArt(event is Celebration.CheckIn, Modifier.height(layout.buttonHeight * 1.35f).aspectRatio(2f))
                val title = when (event) {
                    is Celebration.CheckIn -> stringResource(R.string.streak_consecutive, event.streak.consecutiveDays)
                    is Celebration.Reward -> stringResource(R.string.streak_milestone, event.milestone.day)
                }
                Text(title, Modifier.background(colorResource(Theme.color.design_secondary), CircleShape)
                    .padding(horizontal = layout.cardPadding, vertical = gap),
                    fontSize = layout.titleSize, fontWeight = FontWeight.Black, color = colorResource(Theme.color.design_text))
                when (event) {
                    is Celebration.CheckIn -> WeekStamps(event.streak)
                    is Celebration.Reward -> MilestonePrizes(event.milestone)
                }
                XuebaPrimaryButton(stringResource(if (event is Celebration.CheckIn) R.string.streak_great else R.string.streak_accept),
                    { current = null })
            }
        }
    }
}

@Composable
private fun WeekStamps(streak: Streak) {
    val days = stringArrayResource(R.array.streak_week_labels)
    val latest = streak.week.indexOfLast { it.checkedIn }
    val glow = remember(streak) { Animatable(.5f) }
    LaunchedEffect(streak) {
        glow.animateTo(1.32f, tween(420, easing = FastOutSlowInEasing))
        glow.animateTo(1f, tween(260))
    }
    val spacing = dimensionResource(Theme.dimen.spacing_sm)
    Row(Modifier.background(colorResource(Theme.color.design_surface), RoundedCornerShape(xuebaLayout().cardPadding))
        .padding(horizontal = xuebaLayout().cardPadding, vertical = spacing),
        horizontalArrangement = Arrangement.spacedBy(spacing)) {
        streak.week.take(days.size).forEachIndexed { i, day ->
            val label = stringResource(R.string.streak_week_day, day.date,
                stringResource(if (day.checkedIn) R.string.streak_checked else R.string.streak_unchecked))
            Column(Modifier.clearAndSetSemantics { contentDescription = label }, horizontalAlignment = Alignment.CenterHorizontally) {
                Text(days[i], fontWeight = FontWeight.Bold, color = colorResource(Theme.color.design_text))
                Box(Modifier.size(dimensionResource(Theme.dimen.spacing_xl)).scale(if (i == latest) glow.value else 1f)
                    .background(if (day.checkedIn) colorResource(Theme.color.design_accent)
                        else colorResource(Theme.color.design_text).copy(alpha = .13f), CircleShape), contentAlignment = Alignment.Center) {
                    if (day.checkedIn) Text(stringResource(Theme.string.ui_checkmark), fontWeight = FontWeight.Black,
                        color = colorResource(Theme.color.design_text))
                }
            }
        }
    }
}

@Composable
private fun MilestonePrizes(reward: Milestone) {
    val layout = xuebaLayout()
    Row(Modifier.background(colorResource(Theme.color.design_surface), RoundedCornerShape(layout.cardPadding))
        .padding(layout.cardPadding), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        if (reward.advancedBalls > 0) RewardItem(stringResource(R.string.streak_advanced_balls, reward.advancedBalls)) {
            Image(painterResource(Art.drawable.art_icon_reward_advanced_ball), null, Modifier.size(layout.buttonHeight))
        }
        if (reward.masterBalls > 0) RewardItem(stringResource(R.string.streak_master_balls, reward.masterBalls)) {
            Image(painterResource(Art.drawable.art_icon_reward_master_ball), null, Modifier.size(layout.buttonHeight))
        }
        if (reward.cardNo > 0) RewardItem(stringResource(R.string.streak_sprite, reward.cardNo)) {
            val assets = LocalContext.current.assets
            val picture by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, assets, reward.cardNo) {
                value = withContext(Dispatchers.IO) { PackagedMedia(assets).spriteThumbnail(reward.cardNo).asImageBitmap() }
            }
            Box(Modifier.size(layout.buttonHeight).background(colorResource(Theme.color.design_background), CircleShape)) {
                picture?.let { Image(it, null, Modifier.fillMaxSize()) }
            }
        }
    }
}

@Composable
private fun RewardItem(label: String, icon: @Composable () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        icon()
        Text(label, fontWeight = FontWeight.Bold, color = colorResource(Theme.color.design_text))
    }
}

@Composable
private fun CelebrationArt(stamp: Boolean, modifier: Modifier) {
    val gold = colorResource(Theme.color.design_accent)
    val accent = colorResource(Theme.color.design_rarity_ssr)
    val secondary = colorResource(Theme.color.design_secondary)
    Canvas(modifier) {
        // A common 200 x 100 drawing space keeps the reward art legible at either layout size.
        scale(size.width / 200, size.height / 100, Offset.Zero) {
            if (stamp) {
                val flame = Path().apply {
                    moveTo(96f, 2f)
                    cubicTo(131f, 25f, 104f, 44f, 122f, 39f)
                    cubicTo(156f, 83f, 113f, 104f, 94f, 97f)
                    cubicTo(62f, 92f, 57f, 65f, 78f, 42f)
                    cubicTo(77f, 66f, 99f, 42f, 96f, 2f)
                    close()
                }
                drawPath(flame, accent)
                val center = Path().apply {
                    moveTo(102f, 48f)
                    cubicTo(108f, 62f, 127f, 79f, 108f, 91f)
                    cubicTo(81f, 106f, 77f, 74f, 93f, 64f)
                    cubicTo(96f, 74f, 103f, 61f, 102f, 48f)
                }
                drawPath(center, gold)
            } else {
                drawOval(gold, Offset(68f, 4f), Size(30f, 32f))
                drawOval(gold, Offset(102f, 4f), Size(30f, 32f))
                drawRect(accent, Offset(60f, 50f), Size(80f, 46f))
                drawRect(gold, Offset(54f, 31f), Size(92f, 15f))
                drawRect(secondary, Offset(92f, 31f), Size(16f, 15f))
                drawRect(secondary, Offset(92f, 50f), Size(16f, 46f))
            }
            fun spark(x: Float, y: Float, radius: Float) = Path().apply {
                moveTo(x, y - radius)
                lineTo(x + radius / 3, y - radius / 3)
                lineTo(x + radius, y)
                lineTo(x + radius / 3, y + radius / 3)
                lineTo(x, y + radius)
                lineTo(x - radius / 3, y + radius / 3)
                lineTo(x - radius, y)
                lineTo(x - radius / 3, y - radius / 3)
                close()
            }
            drawPath(spark(26f, 50f, 11f), gold)
            drawPath(spark(173f, 26f, 8f), gold)
            drawPath(spark(159f, 74f, 5f), gold)
        }
    }
}
