package cn.xueba.client.core.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import cn.xueba.client.core.assets.R as Art

/** Set from the signed-in profile for all account screens and their transient states. */
val LocalCompanionsEnabled = staticCompositionLocalOf { true }

@Composable
fun LoadingState(modifier: Modifier = Modifier) {
    val angle = rememberInfiniteTransition(label = "loading").animateFloat(
        -9f, 9f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "rock")
    StateFrame(modifier, colorResource(R.color.design_background)) {
        Column(Modifier.padding(dimensionResource(R.dimen.spacing_xs)),
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(if (LocalCompanionsEnabled.current) Art.drawable.art_character_state_loading else Art.drawable.art_icon_top_textbook), contentDescription = null,
                modifier = Modifier.size(xuebaLayout().buttonHeight * 1.5f).rotate(angle.value))
            StateLabel(stringResource(R.string.ui_loading))
        }
    }
}

@Composable
fun NetworkErrorState(onRetry: () -> Unit, modifier: Modifier = Modifier, requestId: String? = null,
                      message: String = stringResource(R.string.ui_offline)) {
    IllustratedState(Art.drawable.art_character_state_offline, modifier) {
        StateLabel(message)
        XuebaPrimaryButton(stringResource(R.string.ui_retry), onRetry)
        if (!requestId.isNullOrBlank()) {
            Text(stringResource(R.string.ui_request_id, requestId), fontSize = typeSize(R.dimen.typography_caption))
        }
    }
}

@Composable
fun EmptyState(modifier: Modifier = Modifier, message: String = stringResource(R.string.ui_empty)) {
    IllustratedState(Art.drawable.art_character_state_empty, modifier) { StateLabel(message) }
}

@Composable
private fun StateLabel(text: String) {
    Text(text, color = colorResource(R.color.design_text), fontWeight = FontWeight.Bold,
        fontSize = typeSize(R.dimen.typography_body))
}

@Composable
internal fun StateFrame(modifier: Modifier, background: Color, content: @Composable () -> Unit) {
    Surface(modifier, color = background, shape = RoundedCornerShape(dimensionResource(R.dimen.radii_card)),
        border = BorderStroke(dimensionResource(R.dimen.shadow_card_offset_ydp), colorResource(R.color.design_surface)),
        shadowElevation = dimensionResource(R.dimen.shadow_card_offset_ydp), content = content)
}

@Composable
private fun IllustratedState(image: Int, modifier: Modifier, body: @Composable ColumnScope.() -> Unit) {
    val layout = xuebaLayout()
    StateFrame(modifier, androidx.compose.ui.graphics.lerp(colorResource(R.color.design_surface), colorResource(R.color.design_secondary), .20f)) {
        Row(Modifier.padding(layout.cardPadding), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally)) {
            Image(painterResource(if (LocalCompanionsEnabled.current) image else Art.drawable.art_icon_top_textbook), contentDescription = null, modifier = Modifier.size(layout.buttonHeight * 1.5f))
            Column(Modifier.weight(1f, fill = false), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_xs)), content = body)
        }
    }
}
