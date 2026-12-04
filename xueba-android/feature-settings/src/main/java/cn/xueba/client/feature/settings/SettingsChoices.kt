package cn.xueba.client.feature.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.Textbook
import cn.xueba.client.core.ui.R as ThemeR
import cn.xueba.client.core.ui.XuebaSecondaryButton
import cn.xueba.client.core.ui.xuebaLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun settingType(id: Int) = with(LocalDensity.current) { dimensionResource(id).toSp() }

@Composable
internal fun ChoicePill(
    label: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true
) {
    val surface = colorResource(ThemeR.color.design_surface)
    val text = colorResource(ThemeR.color.design_text)
    val fill = when {
        !enabled -> lerp(surface, text, .09f)
        selected -> colorResource(ThemeR.color.design_accent)
        else -> lerp(surface, colorResource(ThemeR.color.design_secondary), .32f)
    }
    Box(modifier.heightIn(min = dimensionResource(ThemeR.dimen.layout_min_touch_dp))
        .clip(CircleShape).background(fill)
        .selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
        .padding(horizontal = dimensionResource(ThemeR.dimen.spacing_xs)), contentAlignment = Alignment.Center) {
        Text(label, color = if (enabled) text else text.copy(alpha = .52f),
            fontSize = settingType(ThemeR.dimen.typography_label), fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center, maxLines = 1)
    }
}

private val classic = listOf(Art.drawable.art_trainer_blue_classic, Art.drawable.art_trainer_orange_classic,
    Art.drawable.art_trainer_green_classic, Art.drawable.art_trainer_purple_classic)
private val knight = listOf(Art.drawable.art_trainer_blue_knight, Art.drawable.art_trainer_orange_knight,
    Art.drawable.art_trainer_green_knight, Art.drawable.art_trainer_purple_knight)

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TrainerPicker(
    trainerId: String, skinId: String, nickname: String,
    onTrainer: (String) -> Unit, onSkin: (String) -> Unit, onNickname: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val layout = xuebaLayout()
    val xs = dimensionResource(ThemeR.dimen.spacing_xs)
    val names = stringArrayResource(R.array.settings_trainers)
    val skins = stringArrayResource(R.array.settings_skins)
    val randomNames = stringArrayResource(R.array.settings_name_choices)
    val art = if (skinId == "knight") knight else classic
    val active = trainerIds.indexOf(trainerId).coerceAtLeast(0)
    val accent = colorResource(ThemeR.color.design_accent)
    val surface = colorResource(ThemeR.color.design_surface)
    val rounded = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_button))
    Row(modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
        Box(Modifier.weight(.85f).height(layout.buttonHeight * if (layout.compact) 3.3f else 4.1f),
            contentAlignment = Alignment.BottomCenter) {
            Spacer(Modifier.fillMaxWidth(.84f).height(layout.buttonHeight * .36f)
                .background(colorResource(ThemeR.color.design_secondary), CircleShape))
            Image(painterResource(art[active]), stringResource(R.string.settings_trainer_preview, names[active],
                skins[skinIds.indexOf(skinId).coerceAtLeast(0)]),
                Modifier.fillMaxSize().padding(bottom = xs))
        }
        Surface(Modifier.weight(1.75f), color = surface,
            shape = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_card))) {
            TrainerFields {
                Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(xs)) {
                    trainerIds.forEachIndexed { index, id ->
                        val selected = id == trainerId
                        val tone = if (selected) accent else colorResource(ThemeR.color.design_secondary)
                        Box(Modifier.weight(1f)
                            .height(layout.buttonHeight * if (layout.compact) 1.2f else 1.5f)
                            .clip(rounded).background(lerp(surface, tone, .4f))
                            .border(if (selected) xs else xs / 4, tone, rounded)
                            .testTag("f09_trainer_$id").selectable(selected, role = Role.RadioButton) { onTrainer(id) }) {
                            // Frame the head and shoulders in the picker. The preview shows the full outfit.
                            Image(painterResource(art[index]), names[index], Modifier.fillMaxSize().graphicsLayer {
                                scaleX = 1.9f
                                scaleY = 1.9f
                                transformOrigin = TransformOrigin(.5f, .12f)
                            }, alignment = Alignment.TopCenter)
                        }
                    }
                }
                Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(xs)) {
                    skinIds.forEachIndexed { index, id ->
                        ChoicePill(skins[index], skinId == id, { onSkin(id) }, Modifier.weight(1f).testTag("f09_skin_$id"))
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
                    val invalid = nickname.isNotEmpty() && normalizedNickname(nickname) == null
                    OutlinedTextField(nickname, onNickname, Modifier.weight(1f).testTag("f09_nickname"),
                        singleLine = true, isError = invalid,
                        label = { Text(stringResource(R.string.settings_nickname)) },
                        supportingText = if (invalid) {{ Text(stringResource(R.string.settings_name_limit)) }} else null,
                        shape = rounded)
                    XuebaSecondaryButton(stringResource(R.string.settings_random_name), {
                        onNickname(randomNames.filter { it != nickname }.random())
                    })
                }
            }
        }
    }
}

@Composable
private fun TrainerFields(content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints {
        // On the onboarding page the keyboard can shrink this pane. Settings already supplies a scrolling parent.
        val scrolling = if (constraints.hasBoundedHeight) Modifier.verticalScroll(rememberScrollState()) else Modifier
        Column(scrolling.padding(xuebaLayout().panelGap),
            verticalArrangement = Arrangement.spacedBy(dimensionResource(ThemeR.dimen.spacing_xs)), content = content)
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun BookCards(
    books: List<Textbook>, selectedId: String?, onSelect: (Textbook) -> Unit,
    modifier: Modifier = Modifier, slots: Int = 4, showSelectedBadge: Boolean = false
) {
    val layout = xuebaLayout()
    val gap = dimensionResource(ThemeR.dimen.spacing_sm)
    val inset = dimensionResource(ThemeR.dimen.spacing_xs) / 2
    val columns = slots.coerceAtLeast(1)
    BoxWithConstraints(modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }, contentAlignment = Alignment.Center) {
        val preferredHeight = layout.buttonHeight * if (layout.compact) 2.1f else 2.8f
        val cardHeight = minOf(maxHeight, preferredHeight).coerceAtLeast(layout.buttonHeight)
        val cardWidth = minOf((maxWidth - gap * (columns - 1)) / columns, cardHeight * .86f)
            .coerceAtLeast(dimensionResource(ThemeR.dimen.layout_min_touch_dp))
        LazyRow(Modifier.fillMaxWidth().selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(gap, Alignment.CenterHorizontally)) {
            items(maxOf(books.size, columns)) { index ->
                val book = books.getOrNull(index)
                val selected = book != null && book.bookId == selectedId
                val radius = RoundedCornerShape(dimensionResource(ThemeR.dimen.radii_small))
                val surface = colorResource(ThemeR.color.design_surface)
                val ink = colorResource(ThemeR.color.design_text)
                val active = colorResource(ThemeR.color.design_secondary)
                val available = book?.open == true
                val border = if (selected) active else lerp(surface, ink, .16f)
                Box(Modifier.size(cardWidth, cardHeight).clip(radius).background(surface)
                    .border(if (selected) inset * 1.5f else inset / 2, border, radius)
                    .testTag(book?.let { "f09_book_card_${it.bookId}" } ?: "f09_book_upcoming_$index")
                    .selectable(selected, enabled = available, role = Role.RadioButton) { book?.let(onSelect) }
                    .padding(inset)) {
                    if (book != null && available) BookCover(book.coverPath)
                    else Image(painterResource(Art.drawable.art_cover_upcoming), null, Modifier.fillMaxSize(),
                        contentScale = ContentScale.FillBounds)
                    val badge = when {
                        showSelectedBadge && selected -> R.string.settings_book_selected
                        !showSelectedBadge && book?.current == true -> R.string.settings_book_current
                        else -> null
                    }
                    if (badge != null) {
                        Text(stringResource(badge),
                            Modifier.align(Alignment.TopStart).background(active, CircleShape).padding(horizontal = gap),
                            color = ink, fontWeight = FontWeight.Bold, fontSize = settingType(ThemeR.dimen.typography_caption))
                    }
                    if (book != null) {
                        Column(Modifier.fillMaxWidth().align(Alignment.BottomCenter).background(surface.copy(alpha = .91f)),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(book.name, fontWeight = FontWeight.Bold, color = ink,
                                maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = settingType(ThemeR.dimen.typography_label))
                            Text(if (available) stringResource(R.string.settings_word_count, book.wordCount)
                                else stringResource(R.string.settings_book_soon), color = ink,
                                fontSize = settingType(ThemeR.dimen.typography_caption))
                        }
                    } else {
                        Text(stringResource(R.string.settings_book_soon), Modifier.align(Alignment.Center)
                            .background(surface.copy(alpha = .85f), radius).padding(inset), color = ink,
                            fontWeight = FontWeight.Bold, fontSize = settingType(ThemeR.dimen.typography_label))
                    }
                }
            }
        }
    }
}

@Composable
private fun BookCover(path: String) {
    val assets = LocalContext.current.assets
    val bitmap by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, assets, path) {
        value = withContext(Dispatchers.IO) { PackagedMedia(assets).image(path).asImageBitmap() }
    }
    bitmap?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds) }
}
