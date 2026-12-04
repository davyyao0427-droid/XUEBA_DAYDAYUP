package cn.xueba.client.core.network

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.time.ZoneId
import java.util.UUID
import kotlinx.serialization.Serializable

enum class FakeScenario { NEW_USER, RETURNING, PARENT_LIMITED }

@Serializable
private data class OpenPractice(val request: PracticeStart, val sessionId: String)

@Serializable
private data class StudySnapshot(
    val account: ProfileResult, val owned: List<Sprite>, val balance: Balls, val completedToday: Boolean,
    val current: List<OpenPractice>, val exercises: Map<String, PracticeSession>,
    val saved: Map<String, Map<Long, Step>>, val settled: Map<String, Settlement>, val counts: Map<String, Int>,
    val levels: Map<String, Int> = emptyMap(), val rewardDay: String? = null, val dailyXp: Long? = null,
    val exchanges: Map<String, AwardedSprite> = emptyMap(), val consumed: Set<String> = emptySet(),
    val run: FunRun? = null, val runStart: Long = 0, val captures: Map<Int, CaptureResult> = emptyMap(),
    val finish: FinishResult? = null, val misses: Map<Int, Int> = emptyMap(),
    val familyControl: ParentControl? = null, val needsRest: Boolean? = null,
    val finishedFunMs: Map<String, Long> = emptyMap(), val settlementDays: Map<String, String> = emptyMap(),
    val appUsage: FakeAppUsage? = null
)

/** Optional app-private snapshot simulates a server that survives the client's process. */
internal class FakeProfileApi(scenario: FakeScenario, experimentGroup: String, private val studyFile: File?,
                              private val now: () -> Long = System::currentTimeMillis,
                              private val roll: () -> Double = { kotlin.random.Random.nextDouble() }) : ProfileApi {
    private inline fun <reified T> sample(name: String): T {
        val stream = checkNotNull(javaClass.getResourceAsStream("/xueba-samples/$name.json"))
        return wireJson.decodeFromString(stream.bufferedReader(Charsets.UTF_8).use { it.readText() })
    }

    private val starter = sample<SpriteList>("get_sprites").sprites.single()
    private val new = scenario == FakeScenario.NEW_USER
    private val controlGroup = experimentGroup == "control"
    private val catalog = sample<Dex>("get_sprites_dex")
    private var owned = if (new || controlGroup) emptyList() else listOf(starter) + (2..7).map {
        val card = when (it) {
            2 -> catalog.cards.first { card -> card.cardNo == 132 }
            6 -> catalog.cards.first { card -> card.rarity == "SR" }
            7 -> catalog.cards.first { card -> card.rarity == "SSR" }
            else -> catalog.cards.first()
        }
        starter.copy(spriteId = "bb" + it.toString().padStart(30, '0'), cardNo = card.cardNo,
            name = card.name, rarity = card.rarity, attribute = card.attribute, skillName = card.skillName,
            introduction = card.introduction, active = false, level = if (it == 7) 3 else 1,
            xp = if (it == 6) 10 else 0, questions = 0, sourceType = "capture")
    }
    private var account = sample<ProfileResult>("get_profile").let {
        val profile = it.profile.copy(experimentGroup = experimentGroup)
        if (new) it.copy(profile = profile) else ProfileResult(false, profile.copy(
            grade = 4, bookId = "example-walk-and-lunch", trainerId = "blue", skinId = "classic",
            nickname = "小禾", onboardingStep = 6, activeSprite = owned.firstOrNull()?.summary()
        ))
    }
    private var completedToday = !new
    private var balance = if (new) Balls(0, 0) else sample("get_balls")
    private var seededRestriction = scenario == FakeScenario.PARENT_LIMITED
    private var appUsage = FakeAppUsage()
    private var savedControl: ParentControl? = null
    private val finishedFunMs = mutableMapOf<String, Long>()
    private val settlementDays = mutableMapOf<String, String>()
    private var control = if (seededRestriction) sample<ParentControl>("put_parent_control") else sample("get_parent_control")
    private val currentExercises = mutableMapOf<PracticeStart, String>()
    private val exercises = mutableMapOf<String, PracticeSession>()
    private val rewardCounts = mutableMapOf<String, Int>()
    private val levels = mutableMapOf<String, Int>()
    private fun serviceTime(at: Long = now()) = Instant.ofEpochMilli(at).atZone(ZoneId.of("Asia/Shanghai"))
    private fun serviceDay() = serviceTime().toLocalDate().toString()
    private var rewardDay = serviceDay()
    private var dailyXp = 0L
    private val saved = mutableMapOf<String, Map<Long, Step>>()
    private val settled = mutableMapOf<String, Settlement>()
    private val exchanges = mutableMapOf<String, AwardedSprite>()
    private val consumed = mutableSetOf<String>()
    private var run: FunRun? = null
    private val captures = mutableMapOf<Int, CaptureResult>()
    private var finishReceipt: FinishResult? = null
    private var runStart = 0L
    private val misses = mutableMapOf<Int, Int>()

    init {
        if (seededRestriction) appUsage.seedLimit(serviceDay(), control.appDailyMinutes)
        if (studyFile?.isFile == true) {
            val snapshot = wireJson.decodeFromString<StudySnapshot>(studyFile.readText())
            savedControl = snapshot.familyControl
            savedControl?.let { control = it; seededRestriction = false }
            // F09 persisted only the current lock. Retain it on the recorded day when migrating.
            appUsage = snapshot.appUsage ?: FakeAppUsage().also {
                if (snapshot.needsRest ?: seededRestriction) {
                    it.seedLimit(snapshot.rewardDay ?: serviceDay(), control.appDailyMinutes)
                }
            }
            finishedFunMs.putAll(snapshot.finishedFunMs)
            settlementDays.putAll(snapshot.settlementDays)
            account = snapshot.account
            owned = snapshot.owned
            balance = snapshot.balance
            completedToday = snapshot.completedToday
            snapshot.current.forEach { currentExercises[it.request] = it.sessionId }
            exercises.putAll(snapshot.exercises)
            saved.putAll(snapshot.saved)
            settled.putAll(snapshot.settled)
            rewardCounts.putAll(snapshot.counts)
            exchanges.putAll(snapshot.exchanges)
            consumed.addAll(snapshot.consumed)
            levels.putAll(snapshot.levels)
            run = snapshot.run
            runStart = snapshot.runStart
            captures.putAll(snapshot.captures)
            finishReceipt = snapshot.finish
            misses.putAll(snapshot.misses)
            dailyXp = snapshot.dailyXp ?: snapshot.settled.values.sumOf { it.xp }
            rewardDay = snapshot.rewardDay ?: serviceDay()
        }
    }

    private fun persistStudy() {
        val file = studyFile ?: return
        val snapshot = StudySnapshot(account, owned, balance, completedToday,
            currentExercises.map { OpenPractice(it.key, it.value) }, exercises, saved, settled, rewardCounts, levels, rewardDay, dailyXp, exchanges, consumed,
            run, runStart, captures, finishReceipt, misses, savedControl, needsRest = null, finishedFunMs = finishedFunMs,
            settlementDays = settlementDays, appUsage = appUsage)
        val temp = File.createTempFile("study-", ".tmp", file.absoluteFile.parentFile)
        try {
            temp.writeText(wireJson.encodeToString(StudySnapshot.serializer(), snapshot))
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            temp.delete()
        }
    }

    private fun fail(status: Int, code: String): Nothing = throw ApiFailure(status, code, UUID.randomUUID().toString())
    private fun requireCompanions() {
        if (controlGroup) fail(403, "FEATURE_NOT_AVAILABLE")
    }

    private fun id() = UUID.randomUUID().toString().replace("-", "")
    private fun Sprite.summary() = ActiveSprite(spriteId, cardNo, level, xp, questions)
    private fun award(number: Int, source: String): Sprite {
        val card = catalog.cards.firstOrNull { it.cardNo == number } ?: fail(400, "BAD_REQUEST")
        return starter.copy(spriteId = id(), cardNo = number, xp = 0, questions = 0, active = false,
            name = card.name, rarity = card.rarity, attribute = card.attribute, introduction = card.introduction,
            skillName = card.skillName, sourceType = source, obtainedAt = Instant.ofEpochMilli(now()).toString())
    }

    override suspend fun profile() = synchronized(this) { account }
    override suspend fun updateProfile(input: ProfileUpdate) = synchronized(this) {
        val p = account.profile
        account = ProfileResult(false, p.copy(role = input.role ?: p.role, grade = input.grade ?: p.grade,
            bookId = input.bookId ?: p.bookId, trainerId = input.trainerId ?: p.trainerId,
            skinId = input.skinId ?: p.skinId, nickname = input.nickname ?: p.nickname))
        persistStudy()
        account
    }
    override suspend fun onboard(step: Int, input: OnboardingInput) = synchronized(this) {
        val p = account.profile
        if (controlGroup && (step == 4 || step == 6)) fail(403, "FEATURE_NOT_AVAILABLE")
        if (step <= p.onboardingStep) return@synchronized account
        if (step != p.onboardingStep + 1 || step !in 1..6) fail(400, "BAD_REQUEST")
        val updated = when (step) {
            1 -> p.copy(role = input.role ?: "student", grade = input.grade ?: fail(400, "BAD_REQUEST"))
            2 -> p.copy(bookId = input.bookId ?: fail(400, "BAD_REQUEST"))
            3 -> p.copy(trainerId = input.trainerId, skinId = input.skinId, nickname = input.nickname)
            4 -> {
                val cardNo = input.cardNo ?: fail(400, "BAD_REQUEST")
                if (cardNo !in sample<AppConfig>("get_config").starterCards) fail(400, "BAD_REQUEST")
                val sprite = award(cardNo, "starter").copy(active = true)
                owned = owned + sprite
                p.copy(activeSprite = sprite.summary())
            }
            5 -> {
                if (exercises.values.none { it.type == "onboarding" && it.sessionId in settled }) fail(400, "BAD_REQUEST")
                p
            }
            else -> {
                balance = balance.copy(advanced = balance.advanced + sample<AppConfig>("get_config").onboardingAdvancedBalls)
                p
            }
        }
        val completedStep = if (controlGroup && (step == 3 || step == 5)) step + 1 else step
        account = ProfileResult(false, updated.copy(onboardingStep = completedStep))
        persistStudy()
        account
    }
    override suspend fun config(): AppConfig = sample("get_config")
    override suspend fun textbooks(): Textbooks = sample("get_textbooks")
    private fun refreshDay() {
        val today = serviceDay()
        if (today == rewardDay) return
        rewardDay = today
        dailyXp = 0
        rewardCounts.clear()
        currentExercises.clear()
        completedToday = false
    }

    override suspend fun today() = synchronized(this) {
        refreshDay()
        val plan = sample<TodayPlan>("get_plan_today")
        plan.copy(completedToday = completedToday, rewardPreview = if (controlGroup) RewardPreview(0, 0) else plan.rewardPreview)
    }
    override suspend fun startPractice(input: PracticeStart) = synchronized(this) {
        refreshDay()
        if (input.type !in setOf("dailyPk", "onboarding", "replayPk", "vocab")) fail(400, "BAD_REQUEST")
        if (input.type == "onboarding" && exercises.values.any { it.type == "onboarding" && it.sessionId in settled }) {
            fail(400, "BAD_REQUEST")
        }
        if ((input.type == "vocab" || input.type == "replayPk") && !completedToday) fail(409, "PLAN_NOT_DONE")
        val vocabulary = if (input.type == "vocab") {
            val unit = vocabView(input.unitId ?: fail(400, "BAD_REQUEST"))
            if (input.levelNo == null || input.levelNo !in 1..unit.totalLevels ||
                (!unit.unitCompleted && input.levelNo != unit.completedLevels + 1)) fail(400, "BAD_REQUEST")
            unit
        } else null
        currentExercises[input]?.let { active ->
            if (active !in settled) return@synchronized exercises.getValue(active)
        }
        val template = sample<PracticeSession>("practice_" + input.type)
        val sessionId = id()
        val questions = if (vocabulary == null) template.questions else {
            val pattern = vocabView(template.unitId)
            vocabQuestions(template.questions, pattern.words, vocabulary.words, checkNotNull(input.levelNo))
        }
        val instance = template.copy(
            sessionId = sessionId, completedSteps = 0, nextStepNo = 1, levelNo = input.levelNo,
            unitId = input.unitId ?: template.unitId,
            questions = questions.mapIndexed { index, q -> q.copy(questionId = "$sessionId-${index + 1}") }
        )
        exercises[sessionId] = instance
        currentExercises[input] = sessionId
        persistStudy()
        instance
    }
    override suspend fun progress(id: String, input: ProgressInput) = synchronized(this) {
        val session = exercises[id] ?: fail(400, "BAD_REQUEST")
        val steps = saved[id].orEmpty().toMutableMap()
        for (step in input.steps) {
            val existing = steps[step.stepNo]
            val question = session.questions.firstOrNull { it.questionId == step.questionId }
            if (question == null || question.type != step.type || question.itemId != step.itemId ||
                step.elapsedMs < 0 || (step.isCorrect == null) != (question.type == "PK-T1") ||
                (step.isRepeat && question.type == "PK-T1") ||
                (existing != null && existing != step) || (existing == null && step.stepNo != steps.size + 1L))
                fail(400, "BAD_REQUEST")
            steps[step.stepNo] = step
        }
        val cursor = ProgressCursor(steps.values.count { !it.isRepeat }, steps.size + 1L)
        saved[id] = steps
        exercises[id] = session.copy(completedSteps = cursor.completedSteps, nextStepNo = cursor.nextStepNo)
        persistStudy()
        cursor
    }
    override suspend fun settle(id: String) = synchronized(this) {
        refreshDay()
        settled.getOrPut(id) {
            val session = exercises[id] ?: fail(400, "BAD_REQUEST")
            if (session.completedSteps != session.questions.size) fail(400, "BAD_REQUEST")
            val steps = saved[id].orEmpty().values
            val graded = steps.mapNotNull { it.isCorrect }
            val gradedAttempts = steps.filter { it.isCorrect != null }
            val valid = gradedAttempts.isEmpty() ||
                gradedAttempts.count { it.elapsedMs < QUICK_ANSWER_MS } <= gradedAttempts.size * MAX_QUICK_RATIO
            val checkedIn = valid && session.type == "dailyPk" && !completedToday
            completedToday = completedToday || checkedIn
            val config = sample<AppConfig>("get_config")
            val schedule = when (session.type) {
                "dailyPk" -> config.rewards.dailyPk
                "replayPk" -> config.rewards.replayPk
                "vocab" -> config.rewards.vocabulary
                else -> Reward(config.rewards.onboardingXp, 0, 1)
            }
            val count = rewardCounts[session.type] ?: if (session.type == "dailyPk" && !checkedIn) 1 else 0
            val previous = levels[session.unitId] ?: 0
            val newLevel = session.type == "vocab" && session.levelNo == previous + 1
            if (valid && newLevel) levels[session.unitId] = previous + 1
            val rewardable = session.type != "vocab" || newLevel
            val capped = count >= schedule.dailyLimit || !rewardable
            if (valid && rewardable) rewardCounts[session.type] = count + 1
            val before = owned.firstOrNull { it.active }
            val paidXp = dailyXp
            val xp = if (!valid || before == null || before.level >= MAX_LEVEL || capped) 0L
                else minOf(schedule.xp.toLong(), (config.dailyXpCap - paidXp).coerceAtLeast(0L))
            dailyXp += xp
            val granted = if (!valid || controlGroup || capped) 0 else schedule.advancedBalls
            val updated = before?.takeIf { valid }?.let { sprite ->
                val total = sprite.xp + xp
                val cost = sprite.xpToNextLevel.coerceAtLeast(1)
                sprite.copy(level = (sprite.level + (total / cost).toInt()).coerceAtMost(MAX_LEVEL), xp = total % cost,
                    questions = sprite.questions + steps.size)
            }
            if (updated != null) {
                owned = owned.map { if (it.active) updated else it }
                account = account.copy(profile = account.profile.copy(activeSprite = updated.summary()))
            }
            balance = balance.copy(advanced = balance.advanced + granted)
            val elapsed = steps.sumOf { it.elapsedMs }
            settlementDays[id] = serviceDay()
            Settlement(valid = valid, accuracy = if (graded.isEmpty()) 0.0 else graded.count { it }.toDouble() / graded.size,
                elapsedMs = elapsed, xp = xp, advancedBalls = granted, spriteId = before?.spriteId,
                levelBefore = before?.level, levelAfter = updated?.level, xpBefore = before?.xp ?: 0, xpAfter = updated?.xp ?: 0,
                maxLevel = valid && updated?.level == MAX_LEVEL, spriteUnavailable = valid && !controlGroup && before == null,
                dailyCapReached = valid && !controlGroup && paidXp + xp >= config.dailyXpCap, checkedIn = checkedIn,
                milestoneRewards = emptyList(), won = session.opponent?.let { elapsed < it.stepSeconds.sumOf(Int::toLong) * 1000 })

        }.also { persistStudy() }
    }
    private fun vocabView(unitId: String): Vocabulary {
        if (unitId !in setOf("park", "kitchen")) fail(400, "BAD_REQUEST")
        val unit = sample<Vocabulary>("vocab_" + unitId)
        val completed = levels[unitId] ?: unit.completedLevels
        return unit.copy(completedLevels = completed, unitCompleted = completed == unit.totalLevels)
    }
    override suspend fun vocabulary(unitId: String) = synchronized(this) { vocabView(unitId) }
    override suspend fun streak() = synchronized(this) {
        refreshDay()
        val streak = sample<Streak>("get_streak").let { if (controlGroup) it.copy(milestones = emptyList()) else it }
        if (completedToday) streak else streak.copy(consecutiveDays = 0, totalDays = 0, week = streak.week.map { it.copy(checkedIn = false) })
    }
    override suspend fun sprites() = synchronized(this) {
        requireCompanions()
        SpriteList(owned)
    }
    override suspend fun selectSprite(input: SpriteSelection) = synchronized(this) {
        requireCompanions()
        val selected = owned.firstOrNull { it.spriteId == input.spriteId } ?: fail(400, "BAD_REQUEST")
        owned = owned.map { it.copy(active = it.spriteId == input.spriteId) }
        account = account.copy(profile = account.profile.copy(activeSprite = selected.summary()))
        persistStudy()
        input
    }
    private fun cardState(card: DexCard, numbers: Set<Int>) = when {
        card.cardNo in numbers -> "owned"
        card.cardNo in misses || (!new && card.cardNo == 130) -> "seen"
        else -> card.state
    }

    override suspend fun dex() = synchronized(this) {
        requireCompanions()
        val numbers = owned.map { it.cardNo }.toSet()
        catalog.copy(owned = numbers.size, cards = catalog.cards.map {
            it.copy(state = cardState(it, numbers), pityMisses = misses[it.cardNo] ?: it.pityMisses)
        })
    }
    override suspend fun exchange(order: ExchangeOrder) = synchronized(this) {
        requireCompanions()
        val input = order.input
        exchanges[order.key]?.let {
            if (it.cardNo != input.targetCardNo) fail(409, "IDEMPOTENCY_CONFLICT")
            return@synchronized it
        }
        val ids = input.materialSpriteIds.toSet()
        if (ids.size != input.materialSpriteIds.size || ids.isEmpty()) fail(400, "MATERIAL_COUNT")
        if (ids.any { it in consumed }) fail(400, "MATERIAL_CONSUMED")
        val materials = owned.filter { it.spriteId in ids }
        if (materials.size != ids.size) fail(400, "MATERIAL_NOT_OWNED")
        val rarity = materials.first().rarity
        val target = catalog.cards.firstOrNull { it.cardNo == input.targetCardNo } ?: fail(400, "BAD_REQUEST")
        val keep = owned.filterNot { it.spriteId in ids }
        val state = cardState(target, owned.map { it.cardNo }.toSet())
        when {
            materials.any { it.level != 1 } -> fail(400, "MATERIAL_LEVEL")
            materials.any { it.xp != 0L } -> fail(400, "MATERIAL_XP")
            materials.any { it.active } -> fail(400, "MATERIAL_ACTIVE")
            materials.any { it.rarity != rarity } -> fail(400, "MATERIAL_RARITY")
            target.rarity != rarity -> fail(400, "TARGET_RARITY")
            ids.size != sample<AppConfig>("get_config").exchangeRatio[rarity] -> fail(400, "MATERIAL_COUNT")
            materials.any { m -> keep.none { it.cardNo == m.cardNo } } -> fail(400, "MATERIAL_LAST_COPY")
            state == "owned" -> fail(400, "TARGET_OWNED")
            state != "seen" -> fail(400, "TARGET_UNSEEN")
        }
        val sprite = award(target.cardNo, "exchange")
        owned = keep + sprite
        consumed.addAll(ids)
        val result = AwardedSprite(sprite.spriteId, sprite.cardNo)
        exchanges[order.key] = result
        persistStudy()
        result
    }
    override suspend fun balls() = synchronized(this) {
        requireCompanions()
        balance
    }
    private fun restriction(): String? {
        if (seededRestriction) return "OUT_OF_WINDOW"
        refreshDay()
        val time = serviceTime()
        val weekend = time.dayOfWeek.value >= 6
        if (control.learningMode == "weekdayStudy" && !weekend) return "STRICT_DAY"
        if (control.learningMode != "custom") return null
        val specialWeekend = weekend && control.separateWeekend
        if (!specialWeekend) control.allowedWindow?.let { window ->
            val clock = time.toLocalTime().format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"))
            val inside = if (window.start > window.end) clock >= window.start || clock < window.end
                else clock >= window.start && clock < window.end
            if (!inside) return "OUT_OF_WINDOW"
        }
        val day = if (specialWeekend) control.weekend else Weekend(control.funDailyMinutes, control.studyBeforePlay)
        val pending = if (run != null && finishReceipt == null) (now() - runStart).coerceIn(0L, MAX_RUN_MS) else 0
        val used = (finishedFunMs[serviceDay()] ?: 0L) + pending
        if (day.funDailyMinutes > 0 && used >= day.funDailyMinutes * 60_000L) return "FUN_TIME_USED_UP"
        return if (day.studyBeforePlay && !completedToday) "STUDY_FIRST" else null
    }

    override suspend fun permission() = synchronized(this) {
        requireCompanions()
        val reason = restriction()
        FunPermission(reason == null, reason)
    }
    override suspend fun startRun() = synchronized(this) {
        requireCompanions()
        restriction()?.let { fail(403, it) }
        val sprite = owned.firstOrNull { it.active } ?: fail(400, "BAD_REQUEST")
        if (run != null && finishReceipt == null) accountRunTime((now() - runStart).coerceIn(0L, MAX_RUN_MS))
        val template = sample<FunRun>("post_fun_runs")
        val encounters = template.encounters.map { it.copy(guaranteed = run == null && it.guaranteed) }
        template.copy(runId = id(), levelMultiplier = 1 + (sprite.level - 1) * 0.08, encounters = encounters).also {
            run = it
            captures.clear()
            finishReceipt = null
            runStart = now()
            persistStudy()
        }
    }
    override suspend fun capture(id: String, input: CaptureInput) = synchronized(this) {
        requireCompanions()
        val active = run?.takeIf { it.runId == id } ?: fail(400, "BAD_REQUEST")
        val encounter = active.encounters.firstOrNull { it.slot == input.slot } ?: fail(400, "BAD_REQUEST")
        val rules = catalog.capture
        val multiplier = rules.ballMultiplier[input.ballKind] ?: fail(400, "BAD_REQUEST")
        captures[input.slot]?.let { return@synchronized it }
        if (finishReceipt != null || now() - runStart !in MIN_CAPTURE_MS until MAX_RUN_MS) fail(400, "BAD_REQUEST")
        when (input.ballKind) {
            "advanced" -> if (balance.advanced == 0) fail(400, "BAD_REQUEST")
            "master" -> if (balance.master == 0) fail(400, "BAD_REQUEST")
        }
        val count = misses.getOrDefault(encounter.cardNo, 0)
        val pity = count >= rules.pityMisses
        val probability = if (pity || encounter.guaranteed) 1.0 else
            (rules.base.getValue(encounter.rarity) * multiplier).coerceIn(rules.minProbability, rules.maxProbability)
        val draw = roll()
        val sprite = if (draw < probability) award(encounter.cardNo, "capture") else null
        if (sprite != null) owned = owned + sprite
        balance = when (input.ballKind) {
            "advanced" -> balance.copy(advanced = balance.advanced - 1)
            "master" -> balance.copy(master = balance.master - 1)
            else -> balance
        }
        misses[encounter.cardNo] = if (sprite == null) count + 1 else 0
        CaptureResult(input.slot, input.ballKind, probability, draw, pity, sprite != null, sprite?.spriteId).also {
            captures[input.slot] = it
            persistStudy()
        }
    }
    override suspend fun finish(id: String, input: FinishInput) = synchronized(this) {
        requireCompanions()
        val active = run?.takeIf { it.runId == id } ?: fail(400, "BAD_REQUEST")
        finishReceipt ?: FinishResult(input.won, (now() - runStart).coerceIn(0L, MAX_RUN_MS), active.encounters.mapNotNull {
            captures[it.slot]?.spriteId?.let { sprite -> AwardedSprite(sprite, it.cardNo) }
        }).also {
            finishReceipt = it
            accountRunTime(it.elapsedMs)
            persistStudy()
        }
    }
    private fun accountRunTime(elapsedMs: Long) {
        val day = serviceTime(runStart + elapsedMs).toLocalDate().toString()
        finishedFunMs[day] = (finishedFunMs[day] ?: 0L) + elapsedMs
    }

    override suspend fun parentControl() = synchronized(this) { control }
    override suspend fun updateParentControl(input: ParentControl) = synchronized(this) {
        control = input
        savedControl = input
        seededRestriction = false
        persistStudy()
        input
    }
    override suspend fun heartbeat() = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        synchronized(this@FakeProfileApi) {
            appUsage.heartbeat(serviceTime(), control.appDailyMinutes).also { persistStudy() }
        }
    }
    override suspend fun extend(input: ExtendInput) = synchronized(this) {
        if (input.minutes !in sample<AppConfig>("get_config").parentOptions.extensionMinutes) fail(400, "BAD_REQUEST")
        appUsage.extend(serviceTime().toLocalDate(), control.appDailyMinutes, input.minutes).also { persistStudy() }
    }
    override suspend fun report(): ParentReport = synchronized(this) {
        val report = if (!new && settlementDays.isEmpty() && finishedFunMs.isEmpty()) sample<ParentReport>("get_parent_report")
        else familyReport(serviceTime().toLocalDate(), owned, exercises, settled, saved, settlementDays, finishedFunMs)
        if (controlGroup) report.studyOnly() else report
    }
    override suspend fun feedback(input: FeedbackInput) {
        if (input.text.isBlank() || input.text.codePointCount(0, input.text.length) > 500) fail(400, "BAD_REQUEST")
    }
    private companion object {
        const val MIN_CAPTURE_MS = 30_000L
        const val MAX_RUN_MS = 20 * 60_000L
        const val QUICK_ANSWER_MS = 1500L
        const val MAX_QUICK_RATIO = 0.4
        const val MAX_LEVEL = 10
    }
}
