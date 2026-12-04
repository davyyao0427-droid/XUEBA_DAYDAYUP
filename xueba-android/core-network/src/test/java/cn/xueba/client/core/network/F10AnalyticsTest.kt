package cn.xueba.client.core.network

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class F10AnalyticsTest {
    @Test fun F10_forestBoundaryDropsUnknownEventsAndSecretValuesBeforeEitherReporterReceivesThem() {
        val previous = Analytics.reporter
        val output = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(output::add)
        try {
            fun send(name: String, json: String) = Analytics.forestEvent(name, Json.parseToJsonElement(json).jsonObject)
            send("raw-secret", """{"answer":"private","session":"private"}""")
            send("fun_start_request", """{"Authorization":"private"}""")
            send("fun_start_denied", """{"reason":"Bearer private"}""")
            send("capture_request", """{"slot":0,"ball":"private"}""")
            send("capture_result", """{"slot":0,"ball":"advanced","hit":true,"pity":false,"answer":"private"}""")
            send("fun_end", """{"outcome":"exit","elapsedMs":-1,"runId":"private"}""")
            assertEquals(listOf("fun_start_request", "fun_start_denied reason=OTHER",
                "capture_result slot=0 ball=advanced hit=true pity=false"), output)
        } finally { Analytics.reporter = previous }
    }

    @Test fun F10_homePreflightReportsOnlyUserInitiatedRefusalsWithTheServiceReason() = runBlocking {
        val previous = Analytics.reporter
        val output = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(output::add)
        try {
            val api = ProfileApi.fake(FakeScenario.PARENT_LIMITED)
            assertFalse(api.permission().allowed)
            assertTrue(output.isEmpty())
            assertFalse(api.entryPermission().allowed)
            val disabled = object : ProfileApi by api {
                override suspend fun permission(): FunPermission = throw ApiFailure(403, "BANNED", "private")
            }
            assertTrue(runCatching { disabled.entryPermission() }.exceptionOrNull() is ApiFailure)
            assertEquals(listOf("fun_start_denied reason=OUT_OF_WINDOW", "fun_start_denied reason=BANNED"), output)
        } finally { Analytics.reporter = previous }
    }
}
