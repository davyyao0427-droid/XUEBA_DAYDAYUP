package cn.xueba.client.feature.parent

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.ParentOptions
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.ParentVerificationDialog
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.XuebaDialog
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun RestRoute(api: ProfileApi, accountKey: String, options: ParentOptions, onRestEnded: () -> Unit) {
    val model = viewModel<RestModel>(key = "parent-rest-$accountKey-${options.extensionMinutes}") {
        RestModel(options.extensionMinutes, createSavedStateHandle())
    }
    val layout = xuebaLayout()
    val scope = rememberCoroutineScope()
    val end by rememberUpdatedState(onRestEnded)
    LaunchedEffect(model.phase) {
        if (model.phase == RestPhase.Released) {
            model.consumeRelease()
            end()
        }
    }
    DisposableEffect(model) { onDispose { model.leaveScreen() } }
    BackHandler { model.cancel() }
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("f09_rest")
        .background(Brush.verticalGradient(listOf(colorResource(Theme.color.design_text), colorResource(Theme.color.design_primary))))) {
        NightSky()
        XuebaSafeArea {
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterVertically)) {
                if (LocalCompanionsEnabled.current) Image(painterResource(Art.drawable.art_character_state_rest), null, Modifier.fillMaxWidth(.58f).fillMaxHeight(.43f))
                ParentText(stringResource(R.string.parent_rest_title), modifier = Modifier
                    .background(colorResource(Theme.color.design_background), CircleShape)
                    .padding(horizontal = layout.cardPadding, vertical = layout.panelGap),
                    size = if (layout.compact) Theme.dimen.typography_title else Theme.dimen.typography_display, bold = true, center = true)
                val check = model.phase == RestPhase.CheckStatus
                if (check) {
                    ParentText(stringResource(R.string.parent_check_hint), modifier = Modifier.background(colorResource(Theme.color.design_surface),
                        CircleShape).padding(horizontal = layout.cardPadding), size = Theme.dimen.typography_label)
                    model.error?.let {
                        ParentText(parentError(it), modifier = Modifier.background(colorResource(Theme.color.design_surface), CircleShape)
                            .padding(horizontal = layout.cardPadding), size = Theme.dimen.typography_caption)
                    }
                }
                Surface(shape = CircleShape, color = colorResource(Theme.color.design_surface),
                    shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
                    Box(Modifier.heightIn(min = layout.buttonHeight)
                        .clickable(enabled = !model.checking && (check || model.phase == RestPhase.Locked), role = Role.Button) {
                            if (check) scope.launch(start = CoroutineStart.UNDISPATCHED) { model.checkStatus(api) } else model.openGate()
                        }.padding(horizontal = layout.cardPadding * 2).testTag(if (check) "f09_check_extension" else "f09_extend"),
                        contentAlignment = Alignment.Center) {
                        ParentText(stringResource(if (check) R.string.parent_check_status else R.string.parent_extend),
                            size = Theme.dimen.typography_button, bold = true, center = true)
                    }
                }
            }
        }
        when (model.phase) {
            RestPhase.Verifying -> ParentVerificationDialog(model::cancel, model::verified)
            RestPhase.Choosing, RestPhase.Sending -> XuebaDialog(stringResource(R.string.parent_extend_title), model::cancel) {
                Row(horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically) {
                    model.minutes.forEach { minutes ->
                        XuebaPrimaryButton(stringResource(R.string.parent_extend_minutes, minutes), {
                            scope.launch(start = CoroutineStart.UNDISPATCHED) { model.extend(minutes, api) }
                        }, Modifier.weight(1f).testTag("f09_extend_$minutes"), enabled = model.phase == RestPhase.Choosing)
                    }
                }
            }
            else -> Unit
        }
    }
}

@Composable
private fun NightSky() {
    val star = colorResource(Theme.color.design_accent)
    val glow = colorResource(Theme.color.design_surface)
    Canvas(Modifier.fillMaxSize()) {
        val positions = listOf(.06f to .16f, .19f to .30f, .28f to .12f, .73f to .16f, .84f to .31f, .94f to .13f)
        positions.forEachIndexed { index, (x, y) ->
            val center = Offset(size.width * x, size.height * y)
            val r = size.minDimension * if (index % 2 == 0) .021f else .010f
            val path = Path().apply {
                moveTo(center.x, center.y - r)
                lineTo(center.x + r * .35f, center.y - r * .3f)
                lineTo(center.x + r, center.y)
                lineTo(center.x + r * .35f, center.y + r * .3f)
                lineTo(center.x, center.y + r)
                lineTo(center.x - r * .35f, center.y + r * .3f)
                lineTo(center.x - r, center.y)
                lineTo(center.x - r * .35f, center.y - r * .3f)
                close()
            }
            drawPath(path, if (index % 2 == 0) star else glow)
        }
        listOf(-.04f, .08f, .20f, .78f, .90f, 1.03f).forEach {
            drawCircle(glow.copy(alpha = .16f), size.height * .24f, Offset(size.width * it, size.height * 1.1f))
        }
    }
}
