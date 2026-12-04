package cn.xueba.client.feature.practice

import android.content.Context
import cn.xueba.client.core.network.*
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** One instance per signed-in identity and data source. A receipt remains queued until acknowledged. */
class PkJournal internal constructor(
    private val api: ProfileApi, private val store: PkStore, internal val accountScope: String = ""
) : java.io.Closeable {
    @Synchronized override fun close() = store.close()
    constructor(context: Context, api: ProfileApi, accountScope: String) :
        this(api, SqlitePkStore(context, accountScope), accountScope)

    private val network = Mutex()
    internal val wake = Channel<Unit>(Channel.CONFLATED)
    internal val revision = MutableStateFlow(0L)

    @Synchronized internal fun entry(id: String): PkEntry? = store.all().firstOrNull { it.id == id }
    @Synchronized fun hasDailySession(plan: TodayPlan): Boolean = !plan.completedToday && store.all().any {
        val s = it.session
        !it.finished && it.failure == null && s.type == "dailyPk" && s.bookId == plan.textbook.bookId &&
            s.unitId == plan.unit?.unitId && s.dayNo == plan.dayNo
    }

    @Synchronized fun hasUnfinishedVocabulary(plan: TodayPlan): Boolean = store.all().any {
        it.result == null && it.failure == null && it.session.type == "vocab" &&
            it.session.bookId == plan.textbook.bookId && it.session.unitId == plan.unit?.unitId
    }

    private fun PkEntry.matches(request: PracticeStart, bookId: String?): Boolean =
        session.type == request.type && (bookId == null || bookId == session.bookId) &&
            (request.type != "vocab" || (session.unitId == request.unitId && session.levelNo == request.levelNo))

    @Synchronized private fun latest(request: PracticeStart, bookId: String?): PkEntry? =
        store.all().lastOrNull { it.matches(request, bookId) && (!it.dismissed || (it.finished && it.result == null)) }

    @Synchronized private fun save(entry: PkEntry) {
        val canRemove = entry.failure != null || (entry.delivered && !entry.awaitingHomeResult)
        if (entry.dismissed && canRemove) store.delete(entry.id) else store.put(entry)
        revision.value++
    }

    /** Remote start defines today's identity. Only an unavailable service permits cached play. */
    internal suspend fun open(type: String, restoredSessionId: String? = null): PkEntry =
        open(PracticeStart(type), restoredSessionId)

    internal suspend fun open(request: PracticeStart, restoredSessionId: String? = null, bookId: String? = null): PkEntry = withContext(Dispatchers.IO) {
        network.withLock {
            // Only recreation of this specific result screen may reopen a settled round.
            val restored = restoredSessionId?.let(::entry)
            if (restored != null && restored.matches(request, bookId) && restored.result != null && !restored.dismissed) return@withLock restored
            val cached = latest(request, bookId)
            // The first quiz can be issued only once. Its receipt survives a cold start until
            // the profile confirms step 5, even if the background uploader delivered it earlier.
            if (request.type == "onboarding" && cached?.result != null) return@withLock cached
            if (cached?.finished == true && cached.result == null && cached.failure == null) {
                return@withLock if (cached.dismissed) {
                    cached.copy(dismissed = false, awaitingHomeResult = false).also(::save)
                } else cached
            }
            val playable = cached?.takeIf { it.result == null && it.failure == null }
            val issued = try {
                api.startPractice(request)
            } catch (e: IOException) {
                return@withLock playable ?: throw e
            } catch (e: ApiFailure) {
                if (e.status >= 500 && playable != null) return@withLock playable
                throw e
            }
            synchronized(this@PkJournal) {
                val current = entry(issued.sessionId)
                val cursor = current?.session
                val merged = issued.copy(completedSteps = maxOf(issued.completedSteps, cursor?.completedSteps ?: 0),
                    nextStepNo = maxOf(issued.nextStepNo, cursor?.nextStepNo ?: 1L))
                val resumed = (current?.copy(session = merged, failure = null, dismissed = false) ?: PkEntry(merged)).withCompletion()
                save(resumed)
                if (current == null) Analytics.practiceStarted(resumed.session.type)
                // A newly issued session supersedes an unfinished snapshot from a previous plan day.
                if (cached != null && cached.id != resumed.id) {
                    if (cached.result != null) dismiss(cached.id) else store.delete(cached.id)
                }
                wake.trySend(Unit)
                resumed
            }
        }
    }

    /** Keep the complete unit cards with their issued round, including secondary matching targets. */
    internal suspend fun vocabGuideWords(entry: PkEntry, firstVisit: Boolean, unit: Vocabulary? = null): List<Word> {
        if (!firstVisit || entry.session.type != "vocab" || entry.session.completedSteps > 0 || entry.steps.isNotEmpty())
            return emptyList()
        if (entry.vocabWords.isNotEmpty()) return entry.vocabWords
        return withContext(Dispatchers.IO) {
            val catalog = unit?.takeIf { it.unitId == entry.session.unitId } ?: try {
                api.vocabulary(entry.session.unitId)
            } catch (e: IOException) {
                return@withContext legacyGuideWords(entry.session) ?: throw e
            } catch (e: ApiFailure) {
                if (e.status < 500) throw e
                return@withContext legacyGuideWords(entry.session) ?: throw e
            }
            synchronized(this@PkJournal) {
                this@PkJournal.entry(entry.id)?.let { save(it.copy(vocabWords = catalog.words)) }
            }
            catalog.words
        }
    }

    // Old snapshots carry full media only on primary words. Use those offline only when
    // every graded matching pair is already represented. Otherwise wait for the catalog.
    private fun legacyGuideWords(session: PracticeSession): List<Word>? {
        val words = session.questions.mapNotNull { it.word }.distinctBy { it.wordId }
        val known = words.map { it.english to it.chinese }.toSet()
        val complete = session.questions.filter { it.type == "PK-T5" }.all {
            it.left.size == it.answer.size && it.left.zip(it.answer).all(known::contains)
        }
        return words.takeIf { complete && it.isNotEmpty() }
    }

    /** Commit the exact attempt before waking the uploader, including the final pending settlement. */
    @Synchronized internal fun append(id: String, step: Step) {
        val old = checkNotNull(entry(id))
        val existing = old.steps.firstOrNull { it.stepNo == step.stepNo }
        if (existing != null) {
            require(existing == step)
            return
        }
        val engine = PracticeEngine(old.session, old.steps)
        check(engine.nextStepNo == step.stepNo && engine.question?.questionId == step.questionId)
        save(old.copy(steps = old.steps + step).withCompletion())
        Analytics.practiceStep(old.session.type, step)
        wake.trySend(Unit)
    }

    internal fun confirmExit(id: String, onExit: () -> Unit) {
        entry(id)?.takeUnless { it.finished }?.let { Analytics.practiceExited(it.session.type) }
        onExit()
    }

    @Synchronized internal fun dismiss(id: String, waitingForResult: Boolean = false) {
        entry(id)?.let {
            if (it.finished || it.failure != null) save(it.copy(dismissed = true, awaitingHomeResult = waitingForResult))
        }
    }

    @Synchronized internal fun nextHomeResult(): PkEntry? =
        store.all().firstOrNull { it.awaitingHomeResult && it.result != null }

    @Synchronized internal fun receipts(): List<PkEntry> = store.all().filter { it.result != null && !it.delivered }

    @Synchronized internal fun acknowledge(id: String) {
        entry(id)?.let { save(it.copy(delivered = true)) }
    }

    @Synchronized fun clearConfirmedOnboarding() {
        store.all().filter { it.session.type == "onboarding" && it.result != null }.forEach {
            save(it.copy(delivered = true, dismissed = true, awaitingHomeResult = false))
        }
    }

    @Synchronized private fun pending() = store.all().filter {
        it.failure == null && it.result == null && (it.finished || it.steps.any { step -> step.stepNo >= it.session.nextStepNo })
    }

    internal suspend fun rewardSprite(result: Settlement): Sprite? = withContext(Dispatchers.IO) {
        result.spriteId?.let { id -> api.sprites().sprites.firstOrNull { it.spriteId == id } }
    }

    /** A single writer orders progress and settlement. The UI may append during a slow request. */
    internal suspend fun sync() = withContext(Dispatchers.IO) {
        network.withLock {
            var retry = false
            for (snapshot in pending()) {
                try {
                    syncRound(snapshot)
                } catch (_: IOException) {
                    retry = true
                } catch (failure: ApiFailure) {
                    if (failure.status >= 500 || failure.status == 408 || failure.status == 429) {
                        retry = true
                    } else synchronized(this@PkJournal) {
                        entry(snapshot.id)?.let { current ->
                            save(current.copy(failure = PkFailure(failure.status, failure.code, failure.requestId)))
                        }
                    }
                }
            }
            retry
        }
    }

    private suspend fun syncRound(snapshot: PkEntry) {
        val id = snapshot.id
        val unsent = snapshot.steps.filter { it.stepNo >= snapshot.session.nextStepNo }
        if (unsent.isNotEmpty()) {
            val cursor = api.progress(id, ProgressInput(unsent))
            check(cursor.nextStepNo > unsent.last().stepNo) { "Incomplete progress acknowledgement" }
            synchronized(this@PkJournal) {
                val current = checkNotNull(entry(id))
                save(current.copy(session = current.session.copy(completedSteps = cursor.completedSteps,
                    nextStepNo = cursor.nextStepNo)).withCompletion())
            }
        }
        val current = entry(id) ?: return
        if (current.finished && current.session.completedSteps == current.session.questions.size &&
            current.steps.none { it.stepNo >= current.session.nextStepNo }) {
            val result = api.settle(id)
            synchronized(this@PkJournal) { save(checkNotNull(entry(id)).copy(result = result)) }
            Analytics.practiceCompleted(current.session.type, result.valid)
        }
    }
}
