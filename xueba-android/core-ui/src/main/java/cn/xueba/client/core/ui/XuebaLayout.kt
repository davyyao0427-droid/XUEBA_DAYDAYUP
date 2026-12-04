package cn.xueba.client.core.ui

import android.os.Build
import android.view.RoundedCorner
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit

data class XuebaLayout(
    val compact: Boolean, val pagePadding: Dp, val panelGap: Dp,
    val cardPadding: Dp, val buttonHeight: Dp, val titleSize: TextUnit
)

internal fun isCompactHeight(heightDp: Int, breakpointDp: Int) = heightDp < breakpointDp

@Composable
internal fun typeSize(resource: Int): TextUnit =
    with(LocalDensity.current) { dimensionResource(resource).toSp() }

@Composable
fun xuebaLayout(): XuebaLayout {
    val boundary = dimensionResource(R.dimen.layout_compact_max_height_exclusive_dp)
    val compact = isCompactHeight(LocalConfiguration.current.screenHeightDp, boundary.value.toInt())
    return XuebaLayout(
        compact,
        dimensionResource(if (compact) R.dimen.layout_compact_page_padding_dp else R.dimen.layout_roomy_page_padding_dp),
        dimensionResource(if (compact) R.dimen.layout_compact_panel_gap_dp else R.dimen.layout_roomy_panel_gap_dp),
        dimensionResource(if (compact) R.dimen.layout_compact_card_padding_dp else R.dimen.layout_roomy_card_padding_dp),
        dimensionResource(if (compact) R.dimen.layout_compact_button_height_dp else R.dimen.layout_roomy_button_height_dp),
        typeSize(if (compact) R.dimen.layout_compact_title_sp else R.dimen.layout_roomy_title_sp)
    )
}

/** Draw backgrounds outside this area. Center controls inside the landscape reference aspect. */
@Composable
fun XuebaSafeArea(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val view = LocalView.current
    var radiusPx by remember(view) { mutableIntStateOf(0) }
    val layout = xuebaLayout()
    // A point inset r * (1 - 1/sqrt(2)) on both axes lies inside a circular display corner.
    val padding = with(LocalDensity.current) { (radiusPx * 0.293f).toDp() }.coerceAtLeast(layout.pagePadding)
    BoxWithConstraints(
        modifier.fillMaxSize().onGloballyPositioned {
            if (Build.VERSION.SDK_INT >= 31) {
                val insets = view.rootWindowInsets
                radiusPx = (RoundedCorner.POSITION_TOP_LEFT..RoundedCorner.POSITION_BOTTOM_LEFT)
                    .maxOf { insets?.getRoundedCorner(it)?.radius ?: 0 }
            }
        }.safeDrawingPadding(),
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier.widthIn(max = maxHeight * (20f / 9f)).fillMaxSize().padding(padding),
            content = content
        )
    }
}
