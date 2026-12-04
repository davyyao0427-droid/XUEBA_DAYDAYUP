package cn.xueba.client.feature.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as ThemeR
import kotlinx.coroutines.launch

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun BookSwitchDialog(api: ProfileApi, accountKey: String, onDismiss: () -> Unit, onSwitched: (Profile) -> Unit) {
    val model = viewModel<BookSwitchModel>(key = "settings-books-$accountKey-${System.identityHashCode(api)}") {
        BookSwitchModel(api)
    }
    val scope = rememberCoroutineScope()
    val switched by rememberUpdatedState(onSwitched)
    LaunchedEffect(model) { model.load() }
    val close = { if (!model.saving) onDismiss() }
    val layout = xuebaLayout()
    val gap = dimensionResource(if (layout.compact) ThemeR.dimen.spacing_xs else ThemeR.dimen.spacing_sm)
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // Size the card in the floating window's actual content area, clear of system bars.
        BoxWithConstraints(Modifier.safeDrawingPadding(), contentAlignment = Alignment.Center) {
            val width = minOf(maxWidth - layout.pagePadding * 2, layout.buttonHeight * 13)
            Surface(Modifier.width(width).heightIn(max = maxHeight - gap * 2)
                .semantics { testTagsAsResourceId = true }.testTag("f09_book_switch"),
                shape = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_dialog)),
                shadowElevation = dimensionResource(ThemeR.dimen.shadow_dialog_offset_ydp),
                color = colorResource(ThemeR.color.design_surface)) {
                Column(Modifier.padding(horizontal = layout.cardPadding, vertical = gap),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(gap)) {
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Text(stringResource(R.string.settings_book_title), Modifier
                            .background(colorResource(ThemeR.color.design_secondary).copy(alpha = .38f), CircleShape)
                            .padding(horizontal = layout.cardPadding), fontWeight = FontWeight.Bold,
                            fontSize = layout.titleSize, color = colorResource(ThemeR.color.design_text))
                        IconButton(onClick = close, enabled = !model.saving, modifier = Modifier.align(Alignment.CenterEnd)) {
                            Icon(Icons.Rounded.Close, stringResource(R.string.settings_close), Modifier
                                .background(colorResource(ThemeR.color.design_accent), CircleShape).padding(gap))
                        }
                    }
                    when {
                        !model.loaded -> SettingsLoading(model.failure) { scope.launch { model.load() } }
                        else -> {
                            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
                                verticalArrangement = Arrangement.spacedBy(gap)) {
                                Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                                    stringArrayResource(R.array.settings_stages).forEachIndexed { index, label ->
                                        ChoicePill(label, index == 0, {}, Modifier.weight(1f), enabled = index == 0)
                                    }
                                }
                                Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                                    stringArrayResource(R.array.settings_grades).forEachIndexed { index, label ->
                                        ChoicePill(label, model.grade == index + 1, { model.selectGrade(index + 1) },
                                            Modifier.weight(1f).testTag("f09_book_grade_${index + 1}"), enabled = !model.saving)
                                    }
                                }
                                Row(Modifier.fillMaxWidth(.5f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                                    stringArrayResource(R.array.settings_semesters).forEachIndexed { index, label ->
                                        val semester = schoolSemesters[index]
                                        ChoicePill(label, model.semester == semester, { model.selectSemester(semester) },
                                            Modifier.weight(1f).testTag("f09_book_semester_${index + 1}"), enabled = !model.saving)
                                    }
                                }
                                BookCards(model.visibleBooks, model.selectedId, { model.select(it.bookId) },
                                    modifier = if (layout.compact) Modifier.height(layout.buttonHeight * 1.8f) else Modifier)
                                model.failure?.let { SettingsErrorLabel(it) }
                            }
                            XuebaPrimaryButton(stringResource(R.string.settings_book_confirm), model::requestVerification,
                                Modifier.widthIn(min = layout.buttonHeight * 3).testTag("f09_book_confirm"), enabled = model.canConfirm)
                        }
                    }
                }
            }
        }
    }
    if (model.gateId != null) ParentVerificationDialog(onDismiss = model::cancelVerification, onVerified = {
        scope.launch { model.verified()?.let(switched) }
    })
}
