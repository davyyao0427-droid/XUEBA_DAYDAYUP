package cn.xueba.client.core.network

import java.io.BufferedInputStream
import java.io.Closeable
import java.io.EOFException
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking

/** The embedded forest uses HTTP even when the native UI selects its local simulated account. */
class ForestFakeEndpoint(private val api: ProfileApi) : Closeable {
    private val listener = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
    val baseUrl = "http://127.0.0.1:${listener.localPort}"
    val session: String = UUID.randomUUID().toString()

    init {
        thread(name = "forest-fake-http", isDaemon = true) {
            while (!listener.isClosed) {
                try {
                    listener.accept().use { socket -> serve(socket) }
                } catch (_: IOException) {
                    // The game can disconnect before reading its receipt; a retry uses the same slot.
                }
            }
        }
    }

    override fun close() = listener.close()

    private fun serve(socket: Socket) {
        socket.soTimeout = 3000
        val input = socket.getInputStream().buffered()
        val (status, json) = try {
            val request = input.line().split(' ')
            require(request.size == 3)
            val headers = buildMap {
                var line = input.line()
                while (line.isNotEmpty()) {
                    require(size < 32 && ':' in line)
                    put(line.substringBefore(':').lowercase(), line.substringAfter(':').trim())
                    line = input.line()
                }
            }
            if (headers["authorization"] != "Bearer $session") throw ApiFailure(401, "UNAUTHENTICATED", "")
            val length = headers["content-length"]?.toInt() ?: 0
            require(length in 0..1024)
            val bytes = ByteArray(length)
            java.io.DataInputStream(input).readFully(bytes)
            200 to runBlocking { route(request[0], request[1], bytes.toString(Charsets.UTF_8)) }
        } catch (e: ApiFailure) {
            e.status to """{"error":"${e.code}"}"""
        } catch (_: IllegalArgumentException) {
            400 to """{"error":"BAD_REQUEST"}"""
        }
        val bytes = json.toByteArray(Charsets.UTF_8)
        val output = socket.getOutputStream()
        output.write(("HTTP/1.1 $status " + (if (status == 200) "OK" else "Error") +
            "\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\n\r\n").toByteArray())
        output.write(bytes)
        output.flush()
    }

    private fun BufferedInputStream.line(): String = buildString {
        while (true) {
            val byte = read()
            if (byte == -1) throw EOFException()
            if (byte == 10) break
            require(length < 4096)
            if (byte != 13) append(byte.toChar())
        }
    }

    private suspend fun route(method: String, path: String, body: String): String {
        return when ("$method $path") {
            "GET /api/sprites/dex" -> wireJson.encodeToString(Dex.serializer(), api.dex())
            "POST /api/plaza/join" -> {
                val profile = api.profile().profile
                if (!profile.companionsEnabled) throw ApiFailure(403, "FEATURE_NOT_AVAILABLE", "")
                if (profile.activeSprite == null) throw ApiFailure(400, "BAD_REQUEST", "")
                val permission = api.permission()
                if (!permission.allowed) throw ApiFailure(403, permission.reason ?: "FORBIDDEN", "")
                """{"offline":true}"""
            }
            "GET /api/balls" -> wireJson.encodeToString(Balls.serializer(), api.balls())
            "POST /api/fun/runs" -> wireJson.encodeToString(FunRun.serializer(), api.startRun())
            else -> {
                val match = RUN_ACTION.matchEntire(path)
                if (method != "POST" || match == null) throw ApiFailure(404, "NOT_FOUND", "")
                val (id, action) = match.destructured
                if (action == "captures") {
                    val input = wireJson.decodeFromString<CaptureInput>(body)
                    wireJson.encodeToString(CaptureResult.serializer(), api.capture(id, input))
                } else {
                    val input = wireJson.decodeFromString<FinishInput>(body)
                    wireJson.encodeToString(FinishResult.serializer(), api.finish(id, input))
                }
            }
        }
    }

    private companion object {
        val RUN_ACTION = Regex("/api/fun/runs/([a-f0-9]{32})/(captures|finish)")
    }
}
