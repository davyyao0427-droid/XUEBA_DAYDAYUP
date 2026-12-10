package cn.xueba.client.core.network

import java.net.HttpURLConnection
import java.net.URL
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class Plaza08Test {
    private fun call(endpoint: ForestFakeEndpoint, path: String, token: String = endpoint.session): Pair<Int, JsonObject> {
        val client = URL(endpoint.baseUrl + path).openConnection() as HttpURLConnection
        try {
            client.setRequestProperty("Authorization", "Bearer $token")
            client.doOutput = true
            client.outputStream.use { it.write("{}".toByteArray()) }
            val status = client.responseCode
            val stream = if (status == 200) client.inputStream else client.errorStream
            return status to stream.bufferedReader().use { Json.parseToJsonElement(it.readText()).jsonObject }
        } finally {
            client.disconnect()
        }
    }

    @Test fun Plaza08_fakeJoinRespectsIdentityGroupSpriteAndParentsAndStartsTheRunOnlyAtMatch() {
        val backend = ProfileApi.fake(FakeScenario.RETURNING)
        var runs = 0
        val api = object : ProfileApi by backend {
            override suspend fun startRun(): FunRun {
                runs++
                return backend.startRun()
            }
        }
        ForestFakeEndpoint(api).use { endpoint ->
            assertEquals(401, call(endpoint, "/api/plaza/join", "expired").first)
            assertEquals(200 to buildJsonObject { put("offline", true) }, call(endpoint, "/api/plaza/join"))
            assertEquals(0, runs)
            val (status, run) = call(endpoint, "/api/fun/runs")
            assertEquals(200, status)
            assertTrue(run.getValue("encounters").jsonArray.isNotEmpty())
            assertEquals(1, runs)
        }
        for ((denied, status, reason) in listOf(
            Triple(ProfileApi.fake(FakeScenario.RETURNING, "control"), 403, "FEATURE_NOT_AVAILABLE"),
            Triple(ProfileApi.fake(FakeScenario.NEW_USER), 400, "BAD_REQUEST"),
            Triple(ProfileApi.fake(FakeScenario.PARENT_LIMITED), 403, "OUT_OF_WINDOW"),
        )) {
            ForestFakeEndpoint(denied).use { endpoint ->
                assertEquals(status to buildJsonObject { put("error", reason) }, call(endpoint, "/api/plaza/join"))
            }
        }
    }

    @Test fun Plaza08_sevenBridgeEventsOnlyForwardKnownNumericAndEnumFields() {
        val previous = Analytics.reporter
        val events = mutableListOf<Pair<String, Map<String, String>>>()
        Analytics.reporter = EventReporter { name, fields -> events += name to fields }
        try {
            val samples = mapOf(
                "plaza_join_request" to "{}",
                "plaza_join_result" to """{"result":"denied","reason":"STRICT_DAY","count":0}""",
                "plaza_leave" to """{"method":"match","elapsedMs":50}""",
                "plaza_match" to """{"elapsedMs":100,"count":9}""",
                "plaza_reconnect" to """{"success":1}""",
                "plaza_skip" to """{"reason":"disconnected"}""",
                "plaza_settlement_choice" to """{"choice":"study"}""",
            )
            for ((name, sample) in samples) {
                val expected = Json.parseToJsonElement(sample).jsonObject
                val untrusted = JsonObject(expected + ("nickname" to JsonPrimitive("private")))
                Analytics.forestEvent(name, untrusted)
                assertEquals(name to expected.mapValues { it.value.jsonPrimitive.content }, events.last())
                for (field in expected.keys) {
                    val before = events.size
                    Analytics.forestEvent(name, JsonObject(expected - field))
                    Analytics.forestEvent(name, JsonObject(expected + (field to JsonPrimitive("private"))))
                    Analytics.forestEvent(name, JsonObject(expected + (field to JsonPrimitive(-1))))
                    assertEquals(before, events.size)
                }
            }
            for (bad in listOf(JsonPrimitive(true), JsonPrimitive("1"), JsonPrimitive(2))) {
                Analytics.forestEvent("plaza_reconnect", buildJsonObject { put("success", bad) })
            }
            assertEquals(samples.keys.toList(), events.map { it.first })
        } finally {
            Analytics.reporter = previous
        }
    }
}
