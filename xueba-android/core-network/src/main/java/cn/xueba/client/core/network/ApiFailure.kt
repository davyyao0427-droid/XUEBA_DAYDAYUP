package cn.xueba.client.core.network

enum class ErrorAction { SIGN_IN, ACCOUNT_DISABLED, HIDE_FEATURE, SHOW_RESTRICTION, COMPLETE_PLAN, REFRESH_COLLECTION, REPORT_ERROR, RETRY }

class ApiFailure(val status: Int, val code: String, val requestId: String) :
    Exception("HTTP $status $code (request $requestId)") {
    private val mapping = when (status) {
        401 -> ErrorAction.SIGN_IN to R.string.network_sign_in
        403 -> when (code) {
            "BANNED" -> ErrorAction.ACCOUNT_DISABLED to R.string.network_banned
            "FEATURE_NOT_AVAILABLE" -> ErrorAction.HIDE_FEATURE to R.string.network_feature_unavailable
            "STRICT_DAY" -> ErrorAction.SHOW_RESTRICTION to R.string.network_strict_day
            "OUT_OF_WINDOW" -> ErrorAction.SHOW_RESTRICTION to R.string.network_out_of_window
            "FUN_TIME_USED_UP" -> ErrorAction.SHOW_RESTRICTION to R.string.network_fun_time_used_up
            "STUDY_FIRST" -> ErrorAction.SHOW_RESTRICTION to R.string.network_study_first
            else -> ErrorAction.REPORT_ERROR to R.string.network_unknown
        }
        409 -> when (code) {
            "PLAN_NOT_DONE" -> ErrorAction.COMPLETE_PLAN to R.string.network_plan_not_done
            "IDEMPOTENCY_CONFLICT" -> ErrorAction.REFRESH_COLLECTION to R.string.network_exchange_conflict
            else -> ErrorAction.REPORT_ERROR to R.string.network_unknown
        }
        400 -> exchangeMessages[code]?.let { ErrorAction.REFRESH_COLLECTION to it }
            ?: (ErrorAction.REPORT_ERROR to R.string.network_unknown)
        503 -> ErrorAction.RETRY to R.string.network_service_unavailable
        else -> ErrorAction.REPORT_ERROR to R.string.network_unknown
    }
    val action: ErrorAction get() = mapping.first
    val messageRes: Int get() = mapping.second

    companion object {
        private val exchangeMessages = mapOf(
            "MATERIAL_NOT_OWNED" to R.string.network_material_not_owned,
            "MATERIAL_CONSUMED" to R.string.network_material_consumed,
            "MATERIAL_LEVEL" to R.string.network_material_level,
            "MATERIAL_XP" to R.string.network_material_xp,
            "MATERIAL_ACTIVE" to R.string.network_material_active,
            "MATERIAL_RARITY" to R.string.network_material_rarity,
            "MATERIAL_COUNT" to R.string.network_material_count,
            "MATERIAL_LAST_COPY" to R.string.network_material_last_copy,
            "TARGET_RARITY" to R.string.network_target_rarity,
            "TARGET_UNSEEN" to R.string.network_target_unseen,
            "TARGET_OWNED" to R.string.network_target_owned
        )
    }
}
