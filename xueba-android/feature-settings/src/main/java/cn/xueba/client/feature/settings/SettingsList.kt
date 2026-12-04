package cn.xueba.client.feature.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.R as ThemeR
import cn.xueba.client.core.ui.xuebaLayout

internal enum class SettingGroup(val label: Int, val icon: ImageVector) {
    ACCOUNT(R.string.settings_account, Icons.Rounded.AccountCircle),
    GENERAL(R.string.settings_general, Icons.Rounded.Settings),
    PRIVACY(R.string.settings_privacy, Icons.Rounded.Lock),
    ABOUT(R.string.settings_about, Icons.Rounded.Info)
}

internal enum class SettingEntry(val label: Int, val group: SettingGroup, val icon: ImageVector) {
    TRAINER(R.string.settings_trainer, SettingGroup.ACCOUNT, Icons.Rounded.Face),
    SECURITY(R.string.settings_security, SettingGroup.ACCOUNT, Icons.Rounded.Lock),
    FEEDBACK(R.string.settings_feedback, SettingGroup.GENERAL, Icons.Rounded.Email),
    CACHE(R.string.settings_cache, SettingGroup.GENERAL, Icons.Rounded.Delete),
    POLICY(R.string.settings_policy, SettingGroup.PRIVACY, Icons.AutoMirrored.Rounded.List),
    DATA(R.string.settings_data_list, SettingGroup.PRIVACY, Icons.Rounded.AccountBox),
    PERMISSIONS(R.string.settings_permissions, SettingGroup.PRIVACY, Icons.Rounded.Lock),
    SHARING(R.string.settings_sharing, SettingGroup.PRIVACY, Icons.Rounded.Share),
    AUTHORIZATIONS(R.string.settings_authorizations, SettingGroup.PRIVACY, Icons.Rounded.Settings),
    VERSION(R.string.settings_version, SettingGroup.ABOUT, Icons.Rounded.Info),
    LOGOUT(R.string.settings_logout, SettingGroup.ABOUT, Icons.AutoMirrored.Rounded.ExitToApp)
}

@Composable
internal fun SettingsList(
    selectedGroup: SettingGroup, scroll: LazyListState, version: String, cacheSize: String?, clearing: Boolean,
    onBack: () -> Unit, onGroup: (SettingGroup) -> Unit, onEntry: (SettingEntry) -> Unit
) {
    val layout = xuebaLayout()
    val xs = dimensionResource(ThemeR.dimen.spacing_xs)
    val ink = colorResource(ThemeR.color.design_text)
    val surface = colorResource(ThemeR.color.design_surface)
    val accent = colorResource(ThemeR.color.design_accent)
    val secondary = colorResource(ThemeR.color.design_secondary)
    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(layout.pagePadding)) {
        Column(Modifier.fillMaxHeight().weight(.8f), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            SettingsHeader(stringResource(R.string.settings_title), onBack)
            Column(Modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(xs)) {
                SettingGroup.entries.forEach { group ->
                    val selected = selectedGroup == group
                    Row(Modifier.fillMaxWidth().heightIn(min = layout.buttonHeight).clip(CircleShape)
                        .background(if (selected) accent else surface)
                        .selectable(selected, role = Role.Tab) { onGroup(group) },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally)) {
                        Icon(group.icon, null, tint = ink)
                        Text(stringResource(group.label), fontSize = settingType(ThemeR.dimen.typography_button),
                            fontWeight = FontWeight.Bold, color = ink)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                Image(painterResource(Art.drawable.art_character_teacher_guide), null,
                    Modifier.align(Alignment.BottomStart).fillMaxHeight().fillMaxWidth(.76f))
                if (LocalCompanionsEnabled.current) Image(painterResource(Art.drawable.art_character_state_celebrate), null,
                    Modifier.align(Alignment.BottomEnd).fillMaxHeight(.65f).fillMaxWidth(.47f))
            }
        }
        Surface(Modifier.weight(2.3f).fillMaxHeight(), color = lerp(surface, colorResource(ThemeR.color.design_primary), .065f),
            shape = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_card)),
            shadowElevation = dimensionResource(ThemeR.dimen.shadow_card_offset_ydp)) {
            LazyColumn(Modifier.fillMaxSize().testTag("f09_settings_list"), state = scroll,
                contentPadding = PaddingValues(layout.panelGap), verticalArrangement = Arrangement.spacedBy(xs)) {
                items(SettingEntry.entries.toList(), key = { it.name }) { entry ->
                    val enabled = entry != SettingEntry.CACHE || !clearing
                    val color = if (entry == SettingEntry.LOGOUT) colorResource(ThemeR.color.design_error) else ink
                    Row(Modifier.fillMaxWidth().clip(CircleShape).background(surface)
                        .clickable(enabled = enabled, role = Role.Button) { onEntry(entry) }
                        .heightIn(min = dimensionResource(ThemeR.dimen.layout_min_touch_dp))
                        .testTag("f09_settings_${entry.name.lowercase()}").padding(horizontal = layout.cardPadding),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                        Icon(entry.icon, null, Modifier.size(layout.buttonHeight * .66f)
                            .background(lerp(surface, if (entry.ordinal % 2 == 0) secondary else accent, .55f), CircleShape)
                            .padding(xs), tint = color)
                        Text(if (entry == SettingEntry.VERSION) stringResource(R.string.settings_version_value, version)
                            else stringResource(entry.label),
                            Modifier.weight(1f), fontSize = settingType(ThemeR.dimen.typography_body),
                            fontWeight = FontWeight.Bold, color = color)
                        if (entry == SettingEntry.CACHE && cacheSize != null) {
                            Text(cacheSize, Modifier.background(secondary.copy(alpha = .45f), CircleShape)
                                .padding(horizontal = layout.panelGap), color = ink,
                                fontSize = settingType(ThemeR.dimen.typography_label))
                        }
                        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = colorResource(ThemeR.color.design_accent))
                    }
                }
            }
        }
    }
}
