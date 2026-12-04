package cn.xueba.client.feature.sprites

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.*
import androidx.compose.ui.semantics.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.*
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.*
import cn.xueba.client.core.ui.R as Theme
import kotlinx.coroutines.launch

private enum class Tab(val label: Int) { MINE(R.string.album_mine), DEX(R.string.album_dex), EXCHANGE(R.string.album_exchange) }

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun SpriteAlbumRoute(api: ProfileApi, accountKey: String, onBack: () -> Unit, onFun: () -> Unit, initialSpriteId: String? = null) {
    val album = viewModel<AlbumModel>(key = "album-$accountKey-${System.identityHashCode(api)}") { AlbumModel(api) }
    val detail = viewModel<SpriteDetailModel>(key = "album-detail-$accountKey") { SpriteDetailModel() }
    val dex = viewModel<DexModel>(key = "dex-$accountKey") { DexModel() }
    val exchange = viewModel<ExchangeModel>(key = "exchange-$accountKey") { ExchangeModel(createSavedStateHandle()) }
    var tab by rememberSaveable(accountKey) { mutableStateOf(if (exchange.pending != null) Tab.EXCHANGE else Tab.MINE) }
    var detailId by rememberSaveable(initialSpriteId) { mutableStateOf(initialSpriteId) }
    val back = { if (detailId != null) detailId = null else onBack() }
    BackHandler(onBack = back)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    LaunchedEffect(album, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { album.refresh() } }
    val data = album.data
    val sprite = data?.sprites?.firstOrNull { it.spriteId == detailId }
    LaunchedEffect(data, detailId) { if (data != null && sprite == null) detailId = null }
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
        Image(painterResource(Art.drawable.art_bg_album), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        XuebaSafeArea {
            val layout = xuebaLayout()
            if (album.loadError != null || data == null) {
                val failure = album.loadError
                if (failure == null) LoadingState(Modifier.align(Alignment.Center)) else
                    NetworkErrorState({ scope.launch { album.refresh() } }, Modifier.align(Alignment.Center),
                        (failure as? ApiFailure)?.requestId, errorMessage(failure))
                BackButton(back, Modifier.align(Alignment.TopStart))
            } else if (sprite != null) {
                SpriteDetail(sprite, data.profile, detail, { scope.launch { detail.activate(sprite, album) } }, back)
            } else {
                LaunchedEffect(tab) { Analytics.albumViewed(tab.name) }
                Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.Bottom) {
                    BoxWithConstraints(Modifier.fillMaxWidth(.12f).fillMaxHeight(.78f).clipToBounds()) {
                        // Forest frames include transparent padding around the narrow trainer.
                        val trainerSize = minOf(maxWidth * 2.6f, maxHeight * .93f)
                        TrainerPlayer(data.profile.trainerId ?: "blue", data.profile.skinId ?: "classic", SpriteMotion.Idle,
                            "", Modifier.align(Alignment.Center).wrapContentSize(unbounded = true).requiredSize(trainerSize))
                        data.sprites.firstOrNull { it.active }?.let {
                            Portrait(it.cardNo, Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(.24f))
                        }
                    }
                    Column(Modifier.weight(1f).fillMaxHeight()) {
                        Box(Modifier.fillMaxWidth().height(layout.buttonHeight), contentAlignment = Alignment.Center) {
                            AlbumText(stringResource(R.string.album_title),
                                Modifier.background(colorResource(Theme.color.design_surface), CircleShape)
                                    .padding(horizontal = dimensionResource(Theme.dimen.spacing_xl)),
                                size = if (layout.compact) Theme.dimen.typography_title else Theme.dimen.typography_display, bold = true)
                        }
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(smallGap())) {
                            Row(Modifier.weight(if (tab == Tab.MINE) 1.9f else 1.4f),
                                horizontalArrangement = Arrangement.spacedBy(smallGap())) {
                                Tab.entries.forEach { item ->
                                    AlbumButton(stringResource(item.label), { tab = item }, Modifier.weight(1f)
                                        .testTag("album_tab_${item.name.lowercase()}")
                                        .semantics { selected = tab == item }, selected = tab == item, role = Role.Tab)
                                }
                            }
                            if (tab == Tab.MINE) MineMenus(album, data, Modifier.weight(1f))
                            else Spacer(Modifier.weight(1f))
                            Balances(data.balls, Modifier.weight(1f))
                        }
                        when (tab) {
                            Tab.MINE -> MinePage(album, data, { detail.clearError(); detailId = it })
                            Tab.DEX -> DexPage(data.dex, dex)
                            Tab.EXCHANGE -> ExchangePage(data, exchange, onFun, { scope.launch { exchange.submit(api, album) } })
                        }
                    }
                }
                BackButton(back, Modifier.align(Alignment.TopStart))
            }
        }
    }
}

@Composable internal fun errorMessage(failure: Exception) =
    stringResource((failure as? ApiFailure)?.messageRes ?: Theme.string.ui_offline)

@Composable internal fun BackButton(back: () -> Unit, modifier: Modifier = Modifier) {
    val label = stringResource(R.string.album_back)
    AlbumButton(stringResource(R.string.album_back_glyph), back, modifier.width(xuebaLayout().buttonHeight * 1.25f)
        .testTag("album_back").semantics { contentDescription = label }, selected = true)
}

@Composable private fun Balances(balls: Balls, modifier: Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(smallGap(), Alignment.End)) {
        for ((image, label, count) in listOf(
            Triple(Art.drawable.art_icon_ball_advanced, R.string.album_ball_advanced, balls.advanced),
            Triple(Art.drawable.art_icon_ball_master, R.string.album_ball_master, balls.master))) {
            Row(Modifier.background(colorResource(Theme.color.design_surface), CircleShape).padding(horizontal = smallGap()),
                verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(image), stringResource(label), Modifier.size(dimensionResource(Theme.dimen.spacing_xl)))
                AlbumText(stringResource(R.string.album_balance, count), bold = true)
            }
        }
    }
}

@Composable private fun MineMenus(model: AlbumModel, data: AlbumData, modifier: Modifier) {
    var sortMenu by remember { mutableStateOf(false) }
    var filters by remember { mutableStateOf(false) }
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(smallGap())) {
        Box(Modifier.weight(1f)) {
            AlbumButton(stringResource(R.string.album_sort), { sortMenu = true }, Modifier.fillMaxWidth().testTag("album_sort"))
            DropdownMenu(sortMenu, { sortMenu = false }) {
                AlbumSort.entries.forEach { item ->
                    DropdownMenuItem(text = { AlbumText(stringResource(item.label), bold = model.sort == item) },
                        onClick = { model.sort = item; sortMenu = false })
                }
            }
        }
        AlbumButton(stringResource(R.string.album_filter), { filters = true }, Modifier.weight(1f).testTag("album_filter"),
            selected = model.rarity != null || model.attribute != null)
    }
    if (filters) XuebaDialog(stringResource(R.string.album_filter), { filters = false }) {
        FilterChoices(R.string.album_rarity, listOf("R", "SR", "SSR"), model.rarity) { model.rarity = it }
        FilterChoices(R.string.album_attribute, data.dex.cards.map { it.attribute }.distinct(), model.attribute) { model.attribute = it }
        XuebaPrimaryButton(stringResource(R.string.album_done), { filters = false })
    }
}

@Composable private fun FilterChoices(title: Int, options: List<String>, selected: String?, select: (String?) -> Unit) {
    AlbumText(stringResource(title), bold = true)
    (listOf<String?>(null) + options).chunked(4).forEach { row ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(smallGap())) {
            row.forEach { item -> AlbumButton(item ?: stringResource(R.string.album_all), { select(item) },
                Modifier.weight(1f), selected == item) }
        }
    }
}

@Composable private fun MinePage(model: AlbumModel, data: AlbumData, open: (String) -> Unit) {
    val filtered = model.filtered
    val layout = xuebaLayout()
    BoxWithConstraints(Modifier.fillMaxSize().clip(albumShape()).background(colorResource(Theme.color.design_surface).copy(alpha = .95f))
        .padding(layout.panelGap)) {
        val rows = if (maxWidth / maxHeight >= 1.75f) 2 else 3
        val columns = albumColumns(maxWidth, layout.panelGap, 12 / rows)
        val width = (maxWidth - layout.panelGap * (columns - 1)) / columns
        val height = ((maxHeight - layout.panelGap * (rows - 1)) / rows).coerceAtMost(width * 1.22f)
            .coerceAtLeast(dimensionResource(Theme.dimen.layout_min_touch_dp))
        if (filtered.isEmpty()) Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
            EmptyState(message = stringResource(if (data.sprites.isEmpty()) R.string.album_no_sprites else R.string.album_no_matches))
            if (data.sprites.isNotEmpty()) XuebaSecondaryButton(stringResource(R.string.album_reset),
                { model.rarity = null; model.attribute = null })
        }
        else LazyVerticalGrid(GridCells.Fixed(columns), verticalArrangement = Arrangement.spacedBy(layout.panelGap),
            horizontalArrangement = Arrangement.spacedBy(layout.panelGap)) {
            items(filtered, key = { it.spriteId }) { sprite ->
                val label = listOf(sprite.name, sprite.rarity, stringResource(R.string.album_level, sprite.level)) +
                    if (sprite.active) listOf(stringResource(R.string.album_active)) else emptyList()
                Tile(sprite.cardNo, sprite.rarity, Modifier.fillMaxWidth().height(height)
                    .testTag("album_sprite_${sprite.spriteId}").clickable(role = Role.Button) { open(sprite.spriteId) }
                    .semantics { contentDescription = label.joinToString("，") },
                    level = sprite.level, corner = if (sprite.active) stringResource(R.string.album_active) else null)
            }
        }
    }
}
