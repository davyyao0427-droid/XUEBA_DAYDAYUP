package cn.xueba.client.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okio.BufferedSink
import retrofit2.Retrofit
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.HeaderMap
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Url
import java.util.concurrent.TimeUnit
import java.net.URI
import java.util.UUID

sealed interface Identity {
    class Local(val userId: String, val experimentGroup: String? = null) : Identity {
        init {
            require(userId.toLongOrNull()?.let { it > 0 } == true)
            require(experimentGroup in setOf(null, "full", "control"))
        }
    }
    class Bearer(val session: String, val accountId: String) : Identity
}

interface IdentityProvider {
    fun current(): Identity
    fun refresh(): Identity?
}

@Serializable
private data class ErrorBody(val error: String, val requestId: String? = null)

private interface ProfileRoutes {
    @GET suspend fun get(@Url path: String, @HeaderMap headers: Map<String, String>): Response<ResponseBody>
    @PUT suspend fun put(@Url path: String, @HeaderMap headers: Map<String, String>, @Body body: RequestBody): Response<ResponseBody>
    @POST suspend fun post(@Url path: String, @HeaderMap headers: Map<String, String>, @Body body: RequestBody): Response<ResponseBody>
}

// A fresh body is constructed for our explicit 401 retry. No automatic replay of mutation requests.
private class JsonBody(value: String) : RequestBody() {
    private val bytes = value.toByteArray(Charsets.UTF_8)
    override fun contentType() = "application/json; charset=utf-8".toMediaType()
    override fun contentLength(): Long = bytes.size.toLong()
    override fun isOneShot() = true
    override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
}

internal class HttpClient(baseUrl: String, private val identities: IdentityProvider, private val sessionExpired: () -> Unit) {
    private val routes: ProfileRoutes
    init {
        val uri = URI(baseUrl)
        require(uri.scheme in setOf("http", "https") && !uri.host.isNullOrBlank() && uri.userInfo == null &&
            uri.query == null && uri.fragment == null) { "Invalid API base URL" }
        routes = Retrofit.Builder().baseUrl(baseUrl.trimEnd('/') + "/").client(client).build().create(ProfileRoutes::class.java)
    }

    suspend fun execute(method: String, path: String, body: String?, key: String?): String = withContext(Dispatchers.IO) {
        val id = UUID.randomUUID().toString()
        try {
            send(method, path, body, key, id, identities.current())
        } catch (error: ApiFailure) {
            if (error.status != 401) throw error
            val refreshed = identities.refresh()
            if (refreshed == null) {
                sessionExpired()
                throw error
            }
            try {
                send(method, path, body, key, id, refreshed)
            } catch (retryError: ApiFailure) {
                if (retryError.status == 401) sessionExpired()
                throw retryError
            }
        }
    }

    private suspend fun send(method: String, path: String, body: String?, key: String?, id: String, identity: Identity): String {
        val headers = mutableMapOf("Accept" to "application/json", "X-Request-Id" to id)
        when (identity) {
            is Identity.Local -> {
                headers["X-User-Id"] = identity.userId
                // The first write (profile update or onboarding step 1) persists the group.
                identity.experimentGroup?.let { headers["X-Experiment-Group"] = it }
            }
            is Identity.Bearer -> headers["Authorization"] = "Bearer " + identity.session
        }
        key?.let { headers["Idempotency-Key"] = it }
        val endpoint = path.removePrefix("/")
        val response = when (method) {
            "GET" -> routes.get(endpoint, headers)
            "PUT" -> routes.put(endpoint, headers, JsonBody(requireNotNull(body)))
            "POST" -> routes.post(endpoint, headers, JsonBody(requireNotNull(body)))
            else -> error("Unsupported HTTP method")
        }
        if (response.isSuccessful) return response.body()?.use { it.string() }.orEmpty()
        val error = response.errorBody()?.use {
            val raw = it.string()
            runCatching { wireJson.decodeFromString<ErrorBody>(raw) }.getOrNull()
        }
        throw ApiFailure(response.code(), error?.error ?: "HTTP_ERROR", response.headers()["X-Request-Id"] ?: error?.requestId ?: id)
    }

    private companion object {
        val client = OkHttpClient.Builder()
            .retryOnConnectionFailure(false)
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .build()
    }
}
