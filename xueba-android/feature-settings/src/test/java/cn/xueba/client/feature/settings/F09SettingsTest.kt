package cn.xueba.client.feature.settings

import cn.xueba.client.core.network.*
import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class F09SettingsTest {
    @get:Rule val temporary = TemporaryFolder()

    private val base = ProfileApi.fake(FakeScenario.RETURNING)
    private val first = Textbook("first", "第一册", 4, "上学期", "example/cover.png", 20, true, true)
    private val next = first.copy(bookId = "next", name = "第二册", semester = "下学期", current = false)
    private val older = first.copy(bookId = "older", grade = 5, current = false)
    private val closed = next.copy(bookId = "closed", open = false)

    private inner class BooksApi : ProfileApi by base {
        val changes = mutableListOf<ProfileUpdate>()
        override suspend fun textbooks() = Textbooks(listOf(first, next, closed, older))
        override suspend fun updateProfile(input: ProfileUpdate): ProfileResult {
            changes += input
            return base.profile().let { it.copy(profile = it.profile.copy(bookId = input.bookId)) }
        }
    }

    @Test fun F09_bookFilterAndUnchangedSelectionNeverWriteAProfile() = runBlocking {
        val api = BooksApi()
        val model = BookSwitchModel(api)
        model.load()
        assertEquals(listOf("first"), model.visibleBooks.map { it.bookId })
        assertEquals("first", model.selectedId)
        assertFalse(model.canConfirm)
        model.requestVerification()
        assertNull(model.gateId)
        assertNull(model.verified())
        model.selectGrade(5)
        assertEquals(listOf("older"), model.visibleBooks.map { it.bookId })
        model.select("first")
        assertFalse(model.canConfirm)
        model.selectSemester("下学期")
        assertTrue(model.visibleBooks.isEmpty())
        model.selectGrade(4)
        assertEquals(listOf("next", "closed"), model.visibleBooks.map { it.bookId })
        model.select("closed")
        assertFalse(model.canConfirm)
        assertTrue(api.changes.isEmpty())
    }

    @Test fun F09_onlyTheSelectedVerifiedBookIsWrittenOnce() = runBlocking {
        val api = BooksApi()
        val model = BookSwitchModel(api)
        model.load()
        model.selectSemester("下学期")
        model.select("next")
        assertTrue(model.canConfirm)
        assertNull(model.verified())
        model.requestVerification()
        assertEquals("next", model.gateId)
        model.cancelVerification()
        assertNull(model.verified())
        model.requestVerification()
        model.selectGrade(5)
        assertNull(model.verified())
        assertTrue(api.changes.isEmpty())
        model.selectGrade(4)
        model.select("next")
        model.requestVerification()
        assertEquals("next", model.verified()?.bookId)
        assertNull(model.verified())
        assertFalse(model.canConfirm)
        assertEquals(listOf(ProfileUpdate(bookId = "next")), api.changes)
    }

    @Test fun F09_editingOnlyNicknamePreservesOtherProfileFieldsAndUsesUnicodeLength() = runBlocking {
        val changes = mutableListOf<ProfileUpdate>()
        val api = object : ProfileApi by base {
            override suspend fun updateProfile(input: ProfileUpdate): ProfileResult {
                changes += input
                return base.updateProfile(input)
            }
        }
        val model = TrainerModel(api)
        model.load()
        assertFalse(model.canSave)
        model.nickname = "   "
        assertNull(model.save())
        val twelve = "🌿".repeat(12)
        model.nickname = twelve + "🌱"
        assertFalse(model.canSave)
        model.nickname = "  $twelve  "
        assertTrue(model.canSave)
        val before = base.profile().profile
        assertEquals(before.copy(nickname = twelve), model.save())
        assertEquals(listOf(ProfileUpdate(nickname = twelve)), changes)
        val reopened = TrainerModel(api)
        reopened.load()
        assertEquals(twelve, reopened.nickname)
        assertEquals(before.trainerId, reopened.trainerId)
        assertEquals(before.skinId, reopened.skinId)
        assertFalse(reopened.canSave)
        reopened.trainerId = "green"
        reopened.skinId = "knight"
        assertEquals(before.copy(nickname = twelve, trainerId = "green", skinId = "knight"), reopened.save())
        assertEquals(ProfileUpdate(trainerId = "green", skinId = "knight"), changes.last())
    }

    @Test fun F09_feedbackSendsOnlyTextPreservesWhitespaceAndCounts500UnicodeCodePoints() = runBlocking {
        val requests = mutableListOf<FeedbackInput>()
        val release = CompletableDeferred<Unit>()
        val model = FeedbackModel(object : ProfileApi by base {
            override suspend fun feedback(input: FeedbackInput) {
                requests += input
                release.await()
            }
        })
        model.edit(" \n ")
        assertFalse(model.send())
        val limit = " 🌱" + "🌿".repeat(497) + "\n"
        model.edit(limit + "多")
        assertEquals(limit, model.text)
        val submitted = async(start = CoroutineStart.UNDISPATCHED) { model.send() }
        assertEquals(listOf(FeedbackInput(limit)), requests)
        assertFalse(model.send())
        release.complete(Unit)
        assertTrue(submitted.await())
        assertTrue(model.sent)
        assertFalse(model.send())
        assertEquals(1, requests.size)
    }

    @Test fun F09_feedbackCanRetryTheOriginalTextAfterAFailure() = runBlocking {
        var attempts = 0
        val model = FeedbackModel(object : ProfileApi by base {
            override suspend fun feedback(input: FeedbackInput) {
                if (++attempts == 1) throw IOException("offline")
            }
        })
        model.edit("希望增加朗读示例")
        assertFalse(model.send())
        assertFalse(model.sent)
        assertTrue(model.canSend)
        assertEquals("希望增加朗读示例", model.text)
        assertTrue(model.send())
        assertTrue(model.sent)
        assertEquals(2, attempts)
    }

    @Test fun F09_clearingCacheKeepsAccountConfigAndProgressEvenThroughSymlinks() {
        val data = temporary.newFolder("data")
        val cache = File(data, "cache").apply { mkdir() }
        val durable = listOf("databases/study", "files/config.json", "shared_prefs/login.xml").map {
            File(data, it).apply { checkNotNull(parentFile).mkdirs(); writeText("saved") }
        }
        File(cache, "art/temporary").apply { checkNotNull(parentFile).mkdirs(); writeBytes(ByteArray(29)) }
        Files.createSymbolicLink(File(cache, "link-to-files").toPath(), File(data, "files").toPath())
        val storage = SettingsCache(cache)
        assertEquals(29L, storage.bytes())
        storage.clear()
        assertEquals(0L, storage.bytes())
        assertTrue(cache.isDirectory)
        assertTrue(checkNotNull(cache.listFiles()).isEmpty())
        assertEquals(listOf("saved", "saved", "saved"), durable.map { it.readText() })
    }

    @Test fun F10_switchBookEmitsOnlyAfterVerificationAndReceipt() = runBlocking {
        val previous = Analytics.reporter
        val events = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(events::add)
        try {
            val model = BookSwitchModel(BooksApi())
            model.load()
            model.selectSemester("下学期")
            model.select("next")
            assertNull(model.verified())
            assertTrue(events.isEmpty())
            model.requestVerification()
            assertEquals("next", model.verified()?.bookId)
            assertEquals(listOf("book_switched"), events)
        } finally { Analytics.reporter = previous }
    }
}
