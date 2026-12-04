package cn.xueba.client.game

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.feature.`fun`.R
import cn.xueba.client.feature.home.FunRestrictionDialog
import cn.xueba.client.feature.home.SpritePicker
import kotlinx.coroutines.launch

@Composable
fun PreparationRoute(api: ProfileApi, account: String, profile: Profile, playing: Boolean,
                     onBack: () -> Unit, onParent: () -> Unit, onStudy: () -> Unit,
                     onStart: (Preparation) -> Unit) {
    val model = viewModel<PreparationModel>(key = "fun-$account-${System.identityHashCode(api)}") { PreparationModel(api) }
    var picker by rememberSaveable { mutableStateOf(false) }
    var gate by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load(profile) }
    BackHandler(onBack = onBack)
    Box(Modifier.fillMaxSize()) {
        Image(painterResource(Art.drawable.art_bg_prepare), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            val layout = xuebaLayout()
            val data = model.data
            if (data != null) {
                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                    verticalAlignment = Alignment.CenterVertically) {
                    BoxWithConstraints(Modifier.weight(.48f).fillMaxHeight()) {
                        val sprite = data.profile.activeSprite
                        val floor = layout.buttonHeight + layout.panelGap
                        val size = minOf(maxHeight - floor, maxWidth * .83f)
                        TrainerPlayer(data.profile.trainerId ?: "blue", data.profile.skinId ?: "classic",
                            SpriteMotion.Idle, stringResource(cn.xueba.client.feature.home.R.string.home_trainer), Modifier.align(Alignment.BottomStart)
                                .offset(x = -maxWidth * .08f, y = -floor).size(size))
                        sprite?.let {
                            SpritePlayer(it.cardNo, SpriteMotion.Idle, data.active?.name ?: stringResource(R.string.fun_active),
                                Modifier.align(Alignment.BottomEnd).offset(y = -floor).size(size * .60f))
                        }
                        Row(Modifier.align(Alignment.BottomCenter)
                            .background(colorResource(Theme.color.design_surface), CircleShape).padding(horizontal = layout.panelGap),
                            horizontalArrangement = Arrangement.spacedBy(layout.panelGap), verticalAlignment = Alignment.CenterVertically) {
                            Text(data.active?.name ?: stringResource(R.string.fun_active), fontWeight = FontWeight.Bold)
                            sprite?.let { Text(stringResource(R.string.fun_level, it.level), fontWeight = FontWeight.Bold) }
                            XuebaSecondaryButton(stringResource(R.string.fun_change), { picker = true },
                                enabled = data.sprites.isNotEmpty() && !model.busy && !playing)
                        }
                    }
                    Surface(Modifier.weight(.52f).fillMaxHeight(),
                        shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
                        border = BorderStroke(1.dp, colorResource(Theme.color.design_secondary)),
                        color = colorResource(Theme.color.design_surface), shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp)) {
                        Column(Modifier.fillMaxSize().padding(layout.cardPadding),
                            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.SpaceBetween) {
                            Text(stringResource(R.string.fun_prepare), Modifier.background(
                                colorResource(Theme.color.design_secondary).copy(alpha = .24f), CircleShape)
                                .padding(horizontal = layout.cardPadding), fontSize = layout.titleSize, fontWeight = FontWeight.Black)
                            Text(stringResource(R.string.fun_subtitle), style = MaterialTheme.typography.labelLarge)
                            Text(stringResource(R.string.fun_balls), fontWeight = FontWeight.Black)
                            Row(Modifier.weight(1f).fillMaxWidth().padding(vertical = dimensionResource(Theme.dimen.spacing_xs)),
                                horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                                Ball(Art.drawable.art_icon_ball_normal, R.string.fun_normal, stringResource(R.string.fun_unlimited))
                                Ball(Art.drawable.art_icon_ball_advanced, R.string.fun_advanced, balance(data.balls?.advanced))
                                Ball(Art.drawable.art_icon_ball_master, R.string.fun_master, balance(data.balls?.master))
                            }
                            if (model.offline) Text(stringResource(R.string.fun_offline), Modifier.background(
                                colorResource(Theme.color.design_accent).copy(alpha = .45f), CircleShape)
                                .padding(horizontal = layout.panelGap), style = MaterialTheme.typography.labelMedium)
                            XuebaPrimaryButton(stringResource(R.string.fun_start), {
                                scope.launch { model.start()?.let(onStart) }
                            }, Modifier.fillMaxWidth(), enabled = data.profile.activeSprite != null && !model.busy && !playing)
                        }
                    }
                }
                if (picker) SpritePicker(data.sprites, model.busy, model.error, { picker = false }) { id ->
                    scope.launch { if (model.select(id)) picker = false }
                }
            } else LoadingState(Modifier.align(Alignment.Center))
            val label = stringResource(R.string.fun_return)
            XuebaSecondaryButton(stringResource(R.string.fun_back_arrow), onBack,
                Modifier.align(Alignment.TopStart).semantics { contentDescription = label })
        }
    }
    if (gate) ParentVerificationDialog({ gate = false }) { gate = false; onParent() }
    else model.restriction?.let { FunRestrictionDialog(it, onBack, { gate = true }, onStudy) }
    if (model.error != null && !picker) XuebaDialog(stringResource(R.string.fun_prepare), onBack) {
        Text(stringResource((model.error as? ApiFailure)?.messageRes ?: Theme.string.ui_offline))
        XuebaPrimaryButton(stringResource(Theme.string.ui_retry), { scope.launch { model.load(profile) } })
    }
}

@Composable
private fun balance(count: Int?): String = if (count == null) stringResource(R.string.fun_unknown_count)
    else stringResource(R.string.fun_ball_count, count)

@Composable
private fun RowScope.Ball(icon: Int, name: Int, count: String) {
    val layout = xuebaLayout()
    Column(Modifier.weight(1f).fillMaxHeight().background(colorResource(Theme.color.design_secondary).copy(alpha = .13f),
        RoundedCornerShape(dimensionResource(Theme.dimen.radii_small))).padding(dimensionResource(Theme.dimen.spacing_xs)),
        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Image(painterResource(icon), null, Modifier.weight(1f).fillMaxWidth(), contentScale = ContentScale.Fit)
        Text(stringResource(name), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
        Text(count, Modifier.background(colorResource(Theme.color.design_accent).copy(alpha = .65f), CircleShape)
            .padding(horizontal = layout.panelGap), style = MaterialTheme.typography.labelLarge)
    }
}
