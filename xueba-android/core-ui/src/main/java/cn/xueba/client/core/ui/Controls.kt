package cn.xueba.client.core.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog

@Composable
fun XuebaPrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    ActionButton(text, onClick, modifier, enabled, colorResource(R.color.design_accent))
}

@Composable
fun XuebaSecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    ActionButton(text, onClick, modifier, enabled, colorResource(R.color.design_secondary))
}

@Composable
private fun ActionButton(text: String, onClick: () -> Unit, modifier: Modifier, enabled: Boolean, fill: Color) {
    Button(
        onClick = onClick, enabled = enabled,
        modifier = modifier.sizeIn(minWidth = dimensionResource(R.dimen.layout_min_touch_dp), minHeight = xuebaLayout().buttonHeight),
        shape = RoundedCornerShape(dimensionResource(R.dimen.radii_button)),
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = colorResource(R.color.design_text)),
        elevation = ButtonDefaults.buttonElevation(defaultElevation = dimensionResource(R.dimen.shadow_card_offset_ydp)),
        contentPadding = PaddingValues(horizontal = dimensionResource(R.dimen.spacing_lg))
    ) {
        Text(text, fontSize = typeSize(R.dimen.typography_button), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    }
}

@Composable
fun XuebaCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(R.dimen.radii_card)),
        color = colorResource(R.color.design_surface), contentColor = colorResource(R.color.design_text),
        shadowElevation = dimensionResource(R.dimen.shadow_card_offset_ydp)) {
        Column(Modifier.padding(xuebaLayout().cardPadding), verticalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap), content = content)
    }
}

@Composable
fun XuebaDialog(title: String, onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val layout = xuebaLayout()
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            modifier = Modifier.widthIn(max = layout.buttonHeight * 7).safeDrawingPadding(),
            color = colorResource(R.color.design_surface), contentColor = colorResource(R.color.design_text),
            shape = RoundedCornerShape(dimensionResource(R.dimen.radii_dialog)),
            shadowElevation = dimensionResource(R.dimen.shadow_dialog_offset_ydp)
        ) {
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(layout.cardPadding),
                verticalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_xs)),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Text(title,
                        Modifier.padding(horizontal = dimensionResource(R.dimen.layout_min_touch_dp))
                            .background(colorResource(R.color.design_secondary), CircleShape)
                            .padding(horizontal = dimensionResource(R.dimen.spacing_md)),
                        fontSize = typeSize(R.dimen.typography_title), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                    IconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.CenterEnd)) {
                        val close = stringResource(R.string.ui_close)
                        Text(
                            stringResource(R.string.ui_close_symbol),
                            Modifier.clearAndSetSemantics { contentDescription = close }
                                .background(colorResource(R.color.design_accent), CircleShape)
                                .padding(horizontal = dimensionResource(R.dimen.spacing_sm)),
                            fontSize = typeSize(R.dimen.typography_title), fontWeight = FontWeight.Bold
                        )
                    }
                }
                content()
            }
        }
    }
}

@Composable
fun XuebaBubble(text: String, modifier: Modifier = Modifier) {
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(R.dimen.radii_small)),
        color = colorResource(R.color.design_secondary).copy(alpha = .35f), contentColor = colorResource(R.color.design_text)) {
        Text(text, Modifier.padding(horizontal = dimensionResource(R.dimen.spacing_md), vertical = dimensionResource(R.dimen.spacing_xs)),
            fontSize = typeSize(R.dimen.typography_label))
    }
}

@Composable
fun XuebaNotice(text: String, modifier: Modifier = Modifier, success: Boolean = false) {
    Surface(modifier, shape = CircleShape, color = colorResource(R.color.design_text), contentColor = colorResource(R.color.design_surface)) {
        Row(Modifier.padding(horizontal = dimensionResource(R.dimen.spacing_lg), vertical = dimensionResource(R.dimen.spacing_sm)),
            horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_sm), Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically) {
            if (success) Box(Modifier.size(dimensionResource(R.dimen.spacing_xl)).background(colorResource(R.color.design_accent), CircleShape),
                contentAlignment = Alignment.Center) {
                Text(stringResource(R.string.ui_checkmark), Modifier.clearAndSetSemantics { },
                    fontWeight = FontWeight.Bold, color = colorResource(R.color.design_text))
            }
            Text(text, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, fontSize = typeSize(R.dimen.typography_body))
        }
    }
}

@Composable
fun XuebaProgress(fraction: Float, modifier: Modifier = Modifier) {
    LinearProgressIndicator(progress = { fraction.coerceIn(0f, 1f) },
        modifier = modifier.fillMaxWidth().height(dimensionResource(R.dimen.spacing_sm)).clip(CircleShape),
        color = colorResource(R.color.design_primary), trackColor = colorResource(R.color.design_background),
        gapSize = 0.dp, drawStopIndicator = {})
}

@Composable
fun XuebaTabs(labels: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    ChoiceRow(labels, selected, onSelect, modifier, tabs = true)
}

@Composable
fun XuebaSegments(labels: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    ChoiceRow(labels, selected, onSelect, modifier, tabs = false)
}

@Composable
private fun ChoiceRow(labels: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier, tabs: Boolean) {
    val shape = RoundedCornerShape(dimensionResource(R.dimen.radii_button))
    val track = if (tabs) Color.Transparent else colorResource(R.color.design_background)
    Row(modifier.selectableGroup().clip(shape).background(track)) {
        labels.forEachIndexed { index, label ->
            val active = index == selected
            val highlight = if (tabs) colorResource(R.color.design_primary) else colorResource(R.color.design_secondary)
            Box(Modifier.weight(1f).clip(shape)
                .background(if (active) highlight else Color.Transparent)
                .selectable(active, role = if (tabs) Role.Tab else Role.RadioButton) { onSelect(index) }
                .heightIn(min = dimensionResource(R.dimen.layout_min_touch_dp)), contentAlignment = Alignment.Center) {
                Text(label, fontSize = typeSize(R.dimen.typography_label), textAlign = TextAlign.Center,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.Normal)
            }
        }
    }
}

@Composable
fun XuebaSwitch(label: String, checked: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.toggleable(checked, role = Role.Switch, onValueChange = onChange)
        .heightIn(min = dimensionResource(R.dimen.layout_min_touch_dp)),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_sm))) {
        Text(label, fontSize = typeSize(R.dimen.typography_body))
        Switch(checked = checked, onCheckedChange = null, colors = SwitchDefaults.colors(
            checkedTrackColor = colorResource(R.color.design_secondary), checkedThumbColor = colorResource(R.color.design_text)))
    }
}
