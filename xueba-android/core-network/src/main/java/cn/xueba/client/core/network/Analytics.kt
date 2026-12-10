package cn.xueba.client.core.network

import android.util.Log
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull

/** The SDK adapter receives only the closed event schema below. */
fun interface EventReporter {
    fun report(name: String, fields: Map<String, String>)
}

class LocalEventReporter(private val write: (String) -> Unit = { Log.i("XuebaEvents", it) }) : EventReporter {
    override fun report(name: String, fields: Map<String, String>) {
        write((listOf(name) + fields.map { (key, value) -> "$key=$value" }).joinToString(" "))
    }
}

/** Integration point for the company SDK. */
class CompanyEventReporter : EventReporter {
    override fun report(name: String, fields: Map<String, String>) = Unit
}

object Analytics {
    @Volatile var reporter: EventReporter = LocalEventReporter()

    private fun emit(name: String, vararg fields: Pair<String, Any>) {
        try {
            reporter.report(name, fields.associate { (key, value) -> key to value.toString() })
        } catch (_: RuntimeException) {
            // An unavailable logger must never interrupt practice, rewards or navigation.
        }
    }

    private val practiceTypes = setOf("dailyPk", "replayPk", "onboarding")
    private val reasons = setOf("STRICT_DAY", "OUT_OF_WINDOW", "FUN_TIME_USED_UP", "STUDY_FIRST",
        "NO_ACTIVE_SPRITE", "SESSION_INVALID", "BAD_REQUEST", "FORBIDDEN", "BANNED", "FEATURE_NOT_AVAILABLE")

    private val plazaJoinReasons = setOf("NONE", "STRICT_DAY", "STUDY_FIRST", "FUN_TIME_USED_UP", "OUT_OF_WINDOW",
        "BANNED", "FEATURE_NOT_AVAILABLE", "SESSION_INVALID", "OTHER", "PLAZA_UNAVAILABLE")

    fun plazaPreflightDenied(reason: String) {
        emit("plaza_join_request")
        emit("plaza_join_result", "result" to "denied", "reason" to (reason.takeIf { it in plazaJoinReasons } ?: "OTHER"), "count" to 0)
    }

    fun onboardingArrived(step: Int) { if (step in 1..6) emit("onboarding_arrived", "step" to step) }
    fun onboardingCompleted(step: Int) { if (step in 1..6) emit("onboarding_completed", "step" to step) }

    fun homeEntry(entry: String) {
        if (entry in setOf("parent", "textbook", "album", "settings", "study", "fun", "more", "promotion",
                "sprite", "week", "plan", "practice_preview")) emit("home_entry", "entry" to entry)
    }
    fun planViewed(day: Int) = emit("plan_viewed", "day" to day)
    fun planClicked(day: Int, action: String) {
        if (action in setOf("DailyPk", "ReplayPk", "SwitchBook", "Preview"))
            emit("plan_clicked", "day" to day, "action" to action)
    }

    fun practiceStarted(type: String) {
        if (type == "vocab") emit("vocab_start")
        if (type in practiceTypes) emit("pk_start", "type" to type)
    }
    fun practiceStep(type: String, step: Step) {
        if (type in practiceTypes) emit("pk_step", "type" to type, "step" to step.stepNo,
            "result" to when (step.isCorrect) { true -> "correct"; false -> "incorrect"; null -> "ungraded" },
            "elapsedMs" to step.elapsedMs, "repeat" to step.isRepeat)
    }
    fun practiceExited(type: String) { if (type in practiceTypes) emit("pk_exit", "type" to type) }
    fun practiceCompleted(type: String, valid: Boolean) {
        if (type == "vocab") emit("vocab_complete", "valid" to valid)
        if (type in practiceTypes) emit("pk_complete", "type" to type, "valid" to valid)
    }

    fun settlementShown(receipt: Settlement) {
        emit("settlement_xp", "xp" to receipt.xp)
        val before = receipt.levelBefore ?: return
        val after = receipt.levelAfter ?: return
        if (after > before) emit("settlement_level_up", "before" to before, "after" to after)
    }

    fun funDenied(reason: String?) = emit("fun_start_denied", "reason" to (reason?.takeIf { it in reasons } ?: "OTHER"))

    /** Untrusted JS may supply arbitrary names, payload keys or strings. Decode just known scalar values. */
    fun forestEvent(name: String, payload: JsonObject) {
        fun number(key: String) = (payload[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
        fun flag(key: String) = (payload[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull
        fun choice(key: String) = (payload[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
        fun nonnegative(key: String) = number(key)?.takeIf { it >= 0L }
        when (name) {
            "plaza_join_request" -> emit(name)
            "plaza_join_result" -> {
                val result = choice("result")?.takeIf { it in setOf("success", "denied", "unavailable") } ?: return
                val reason = choice("reason")?.takeIf { it in plazaJoinReasons } ?: return
                emit(name, "result" to result, "reason" to reason, "count" to (nonnegative("count") ?: return))
            }
            "plaza_leave" -> {
                val method = choice("method")?.takeIf { it in setOf("return", "match", "idle", "time_up", "disconnect", "replaced") } ?: return
                emit(name, "elapsedMs" to (nonnegative("elapsedMs") ?: return), "method" to method)
            }
            "plaza_match" -> emit(name, "elapsedMs" to (nonnegative("elapsedMs") ?: return),
                "count" to (nonnegative("count") ?: return))
            "plaza_reconnect" -> emit(name, "success" to (number("success")?.takeIf { it in 0L..1L } ?: return))
            "plaza_skip" -> emit(name, "reason" to (choice("reason")?.takeIf { it in setOf("unavailable", "disconnected") } ?: return))
            "plaza_settlement_choice" -> emit(name, "choice" to (choice("choice")?.takeIf { it in setOf("replay", "plaza", "study") } ?: return))
            "fun_start_request" -> emit(name)
            "fun_start_denied" -> funDenied(choice("reason"))
            "capture_request", "capture_result" -> {
                val slot = number("slot")?.takeIf { it in 0L..2L } ?: return
                val ball = choice("ball")?.takeIf { it in setOf("normal", "advanced", "master") } ?: return
                if (name == "capture_request") emit(name, "slot" to slot, "ball" to ball)
                else emit(name, "slot" to slot, "ball" to ball, "hit" to (flag("hit") ?: return),
                    "pity" to (flag("pity") ?: return))
            }
            "fun_end" -> {
                val outcome = choice("outcome")?.takeIf { it in setOf("win", "loss", "exit") } ?: return
                val duration = number("elapsedMs")?.takeIf { it >= 0 } ?: return
                emit(name, "outcome" to outcome, "elapsedMs" to duration, "offline" to (flag("offline") ?: false))
            }
        }
    }

    fun spriteSelected() = emit("sprite_selected")
    fun albumViewed(tab: String) {
        if (tab in setOf("MINE", "DEX", "EXCHANGE")) emit("album_viewed", "tab" to tab)
    }
    fun exchanged(cardNo: Int) = emit("exchange", "cardNo" to cardNo)
    fun verificationStarted() = emit("parent_verification_start")
    fun verificationPassed() = emit("parent_verification_pass")
    fun verificationFailed() = emit("parent_verification_fail")
    fun modeChanged(mode: String) {
        emit("learning_mode_changed", "mode" to (mode.takeIf { it in setOf("weekdayStudy", "free", "custom") } ?: "other"))
    }
    fun reportViewed(period: String) {
        if (period in setOf("Today", "Week")) emit("report_viewed", "period" to period)
    }
    fun bookSwitched() = emit("book_switched")
}

/** Instrument user-initiated preflight refusals without counting permission refreshes on the home screen. */
suspend fun ProfileApi.entryPermission(): FunPermission = try {
    permission().also { if (!it.allowed) Analytics.funDenied(it.reason) }
} catch (e: ApiFailure) {
    if (e.status == 401 || e.status == 403) Analytics.funDenied(e.code)
    throw e
}
