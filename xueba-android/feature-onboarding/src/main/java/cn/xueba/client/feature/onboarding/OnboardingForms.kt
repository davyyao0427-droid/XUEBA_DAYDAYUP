package cn.xueba.client.feature.onboarding

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.Role
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.Textbook
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.feature.settings.BookCards

@Composable
private fun Sheet(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    val layout = xuebaLayout()
    Surface(modifier.fillMaxSize(), shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_dialog)),
        color = colorResource(Theme.color.design_surface), shadowElevation = dimensionResource(Theme.dimen.shadow_dialog_offset_ydp),
        border = BorderStroke(dimensionResource(Theme.dimen.shadow_card_offset_ydp),
            colorResource(Theme.color.design_secondary).copy(alpha = .64f))) {
        Column(Modifier.fillMaxSize().padding(layout.cardPadding),
            verticalArrangement = Arrangement.SpaceEvenly, horizontalAlignment = Alignment.CenterHorizontally, content = content)
    }
}

@Composable
private fun Option(label: String, selected: Boolean, action: () -> Unit, modifier: Modifier = Modifier, art: Int? = null) {
    val layout = xuebaLayout()
    val surface = colorResource(Theme.color.design_surface)
    val accent = colorResource(Theme.color.design_accent)
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button))
    Row(modifier.heightIn(min = layout.buttonHeight).clip(shape)
        .background(if (selected) lerp(surface, accent, .42f) else surface)
        .border(dimensionResource(Theme.dimen.shadow_card_offset_ydp),
            if (selected) accent else colorResource(Theme.color.design_secondary).copy(alpha = .58f), shape)
        .selectable(selected, role = Role.RadioButton, onClick = action),
        horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically) {
        art?.let { Image(painterResource(it), null, Modifier.size(layout.buttonHeight * .82f)) }
        OnboardLabel(label, bold = true)
        if (selected) Spacer(Modifier.size(dimensionResource(Theme.dimen.spacing_sm)).background(accent, CircleShape))
    }
}

@Composable
internal fun IdentitySheet(profile: Profile, busy: Boolean, onConfirm: (String, Int) -> Unit) {
    val layout = xuebaLayout()
    var role by rememberSaveable { mutableStateOf(profile.role) }
    var grade by rememberSaveable { mutableStateOf(profile.grade) }
    var showHint by rememberSaveable { mutableStateOf(false) }
    val grades = stringArrayResource(R.array.onboard_grades)
    Sheet(Modifier.testTag("f09_onboarding_identity")) {
        OnboardHeading(stringResource(R.string.onboard_identity))
        Row(Modifier.fillMaxWidth(.94f).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Option(stringResource(R.string.onboard_student), role == "student", { role = "student" },
                Modifier.weight(1f).testTag("f09_role_student"), Art.drawable.art_avatar_opponent_0)
            Option(stringResource(R.string.onboard_parent), role == "parent", { role = "parent" },
                Modifier.weight(1f).testTag("f09_role_parent"), Art.drawable.art_character_teacher_guide)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically) {
            if (showHint) OnboardLabel(stringResource(R.string.onboard_grade_required),
                Modifier.testTag("f09_grade_required").background(lerp(colorResource(Theme.color.design_accent),
                    colorResource(Theme.color.design_error), .17f), CircleShape).padding(horizontal = layout.panelGap), small = true)
            OnboardLabel(stringResource(R.string.onboard_grade), bold = true)
        }
        for (start in listOf(0, 3)) {
            Row(Modifier.fillMaxWidth(.94f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                for (index in start until start + 3) {
                    val number = index + 1
                    Option(grades[index], grade == number, { grade = number; showHint = false },
                        Modifier.weight(1f).testTag("f09_grade_$number"))
                }
            }
        }
        XuebaPrimaryButton(stringResource(R.string.onboard_confirm), {
            val value = grade
            if (value == null) showHint = true else onConfirm(role, value)
        }, Modifier.align(Alignment.End).widthIn(min = layout.buttonHeight * 2.5f).testTag("f09_identity_confirm"), enabled = !busy)
    }
}

@Composable
internal fun BookSheet(books: List<Textbook>, profile: Profile, busy: Boolean, back: () -> Unit, confirm: (String) -> Unit) {
    val layout = xuebaLayout()
    val first = stringResource(R.string.onboard_semester_first)
    val second = stringResource(R.string.onboard_semester_second)
    val initial = books.firstOrNull { it.open && (it.bookId == profile.bookId || it.current) }
        ?: books.firstOrNull { it.open && it.grade == profile.grade } ?: books.firstOrNull { it.open }
    var semester by rememberSaveable { mutableStateOf(initial?.semester ?: first) }
    var selectedId by rememberSaveable { mutableStateOf(initial?.bookId) }
    val selected = preferredBook(books, semester, selectedId)
    Sheet(Modifier.testTag("f09_onboarding_book")) {
        OnboardHeading(stringResource(R.string.onboard_book))
        Row(Modifier.fillMaxWidth(.72f).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            Option(first, semester == first, { semester = first }, Modifier.weight(1f).testTag("f09_semester_1"))
            Option(second, semester == second, { semester = second }, Modifier.weight(1f).testTag("f09_semester_2"))
        }
        BookCards(books.filter { it.semester == semester }, selected?.bookId, { selectedId = it.bookId },
            Modifier.fillMaxWidth().weight(1f), slots = 4, showSelectedBadge = true)
        OnboardLabel(stringResource(R.string.onboard_open_count, books.count { it.open }), small = true)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            XuebaSecondaryButton(stringResource(R.string.onboard_back), back, Modifier.testTag("f09_book_back"), enabled = !busy)
            XuebaPrimaryButton(stringResource(R.string.onboard_confirm), { selected?.let { confirm(it.bookId) } },
                Modifier.widthIn(min = layout.buttonHeight * 2.5f).testTag("f09_book_confirm"), enabled = selected != null && !busy)
        }
    }
}
