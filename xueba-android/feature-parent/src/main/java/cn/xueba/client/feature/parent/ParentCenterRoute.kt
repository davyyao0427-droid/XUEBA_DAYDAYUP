package cn.xueba.client.feature.parent

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.ParentOptions
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.LoadingState
import cn.xueba.client.core.ui.NetworkErrorState
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.XuebaSafeArea
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

private enum class Page(val label: Int, val tag: String) {
    Modes(R.string.parent_modes, "modes"), Report(R.string.parent_report, "report"),
    Product(R.string.parent_product, "product"), Contact(R.string.parent_contact, "contact"),
    Custom(R.string.parent_custom_title, "custom")
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ParentCenterRoute(api: ProfileApi, accountKey: String, options: ParentOptions, contact: String?, onBack: () -> Unit) {
    var page by rememberSaveable(accountKey) { mutableStateOf(Page.Modes) }
    val key = "$accountKey-${System.identityHashCode(api)}"
    val companionsEnabled = LocalCompanionsEnabled.current
    val activePage = page
    val back = { if (activePage == Page.Modes) onBack() else page = Page.Modes }
    BackHandler(onBack = back)
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("f09_parent_${page.tag}")) {
        Image(painterResource(Art.drawable.art_bg_parent), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            when (activePage) {
                Page.Modes -> {
                    val model = viewModel<ParentControlsModel>(key = "parent-modes-$key-$options") { ParentControlsModel(api, options) }
                    ParentModes(model, back) { page = it }
                }
                Page.Custom -> {
                    val model = viewModel<ParentControlsModel>(key = "parent-custom-$key-$options") { ParentControlsModel(api, options) }
                    CustomSettings(model, back)
                }
                Page.Report -> {
                    val model = viewModel<ParentReportModel>(key = "parent-report-$key-$companionsEnabled") { ParentReportModel(api, companionsEnabled) }
                    ParentReportScreen(model, back)
                }
                Page.Product, Page.Contact -> ParentInfo(activePage, contact, back) { page = it }
            }
        }
    }
}

@Composable
internal fun parentType(id: Int) = with(LocalDensity.current) { dimensionResource(id).toSp() }

@Composable
internal fun ParentText(
    text: String, modifier: Modifier = Modifier, size: Int = Theme.dimen.typography_body,
    bold: Boolean = false, center: Boolean = false, muted: Boolean = false
) {
    val font = parentType(size)
    Text(text, modifier, color = colorResource(Theme.color.design_text).copy(alpha = if (muted) .73f else 1f),
        fontSize = font, lineHeight = font * 1.24f, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        textAlign = if (center) TextAlign.Center else TextAlign.Start)
}

@Composable
internal fun ParentHeader(title: Int, onBack: () -> Unit, backEnabled: Boolean = true, trailing: @Composable RowScope.() -> Unit = {}) {
    val layout = xuebaLayout()
    val back = stringResource(R.string.parent_back)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(dimensionResource(Theme.dimen.layout_min_touch_dp))
            .clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_button)))
            .background(colorResource(Theme.color.design_accent)).clickable(enabled = backEnabled, role = Role.Button, onClick = onBack)
            .semantics { contentDescription = back }.testTag("f09_parent_back"), contentAlignment = Alignment.Center) {
            ParentText(stringResource(R.string.parent_back_arrow), size = Theme.dimen.typography_title, bold = true)
        }
        Text(stringResource(title), color = colorResource(Theme.color.design_text),
            fontSize = layout.titleSize, fontWeight = FontWeight.Black)
        trailing()
    }
}

@Composable
internal fun ParentSurface(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Surface(modifier, shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)),
        color = colorResource(Theme.color.design_surface),
        shadowElevation = dimensionResource(Theme.dimen.shadow_card_offset_ydp), content = content)
}

@Composable
internal fun ParentLoad(error: Exception?, retry: () -> Unit, modifier: Modifier = Modifier) {
    Box(modifier, contentAlignment = Alignment.Center) {
        if (error == null) LoadingState()
        else NetworkErrorState(retry, message = parentError(error), requestId = (error as? ApiFailure)?.requestId)
    }
}

@Composable
internal fun parentError(error: Exception) = stringResource((error as? ApiFailure)?.messageRes ?: Theme.string.ui_offline)

private data class Mode(val value: String, val label: Int, val description: Int, val art: Int)

private val modes = listOf(
    Mode("free", R.string.parent_free, R.string.parent_free_detail, Art.drawable.art_character_teacher_guide),
    Mode("weekdayStudy", R.string.parent_weekday, R.string.parent_weekday_detail, Art.drawable.art_character_state_celebrate),
    Mode("custom", R.string.parent_custom, R.string.parent_custom_detail, Art.drawable.art_character_teacher_encourage)
)

@Composable
private fun ParentModes(model: ParentControlsModel, back: () -> Unit, navigate: (Page) -> Unit) {
    val layout = xuebaLayout()
    val scope = rememberCoroutineScope()
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(model, refresh) { model.load() }
    val saving = model.busy && model.control != null
    val full = LocalCompanionsEnabled.current
    BackHandler(enabled = saving) {}
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        ParentHeader(R.string.parent_title, back, backEnabled = !saving)
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            ParentNav(Page.Modes, Modifier.weight(.19f), navigate, enabled = !saving)
            val control = model.control
            if (control == null) {
                ParentLoad(model.error, { refresh++ }, Modifier.weight(.81f).fillMaxHeight())
            } else {
                Column(Modifier.weight(.81f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    Row(Modifier.fillMaxWidth().weight(1f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        modes.filter { it.value in model.options.learningModes && (full || it.value != "weekdayStudy") }.forEach { mode ->
                            val activeMode = if (!full && control.learningMode == "weekdayStudy") "free" else control.learningMode
                            val current = activeMode == mode.value
                            val select: () -> Unit = {
                                if (mode.value == "custom") navigate(Page.Custom)
                                else if (!current) scope.launch(start = CoroutineStart.UNDISPATCHED) { model.save(mode.value) }
                            }
                            val visibleMode = if (!full && mode.value == "custom") mode.copy(description = R.string.parent_app_hint) else mode
                            ModeCard(visibleMode, current, !model.busy, select, Modifier.weight(1f).fillMaxHeight())
                        }
                    }
                    if (full || model.error != null) ParentText(
                        model.error?.let { parentError(it) } ?: stringResource(R.string.parent_immediate),
                        size = Theme.dimen.typography_label, center = true, muted = true)
                }
            }
        }
    }
}

@Composable
private fun ParentNav(selected: Page, modifier: Modifier, navigate: (Page) -> Unit, enabled: Boolean = true) {
    val layout = xuebaLayout()
    Column(modifier.fillMaxHeight().verticalScroll(rememberScrollState()).selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        val entries = listOf(Page.Modes to Art.drawable.art_icon_top_textbook, Page.Report to Art.drawable.art_icon_top_album,
            Page.Product to Art.drawable.art_logo_app, Page.Contact to Art.drawable.art_icon_top_parent)
        entries.forEach { (page, icon) ->
            val active = page == selected
            Surface(modifier = Modifier.fillMaxWidth().heightIn(min = layout.buttonHeight)
                .clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_button)))
                .selectable(active, enabled = enabled, role = Role.Tab) { navigate(page) }.testTag("f09_nav_${page.tag}"),
                color = colorResource(if (active) Theme.color.design_accent else Theme.color.design_surface)) {
                Row(Modifier.padding(horizontal = layout.panelGap), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs), Alignment.CenterHorizontally)) {
                    Image(painterResource(icon), null, Modifier.size(dimensionResource(Theme.dimen.spacing_xl)))
                    ParentText(stringResource(page.label), size = if (layout.compact) Theme.dimen.typography_label else Theme.dimen.typography_body,
                        bold = true)
                }
            }
        }
    }
}

@Composable
private fun ModeCard(mode: Mode, current: Boolean, enabled: Boolean, select: () -> Unit, modifier: Modifier) {
    val layout = xuebaLayout()
    val small = dimensionResource(Theme.dimen.spacing_xs)
    ParentSurface(modifier.clip(RoundedCornerShape(dimensionResource(Theme.dimen.radii_card)))
        .selectable(current, enabled = enabled, role = Role.RadioButton, onClick = select).testTag("f09_mode_${mode.value}")) {
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().padding(layout.cardPadding), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(small)) {
                Box(Modifier.fillMaxWidth().height(dimensionResource(Theme.dimen.spacing_lg)), contentAlignment = Alignment.CenterEnd) {
                    if (current) ParentText(stringResource(R.string.parent_current),
                        Modifier.background(colorResource(Theme.color.design_success), CircleShape).padding(horizontal = layout.panelGap),
                        size = Theme.dimen.typography_caption, bold = true)
                }
                ParentText(stringResource(mode.label), size = if (layout.compact) Theme.dimen.typography_button else Theme.dimen.typography_title, bold = true, center = true)
                ParentText(stringResource(mode.description), modifier = Modifier.background(colorResource(Theme.color.design_background), CircleShape)
                    .padding(horizontal = small * 2, vertical = small), size = Theme.dimen.typography_label, center = true)
                Image(painterResource(mode.art), null, Modifier.fillMaxWidth().weight(1f), contentScale = ContentScale.Fit)
                if (mode.value == "custom") {
                    Box(Modifier.fillMaxWidth().heightIn(min = dimensionResource(Theme.dimen.layout_min_touch_dp))
                        .background(colorResource(Theme.color.design_accent), CircleShape)
                        .clickable(enabled = enabled, role = Role.Button, onClick = select).testTag("f09_to_custom"), contentAlignment = Alignment.Center) {
                        ParentText(stringResource(R.string.parent_to_custom), bold = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun ParentInfo(page: Page, contact: String?, back: () -> Unit, navigate: (Page) -> Unit) {
    val layout = xuebaLayout()
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        ParentHeader(page.label, back)
        Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            ParentNav(page, Modifier.weight(.19f), navigate)
            ParentSurface(Modifier.weight(.81f).fillMaxHeight()) {
                Row(Modifier.fillMaxSize().padding(layout.cardPadding), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(layout.cardPadding)) {
                    Image(painterResource(if (page == Page.Contact) Art.drawable.art_icon_top_parent else Art.drawable.art_character_teacher_guide),
                        null, Modifier.fillMaxHeight(.68f).weight(.28f), contentScale = ContentScale.Fit)
                    Column(Modifier.weight(.72f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        if (page == Page.Contact) {
                            ParentText(contact?.takeIf { it.isNotBlank() } ?: stringResource(R.string.parent_contact_missing),
                                size = Theme.dimen.typography_button, bold = true)
                        } else {
                            val sections = if (LocalCompanionsEnabled.current) listOf(
                                R.string.parent_product_study to R.string.parent_product_study_body,
                                R.string.parent_product_fun to R.string.parent_product_fun_body,
                                R.string.parent_product_control to R.string.parent_product_control_body)
                            else listOf(R.string.parent_report to R.string.parent_product_learning_body,
                                R.string.parent_product_control to R.string.parent_app_hint)
                            sections.forEach { (title, detail) ->
                                Column {
                                    ParentText(stringResource(title), size = Theme.dimen.typography_button, bold = true)
                                    ParentText(stringResource(detail), size = Theme.dimen.typography_label, muted = true)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
