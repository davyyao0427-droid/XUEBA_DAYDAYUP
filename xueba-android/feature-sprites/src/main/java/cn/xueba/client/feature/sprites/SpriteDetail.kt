package cn.xueba.client.feature.sprites

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.Sprite
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import java.time.Instant
import java.time.ZoneId

@Composable internal fun SpriteDetail(sprite: Sprite, profile: Profile, model: SpriteDetailModel, activate: () -> Unit, back: () -> Unit) {
    val layout = xuebaLayout()
    Row(Modifier.fillMaxSize().testTag("album_detail"), verticalAlignment = Alignment.CenterVertically) {
        BoxWithConstraints(Modifier.weight(.41f).fillMaxHeight()) {
            val base = when (sprite.rarity) {
                "SR" -> Art.drawable.art_frame_sr_base
                "SSR" -> Art.drawable.art_frame_ssr_base
                else -> Art.drawable.art_frame_r_base
            }
            val mainSize = minOf(maxWidth * .89f, maxHeight * .82f)
            Box(Modifier.align(Alignment.CenterEnd).size(mainSize).background(Brush.radialGradient(
                listOf(rarityColor(sprite.rarity).copy(alpha = .7f), Color.Transparent))))
            BoxWithConstraints(Modifier.align(Alignment.CenterStart).fillMaxWidth(.37f).fillMaxHeight(.72f)) {
                TrainerPlayer(profile.trainerId ?: "blue", profile.skinId ?: "classic", SpriteMotion.Idle, "",
                    Modifier.align(Alignment.Center).wrapContentSize(unbounded = true)
                        .requiredSize(minOf(maxWidth * 1.65f, maxHeight)))
            }
            Image(painterResource(base), null, Modifier.align(Alignment.BottomEnd).fillMaxWidth(.83f)
                .fillMaxHeight(.28f), contentScale = ContentScale.Fit)
            SpritePlayer(sprite.cardNo, SpriteMotion.Idle, sprite.name, Modifier.align(Alignment.BottomEnd)
                .padding(bottom = maxHeight * .13f).size(mainSize))
            BackButton(back, Modifier.align(Alignment.TopStart))
        }
        Column(Modifier.weight(.59f).fillMaxHeight().clip(albumShape())
            .background(colorResource(Theme.color.design_surface).copy(alpha = .97f)).padding(layout.cardPadding)) {
            // Keep the action anchored. Short phones scroll, while 4:3 tablets spread the same groups vertically.
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight),
                    verticalArrangement = if (layout.compact) Arrangement.spacedBy(smallGap()) else Arrangement.SpaceEvenly) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        AlbumText(sprite.name, size = if (layout.compact) Theme.dimen.typography_title else Theme.dimen.typography_display, bold = true)
                        AlbumText(sprite.rarity, Modifier.background(rarityColor(sprite.rarity), CircleShape)
                            .padding(horizontal = dimensionResource(Theme.dimen.spacing_md)),
                            size = Theme.dimen.typography_button, bold = true)
                    }
                    LevelRow(sprite)
                    sprite.stats?.takeIf { it.isNotEmpty() }?.let { StatTable(it) }
                    Column(Modifier.fillMaxWidth().background(colorResource(Theme.color.design_background), albumShape())
                        .padding(if (layout.compact) dimensionResource(Theme.dimen.spacing_sm) else layout.cardPadding),
                        verticalArrangement = Arrangement.spacedBy(if (layout.compact) smallGap() else layout.panelGap)) {
                        sprite.skillName?.let {
                            AlbumText(it, Modifier.background(colorResource(Theme.color.design_accent), CircleShape)
                                .padding(horizontal = dimensionResource(Theme.dimen.spacing_md)),
                                size = if (layout.compact) Theme.dimen.typography_label else Theme.dimen.typography_button, bold = true)
                        }
                        AlbumText(sprite.introduction, size = if (layout.compact) Theme.dimen.typography_label else Theme.dimen.typography_body)
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(smallGap())) {
                        AlbumText(stringResource(R.string.album_questions, sprite.questions),
                            size = if (layout.compact) Theme.dimen.typography_label else Theme.dimen.typography_button, bold = true)
                        AlbumText(sourceLabel(sprite), size = if (layout.compact) Theme.dimen.typography_caption else Theme.dimen.typography_label)
                    }
                }
            }
            model.error?.let { AlbumText(errorMessage(it), color = colorResource(Theme.color.design_error)) }
            XuebaPrimaryButton(stringResource(if (sprite.active) R.string.album_active else R.string.album_activate),
                activate, Modifier.align(Alignment.End).widthIn(min = layout.buttonHeight * 2.8f).testTag("album_activate"),
                enabled = !sprite.active && !model.saving)
        }
    }
}

@Composable private fun LevelRow(sprite: Sprite) {
    val layout = xuebaLayout()
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        val icon = when (sprite.attribute) {
            "钢" -> Art.drawable.art_icon_element_steel
            "电", "雷" -> Art.drawable.art_icon_element_electric
            "土", "地" -> Art.drawable.art_icon_element_earth
            "水" -> Art.drawable.art_icon_element_water
            else -> Art.drawable.art_icon_element_normal
        }
        Image(painterResource(icon), null, Modifier.size(dimensionResource(if (layout.compact) Theme.dimen.spacing_xl else Theme.dimen.spacing_xxl)))
        AlbumText(sprite.attribute, bold = true)
        AlbumText(stringResource(R.string.album_level, sprite.level), Modifier.background(
            colorResource(Theme.color.design_accent), CircleShape).padding(horizontal = smallGap()), bold = true)
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
            AlbumText(if (sprite.xpToNextLevel > 0) stringResource(R.string.album_xp, sprite.xp, sprite.xpToNextLevel)
                else stringResource(R.string.album_level_cap), size = Theme.dimen.typography_label)
            XuebaProgress(if (sprite.xpToNextLevel > 0) sprite.xp.toFloat() / sprite.xpToNextLevel else 1f,
                Modifier.height(dimensionResource(if (layout.compact) Theme.dimen.spacing_sm else Theme.dimen.spacing_md)))
        }
    }
}

@Composable private fun StatTable(stats: Map<String, Double>) {
    val layout = xuebaLayout()
    val max = stats.values.max()
    val captionSize = if (layout.compact) Theme.dimen.typography_caption else Theme.dimen.typography_button
    val colors = listOf(Theme.color.design_success, Theme.color.design_accent, Theme.color.design_primary, Theme.color.design_rarity_sr)
    Column(Modifier.fillMaxWidth().testTag("album_stats")) {
        stats.entries.forEachIndexed { index, (key, value) ->
            val label = when (key.lowercase()) {
                "hp", "health" -> stringResource(R.string.album_hp)
                "atk", "attack" -> stringResource(R.string.album_attack)
                "def", "defense" -> stringResource(R.string.album_defense)
                "spd", "speed" -> stringResource(R.string.album_speed)
                else -> key
            }
            Row(Modifier.heightIn(min = dimensionResource(if (layout.compact) Theme.dimen.spacing_lg else Theme.dimen.layout_min_touch_dp)),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                AlbumText(label, size = captionSize, bold = true)
                Box(Modifier.weight(1f).height(dimensionResource(if (layout.compact) Theme.dimen.spacing_sm else Theme.dimen.spacing_lg))
                    .background(colorResource(Theme.color.design_background), CircleShape)) {
                    val fraction = if (max > 0) (value / max).toFloat().coerceIn(0f, 1f) else 0f
                    Spacer(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(colorResource(colors[index % colors.size]), CircleShape))
                }
                AlbumText(displayNumber(value), size = captionSize, bold = true)
            }
        }
    }
}

@Composable private fun sourceLabel(sprite: Sprite): String {
    val source = when (sprite.sourceType) {
        "starter" -> stringResource(R.string.album_starter)
        "capture" -> stringResource(R.string.album_capture)
        "exchange" -> stringResource(R.string.album_exchange)
        "milestone" -> stringResource(R.string.album_milestone)
        "event" -> stringResource(R.string.album_event)
        "purchase" -> stringResource(R.string.album_purchase)
        else -> sprite.sourceType
    }
    val date = remember(sprite.obtainedAt) { runCatching { Instant.parse(sprite.obtainedAt).atZone(ZoneId.systemDefault()) }.getOrNull() }
    val dateText = date?.let { stringResource(R.string.album_date, it.year, it.monthValue, it.dayOfMonth) } ?: sprite.obtainedAt
    return stringResource(R.string.album_source, source, dateText)
}
