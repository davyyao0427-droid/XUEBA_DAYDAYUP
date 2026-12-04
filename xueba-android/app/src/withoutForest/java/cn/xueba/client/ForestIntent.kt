package cn.xueba.client

import android.app.Activity
import android.content.Intent
import kotlinx.serialization.json.JsonObject

@Suppress("UNUSED_PARAMETER")
internal fun forestIntent(activity: Activity, payload: JsonObject, usage: UsageHeartbeat, refresh: () -> String): Intent =
    error("Forest export unavailable")
