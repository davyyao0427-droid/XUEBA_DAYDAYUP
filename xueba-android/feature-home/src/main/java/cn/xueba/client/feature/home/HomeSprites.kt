package cn.xueba.client.feature.home

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.Sprite
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun TrainerPortrait(trainer: String, skin: String, size: Dp) {
    val assets = LocalContext.current.assets
    val portrait by produceState<ImageBitmap?>(null, assets, trainer, skin) {
        value = withContext(Dispatchers.IO) { PackagedMedia(assets).trainerThumbnail(trainer, skin).asImageBitmap() }
    }
    Box(Modifier.size(size).clip(CircleShape).background(colorResource(Theme.color.design_background))
        .border(dimensionResource(Theme.dimen.shadow_card_offset_ydp), colorResource(Theme.color.design_primary), CircleShape),
        contentAlignment = Alignment.Center) {
        portrait?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit) }
    }
}

@Composable
private fun SpriteArt(sprite: Sprite, size: Dp) {
    val assets = LocalContext.current.assets
    val portrait by produceState<ImageBitmap?>(null, assets, sprite.cardNo) {
        value = withContext(Dispatchers.IO) { PackagedMedia(assets).spriteThumbnail(sprite.cardNo).asImageBitmap() }
    }
    val frame = when (sprite.rarity) {
        "SR" -> Art.drawable.art_frame_sr_frame
        "SSR" -> Art.drawable.art_frame_ssr_frame
        else -> Art.drawable.art_frame_r_frame
    }
    val small = dimensionResource(Theme.dimen.spacing_xs)
    Box(Modifier.size(size).background(colorResource(Theme.color.design_background),
        RoundedCornerShape(dimensionResource(Theme.dimen.radii_small)))) {
        portrait?.let { Image(it, null, Modifier.align(Alignment.Center).fillMaxSize(.85f)) }
        Image(painterResource(frame), null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
        Text(sprite.rarity, Modifier.align(Alignment.TopStart).padding(small)
            .background(colorResource(Theme.color.design_accent), CircleShape).padding(horizontal = small),
            color = colorResource(Theme.color.design_text), fontSize = sizeText(Theme.dimen.typography_caption),
            fontWeight = FontWeight.Black)
    }
}

@Composable
internal fun SpriteCard(sprite: Sprite, onDismiss: () -> Unit, onChange: () -> Unit, onDetails: () -> Unit) {
    val layout = xuebaLayout()
    XuebaDialog(stringResource(R.string.home_sprite_card), onDismiss) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            SpriteArt(sprite, layout.buttonHeight * 1.9f)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
                Text(sprite.name, fontSize = sizeText(Theme.dimen.typography_title), fontWeight = FontWeight.Black)
                Text(sprite.attribute, Modifier.background(colorResource(Theme.color.design_secondary).copy(alpha = .3f), CircleShape)
                    .padding(horizontal = dimensionResource(Theme.dimen.spacing_sm)), fontSize = sizeText(Theme.dimen.typography_label))
                val xp = if (sprite.xpToNextLevel > 0) stringResource(R.string.home_xp, sprite.xp, sprite.xpToNextLevel)
                    else stringResource(R.string.home_max_level)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.home_level, sprite.level), fontWeight = FontWeight.Bold)
                    Text(xp, fontSize = sizeText(Theme.dimen.typography_label))
                }
                XuebaProgress(if (sprite.xpToNextLevel > 0) sprite.xp.toFloat() / sprite.xpToNextLevel else 1f)
                Text(stringResource(R.string.home_questions, sprite.questions), fontSize = sizeText(Theme.dimen.typography_label))
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            XuebaSecondaryButton(stringResource(R.string.home_change_sprite), onChange, Modifier.weight(1f))
            XuebaPrimaryButton(stringResource(R.string.home_details), onDetails, Modifier.weight(1f))
        }
    }
}

@Composable
fun SpritePicker(sprites: List<Sprite>, saving: Boolean, error: Exception?, onDismiss: () -> Unit, select: (String) -> Unit) {
    val layout = xuebaLayout()
    XuebaDialog(stringResource(R.string.home_change_sprite), onDismiss) {
        if (sprites.isEmpty()) Text(stringResource(R.string.home_no_sprites))
        LazyRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            items(sprites, key = { it.spriteId }) { sprite ->
                val label = stringResource(R.string.home_choose_sprite, sprite.spriteId)
                Column(Modifier.clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_small)))
                    .clickable(enabled = !saving && !sprite.active, role = Role.Button) { select(sprite.spriteId) }
                    .semantics { contentDescription = label }.padding(dimensionResource(Theme.dimen.spacing_xs)),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    SpriteArt(sprite, layout.buttonHeight * 1.4f)
                    Text(sprite.name, fontSize = sizeText(Theme.dimen.typography_label), fontWeight = FontWeight.Bold)
                    Text(stringResource(R.string.home_level, sprite.level), fontSize = sizeText(Theme.dimen.typography_caption))
                    if (sprite.active) Text(stringResource(R.string.home_current), fontWeight = FontWeight.Bold,
                        color = colorResource(Theme.color.design_text))
                }
            }
        }
        if (error != null) Text(stringResource((error as? ApiFailure)?.messageRes ?: Theme.string.ui_offline),
            color = colorResource(Theme.color.design_error))
    }
}
