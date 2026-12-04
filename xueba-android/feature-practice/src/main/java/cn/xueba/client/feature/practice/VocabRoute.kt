package cn.xueba.client.feature.practice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.network.*
import cn.xueba.client.core.ui.LoadingState
import cn.xueba.client.core.ui.NetworkErrorState
import cn.xueba.client.core.ui.R as Theme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException

internal data class VocabPage(val vocab: Vocabulary, val reward: Reward)

internal class VocabViewModel : ViewModel() {
    var page by mutableStateOf<VocabPage?>(null)
        private set
    var failure by mutableIntStateOf(0)
        private set
    var requestId by mutableStateOf<String?>(null)
        private set

    suspend fun load(api: ProfileApi, unitId: String) {
        failure = 0
        requestId = null
        try {
            page = withContext(Dispatchers.IO) {
                VocabPage(api.vocabulary(unitId), api.config().rewards.vocabulary)
            }
        } catch (e: ApiFailure) {
            if (e.status < 500 || page == null) {
                page = null
                failure = e.messageRes
                requestId = e.requestId
            }
        } catch (_: IOException) {
            if (page == null) failure = Theme.string.ui_offline
        }
    }
}

@Composable
fun VocabRoute(
    api: ProfileApi, journal: PkJournal, profile: Profile, unitId: String, unitNo: Int?,
    onBack: () -> Unit, onHome: () -> Unit, onChangeSprite: () -> Unit, onOpenAlbum: () -> Unit,
    onPlanBlocked: () -> Unit
) = key(journal.accountScope, profile.bookId, unitId) {
    var selected by rememberSaveable { mutableIntStateOf(0) }
    var firstVisit by rememberSaveable { mutableStateOf(false) }
    var attempt by rememberSaveable { mutableIntStateOf(0) }
    val model = viewModel<VocabViewModel>(key = "vocab-${journal.accountScope}-${profile.bookId}-$unitId")
    if (selected != 0) {
        key(selected, attempt) {
            PracticeRoute(journal, profile, PracticeStart("vocab", unitId, selected),
                onExit = { selected = 0 }, onHome = onHome, onChangeSprite = onChangeSprite, onOpenAlbum = onOpenAlbum,
                onAgain = { if (it.valid) selected = 0 else attempt++ },
                onPlanBlocked = onPlanBlocked, firstVocabVisit = firstVisit, vocabulary = model.page?.vocab)
        }
    } else {
        BackHandler(onBack = onBack)
        var reload by remember { mutableIntStateOf(0) }
        var loaded by remember(reload) { mutableStateOf(false) }
        LaunchedEffect(api, unitId, reload) {
            model.load(api, unitId)
            loaded = true
        }
        val page = model.page
        if (loaded && page != null) VocabLevels(page, unitNo, profile, onBack) {
            selected = it
            firstVisit = !page.vocab.unitCompleted && page.vocab.completedLevels == 0
        } else Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Image(painterResource(Art.drawable.art_bg_study), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (loaded && model.failure != 0) Column(horizontalAlignment = Alignment.CenterHorizontally) {
                NetworkErrorState({ reload++ }, requestId = model.requestId, message = stringResource(model.failure))
                PkButton(R.string.pk_home, "f05_vocab_back", onClick = onBack)
            } else LoadingState()
        }
    }
}
