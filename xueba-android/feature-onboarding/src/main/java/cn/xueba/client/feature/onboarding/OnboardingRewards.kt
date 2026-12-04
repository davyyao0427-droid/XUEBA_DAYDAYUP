package cn.xueba.client.feature.onboarding

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.DexCard
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme

@Composable
internal fun StarterCards(cards: List<DexCard>, busy: Boolean, back: () -> Unit, confirm: (Int) -> Unit) {
    val layout = xuebaLayout()
    var selected by rememberSaveable(cards) { mutableIntStateOf((cards.getOrNull(1) ?: cards.firstOrNull())?.cardNo ?: 0) }
    Column(Modifier.fillMaxSize().testTag("f09_onboarding_starter"), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            XuebaSecondaryButton(stringResource(R.string.onboard_back), back,
                Modifier.align(Alignment.CenterStart).testTag("f09_starter_back"), enabled = !busy)
            Surface(shape = CircleShape, color = colorResource(Theme.color.design_surface)) {
                OnboardHeading(stringResource(R.string.onboard_starter), Modifier.padding(horizontal = layout.cardPadding))
            }
        }
        Row(Modifier.fillMaxWidth().weight(1f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
            verticalAlignment = Alignment.CenterVertically) {
            cards.forEach { card ->
                val active = card.cardNo == selected
                val radius = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card))
                Surface(Modifier.weight(if (active) 1.12f else 1f).fillMaxHeight(if (active) 1f else .86f)
                    .testTag("f09_starter_${card.cardNo}").clip(radius)
                    .selectable(active, role = Role.RadioButton, onClick = { selected = card.cardNo }),
                    shape = radius, color = colorResource(Theme.color.design_surface),
                    shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp),
                    border = BorderStroke(dimensionResource(if (active) Theme.dimen.spacing_xs else Theme.dimen.shadow_card_offset_ydp),
                        colorResource(if (active) Theme.color.design_accent else Theme.color.design_primary))) {
                    Column(Modifier.fillMaxSize().padding(layout.panelGap), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
                        Box(Modifier.fillMaxWidth().weight(1f)) {
                            SpritePlayer(card.cardNo, if (active) SpriteMotion.Happy else SpriteMotion.Idle, card.name,
                                Modifier.align(Alignment.Center).fillMaxSize())
                            val element = when (card.attribute) {
                                "钢" -> Art.drawable.art_icon_element_steel
                                "水" -> Art.drawable.art_icon_element_water
                                "电", "雷" -> Art.drawable.art_icon_element_electric
                                "土", "地" -> Art.drawable.art_icon_element_earth
                                else -> Art.drawable.art_icon_element_normal
                            }
                            Image(painterResource(element), card.attribute, Modifier.align(Alignment.TopEnd).size(layout.buttonHeight * .56f))
                        }
                        OnboardLabel(card.name, Modifier.background(colorResource(Theme.color.design_accent).copy(alpha = .60f),
                            CircleShape).padding(horizontal = layout.cardPadding), bold = true)
                        OnboardLabel(card.introduction, small = true)
                        if (active) XuebaPrimaryButton(stringResource(R.string.onboard_choose), { confirm(card.cardNo) },
                            Modifier.testTag("f09_starter_confirm"), enabled = !busy)
                    }
                }
            }
        }
    }
}

@Composable
internal fun Celebration(card: DexCard, profile: Profile, start: () -> Unit) {
    val layout = xuebaLayout()
    val accent = colorResource(Theme.color.design_accent)
    val ribbon = listOf(accent, colorResource(Theme.color.design_secondary), colorResource(Theme.color.design_primary),
        colorResource(Theme.color.design_rarity_sr))
    Box(Modifier.fillMaxSize().testTag("f09_celebration")) {
        Image(painterResource(Art.drawable.art_bg_album), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        TrainerPlayer(profile.trainerId ?: "blue", profile.skinId ?: "classic", SpriteMotion.Happy, "",
            Modifier.align(Alignment.BottomStart).fillMaxWidth(.26f).fillMaxHeight(.76f).clearAndSetSemantics {})
        Canvas(Modifier.fillMaxSize()) {
            for (i in 0 until 24) {
                val point = Offset(size.width * (.20f + (i * 23 % 59) / 100f), size.height * (.06f + (i * 29 % 63) / 100f))
                val radius = size.minDimension * .012f
                rotate(i * 31f, point) {
                    if (i % 3 == 0) {
                        val star = Path().apply {
                            moveTo(point.x, point.y - 2 * radius)
                            lineTo(point.x + radius * .55f, point.y - radius * .55f)
                            lineTo(point.x + 2 * radius, point.y)
                            lineTo(point.x + radius * .55f, point.y + radius * .55f)
                            lineTo(point.x, point.y + 2 * radius)
                            lineTo(point.x - radius * .55f, point.y + radius * .55f)
                            lineTo(point.x - 2 * radius, point.y)
                            lineTo(point.x - radius * .55f, point.y - radius * .55f)
                            close()
                        }
                        drawPath(star, accent)
                    } else drawRect(ribbon[i % ribbon.size], point, Size(radius * .9f, radius * 2.6f))
                }
            }
        }
        XuebaSafeArea {
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                SpritePlayer(card.cardNo, SpriteMotion.Happy, card.name, Modifier.fillMaxWidth(.47f).weight(1f))
                Surface(shape = CircleShape, color = colorResource(Theme.color.design_surface),
                    shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
                    OnboardHeading(stringResource(R.string.onboard_celebrate, card.name),
                        Modifier.padding(horizontal = layout.cardPadding, vertical = layout.panelGap))
                }
                XuebaPrimaryButton(stringResource(R.string.onboard_start_practice), start,
                    Modifier.widthIn(min = layout.buttonHeight * 4).testTag("f09_celebration_start"))
            }
        }
    }
}

/** Place above the live home after the ball grant has been confirmed. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun OnboardingFunPrompt(balls: Int, onFun: () -> Unit) {
    val layout = xuebaLayout()
    val gift = stringResource(R.string.onboard_gift, balls)
    var opening by remember { mutableStateOf(false) }
    BackHandler {}
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true; paneTitle = gift }.testTag("f09_fun_prompt")) {
        Spacer(Modifier.fillMaxSize().background(colorResource(Theme.color.design_text).copy(alpha = .64f))
            .pointerInput(Unit) { detectTapGestures {} })
        XuebaSafeArea {
            Surface(Modifier.align(Alignment.TopCenter), shape = CircleShape,
                border = BorderStroke(dimensionResource(Theme.dimen.spacing_xs), colorResource(Theme.color.design_surface)),
                color = colorResource(Theme.color.design_accent)) {
                Row(Modifier.padding(horizontal = layout.cardPadding, vertical = layout.panelGap),
                    horizontalArrangement = Arrangement.spacedBy(layout.panelGap), verticalAlignment = Alignment.CenterVertically) {
                    repeat(minOf(balls, 2).coerceAtLeast(0)) {
                        Image(painterResource(Art.drawable.art_icon_reward_advanced_ball), null, Modifier.size(layout.buttonHeight * .72f))
                    }
                    OnboardHeading(gift)
                }
            }
            Row(Modifier.align(Alignment.BottomStart).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                verticalAlignment = Alignment.CenterVertically) {
                Surface(Modifier.fillMaxWidth(.25f).height(layout.buttonHeight).testTag("f09_fun_prompt_start")
                    .clip(CircleShape).clickable(enabled = !opening, role = Role.Button) { opening = true; onFun() },
                    color = colorResource(Theme.color.design_accent), shape = CircleShape,
                    border = BorderStroke(dimensionResource(Theme.dimen.shadow_card_offset_ydp), colorResource(Theme.color.design_surface))) {
                    Row(horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally),
                        verticalAlignment = Alignment.CenterVertically) {
                        Image(painterResource(Art.drawable.art_bg_prepare), null, Modifier.size(layout.buttonHeight * .65f)
                            .clip(CircleShape), contentScale = ContentScale.Crop)
                        OnboardLabel(stringResource(R.string.onboard_fun), bold = true)
                    }
                }
                val bounce by rememberInfiniteTransition(label = "fun gesture").animateFloat(0f, 1f,
                    infiniteRepeatable(tween(500), RepeatMode.Reverse), label = "hand")
                OnboardHeading(stringResource(R.string.onboard_hand), Modifier.offset(x = -layout.panelGap * bounce)
                    .rotate(-60f).background(colorResource(Theme.color.design_accent), CircleShape).clearAndSetSemantics {})
                Surface(shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button)),
                    color = colorResource(Theme.color.design_surface)) {
                    OnboardLabel(stringResource(R.string.onboard_to_forest), Modifier.padding(layout.panelGap), bold = true)
                }
            }
        }
    }
}
