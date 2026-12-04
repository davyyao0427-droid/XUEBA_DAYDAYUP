package cn.xueba.client.game

import kotlinx.serialization.json.*

interface ForestActions {
    fun refreshSession(): String
    fun quit(reason: String, runId: String?)
    fun report(name: String, params: JsonObject)
    fun vibrate(ms: Long)
    fun keepAwake(on: Boolean)
}

class BridgeProtocol(private val actions: ForestActions) {
    fun dispatch(wire: String): String {
        val response = try {
            val call = Json.parseToJsonElement(wire).jsonObject
            val params = call.getValue("params").jsonObject
            val result = when (call.getValue("method").jsonPrimitive.content) {
                "refreshSession" -> JsonPrimitive(actions.refreshSession().also { check(it.isNotBlank()) })
                "quitGame" -> {
                    val reason = params.getValue("reason").jsonPrimitive.content
                    require(reason in setOf("normal", "exit", "study"))
                    val run = params["runId"]?.takeUnless { it == JsonNull }?.jsonPrimitive
                    require(run == null || run.isString)
                    actions.quit(reason, run?.content)
                    JsonNull
                }
                "reportEvent" -> {
                    val name = params.getValue("name").jsonPrimitive
                    require(name.isString && name.content.isNotBlank())
                    actions.report(name.content, params.getValue("params").jsonObject)
                    JsonNull
                }
                "vibrate" -> {
                    val duration = params.getValue("ms").jsonPrimitive
                    require(!duration.isString && duration.long >= 0L)
                    actions.vibrate(duration.long)
                    JsonNull
                }
                "setScreenAwake" -> {
                    val on = params.getValue("on").jsonPrimitive
                    require(!on.isString)
                    actions.keepAwake(on.boolean)
                    JsonNull
                }
                else -> return failure("unknown_method").toString()
            }
            buildJsonObject { put("ok", true); put("result", result) }
        } catch (_: IllegalStateException) {
            failure("unavailable")
        } catch (_: Exception) {
            failure("invalid_request")
        }
        return response.toString()
    }

    private fun failure(code: String) = buildJsonObject { put("ok", false); put("error", code) }
}
