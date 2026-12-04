package cn.xueba.client.core.network

import java.net.ServerSocket
import java.net.InetAddress
import java.io.DataInputStream
import java.util.concurrent.Executors
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class F02NetworkTest {
    private val sessionId = "aa000000000000000000000000000001"
    private val spriteId = "bb000000000000000000000000000001"
    private val runId = "cc000000000000000000000000000001"

    private class Auth(var identity: Identity = Identity.Local("20301", "control"), val canRefresh: Boolean = true) : IdentityProvider {
        var refreshed = 0
        var expired = 0
        override fun current() = identity
        override fun refresh(): Identity? { refreshed++; return if (canRefresh) Identity.Bearer("updated", "student") else null }
    }
    private data class Expected(val method: String, val path: String, val fixture: String, val input: String? = null, val status: Int = 200)
    private data class Recorded(val method: String, val path: String, val headers: Map<String, List<String>>, val body: String) {
        fun header(name: String) = headers.entries.firstOrNull { it.key.equals(name, true) }?.value?.single()
    }

    /** Independent method/path/body expectations and published example responses, over a real loopback socket. */
    private fun contract(examples: List<Expected>, auth: Auth = Auth(), block: suspend (ProfileApi) -> Unit): List<Recorded> {
        val seen = mutableListOf<Recorded>()
        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val executor = Executors.newSingleThreadExecutor()
        val worker = executor.submit {
            for (call in examples) server.accept().use { socket ->
                socket.soTimeout = 5_000
                val input = DataInputStream(socket.getInputStream().buffered())
                // HTTP/1 headers are ASCII; body length counts UTF-8 bytes.
                @Suppress("DEPRECATION")
                fun line() = requireNotNull(input.readLine())
                val (method, path) = line().split(' ')
                val headers = mutableMapOf<String, List<String>>()
                var header = line()
                while (header.isNotEmpty()) {
                    headers[header.substringBefore(':').lowercase()] = listOf(header.substringAfter(':').trim())
                    header = line()
                }
                val data = ByteArray(headers["content-length"]?.single()?.toInt() ?: 0)
                input.readFully(data)
                seen += Recorded(method, path, headers, data.toString(Charsets.UTF_8))
                val body = when (call.status) {
                    204 -> ""
                    401 -> """{"error":"SESSION_INVALID","message":"unused","requestId":"diagnostic"}"""
                    else -> checkNotNull(javaClass.getResourceAsStream("/wire-examples/${call.fixture}.json")).bufferedReader().use { it.readText() }
                }.toByteArray()
                val statusLine = "HTTP/1.1 ${call.status} Reply\r\nConnection: close\r\nContent-Length: ${body.size}\r\n\r\n"
                socket.getOutputStream().apply { write(statusLine.toByteArray()); write(body); flush() }
            }
        }
        try {
            runBlocking { block(ProfileApi.live("http://127.0.0.1:${server.localPort}", auth) { auth.expired++ }) }
            worker.get(5, java.util.concurrent.TimeUnit.SECONDS)
        } finally {
            server.close()
            executor.shutdownNow()
        }
        assertEquals(examples.size, seen.size)
        examples.zip(seen).forEach { (want, got) ->
            assertEquals(want.method, got.method)
            assertEquals("/api/" + want.path, got.path)
            assertNotNull(UUID.fromString(got.header("X-Request-Id")))
            if (want.input == null) assertTrue(got.body.isEmpty()) else {
                assertTrue(got.header("Content-Type")!!.startsWith("application/json"))
                assertEquals(Json.parseToJsonElement(want.input), Json.parseToJsonElement(got.body))
            }
        }
        return seen
    }

    @Test fun F02_live_all_26_routes_decode_the_documented_wire_contract() {
        val steps = """{"steps":[{"stepNo":1,"questionId":"q","type":"PK-T1","itemId":"i","isCorrect":null,"elapsedMs":5,"isRepeat":false}]}"""
        val control = """{"learningMode":"free","funDailyMinutes":0,"allowedWindow":null,"studyBeforePlay":false,"separateWeekend":false,"weekend":{"funDailyMinutes":0,"studyBeforePlay":false},"appDailyMinutes":0}"""
        val examples = listOf(
            Expected("GET","profile","get_profile"), Expected("PUT","profile","put_profile","""{"nickname":"小禾"}"""),
            Expected("POST","onboarding/1","post_onboarding_step","""{"grade":4}"""),
            Expected("GET","config","get_config"), Expected("GET","textbooks","get_textbooks"), Expected("GET","plan/today","get_plan_today"),
            Expected("POST","practice/sessions","post_practice_sessions","""{"type":"onboarding"}"""),
            Expected("PUT","practice/sessions/$sessionId/progress","put_practice_sessions_id_progress",steps),
            Expected("POST","practice/sessions/$sessionId/settle","post_practice_sessions_id_settle","{}"),
            Expected("GET","vocab/park","get_vocab_unitid"), Expected("GET","streak","get_streak"), Expected("GET","sprites","get_sprites"),
            Expected("PUT","sprites/active","put_sprites_active","""{"spriteId":"$spriteId"}"""), Expected("GET","sprites/dex","get_sprites_dex"),
            Expected("POST","sprites/exchange","post_sprites_exchange","""{"materialSpriteIds":["a","b","c"],"targetCardNo":130}"""),
            Expected("GET","balls","get_balls"), Expected("GET","fun/permission","get_fun_permission"), Expected("POST","fun/runs","post_fun_runs","{}"),
            Expected("POST","fun/runs/$runId/captures","post_fun_runs_id_captures","""{"slot":0,"ballKind":"normal"}"""),
            Expected("POST","fun/runs/$runId/finish","post_fun_runs_id_finish","""{"won":null}"""),
            Expected("GET","parent/control","get_parent_control"), Expected("PUT","parent/control","put_parent_control",control),
            Expected("POST","heartbeat","post_heartbeat","{}"), Expected("POST","parent/extend","post_parent_extend","""{"minutes":15}"""),
            Expected("GET","parent/report?range=7d","get_parent_report"), Expected("POST","feedback","","""{"text":"反馈"}""",204)
        )
        val requests = contract(examples) { api ->
            assertTrue(api.profile().newUser)
            assertEquals("小禾", api.updateProfile(ProfileUpdate(nickname = "小禾")).profile.nickname)
            assertEquals(1, api.onboard(1, OnboardingInput(grade = 4)).profile.onboardingStep)
            assertEquals(60, api.config().heartbeatSeconds)
            assertEquals("example-walk-and-lunch", api.textbooks().textbooks.single().bookId)
            assertEquals("park", api.today().unit!!.unitId)
            assertEquals(sessionId, api.startPractice(PracticeStart("onboarding")).sessionId)
            assertEquals(2L, api.progress(sessionId, ProgressInput(listOf(Step(1, "q", "PK-T1", "i", null, 5, false)))).nextStepNo)
            assertEquals(30L, api.settle(sessionId).xp)
            assertEquals("park", api.vocabulary("park").unitId)
            assertEquals(7, api.streak().week.size)
            assertEquals(129, api.sprites().sprites.single().cardNo)
            assertEquals(spriteId, api.selectSprite(SpriteSelection(spriteId)).spriteId)
            assertEquals(129, api.dex().cards.single().cardNo)
            assertEquals(130, api.exchange(ExchangeOrder.confirmed(listOf("a","b","c"),130)).cardNo)
            assertEquals(2, api.balls().advanced)
            assertEquals("OUT_OF_WINDOW", api.permission().reason)
            assertEquals(runId, api.startRun().runId)
            assertTrue(api.capture(runId, CaptureInput(0,"normal")).hit)
            assertEquals(132, api.finish(runId, FinishInput(null)).sprites.single().cardNo)
            assertEquals("custom", api.updateParentControl(api.parentControl()).learningMode)
            assertTrue(api.heartbeat().needsRest)
            assertFalse(api.extend(ExtendInput(15)).needsRest)
            assertEquals(129, api.report().today.newSprites.single().cardNo)
            api.feedback(FeedbackInput("反馈"))
        }
        assertEquals(26, requests.size)
        assertTrue(requests.all { it.header("X-User-Id") == "20301" && it.header("Authorization") == null })
        assertTrue(requests.all { it.header("X-Experiment-Group") == "control" })
        assertEquals(26, requests.map { it.header("X-Request-Id") }.toSet().size)
        assertEquals(1, requests.count { it.header("Idempotency-Key") != null })
    }

    @Test fun F02_local_group_is_preserved_on_profile_creation_and_first_onboarding_write() {
        val calls = listOf(Expected("GET","profile","get_profile"), Expected("PUT","profile","put_profile","""{"nickname":"小禾"}"""),
            Expected("POST","onboarding/1","post_onboarding_step","""{"grade":4}"""))
        suspend fun start(api: ProfileApi) {
            api.profile()
            api.updateProfile(ProfileUpdate(nickname="小禾"))
            api.onboard(1, OnboardingInput(grade=4))
        }
        assertTrue(contract(calls, Auth(Identity.Local("20301","control")), ::start)
            .all { it.header("X-Experiment-Group") == "control" })
        for (identity in listOf(Identity.Local("20301"),Identity.Bearer("demo", "student"))) {
            assertTrue(contract(calls, Auth(identity), ::start).all { it.header("X-Experiment-Group") == null })
        }
    }

    @Test fun F02_401_refresh_once_preserves_exchange_key_payload_and_diagnostic_id() {
        val request = Expected("POST","sprites/exchange","post_sprites_exchange","""{"materialSpriteIds":["first"],"targetCardNo":130}""")
        val auth = Auth(Identity.Bearer("initial", "student"))
        val order = ExchangeOrder.confirmed(listOf("first"),130)
        val seen = contract(listOf(request.copy(status=401), request, request),auth) { api ->
            api.exchange(order)
            api.exchange(order) // caller retries after losing a receipt
        }
        assertEquals(1,auth.refreshed)
        assertEquals(listOf("Bearer initial","Bearer updated","Bearer initial"),seen.map { it.header("Authorization") })
        assertTrue(seen.all { it.header("X-User-Id") == null && it.header("Idempotency-Key") == order.key })
        assertEquals(seen[0].header("X-Request-Id"),seen[1].header("X-Request-Id"))
        assertNotEquals(order.key,ExchangeOrder.confirmed(listOf("first"),130).key)
    }

    @Test fun F02_second_401_returns_login_action_with_server_request_id() {
        val forbidden = Expected("GET","config","",status=401)
        val auth = Auth()
        contract(listOf(forbidden,forbidden),auth) { api ->
            val failure = runCatching { api.config() }.exceptionOrNull() as ApiFailure
            assertEquals(ErrorAction.SIGN_IN,failure.action)
            assertEquals("diagnostic",failure.requestId)
        }
        assertEquals(1,auth.refreshed)
    }

    @Test fun F03_final_401_expires_the_bound_session_on_post_login_requests() {
        val denied = Expected("GET", "streak", "", status = 401)
        for (canRefresh in listOf(false, true)) {
            val auth = Auth(canRefresh = canRefresh)
            contract(List(if (canRefresh) 2 else 1) { denied }, auth) { api ->
                val failure = runCatching { api.streak() }.exceptionOrNull() as ApiFailure
                assertEquals(401, failure.status)
            }
            assertEquals(1, auth.refreshed)
            assertEquals(1, auth.expired)
        }
    }

    @Test fun F02_errors_route_by_status_and_code_with_distinct_exchange_messages() {
        val materials = listOf("NOT_OWNED","CONSUMED","LEVEL","XP","ACTIVE","RARITY","COUNT","LAST_COPY").map { "MATERIAL_$it" }
        val targets = listOf("TARGET_RARITY","TARGET_UNSEEN","TARGET_OWNED")
        val exchange = (materials + targets).map { ApiFailure(400,it,"id") }
        assertTrue(exchange.all { it.action == ErrorAction.REFRESH_COLLECTION })
        assertEquals(11,exchange.map { it.messageRes }.distinct().size)
        for (code in listOf("STRICT_DAY","OUT_OF_WINDOW","FUN_TIME_USED_UP","STUDY_FIRST"))
            assertEquals(ErrorAction.SHOW_RESTRICTION,ApiFailure(403,code,"id").action)
        assertEquals(ErrorAction.ACCOUNT_DISABLED,ApiFailure(403,"BANNED","id").action)
        assertEquals(ErrorAction.HIDE_FEATURE,ApiFailure(403,"FEATURE_NOT_AVAILABLE","id").action)
        assertEquals(ErrorAction.COMPLETE_PLAN,ApiFailure(409,"PLAN_NOT_DONE","id").action)
        assertEquals(ErrorAction.REFRESH_COLLECTION,ApiFailure(409,"IDEMPOTENCY_CONFLICT","id").action)
        assertEquals(ErrorAction.RETRY,ApiFailure(503,"DEPENDENCY_UNAVAILABLE","id").action)
        assertEquals(ErrorAction.REPORT_ERROR,ApiFailure(400,"BAD_REQUEST","id").action)
    }

    @Test fun F02_three_wire_names_decode_to_cardNo() {
        val live = listOf(Expected("GET","sprites","get_sprites"),Expected("GET","sprites/dex","get_sprites_dex"),
            Expected("POST","fun/runs","post_fun_runs","{}"))
        contract(live) { api ->
            assertEquals(129,api.sprites().sprites.single().cardNo)
            assertEquals(129,api.dex().cards.single().cardNo)
            assertEquals(132,api.startRun().encounters.first().cardNo)
        }
    }
}
