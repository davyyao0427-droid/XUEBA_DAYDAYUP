package cn.xueba.client.feature.practice

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import java.io.IOException
import kotlin.math.roundToInt

@Composable internal fun PkButton(text: Int, tag: String, primary: Boolean = false, onClick: () -> Unit) {
    val layout = xuebaLayout()
    Tile(Modifier.height(layout.buttonHeight).testTag(tag),
        color = colorResource(if (primary) Theme.color.design_accent else Theme.color.design_surface),
        outline = colorResource(Theme.color.design_secondary), onClick = onClick) {
        Label(stringResource(text), Modifier.padding(horizontal = layout.cardPadding))
    }
}

internal data class ResultDisplay(val title: Int, val message: Int?, val changeSprite: Int?, val showXp: Boolean, val showRewardPanel: Boolean)

internal fun resultDisplay(r: Settlement, full: Boolean, isVocab: Boolean = false, isOnboarding: Boolean = false): ResultDisplay {
    val title = when {
        !r.valid -> R.string.pk_invalid_title
        isOnboarding -> R.string.pk_onboarding_complete
        r.won == true -> R.string.pk_win
        else -> R.string.pk_complete
    }
    val message = when {
        !r.valid && full -> R.string.pk_invalid
        full && r.spriteUnavailable -> R.string.pk_unavailable
        full && r.maxLevel -> R.string.pk_max
        full && r.dailyCapReached -> R.string.pk_cap
        else -> null
    }
    val action = when (message) {
        R.string.pk_max -> R.string.pk_change
        R.string.pk_unavailable -> R.string.pk_album
        else -> null
    }
    val showRewardPanel = full && !isOnboarding && (!isVocab || r.xp > 0 || r.advancedBalls > 0)
    return ResultDisplay(title, message, action, full && r.valid && !r.spriteUnavailable && (!isVocab || r.xp > 0),
        showRewardPanel)
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable internal fun SettlementScreen(journal: PkJournal, profile: Profile, receipt: Settlement?,
    onHome: () -> Unit, onAgain: () -> Unit, onChangeSprite: () -> Unit,
    isVocab: Boolean = false, returnToLevels: Boolean = false, isOnboarding: Boolean = false) {
    val layout = xuebaLayout()
    val full = profile.experimentGroup != "control"
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("f04_settlement")) {
        Image(painterResource(Art.drawable.art_bg_study), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Spacer(Modifier.fillMaxSize().background(colorResource(Theme.color.design_surface).copy(alpha = .57f)))
        XuebaSafeArea {
            if (receipt == null) {
                Column(Modifier.fillMaxSize().testTag("f04_sync_pending"), verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Title(stringResource(R.string.pk_pending))
                    Spacer(Modifier.height(layout.cardPadding))
                    if (!isOnboarding) PkButton(R.string.pk_home, "f04_result_home", onClick = onHome)
                }
            } else {
                val display = resultDisplay(receipt, full, isVocab, isOnboarding)
                LaunchedEffect(receipt, display.showXp) {
                    if (display.showXp) Analytics.settlementShown(receipt)
                }
                val seconds = receipt.elapsedMs / 1000
                val sprite by produceState<Sprite?>(null, journal, receipt, full) {
                    if (full && (!isVocab || display.showXp) && receipt.spriteId != null) {
                        try { value = journal.rewardSprite(receipt) }
                        catch (_: IOException) { /* The saved receipt is sufficient to show the amounts. */ }
                        catch (_: ApiFailure) { }
                    }
                }
                Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Title(stringResource(display.title))
                    Label(stringResource(R.string.pk_accuracy_time, (receipt.accuracy * 100).roundToInt(), seconds / 60, seconds % 60),
                        Modifier.background(colorResource(Theme.color.design_surface).copy(.86f), CircleShape)
                            .padding(horizontal = layout.cardPadding), small = true)
                    Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding),
                        verticalAlignment = Alignment.CenterVertically) {
                        TrainerPlayer(profile.trainerId ?: "blue", profile.skinId ?: "classic",
                            if (receipt.valid) SpriteMotion.Happy else SpriteMotion.Encourage,
                            stringResource(R.string.practice_me), Modifier.weight(.21f).fillMaxHeight())
                        if (full) Column(Modifier.weight(.39f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterVertically)) {
                            display.message?.let { message ->
                                Label(stringResource(message), Modifier.background(colorResource(Theme.color.design_accent), CircleShape)
                                    .padding(horizontal = layout.cardPadding), small = true)
                            }
                            val levelUp = (receipt.levelAfter ?: 0) > (receipt.levelBefore ?: 0)
                            if (display.showXp && levelUp) UpgradeBadge(receipt)
                            val currentCard = sprite?.cardNo ?: profile.activeSprite?.takeIf {
                                receipt.spriteId == null || receipt.spriteId == it.spriteId
                            }?.cardNo
                            if (full && !receipt.spriteUnavailable && currentCard != null) {
                                SpritePlayer(currentCard, if (receipt.valid) SpriteMotion.Happy else SpriteMotion.Encourage,
                                    stringResource(R.string.practice_sprite), Modifier.fillMaxWidth().weight(1f))
                            }
                            if (display.showXp) Experience(receipt, sprite)
                        }
                        if (display.showRewardPanel) Tile(Modifier.weight(.40f).fillMaxHeight(.88f).testTag("f05_reward_panel")) {
                            Column(Modifier.fillMaxSize().padding(layout.cardPadding), horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterVertically)) {
                                Label(stringResource(R.string.pk_reward), Modifier.background(colorResource(Theme.color.design_accent),
                                    CircleShape).padding(horizontal = layout.cardPadding))
                                when {
                                    !receipt.valid -> Label(stringResource(R.string.pk_no_reward))
                                    receipt.advancedBalls == 0 && receipt.dailyCapReached -> Label(stringResource(R.string.pk_tomorrow))
                                    else -> {
                                        Image(painterResource(Art.drawable.art_icon_reward_advanced_ball), null,
                                            Modifier.fillMaxWidth().weight(1f))
                                        Label(stringResource(R.string.pk_balls, receipt.advancedBalls))
                                    }
                                }
                            }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(layout.cardPadding)) {
                        if (!isOnboarding) {
                            PkButton(R.string.pk_home, "f04_result_home", onClick = onHome)
                            display.changeSprite?.let { PkButton(it, "f04_change_sprite", true, onChangeSprite) }
                        }
                        PkButton(when {
                            isOnboarding -> R.string.pk_onboarding_continue
                            returnToLevels || (isVocab && receipt.valid) -> R.string.vocab_levels
                            receipt.valid -> R.string.pk_again
                            else -> R.string.pk_retry
                        },
                            if (isOnboarding) "f09_practice_continue" else "f04_again",
                            primary = isOnboarding || display.changeSprite == null, onClick = onAgain)
                    }
                }
            }
        }
    }
}

@Composable private fun UpgradeBadge(r: Settlement) {
    val pop = remember(r) { Animatable(.6f) }
    LaunchedEffect(r) {
        pop.animateTo(1.12f, tween(400))
        pop.animateTo(1f, tween(220))
    }
    Label(stringResource(R.string.pk_upgrade, requireNotNull(r.levelBefore), requireNotNull(r.levelAfter)),
        Modifier.scale(pop.value).background(colorResource(Theme.color.design_accent), CircleShape)
            .padding(horizontal = xuebaLayout().cardPadding))
}

@Composable private fun Experience(r: Settlement, sprite: Sprite?) {
    val leveled = (r.levelAfter ?: 0) > (r.levelBefore ?: 0)
    val max = r.maxLevel
    val threshold = sprite?.takeIf { it.level == r.levelAfter }?.xpToNextLevel?.takeIf { it > 0 }
    // For a one-level gain the actual old threshold can be recovered directly from the receipt.
    val beforeThreshold = if (leveled && r.levelBefore?.plus(1) == r.levelAfter)
        (r.xpBefore + r.xp - r.xpAfter).coerceAtLeast(1) else threshold?.toLong()
    val before = beforeThreshold?.let { r.xpBefore.toFloat() / it } ?: 0f
    val after = if (max) 1f else threshold?.let { r.xpAfter.toFloat() / it }
    val growth = remember(r, before, after) { Animatable(before.coerceIn(0f, 1f)) }
    LaunchedEffect(growth) {
        if (leveled) {
            growth.animateTo(1f, tween(550))
            if (!max) growth.snapTo(0f)
        }
        after?.let { growth.animateTo(it.coerceIn(0f, 1f), tween(650)) }
    }
    if (after != null || leveled) XuebaProgress(growth.value)
    Label(if (max) stringResource(R.string.pk_max_badge) + "　" + stringResource(R.string.pk_xp, r.xp)
        else stringResource(R.string.pk_level_xp, r.levelAfter ?: 1, r.xpAfter) + "　" + stringResource(R.string.pk_xp, r.xp),
        Modifier.background(colorResource(Theme.color.design_surface), CircleShape)
            .padding(horizontal = xuebaLayout().panelGap), small = true)
}
