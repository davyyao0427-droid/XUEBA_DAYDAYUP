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
import cn.xueba.client.core.assets.SpriteMotion
import cn.xueba.client.core.assets.SpritePlayer
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme

@Composable internal fun ExchangePage(data: AlbumData, model: ExchangeModel, onFun: () -> Unit, submit: () -> Unit) {
    val layout = xuebaLayout()
    LaunchedEffect(data) { model.reconcile(data) }
    val pending = model.pending
    if (pending != null) {
        Column(Modifier.fillMaxSize().clip(albumShape()).background(colorResource(Theme.color.design_surface)),
            verticalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally) {
            if (model.sending) LoadingState() else {
                data.dex.cards.find { it.cardNo == pending.input.targetCardNo }?.let { OrderCard(it.cardNo, it.name, it.rarity) }
                AlbumText(stringResource(R.string.album_unknown_result), bold = true)
                model.error?.let { AlbumText(errorMessage(it)) }
                XuebaPrimaryButton(stringResource(R.string.album_retry), submit, Modifier.testTag("album_retry"))
            }
        }
        return
    }
    val choices = ExchangeChoices(data, model.rarity, model.materials)
    val noMaterials = choices.available == 0
    val empty = noMaterials || choices.targets.isEmpty()
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        if (empty) {
            Column(Modifier.fillMaxSize().clip(albumShape()).background(colorResource(Theme.color.design_surface).copy(alpha = .95f))
                .padding(layout.panelGap), horizontalAlignment = Alignment.CenterHorizontally) {
                RarityTabs(model, Modifier.align(Alignment.Start))
                BoxWithConstraints(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    val size = minOf(maxWidth * .45f, maxHeight * .78f)
                    val active = data.sprites.find { it.active }
                    if (active != null) SpritePlayer(active.cardNo, SpriteMotion.Encourage, active.name, Modifier.size(size))
                    else Image(painterResource(Art.drawable.art_character_state_empty), null, Modifier.size(size))
                }
                AlbumText(stringResource(if (noMaterials) R.string.album_no_material else R.string.album_no_target), bold = true)
                if (noMaterials) AlbumText(stringResource(R.string.album_material_hint), size = Theme.dimen.typography_caption)
                XuebaPrimaryButton(stringResource(R.string.album_go_fun), onFun, Modifier.testTag("album_go_fun"))
            }
        } else {
            Row(Modifier.fillMaxWidth().weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1.15f).fillMaxHeight().clip(albumShape()).background(colorResource(Theme.color.design_surface))
                    .padding(horizontal = layout.panelGap, vertical = smallGap())) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        AlbumText(stringResource(R.string.album_material_title, choices.required, model.rarity),
                            Modifier.weight(1f), Theme.dimen.typography_label, bold = true)
                        RarityTabs(model)
                    }
                    BoxWithConstraints(Modifier.weight(1f)) {
                        val tallPanel = maxWidth < maxHeight * 1.35f
                        val columns = albumColumns(maxWidth, smallGap(), if (tallPanel) 3 else 4)
                        val width = (maxWidth - smallGap() * (columns - 1)) / columns
                        val rows = if (tallPanel) 3 else 2
                        val tileHeight = ((maxHeight - smallGap() * (rows - 1)) / rows).coerceAtMost(width * 1.22f)
                            .coerceAtLeast(dimensionResource(Theme.dimen.layout_min_touch_dp))
                        LazyVerticalGrid(GridCells.Fixed(columns), horizontalArrangement = Arrangement.spacedBy(smallGap()),
                            verticalArrangement = Arrangement.spacedBy(smallGap())) {
                            items(choices.materials, key = { it.spriteId }) { sprite ->
                                val selected = sprite.spriteId in model.materials
                                val reason = choices.reason(sprite)
                                val short = when (reason) {
                                    "MATERIAL_ACTIVE" -> R.string.album_reason_active
                                    "MATERIAL_LEVEL", "MATERIAL_XP" -> R.string.album_reason_trained
                                    "MATERIAL_LAST_COPY" -> R.string.album_reason_last
                                    "MATERIAL_COUNT" -> R.string.album_reason_count
                                    else -> null
                                }
                                val hint = reason?.let { stringResource(ApiFailure(400, it, "").messageRes) }
                                val label = listOfNotNull(sprite.name, hint).joinToString("，")
                                Tile(sprite.cardNo, sprite.rarity, Modifier.height(tileHeight).testTag("album_material_${sprite.spriteId}")
                                    .clickable(enabled = reason == null || selected, role = Role.Checkbox) { model.toggle(sprite, data) }
                                    .semantics { contentDescription = label; this.selected = selected },
                                    state = if (reason == null || selected) "owned" else "seen",
                                    corner = if (selected) stringResource(Theme.string.ui_checkmark) else null,
                                    footer = short?.let { stringResource(it) })
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth().padding(top = smallGap()), horizontalArrangement = Arrangement.spacedBy(smallGap(), Alignment.CenterHorizontally)) {
                        repeat(choices.required) { index ->
                            val selected = data.sprites.find { it.spriteId == model.materials.getOrNull(index) }
                            Box(Modifier.size(layout.buttonHeight * .72f).background(colorResource(Theme.color.design_background), albumShape())
                                .border(dimensionResource(Theme.dimen.shadow_card_offset_ydp), colorResource(Theme.color.design_primary), albumShape()),
                                contentAlignment = Alignment.Center) {
                                if (selected == null) AlbumText(stringResource(R.string.album_plus_glyph))
                                else Portrait(selected.cardNo, Modifier.fillMaxSize())
                            }
                        }
                    }
                    if (!layout.compact) MaterialHint(choices, Modifier.fillMaxWidth())
                }
                AlbumText(stringResource(R.string.album_next_glyph), size = Theme.dimen.typography_title,
                    bold = true, color = colorResource(Theme.color.design_rarity_ssr))
                Column(Modifier.weight(1f).fillMaxHeight().clip(albumShape()).background(colorResource(Theme.color.design_surface))
                    .padding(layout.panelGap), horizontalAlignment = Alignment.CenterHorizontally) {
                    AlbumText(stringResource(R.string.album_target_title), Modifier.background(colorResource(Theme.color.design_accent), CircleShape)
                        .padding(horizontal = layout.panelGap), bold = true)
                    Spacer(Modifier.height(smallGap()))
                    BoxWithConstraints {
                        val columns = albumColumns(maxWidth, smallGap(), if (maxWidth < maxHeight * 1.35f) 2 else 4)
                        val tile = (maxWidth - smallGap() * (columns - 1)) / columns
                        LazyVerticalGrid(GridCells.Fixed(columns), horizontalArrangement = Arrangement.spacedBy(smallGap()),
                            verticalArrangement = Arrangement.spacedBy(smallGap())) {
                            items(choices.targets, key = { it.cardNo }) { card ->
                                val selected = model.target == card.cardNo
                                Tile(card.cardNo, card.rarity, Modifier.height(tile.coerceAtLeast(dimensionResource(Theme.dimen.layout_min_touch_dp)))
                                    .testTag("album_target_${card.cardNo}").clickable(role = Role.RadioButton) { model.chooseTarget(card) }
                                    .semantics { this.selected = selected; contentDescription = card.name }
                                    .then(if (selected) Modifier.border(smallGap(), colorResource(Theme.color.design_accent), albumShape()) else Modifier),
                                    state = if (selected) "owned" else "seen",
                                    corner = if (selected) stringResource(Theme.string.ui_checkmark) else null)
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically) {
                if (layout.compact) MaterialHint(choices, Modifier.weight(1f)
                    .background(colorResource(Theme.color.design_surface), albumShape()).padding(horizontal = smallGap()))
                XuebaPrimaryButton(stringResource(R.string.album_exchange), { model.ask(data) },
                    Modifier.testTag("album_exchange").width(layout.buttonHeight * 3.4f),
                    enabled = choices.ready(model.target) && model.pending == null && !model.sending)
            }
        }
    }
    when {
        model.confirming -> {
            val target = choices.targets.find { it.cardNo == model.target }
            if (target != null) XuebaDialog(stringResource(R.string.album_confirm), model::dismiss) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    model.materials.mapNotNull { id -> data.sprites.find { it.spriteId == id } }.forEach { sprite ->
                        OrderCard(sprite.cardNo, sprite.name, sprite.rarity)
                    }
                }
                AlbumText(stringResource(R.string.album_consume), size = Theme.dimen.typography_caption)
                AlbumText(stringResource(R.string.album_down_glyph), bold = true)
                OrderCard(target.cardNo, target.name, target.rarity)
                AlbumText(stringResource(R.string.album_gain), size = Theme.dimen.typography_caption)
                AlbumText(stringResource(R.string.album_irreversible), color = colorResource(Theme.color.design_error))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(smallGap())) {
                    XuebaPrimaryButton(stringResource(R.string.album_confirm), submit, Modifier.weight(1f).testTag("album_confirm"))
                    XuebaSecondaryButton(stringResource(R.string.album_cancel), model::dismiss, Modifier.weight(1f))
                }
            } else LaunchedEffect(target) { model.dismiss() }
        }
        model.error != null || model.receipt != null -> XuebaDialog(stringResource(R.string.album_exchange), model::clearMessage) {
            model.error?.let { AlbumText(errorMessage(it)) }
            model.receipt?.let { receipt ->
                val card = data.dex.cards.find { it.cardNo == receipt.cardNo }
                if (card != null) OrderCard(card.cardNo, card.name, card.rarity)
                AlbumText(stringResource(R.string.album_success, card?.name ?: stringResource(R.string.album_card_number, receipt.cardNo)))
            }
            XuebaPrimaryButton(stringResource(R.string.album_confirm_message), model::clearMessage)
        }
    }
}

@Composable private fun MaterialHint(choices: ExchangeChoices, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        if (choices.shortage > 0)
            AlbumText(stringResource(R.string.album_material_shortage, choices.available, choices.shortage),
                size = Theme.dimen.typography_caption, bold = true)
        AlbumText(stringResource(R.string.album_material_hint), size = Theme.dimen.typography_caption)
    }
}

@Composable private fun RarityTabs(model: ExchangeModel, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(smallGap())) {
        listOf("R", "SR", "SSR").forEach { rarity ->
            AlbumButton(rarity, { model.chooseRarity(rarity) }, Modifier.width(dimensionResource(Theme.dimen.layout_min_touch_dp))
                .testTag("album_rarity_$rarity").semantics { selected = model.rarity == rarity }, model.rarity == rarity,
                enabled = model.pending == null, role = Role.RadioButton)
        }
    }
}

@Composable private fun OrderCard(no: Int, name: String, rarity: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Tile(no, rarity, Modifier.size(xuebaLayout().buttonHeight))
        AlbumText(name, size = Theme.dimen.typography_caption, lines = 1)
    }
}
