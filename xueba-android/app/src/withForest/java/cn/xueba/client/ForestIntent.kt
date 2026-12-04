package cn.xueba.client

import android.app.Activity
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.game.ForestHost
import kotlinx.serialization.json.JsonObject

internal fun forestIntent(activity: Activity, payload: JsonObject, usage: UsageHeartbeat, refresh: () -> String) =
    ForestHost.intent(activity, payload, refresh, usage::gameVisible, usage::resultScreen, report = Analytics::forestEvent)
