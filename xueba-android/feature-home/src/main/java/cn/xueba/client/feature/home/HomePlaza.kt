package cn.xueba.client.feature.home

import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.TodayPlan
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.WeekDay
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme

@Composable
internal fun sizeText(id: Int) = with(LocalDensity.current) { dimensionResource(id).toSp() }

@Composable
internal fun PanelSurface(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
        color = colorResource(Theme.color.design_surface), contentColor = colorResource(Theme.color.design_text),
        border = BorderStroke(1.dp, colorResource(Theme.color.design_secondary).copy(alpha = .65f)),
        shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp), content = content)
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun HomePlaza(
    data: HomeData, showGuide: Boolean, highlightPlan: Boolean, showPracticePreview: Boolean,
    planCard: @Composable (TodayPlan) -> Unit, cached: Boolean, onRetry: () -> Unit,
    showParentHint: Boolean, dismissParentHint: () -> Unit,
    onNavigate: (HomeDestination) -> Unit,
    onSprite: () -> Unit, onWeek: () -> Unit, onFun: () -> Unit
) {
    val layout = xuebaLayout()
    val gap = dimensionResource(if (layout.compact) Theme.dimen.spacing_xs else Theme.dimen.spacing_sm)
    var expanded by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            PanelSurface {
                Row(Modifier.padding(end = dimensionResource(Theme.dimen.spacing_lg)),
                    horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
                    TrainerPortrait(data.profile.trainerId ?: "blue", data.profile.skinId ?: "classic", layout.buttonHeight)
                    Column {
                        Text(data.profile.nickname ?: stringResource(R.string.home_trainer), maxLines = 1,
                            fontSize = sizeText(Theme.dimen.typography_button), fontWeight = FontWeight.Black)
                        Text(stringResource(R.string.home_total, data.streak.totalDays),
                            Modifier.background(colorResource(Theme.color.design_secondary).copy(alpha = .32f), CircleShape)
                                .padding(horizontal = dimensionResource(Theme.dimen.spacing_sm)),
                            fontSize = sizeText(Theme.dimen.typography_caption), fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            if (cached) XuebaSecondaryButton(stringResource(R.string.home_retry_refresh), onRetry)
            Box {
                TopEntry(Art.drawable.art_icon_top_parent, R.string.home_parent) { onNavigate(HomeDestination.PARENT) }
                DropdownMenu(showParentHint, dismissParentHint) {
                    Text(stringResource(R.string.home_parent_hint), Modifier.padding(horizontal = layout.cardPadding),
                        style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
                    DropdownMenuItem(text = { Text(stringResource(R.string.home_understand)) }, onClick = dismissParentHint)
                }
            }
            TopEntry(Art.drawable.art_icon_top_textbook, R.string.home_textbook) { onNavigate(HomeDestination.TEXTBOOK) }
            if (data.showCompanions)
                TopEntry(Art.drawable.art_icon_top_album, R.string.home_album) { onNavigate(HomeDestination.ALBUM) }
            Box {
                TopEntry(Art.drawable.art_icon_top_more, R.string.home_more,
                    longPress = if (showPracticePreview) ({ onNavigate(HomeDestination.PRACTICE_PREVIEW) }) else null) {
                    Analytics.homeEntry("more")
                    expanded = true
                }
                DropdownMenu(expanded, { expanded = false }, shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
                    containerColor = colorResource(Theme.color.design_surface)) {
                    DropdownMenuItem(enabled = false, onClick = {},
                        leadingIcon = { Image(painterResource(Art.drawable.art_icon_top_textbook), null, Modifier.size(layout.buttonHeight / 2)) },
                        text = { Text(stringResource(R.string.home_learn_soon)) })
                    DropdownMenuItem(leadingIcon = { Icon(Icons.Rounded.Settings, null, tint = colorResource(Theme.color.design_primary)) },
                        text = { Text(stringResource(R.string.home_settings)) },
                        onClick = { expanded = false; onNavigate(HomeDestination.SETTINGS) })
                }
            }
        }
        Spacer(Modifier.height(gap))
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val stageHeight = if (layout.compact) maxHeight else minOf(maxHeight, maxWidth * .49f)
            Row(Modifier.fillMaxWidth().height(stageHeight), horizontalArrangement = Arrangement.spacedBy(gap),
                verticalAlignment = Alignment.CenterVertically) {
                ActorCorner(data, onSprite, onFun, { onNavigate(HomeDestination.PROMOTION) },
                    Modifier.weight(.25f).fillMaxHeight())
                CheckInCard(data, onWeek, Modifier.weight(.21f))
                Column(Modifier.weight(.48f).fillMaxHeight(), horizontalAlignment = Alignment.End) {
                    Box(Modifier.weight(1f).fillMaxWidth().then(if (highlightPlan) Modifier
                        .testTag("fun-study-highlight")
                        .border(dimensionResource(Theme.dimen.spacing_xs), colorResource(Theme.color.design_accent),
                            RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)))
                        .padding(dimensionResource(Theme.dimen.spacing_xs)) else Modifier)) {
                        planCard(data.plan)
                        if (showGuide) {
                            val bounce by rememberInfiniteTransition(label = "study gesture").animateFloat(
                                0f, 1f, infiniteRepeatable(tween(650), RepeatMode.Reverse), label = "hand")
                            Surface(Modifier.align(Alignment.BottomEnd)
                                .padding(end = layout.cardPadding, bottom = layout.buttonHeight + gap)
                                .offset(y = gap * bounce), shape = CircleShape,
                                color = colorResource(Theme.color.design_text), contentColor = colorResource(Theme.color.design_surface)) {
                                Text(stringResource(R.string.home_gesture), Modifier.padding(horizontal = layout.panelGap, vertical = gap),
                                    fontSize = sizeText(Theme.dimen.typography_label))
                            }
                        }
                    }
                    data.active?.let { sprite ->
                        Text(stringResource(R.string.home_reward_owner, sprite.name),
                            Modifier.padding(top = gap).testTag("reward-owner-${sprite.spriteId}")
                                .background(colorResource(Theme.color.design_surface).copy(alpha = .96f), CircleShape)
                                .padding(horizontal = layout.panelGap),
                            color = colorResource(Theme.color.design_text), fontSize = sizeText(Theme.dimen.typography_caption))
                    }
                }
                StudyHandle { onNavigate(HomeDestination.STUDY) }
            }
        }
    }
    if (expanded) Spacer(Modifier.fillMaxSize().background(colorResource(Theme.color.design_text).copy(alpha = .24f)))
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TopEntry(image: Int, name: Int, longPress: (() -> Unit)? = null, onClick: () -> Unit) {
    val layout = xuebaLayout()
    val label = stringResource(name)
    val small = dimensionResource(Theme.dimen.spacing_xs)
    Column(Modifier.widthIn(min = dimensionResource(Theme.dimen.layout_min_touch_dp))
        .clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_small)))
        .combinedClickable(role = Role.Button, onClick = onClick, onLongClick = longPress,
            onLongClickLabel = longPress?.let { stringResource(R.string.home_preview) }).padding(horizontal = small),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Image(painterResource(image), null, Modifier.size(layout.buttonHeight * .82f)
            .background(colorResource(Theme.color.design_surface), CircleShape)
            .border(1.dp, colorResource(Theme.color.design_primary), CircleShape).padding(small))
        Text(label, Modifier.background(colorResource(Theme.color.design_surface), CircleShape).padding(horizontal = small),
            color = colorResource(Theme.color.design_text), fontSize = sizeText(Theme.dimen.typography_caption),
            fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
private fun ActorCorner(data: HomeData, onSprite: () -> Unit, onFun: () -> Unit, onPromotion: () -> Unit, modifier: Modifier) {
    val layout = xuebaLayout()
    val ink = colorResource(Theme.color.design_text)
    BoxWithConstraints(modifier) {
        val trainerSize = minOf(if (layout.compact) maxWidth else maxWidth * 1.25f, maxHeight * .90f)
        val trainerX = if (data.active == null) 0.dp else -maxWidth * .18f
        val bottom = if (data.showCompanions) layout.buttonHeight else 0.dp
        TrainerPlayer(data.profile.trainerId ?: "blue", data.profile.skinId ?: "classic", SpriteMotion.Idle,
            stringResource(R.string.home_trainer), Modifier.align(Alignment.BottomStart)
                .offset(x = trainerX, y = -bottom).requiredSize(trainerSize))
        data.active?.let { sprite ->
            val label = stringResource(R.string.home_sprite, sprite.name)
            Column(Modifier.align(Alignment.BottomEnd).offset(y = -bottom).testTag("active-sprite-${sprite.spriteId}")
                .clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_button)))
                .clickable(role = Role.Button, onClick = onSprite).semantics { contentDescription = label },
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text(stringResource(R.string.home_level, sprite.level), Modifier
                    .background(colorResource(Theme.color.design_accent), CircleShape)
                    .padding(horizontal = dimensionResource(Theme.dimen.spacing_sm)), color = ink,
                    fontWeight = FontWeight.Black, fontSize = sizeText(Theme.dimen.typography_label))
                SpritePlayer(sprite.cardNo, SpriteMotion.Idle, sprite.name,
                    Modifier.size(trainerSize * .52f).clearAndSetSemantics { })
            }
        }
        if (data.showCompanions) {
            val allowed = data.permission?.allowed == true
            Surface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(layout.buttonHeight)
                .clip(CircleShape).clickable(role = Role.Button, onClick = onFun),
                shape = CircleShape, color = if (allowed) colorResource(Theme.color.design_accent)
                else lerp(colorResource(Theme.color.design_surface), ink, .22f), contentColor = ink,
                border = BorderStroke(dimensionResource(Theme.dimen.shadow_card_offset_ydp), colorResource(Theme.color.design_surface)),
                shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_sm), Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically) {
                    Image(painterResource(Art.drawable.art_bg_prepare), null,
                        Modifier.size(layout.buttonHeight * .65f).clip(CircleShape), contentScale = ContentScale.Crop)
                    Text(stringResource(R.string.home_fun), fontWeight = FontWeight.Black,
                        fontSize = sizeText(Theme.dimen.typography_button))
                    if (!allowed) Text(stringResource(R.string.home_lock), fontSize = sizeText(Theme.dimen.typography_label))
                }
            }
        }
        if (data.promotionVisible) XuebaSecondaryButton(stringResource(R.string.home_promotion), onPromotion,
            Modifier.align(Alignment.TopStart))
    }
}

@Composable
private fun StudyHandle(open: () -> Unit) {
    val layout = xuebaLayout()
    val text = stringResource(R.string.home_study)
    val width = dimensionResource(Theme.dimen.layout_min_touch_dp)
    val latest by rememberUpdatedState(open)
    Box(Modifier.width(width).heightIn(min = layout.buttonHeight * 2)
        .clip(CircleShape).background(colorResource(Theme.color.design_secondary))
        .border(1.dp, colorResource(Theme.color.design_surface), CircleShape)
        .pointerInput(width) {
            var distance = 0f
            detectHorizontalDragGestures(onDragStart = { distance = 0f },
                onDragEnd = { if (distance <= -viewConfiguration.touchSlop) latest() }) { change, drag ->
                change.consume()
                distance += drag
            }
        }.clickable(role = Role.Button, onClick = open).semantics { contentDescription = text },
        contentAlignment = Alignment.Center) {
        Text(stringResource(R.string.home_vertical_study), Modifier.padding(vertical = layout.panelGap),
            textAlign = TextAlign.Center, fontWeight = FontWeight.Black, color = colorResource(Theme.color.design_text),
            fontSize = sizeText(Theme.dimen.typography_body), lineHeight = sizeText(Theme.dimen.typography_button))
    }
}

@Composable
private fun CheckInCard(data: HomeData, onWeek: () -> Unit, modifier: Modifier) {
    val layout = xuebaLayout()
    val pad = dimensionResource(if (layout.compact) Theme.dimen.spacing_sm else Theme.dimen.spacing_md)
    PanelSurface(modifier.clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)))
        .clickable(role = Role.Button, onClick = onWeek)) {
        Column(Modifier.fillMaxWidth().padding(pad), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Text(stringResource(R.string.home_streak), Modifier.background(colorResource(Theme.color.design_secondary)
                .copy(alpha = .65f), CircleShape).padding(horizontal = pad), fontWeight = FontWeight.Black,
                fontSize = sizeText(Theme.dimen.typography_button))
            Row(Modifier.fillMaxWidth().background(colorResource(Theme.color.design_accent).copy(alpha = .28f), CircleShape),
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.drawable.home_flame), null, Modifier.size(layout.buttonHeight * .54f))
                Text(stringResource(R.string.home_consecutive, data.streak.consecutiveDays),
                    fontSize = sizeText(Theme.dimen.typography_body), fontWeight = FontWeight.Black)
            }
            WeekRow(data.streak.week, false)
            Text(stringResource(R.string.home_rank), Modifier.fillMaxWidth()
                .background(colorResource(Theme.color.design_text).copy(alpha = .08f), CircleShape).padding(vertical = pad / 2),
                textAlign = TextAlign.Center, fontSize = sizeText(Theme.dimen.typography_caption), fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
internal fun WeekRow(week: List<WeekDay>, showDates: Boolean) {
    val days = stringArrayResource(R.array.home_weekdays)
    val small = dimensionResource(Theme.dimen.spacing_xs)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
        week.take(days.size).forEachIndexed { index, day ->
            val status = stringResource(if (day.checkedIn) R.string.home_checked else R.string.home_unchecked)
            val semantics = stringResource(R.string.home_day_status, day.date, status)
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = semantics },
                verticalArrangement = Arrangement.spacedBy(small), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(days[index], fontSize = sizeText(Theme.dimen.typography_caption), fontWeight = FontWeight.Bold)
                val fill = if (day.checkedIn) colorResource(Theme.color.design_accent) else colorResource(Theme.color.design_text).copy(alpha = .14f)
                Box(Modifier.size(dimensionResource(Theme.dimen.spacing_md)).background(fill, CircleShape))
                if (showDates) Text(day.date.takeLast(2), fontSize = sizeText(Theme.dimen.typography_caption))
            }
        }
    }
}
