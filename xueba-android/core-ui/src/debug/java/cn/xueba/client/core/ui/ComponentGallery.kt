package cn.xueba.client.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import kotlinx.coroutines.delay

/** Interactive samples for the debug build. The host owns page scrolling. */
@Composable
fun ComponentGallery(modifier: Modifier = Modifier) {
    val layout = xuebaLayout()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var parentOpen by rememberSaveable { mutableStateOf(false) }
    var confirmed by rememberSaveable { mutableStateOf(false) }
    var dialogOpen by rememberSaveable { mutableStateOf(false) }
    var selected by rememberSaveable { mutableIntStateOf(0) }
    var enabled by rememberSaveable { mutableStateOf(true) }
    var retrying by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(retrying) {
        if (retrying) {
            delay(1200)
            retrying = false
        }
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
            verticalAlignment = Alignment.CenterVertically) {
            XuebaTabs(listOf(stringResource(R.string.gallery_states), stringResource(R.string.gallery_controls)),
                tab, { tab = it }, Modifier.weight(1f))
            XuebaSecondaryButton(stringResource(R.string.gallery_parent), { parentOpen = true })
        }
        if (confirmed) XuebaNotice(stringResource(R.string.gallery_parent_ok), success = true)
        if (tab == 0) {
            val tileHeight = layout.buttonHeight * 2.3f
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                LoadingState(Modifier.weight(1f).heightIn(min = tileHeight))
                val right = Modifier.weight(1f).heightIn(min = tileHeight)
                if (retrying) LoadingState(right) else NetworkErrorState({ retrying = true }, right)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                EmptyState(Modifier.weight(1f).heightIn(min = tileHeight))
                StateFrame(Modifier.weight(1f).height(tileHeight), colorResource(R.color.design_background)) {
                    Box(Modifier.padding(layout.cardPadding), contentAlignment = Alignment.BottomCenter) {
                        XuebaNotice(stringResource(R.string.gallery_saved), Modifier.fillMaxWidth(), success = true)
                    }
                }
            }
        } else {
            XuebaCard(Modifier.fillMaxWidth()) {
                val labels = stringArrayResource(R.array.ui_chinese_digits).take(3).map { stringResource(R.string.gallery_option, it) }
                XuebaSegments(labels, selected, { selected = it }, Modifier.fillMaxWidth())
                val percent = (selected + 1) * 100 / labels.size
                Text(stringResource(R.string.gallery_progress, percent), fontSize = typeSize(R.dimen.typography_label), fontWeight = FontWeight.Bold)
                XuebaProgress((selected + 1f) / labels.size)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                    verticalAlignment = Alignment.CenterVertically) {
                    XuebaSwitch(stringResource(R.string.gallery_switch), enabled, { enabled = it })
                    XuebaPrimaryButton(stringResource(R.string.gallery_dialog), { dialogOpen = true }, enabled = enabled)
                    XuebaBubble(stringResource(R.string.gallery_hint))
                }
            }
        }
    }
    if (parentOpen) ParentVerificationDialog({ parentOpen = false }) { parentOpen = false; confirmed = true }
    if (dialogOpen) XuebaDialog(stringResource(R.string.gallery_dialog), { dialogOpen = false }) {
        XuebaPrimaryButton(stringResource(R.string.gallery_confirm), { dialogOpen = false }, Modifier.fillMaxWidth())
    }
    LaunchedEffect(confirmed) {
        if (confirmed) { delay(2000); confirmed = false }
    }
}
