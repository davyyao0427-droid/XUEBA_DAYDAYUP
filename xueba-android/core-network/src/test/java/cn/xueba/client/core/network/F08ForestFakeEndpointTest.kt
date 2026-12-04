package cn.xueba.client.core.network

import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F08ForestFakeEndpointTest {
    @Test fun F08_authorized_http_shares_inventory_with_native_and_preserves_slot_receipts() = runBlocking {
        val dir = Files.createTempDirectory("fun-account").toFile()
        try {
            val file = File(dir, "account.json")
            var now = 1000L
            val api = FakeProfileApi(FakeScenario.RETURNING, "full", file, { now }, { .99 })
            val before = api.sprites().sprites.size
            ForestFakeEndpoint(api).use { endpoint ->
                fun request(path: String, body: String? = null, token: String = endpoint.session): Pair<Int, String> {
                    val client = URL(endpoint.baseUrl + path).openConnection() as HttpURLConnection
                    try {
                        client.setRequestProperty("Authorization", "Bearer $token")
                        if (body != null) {
                            client.doOutput = true
                            client.outputStream.use { it.write(body.toByteArray()) }
                        }
                        val status = client.responseCode
                        val stream = if (status == 200) client.inputStream else client.errorStream
                        return status to stream.bufferedReader().use { it.readText() }
                    } finally { client.disconnect() }
                }
                assertEquals(401, request("/api/balls", token = "expired").first)
                assertEquals(2, wireJson.decodeFromString<Balls>(request("/api/balls").second).advanced)
                val run = wireJson.decodeFromString<FunRun>(request("/api/fun/runs", "{}").second)
                assertTrue(run.encounters.first().guaranteed)
                val base = "/api/fun/runs/${run.runId}"
                val input = """{"slot":0,"ballKind":"advanced"}"""
                assertEquals(400, request("$base/captures", input).first)
                now += 30_000
                val once = request("$base/captures", input)
                assertEquals(200, once.first)
                assertEquals(once, request("$base/captures", input))
                assertEquals(1, api.balls().advanced)
                assertEquals(before + 1, api.sprites().sprites.size)
                val miss = wireJson.decodeFromString<CaptureResult>(request("$base/captures", """{"slot":1,"ballKind":"normal"}""").second)
                assertFalse(miss.hit)
                val dex = wireJson.decodeFromString<Dex>(request("/api/sprites/dex").second)
                assertEquals(1, dex.cards.single { it.cardNo == run.encounters[1].cardNo }.pityMisses)
                val receipt = wireJson.decodeFromString<FinishResult>(request("$base/finish", """{"won":null}""").second)
                assertNull(receipt.won)
                assertEquals(30_000, receipt.elapsedMs)
                assertEquals(run.encounters.first().cardNo, receipt.sprites.single().cardNo)
                assertEquals(once, request("$base/captures", input))
                val restored = ProfileApi.fake(FakeScenario.RETURNING, "full", file)
                assertEquals(receipt, restored.finish(run.runId, FinishInput(true)))
                assertEquals(before + 1, restored.sprites().sprites.size)
                assertFalse(restored.startRun().encounters[0].guaranteed)
            }
        } finally { dir.deleteRecursively() }
        Unit
    }
}
