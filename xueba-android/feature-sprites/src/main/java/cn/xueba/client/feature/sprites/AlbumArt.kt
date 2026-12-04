package cn.xueba.client.feature.sprites

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.NumberFormat

@Composable
internal fun AlbumText(text: String, modifier: Modifier = Modifier, size: Int = Theme.dimen.typography_label,
                       bold: Boolean = false, color: Color = colorResource(Theme.color.design_text), lines: Int = Int.MAX_VALUE) {
    val font = with(LocalDensity.current) { dimensionResource(size).toSp() } * if (xuebaLayout().compact) 1f else 1.18f
    Text(text, modifier, color, fontSize = font, lineHeight = font * 1.15f,
        fontWeight = if (bold) FontWeight.Black else FontWeight.Medium,
        textAlign = TextAlign.Center, maxLines = lines, overflow = TextOverflow.Ellipsis)
}

@Composable internal fun smallGap() = dimensionResource(Theme.dimen.spacing_xs)
@Composable internal fun albumColumns(width: Dp, gap: Dp, maximum: Int): Int {
    val minimum = dimensionResource(Theme.dimen.layout_min_touch_dp)
    return ((width + gap) / (minimum + gap)).toInt().coerceIn(1, maximum)
}
@Composable internal fun albumShape() = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card))
@Composable internal fun rarityColor(rarity: String) = colorResource(when (rarity) {
    "SSR" -> Theme.color.design_rarity_ssr
    "SR" -> Theme.color.design_rarity_sr
    else -> Theme.color.design_rarity_r
})

@Composable
internal fun AlbumButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier,
                         selected: Boolean = false, enabled: Boolean = true, role: Role = Role.Button) {
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button))
    val minTouch = dimensionResource(Theme.dimen.layout_min_touch_dp)
    Box(modifier.sizeIn(minWidth = minTouch, minHeight = minTouch)
        .clip(shape).clickable(enabled = enabled, role = role, onClick = onClick), contentAlignment = Alignment.Center) {
        Box(Modifier.fillMaxWidth().padding(vertical = smallGap()).clip(shape)
            .background(colorResource(when {
                !enabled -> Theme.color.design_background
                selected -> Theme.color.design_accent
                else -> Theme.color.design_surface
            }))
            .border(dimensionResource(Theme.dimen.shadow_card_offset_ydp),
                colorResource(if (selected) Theme.color.design_rarity_ssr else Theme.color.design_primary), shape)
            .padding(horizontal = smallGap(), vertical = dimensionResource(Theme.dimen.spacing_sm)),
            contentAlignment = Alignment.Center) {
            AlbumText(text, bold = true, lines = 1)
        }
    }
}

internal fun displayNumber(number: Double) = NumberFormat.getNumberInstance().apply {
    maximumFractionDigits = 2
}.format(number)

@Composable
internal fun Portrait(cardNo: Int, modifier: Modifier = Modifier, state: String = "owned") {
    val assets = LocalContext.current.assets
    key(cardNo) {
        val bitmap by produceState<ImageBitmap?>(null, assets, cardNo) {
            value = withContext(Dispatchers.IO) { PackagedMedia(assets).spriteThumbnail(cardNo).asImageBitmap() }
        }
        val tint = when (state) {
            "unseen" -> ColorFilter.tint(colorResource(Theme.color.design_text), BlendMode.SrcIn)
            "seen" -> ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })
            else -> null
        }
        Box(modifier, contentAlignment = Alignment.Center) {
            bitmap?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit,
                colorFilter = tint, alpha = if (state == "seen") .67f else 1f) }
            if (state == "unseen") AlbumText(stringResource(R.string.album_unknown), size = Theme.dimen.typography_title,
                color = colorResource(Theme.color.design_surface), bold = true)
        }
    }
}

@Composable
internal fun Tile(cardNo: Int, rarity: String, modifier: Modifier = Modifier,
                  state: String = "owned", level: Int? = null, corner: String? = null, footer: String? = null) {
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button))
    Box(modifier.clip(shape).background(Brush.verticalGradient(listOf(
        lerp(colorResource(Theme.color.design_surface), rarityColor(rarity), .15f),
        colorResource(Theme.color.design_surface))))) {
        Portrait(cardNo, Modifier.fillMaxSize().padding(smallGap()), state)
        val frame = when (rarity) {
            "SR" -> Art.drawable.art_frame_sr_frame
            "SSR" -> Art.drawable.art_frame_ssr_frame
            else -> Art.drawable.art_frame_r_frame
        }
        Image(painterResource(frame), null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
        if (level != null) AlbumText(stringResource(R.string.album_level, level),
            Modifier.align(Alignment.BottomStart).padding(smallGap()).background(colorResource(Theme.color.design_accent), shape)
                .padding(horizontal = smallGap()), Theme.dimen.typography_caption, bold = true)
        if (corner != null) AlbumText(corner, Modifier.align(Alignment.TopEnd).padding(smallGap())
            .background(colorResource(Theme.color.design_success), shape).padding(horizontal = smallGap()),
            Theme.dimen.typography_caption, bold = true)
        if (footer != null) AlbumText(footer, Modifier.align(Alignment.BottomCenter).background(
            colorResource(Theme.color.design_surface).copy(alpha = .9f), shape).padding(horizontal = smallGap()),
            Theme.dimen.typography_caption, lines = 1)
    }
}
