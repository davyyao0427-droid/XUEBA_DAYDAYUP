package cn.xueba.client.game

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors

class F06BridgeTest {
    @get:Rule val tmp = TemporaryFolder()

    private val launch = Json.parseToJsonElement("""{"userId":"test","session":"once","apiBase":"http://10.0.2.2:8081","trainerId":"blue","skinId":"classic","deviceTier":"low","safeArea":{"top":0,"right":0,"bottom":0,"left":0},"activeSprite":{"cardNo":129,"level":1},"locale":"zh-CN","buildInfo":"0.1"}""").jsonObject

    @Test fun F06_privateLaunchReadDeletesFileAndRejectsReplay() {
        val store = LaunchStore(tmp.root)
        store.write(launch)
        assertEquals(launch, Json.parseToJsonElement(File(tmp.root,"fun_launch.json").readText()))
        assertEquals(launch, store.consume())
        assertFalse(File(tmp.root, "fun_launch.json").exists())
        assertThrows(IllegalStateException::class.java) { store.consume() }
    }

    @Test fun Plaza08_acceptsLegacyForestAndBothExplicitEntriesAndRejectsMalformedEntries() {
        val store = LaunchStore(tmp.root)
        for (value in listOf(null, "forest", "plaza")) {
            val payload = if (value == null) launch else JsonObject(launch + ("entry" to JsonPrimitive(value)))
            store.write(payload)
            assertEquals(payload, store.consume())
        }
        for (invalid in listOf(JsonNull, JsonPrimitive(false), JsonPrimitive(1), JsonPrimitive("other"))) {
            assertThrows(IllegalArgumentException::class.java) { store.write(JsonObject(launch + ("entry" to invalid))) }
        }
    }

    @Test fun F06_concurrentConsumersClaimExactlyOnePayload() {
        LaunchStore(tmp.root).write(launch)
        val start = CountDownLatch(1)
        val threads = Executors.newFixedThreadPool(2)
        try {
            val readers = List(2) {
                threads.submit<Boolean> {
                    start.await()
                    try {
                        LaunchStore(tmp.root).consume() == launch
                    } catch (_: IllegalStateException) {
                        false
                    }
                }
            }
            start.countDown()
            assertEquals(1, readers.count { it.get() })
            assertTrue(tmp.root.listFiles().orEmpty().isEmpty())
        } finally {
            threads.shutdownNow()
        }
    }

    @Test fun F06_invalidReplacementPreservesValidLaunchAndCorruptInputIsRemoved() {
        val store = LaunchStore(tmp.root)
        store.write(launch)
        assertThrows(Exception::class.java) { store.write(JsonObject(launch - "safeArea")) }
        assertEquals(launch, store.consume())
        File(tmp.root,"fun_launch.json").writeText("invalid")
        assertThrows(Exception::class.java) { store.consume() }
        assertFalse(File(tmp.root, "fun_launch.json").exists())
    }

    private class Actions : ForestActions {
        val calls = mutableListOf<String>()
        override fun refreshSession() = "refreshed"
        override fun quit(reason: String, runId: String?) { calls += "quit $reason $runId" }
        override fun keepAwake(on: Boolean) { calls += "awake $on" }
        override fun vibrate(ms: Long) { calls += "vibrate $ms" }
        override fun report(name: String, params: JsonObject) { calls += "report $name $params" }
    }
    private val actions = Actions()
    private val bridge = BridgeProtocol(actions)
    private fun call(method: String, params: String = "{}") =
        Json.parseToJsonElement(bridge.dispatch("""{"method":"$method","params":$params}""")).jsonObject

    @Test fun F06_fiveMessagesDecodeAndReturnTypedResults() {
        assertEquals(JsonPrimitive("refreshed"), call("refreshSession")["result"])
        for ((method, body) in listOf("quitGame" to """{"reason":"study","runId":"r1"}""",
                "reportEvent" to """{"name":"game_exit","params":{"count":3}}""",
                "vibrate" to """{"ms":40}""", "setScreenAwake" to """{"on":true}""")) {
            assertEquals(Json.parseToJsonElement("""{"ok":true,"result":null}"""), call(method, body))
        }
        assertEquals(listOf("quit study r1", """report game_exit {"count":3}""", "vibrate 40", "awake true"), actions.calls)
    }
    @Test fun F06_malformedAndUnknownMessagesCannotTriggerActions() {
        assertEquals(JsonPrimitive("unknown_method"), call("other")["error"])
        for ((method, body) in listOf("quitGame" to """{"reason":"other"}""",
            "vibrate" to """{"ms":-1}""", "setScreenAwake" to """{"on":"true"}""")) {
            assertEquals(JsonPrimitive(false), call(method, body)["ok"])
        }
        assertEquals(JsonPrimitive(false), Json.parseToJsonElement(bridge.dispatch("{")).jsonObject["ok"])
        assertTrue(actions.calls.isEmpty())
    }
}
