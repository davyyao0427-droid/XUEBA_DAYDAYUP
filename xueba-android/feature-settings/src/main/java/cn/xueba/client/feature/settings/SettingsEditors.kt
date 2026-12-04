package cn.xueba.client.feature.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.ui.LocalCompanionsEnabled
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as ThemeR
import kotlinx.coroutines.launch

@Composable
internal fun TrainerPage(model: TrainerModel, onBack: () -> Unit, onSaved: (Profile) -> Unit) {
    val layout = xuebaLayout()
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().testTag("f09_trainer"),
        verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        SettingsHeader(stringResource(R.string.settings_trainer), onBack)
        if (model.profile == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                SettingsLoading(model.failure) { scope.launch { model.load() } }
            }
        } else {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                TrainerPicker(model.trainerId, model.skinId, model.nickname, { if (!model.saving) model.trainerId = it },
                    { if (!model.saving) model.skinId = it }, { if (!model.saving) model.nickname = it }, Modifier.fillMaxWidth(.9f))
                model.failure?.let { SettingsErrorLabel(it) }
            }
            XuebaPrimaryButton(stringResource(R.string.settings_save), { scope.launch { model.save()?.let(onSaved) } },
                Modifier.align(Alignment.CenterHorizontally).widthIn(min = layout.buttonHeight * 3).testTag("f09_trainer_save"),
                enabled = model.canSave)
        }
    }
}

@Composable
internal fun FeedbackPage(model: FeedbackModel, onBack: () -> Unit) {
    val layout = xuebaLayout()
    val ink = colorResource(ThemeR.color.design_text)
    val surface = colorResource(ThemeR.color.design_surface)
    val rounded = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_card))
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    Box(Modifier.fillMaxSize().testTag("f09_feedback")) {
        Image(painterResource(Art.drawable.art_character_teacher_guide), null, Modifier
            .align(Alignment.BottomStart).fillMaxHeight(.44f).fillMaxWidth(.14f))
        if (LocalCompanionsEnabled.current) Image(painterResource(Art.drawable.art_character_state_celebrate), null, Modifier
            .align(Alignment.BottomEnd).fillMaxHeight(.32f).fillMaxWidth(.14f))
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            SettingsHeader(stringResource(R.string.settings_feedback), onBack)
            Column(Modifier.align(Alignment.CenterHorizontally).fillMaxWidth(.72f).weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                Surface(Modifier.fillMaxWidth().weight(1f), shape = rounded, color = surface,
                    shadowElevation = dimensionResource(ThemeR.dimen.shadow_card_offset_ydp)) {
                    if (model.sent) {
                        Column(Modifier.fillMaxSize().testTag("f09_feedback_success"),
                            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            Icon(Icons.Rounded.CheckCircle, null, Modifier.size(layout.buttonHeight * 1.65f),
                                tint = colorResource(ThemeR.color.design_success))
                            Text(stringResource(R.string.settings_feedback_thanks), color = ink, fontWeight = FontWeight.Bold,
                                fontSize = layout.titleSize)
                        }
                    } else {
                        val hint = stringResource(R.string.settings_feedback_hint)
                        Column(Modifier.padding(layout.cardPadding)) {
                            val style = TextStyle(fontSize = settingType(ThemeR.dimen.typography_body), color = ink)
                            BasicTextField(value = model.text, onValueChange = model::edit, enabled = !model.sending,
                                modifier = Modifier.fillMaxWidth().weight(1f).semantics { contentDescription = hint }
                                    .testTag("f09_feedback_text"), textStyle = style, cursorBrush = SolidColor(ink),
                                decorationBox = { field ->
                                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopStart) {
                                        if (model.text.isEmpty()) Text(hint, style = style.copy(color = ink.copy(alpha = .56f)))
                                        field()
                                    }
                                })
                            Text(stringResource(R.string.settings_feedback_count, model.text.codePointsCount(), FEEDBACK_LIMIT),
                                Modifier.align(Alignment.End), color = ink.copy(alpha = .70f),
                                fontSize = settingType(ThemeR.dimen.typography_label))
                        }
                    }
                }
                if (model.sent) {
                    OutlinedButton(onClick = onBack, Modifier.widthIn(min = layout.buttonHeight * 3).heightIn(min = layout.buttonHeight),
                        colors = ButtonDefaults.outlinedButtonColors(containerColor = surface, contentColor = ink)) {
                        Text(stringResource(R.string.settings_back), fontWeight = FontWeight.Bold,
                            fontSize = settingType(ThemeR.dimen.typography_button))
                    }
                } else {
                    model.failure?.let { SettingsErrorLabel(it) }
                    XuebaPrimaryButton(stringResource(R.string.settings_feedback_submit), {
                        focus.clearFocus()
                        scope.launch { model.send() }
                    }, Modifier.widthIn(min = layout.buttonHeight * 3).testTag("f09_feedback_submit"), enabled = model.canSend)
                }
            }
        }
    }
}
