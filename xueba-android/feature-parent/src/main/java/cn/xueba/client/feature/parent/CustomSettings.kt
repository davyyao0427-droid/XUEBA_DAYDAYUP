package cn.xueba.client.feature.parent

import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.AllowedWindow
import cn.xueba.client.core.network.ParentControl
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.XuebaPrimaryButton
import cn.xueba.client.core.ui.xuebaLayout
import java.util.Locale
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

// P35 shows these two clock values when a family first enables the optional window.
private val initialWindow = AllowedWindow("18:00", "20:00")

@Composable
internal fun CustomSettings(model: ParentControlsModel, back: () -> Unit) {
    val layout = xuebaLayout()
    val scope = rememberCoroutineScope()
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(model, refresh) { model.load() }
    val control = model.control
    val saving = model.busy && control != null
    BackHandler(enabled = saving) {}
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        ParentHeader(R.string.parent_custom_title, back, backEnabled = !saving)
        if (control == null) {
            ParentLoad(model.error, { refresh++ }, Modifier.fillMaxSize())
        } else {
            Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(layout.panelGap),
                verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(Art.drawable.art_character_teacher_guide), null,
                    Modifier.weight(.18f).fillMaxHeight(.86f), contentScale = ContentScale.Fit)
                ParentSurface(Modifier.weight(.82f).fillMaxHeight()) {
                    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = layout.cardPadding),
                        verticalArrangement = Arrangement.Top) {
                        if (LocalCompanionsEnabled.current) {
                            MinuteRow(R.string.parent_fun_daily, R.string.parent_fun_daily_hint, "fun", model.options.funDailyMinutes,
                                control.funDailyMinutes, !saving) { minutes -> model.edit { it.copy(funDailyMinutes = minutes) } }
                            FormDivider()
                            WindowRow(control, !saving, model::edit)
                            FormDivider()
                            SwitchRow(R.string.parent_separate_weekend, R.string.parent_separate_hint, "separate_weekend",
                                control.separateWeekend, !saving && (!control.separateWeekend) in model.options.separateWeekend) { enabled ->
                                model.edit { it.copy(separateWeekend = enabled) }
                            }
                            if (control.separateWeekend) {
                                FormDivider()
                                MinuteRow(R.string.parent_weekend_minutes, null, "weekend_fun", model.options.funDailyMinutes,
                                    control.weekend.funDailyMinutes, !saving) { minutes ->
                                    model.edit { it.copy(weekend = it.weekend.copy(funDailyMinutes = minutes)) }
                                }
                                FormDivider()
                                SwitchRow(R.string.parent_weekend_study, null, "weekend_study", control.weekend.studyBeforePlay,
                                    !saving && (!control.weekend.studyBeforePlay) in model.options.studyBeforePlay) { enabled ->
                                    model.edit { it.copy(weekend = it.weekend.copy(studyBeforePlay = enabled)) }
                                }
                            }
                            FormDivider()
                            SwitchRow(R.string.parent_study_first, R.string.parent_study_hint, "study_first", control.studyBeforePlay,
                                !saving && (!control.studyBeforePlay) in model.options.studyBeforePlay) { enabled ->
                                model.edit { it.copy(studyBeforePlay = enabled) }
                            }
                            FormDivider()
                        }
                        MinuteRow(R.string.parent_app_daily, R.string.parent_app_hint, "app", model.options.appDailyMinutes,
                            control.appDailyMinutes, !saving) { minutes -> model.edit { it.copy(appDailyMinutes = minutes) } }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.cardPadding, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically) {
                val windowInvalid = control.allowedWindow?.isValid() == false
                if (windowInvalid) ParentText(stringResource(R.string.parent_window_error), size = Theme.dimen.typography_label)
                model.error?.let { ParentText(parentError(it), size = Theme.dimen.typography_label) }
                XuebaPrimaryButton(stringResource(R.string.parent_save), {
                    scope.launch(start = CoroutineStart.UNDISPATCHED) { if (model.save("custom")) back() }
                }, Modifier.width(layout.buttonHeight * 4).testTag("f09_parent_save"), enabled = !saving && model.canSave("custom"))
            }
        }
    }
}

@Composable
private fun FormDivider() {
    HorizontalDivider(color = colorResource(Theme.color.design_text).copy(alpha = .10f))
}

@Composable
private fun SettingRow(title: Int, hint: Int?, content: @Composable () -> Unit) {
    val layout = xuebaLayout()
    Row(Modifier.fillMaxWidth().heightIn(min = layout.buttonHeight).padding(vertical = dimensionResource(Theme.dimen.spacing_xs)),
        horizontalArrangement = Arrangement.spacedBy(layout.panelGap), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(.39f)) {
            ParentText(stringResource(title), size = if (layout.compact) Theme.dimen.typography_label else Theme.dimen.typography_body, bold = true)
            if (hint != null) ParentText(stringResource(hint), size = Theme.dimen.typography_caption, muted = true)
        }
        Box(Modifier.weight(.61f), contentAlignment = Alignment.CenterEnd) { content() }
    }
}

@Composable
private fun MinuteRow(title: Int, hint: Int?, id: String, values: List<Int>, selected: Int, enabled: Boolean, select: (Int) -> Unit) {
    SettingRow(title, hint) {
        val touch = dimensionResource(Theme.dimen.layout_min_touch_dp)
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val width = maxWidth.coerceAtLeast(touch * values.size)
            Row(Modifier.horizontalScroll(rememberScrollState()).selectableGroup()) {
                Row(Modifier.width(width).clip(CircleShape).background(colorResource(Theme.color.design_background))) {
                    values.forEach { minutes ->
                        val current = selected == minutes
                        val label = stringResource(if (minutes == 0) R.string.parent_unlimited else R.string.parent_minutes, minutes)
                        Box(Modifier.weight(1f).heightIn(min = touch).clip(CircleShape)
                            .background(if (current) colorResource(Theme.color.design_accent) else colorResource(Theme.color.design_background))
                            .selectable(current, enabled = enabled, role = Role.RadioButton) { select(minutes) }
                            .testTag("f09_${id}_$minutes"), contentAlignment = Alignment.Center) {
                            ParentText(label, size = Theme.dimen.typography_caption, center = true, bold = current)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SwitchRow(title: Int, hint: Int?, id: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    SettingRow(title, hint) {
        SettingSwitch(stringResource(title), id, checked, enabled, change)
    }
}

@Composable
private fun SettingSwitch(label: String, id: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Box(Modifier.heightIn(min = dimensionResource(Theme.dimen.layout_min_touch_dp))
        .toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = change)
        .semantics { contentDescription = label }.testTag("f09_$id"), contentAlignment = Alignment.Center) {
        Switch(checked, onCheckedChange = null, enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = colorResource(Theme.color.design_success),
                checkedThumbColor = colorResource(Theme.color.design_surface)))
    }
}

@Composable
private fun WindowRow(control: ParentControl, enabled: Boolean, edit: ((ParentControl) -> ParentControl) -> Unit) {
    var remembered by remember { mutableStateOf(control.allowedWindow ?: initialWindow) }
    val window = control.allowedWindow ?: remembered
    var editing by remember { mutableStateOf<Int?>(null) }
    val context = LocalContext.current
    val field = editing
    if (field != null) {
        DisposableEffect(field, context) {
            val current = if (field == R.string.parent_window_start) window.start else window.end
            val dialog = TimePickerDialog(context, { _, hour, minute ->
                val value = String.format(Locale.ROOT, "%02d:%02d", hour, minute)
                val next = if (field == R.string.parent_window_start) window.copy(start = value) else window.copy(end = value)
                remembered = next
                edit { it.copy(allowedWindow = next) }
                editing = null
            }, current.substringBefore(':').toInt(), current.substringAfter(':').toInt(), true)
            dialog.setTitle(context.getString(field))
            dialog.setOnDismissListener { editing = null }
            dialog.show()
            onDispose {
                dialog.setOnDismissListener(null)
                dialog.dismiss()
            }
        }
    }
    SettingRow(R.string.parent_window, R.string.parent_window_hint) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dimensionResource(Theme.dimen.spacing_xs))) {
            TimeButton(R.string.parent_window_start, window.start, enabled && control.allowedWindow != null) { editing = R.string.parent_window_start }
            ParentText(stringResource(R.string.parent_window_to), size = Theme.dimen.typography_caption)
            TimeButton(R.string.parent_window_end, window.end, enabled && control.allowedWindow != null) { editing = R.string.parent_window_end }
            SettingSwitch(stringResource(R.string.parent_window), "window", control.allowedWindow != null, enabled) { on ->
                remembered = window
                edit { it.copy(allowedWindow = if (on) remembered else null) }
            }
        }
    }
}

@Composable
private fun TimeButton(label: Int, value: String, enabled: Boolean, pick: () -> Unit) {
    val touch = dimensionResource(Theme.dimen.layout_min_touch_dp)
    val name = stringResource(label)
    Box(Modifier.sizeIn(minWidth = touch, minHeight = touch).clip(CircleShape)
        .background(colorResource(Theme.color.design_background)).clickable(enabled = enabled, role = Role.Button, onClick = pick)
        .semantics { contentDescription = name }.padding(horizontal = dimensionResource(Theme.dimen.spacing_sm)), contentAlignment = Alignment.Center) {
        ParentText(value, size = Theme.dimen.typography_label, bold = true, muted = !enabled)
    }
}
