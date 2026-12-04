package cn.xueba.client.feature.sprites

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.CaptureRules
import cn.xueba.client.core.network.Dex
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import java.text.NumberFormat

@Composable internal fun DexPage(dex: Dex, model: DexModel) {
    val layout = xuebaLayout()
    Column(Modifier.fillMaxSize().clip(albumShape()).background(colorResource(Theme.color.design_surface).copy(alpha = .95f))
        .padding(horizontal = layout.panelGap, vertical = smallGap())) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            AlbumText(stringResource(R.string.album_collected, dex.owned, dex.total), bold = true)
            XuebaProgress(if (dex.total > 0) dex.owned.toFloat() / dex.total else 0f, Modifier.weight(1f))
            AlbumButton(stringResource(R.string.album_rules), { model.showRules = true },
                Modifier.width(layout.buttonHeight * 2.3f).testTag("album_capture_rules"), selected = true)
        }
        BoxWithConstraints(Modifier.weight(1f)) {
            val rows = if (maxWidth / maxHeight >= 1.75f) 3 else 4
            val columns = albumColumns(maxWidth, smallGap(), 24 / rows)
            val width = (maxWidth - smallGap() * (columns - 1)) / columns
            val height = ((maxHeight - smallGap() * (rows - 1)) / rows).coerceAtMost(width * 1.22f)
                .coerceAtLeast(dimensionResource(Theme.dimen.layout_min_touch_dp))
            LazyVerticalGrid(GridCells.Fixed(columns), horizontalArrangement = Arrangement.spacedBy(smallGap()),
                verticalArrangement = Arrangement.spacedBy(smallGap())) {
                items(dex.cards, key = { it.cardNo }) { card ->
                    val status = stringResource(when (card.state) {
                        "owned" -> R.string.album_owned
                        "seen" -> R.string.album_seen
                        else -> R.string.album_unseen
                    })
                    val label = if (card.state == "unseen") status else "${card.name}，$status"
                    Tile(card.cardNo, card.rarity, Modifier.height(height).testTag("album_dex_${card.cardNo}")
                        .semantics { contentDescription = label }, state = card.state)
                }
            }
        }
    }
    if (model.showRules) CaptureDialog(dex.capture) { model.showRules = false }
}

@Composable private fun CaptureDialog(rules: CaptureRules, dismiss: () -> Unit) {
    val gap = smallGap()
    XuebaDialog(stringResource(R.string.album_rules), dismiss) {
        Row(Modifier.fillMaxWidth().background(colorResource(Theme.color.design_primary), CircleShape)) {
            AlbumText(stringResource(R.string.album_rarity), Modifier.weight(1f), bold = true)
            AlbumText(stringResource(R.string.album_base_rate), Modifier.weight(1f), bold = true)
        }
        rules.base.forEach { (rarity, rate) ->
            Row(Modifier.fillMaxWidth()) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    AlbumText(rarity, Modifier.background(rarityColor(rarity), CircleShape).padding(horizontal = gap), bold = true)
                }
                AlbumText(NumberFormat.getPercentInstance().apply { maximumFractionDigits = 2 }.format(rate), Modifier.weight(1f), bold = true)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
            for ((kind, label, image) in listOf(
                Triple("normal", R.string.album_ball_normal, Art.drawable.art_icon_ball_normal),
                Triple("advanced", R.string.album_ball_advanced, Art.drawable.art_icon_ball_advanced),
                Triple("master", R.string.album_ball_master, Art.drawable.art_icon_ball_master))) {
                rules.ballMultiplier[kind]?.let { multiplier ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Image(painterResource(image), null, Modifier.size(xuebaLayout().buttonHeight * .78f))
                        AlbumText(stringResource(label) + stringResource(R.string.album_multiplier, displayNumber(multiplier)),
                            size = Theme.dimen.typography_caption, bold = true)
                    }
                }
            }
        }
        AlbumText(rules.pityRule?.takeIf { it.isNotBlank() } ?: stringResource(R.string.album_pity, rules.pityMisses),
            Modifier.background(colorResource(Theme.color.design_background), albumShape()).padding(gap),
            Theme.dimen.typography_caption)
    }
}
