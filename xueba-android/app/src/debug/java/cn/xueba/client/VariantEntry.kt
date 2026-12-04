package cn.xueba.client

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.ui.text.input.KeyboardType
import cn.xueba.client.core.auth.LocalLoginGateway
import cn.xueba.client.core.auth.LoginGateway
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.XuebaSegments
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import cn.xueba.client.core.assets.SpriteMotion
import cn.xueba.client.core.assets.SpritePlayer
import cn.xueba.client.core.ui.ComponentGallery
import cn.xueba.client.core.ui.XuebaCard
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import cn.xueba.client.core.ui.R as ThemeR

@Composable
internal fun VariantLogin(@Suppress("UNUSED_PARAMETER") sdkUnavailable: Boolean, signIn: (LoginGateway) -> Unit) {
    var userId by rememberSaveable { mutableStateOf("") }
    var group by rememberSaveable { mutableIntStateOf(0) }
    var open by rememberSaveable { mutableStateOf(false) }
    var network by rememberSaveable { mutableStateOf(false) }
    val full = group == 0
    val showNetwork = network || !full
    BackHandler(open) { if (full && network) network = false else open = false }
    if (!open) {
        XuebaSafeArea {
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
                Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                    Text(stringResource(R.string.app_name), Modifier.clickable(onClickLabel = stringResource(R.string.debug_open)) { open = true }
                        .padding(dimensionResource(ThemeR.dimen.spacing_md)), fontWeight = FontWeight.Bold, fontSize = xuebaLayout().titleSize)
                    if (full) ForestDebugButton(Modifier.align(Alignment.BottomStart))
                }
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
                    OutlinedTextField(userId, { userId = it }, Modifier.fillMaxWidth(), singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        label = { Text(stringResource(R.string.debug_user)) })
                    Text(stringResource(R.string.debug_group))
                    XuebaSegments(listOf(stringResource(R.string.debug_full_group), stringResource(R.string.debug_control_group)), group, { group = it })
                    XuebaPrimaryButton(stringResource(R.string.debug_signin),
                        { signIn(LocalLoginGateway(userId, if (group == 0) "full" else "control")) },
                        enabled = userId.toLongOrNull()?.let { it > 0 } == true)
                }
            }
        }
        return
    }
    val layout = xuebaLayout()
    XuebaSafeArea {
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(if (showNetwork) R.string.debug_network else R.string.debug_gallery),
                    Modifier.weight(1f), fontWeight = FontWeight.Bold, fontSize = layout.titleSize)
                if (full) TextButton(onClick = { network = !network }) {
                    Text(stringResource(if (network) R.string.debug_gallery else R.string.debug_network),
                        color = MaterialTheme.colorScheme.onSurface)
                }
                TextButton(onClick = { open = false; network = false }) {
                    Text(stringResource(R.string.debug_close), color = MaterialTheme.colorScheme.onSurface)
                }
            }
            if (showNetwork) {
                DebugNetwork()
            } else {
                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    ActorGallery(Modifier.weight(0.33f).fillMaxHeight())
                    Column(Modifier.weight(0.67f).verticalScroll(rememberScrollState())) { ComponentGallery() }
                }
            }
        }
    }
}

private data class ActorExample(val cardNo: Int, val name: Int, val motion: SpriteMotion, val caption: Int)
private val actors = listOf(
    ActorExample(129, R.string.debug_actor_129, SpriteMotion.Idle, R.string.debug_idle),
    ActorExample(130, R.string.debug_actor_130, SpriteMotion.Happy, R.string.debug_happy),
    ActorExample(132, R.string.debug_actor_132, SpriteMotion.Encourage, R.string.debug_encourage),
)

@Composable
private fun ActorGallery(modifier: Modifier) {
    val layout = xuebaLayout()
    XuebaCard(modifier) {
        actors.forEach { actor ->
            Row(Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                val name = stringResource(actor.name)
                Box(Modifier.weight(1f).fillMaxHeight().background(
                    colorResource(ThemeR.color.design_background),
                    RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_button))
                ), contentAlignment = Alignment.Center) {
                    SpritePlayer(actor.cardNo, actor.motion, name, Modifier.fillMaxSize())
                }
                Column(Modifier.weight(1f)) {
                    Text(name, fontWeight = FontWeight.Bold)
                    Text(stringResource(actor.caption), style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}
