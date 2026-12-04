package cn.xueba.client.feature.settings

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.Profile
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.network.ProfileUpdate
import cn.xueba.client.core.network.Textbook
import kotlinx.coroutines.CancellationException

internal val schoolSemesters = listOf("上学期", "下学期") // GET /api/textbooks values

internal class BookSwitchModel(private val api: ProfileApi) : ViewModel() {
    private var catalog by mutableStateOf<List<Textbook>>(emptyList())
    var grade by mutableIntStateOf(4)
        private set
    var semester by mutableStateOf(schoolSemesters.first())
        private set
    var selectedId by mutableStateOf<String?>(null)
        private set
    var gateId by mutableStateOf<String?>(null)
        private set
    var loaded by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Exception?>(null)
        private set

    val visibleBooks get() = catalog.filter { it.grade == grade && it.semester == semester }
    private val candidate get() = visibleBooks.find { it.bookId == selectedId && it.open && !it.current }
    val canConfirm get() = loaded && !saving && gateId == null && candidate != null

    suspend fun load() {
        loaded = false
        failure = null
        gateId = null
        selectedId = null
        try {
            catalog = api.textbooks().textbooks
            val current = catalog.firstOrNull { it.current }
            val initial = current ?: catalog.firstOrNull { it.open } ?: catalog.firstOrNull()
            grade = initial?.grade ?: 4
            semester = initial?.semester ?: schoolSemesters.first()
            selectedId = current?.bookId
            loaded = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            failure = e
        }
    }

    fun selectGrade(value: Int) {
        if (saving || value !in 1..6 || value == grade) return
        grade = value
        changedFilter()
    }

    fun selectSemester(value: String) {
        if (saving || value !in schoolSemesters || value == semester) return
        semester = value
        changedFilter()
    }

    private fun changedFilter() {
        gateId = null
        selectedId = visibleBooks.firstOrNull { it.current }?.bookId
        failure = null
    }

    fun select(value: String) {
        if (saving || visibleBooks.none { it.bookId == value && it.open }) return
        selectedId = value
        gateId = null
        failure = null
    }

    fun requestVerification() {
        if (canConfirm) gateId = candidate?.bookId
    }

    fun cancelVerification() { gateId = null }

    suspend fun verified(): Profile? {
        val verifiedId = gateId ?: return null
        gateId = null
        if (saving || candidate?.bookId != verifiedId) return null
        saving = true
        failure = null
        return try {
            // The service owns per-book progress and today's completion. Only change bookId.
            val profile = api.updateProfile(ProfileUpdate(bookId = verifiedId)).profile
            check(profile.bookId == verifiedId)
            Analytics.bookSwitched()
            catalog = catalog.map { it.copy(current = it.bookId == verifiedId) }
            profile
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            failure = e
            null
        } finally {
            saving = false
        }
    }
}
