package cn.xueba.client.core.config

import cn.xueba.client.core.network.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class F02ConfigTest {
    @get:Rule val folder = TemporaryFolder()
    @Test fun F02_refresh_persists_reloads_and_rejects_untrusted_or_corrupt_cache() = runBlocking {
        val fake = ProfileApi.fake(FakeScenario.NEW_USER)
        val path = File(folder.root,"service/config.json")
        val fresh = ConfigRepository(fake,path).load()
        assertEquals(1,fresh.version)
        fun unavailable(error: Exception) = object : ProfileApi by fake {
            override suspend fun config(): AppConfig = throw error
        }
        val offline = ConfigRepository(unavailable(IOException("offline")),path)
        assertEquals(fresh,offline.load())
        assertEquals(fresh,ConfigRepository(unavailable(ApiFailure(503,"DEPENDENCY_UNAVAILABLE","1")),path).load())
        assertEquals(401,(runCatching { ConfigRepository(unavailable(ApiFailure(401,"SESSION_INVALID","2")),path).load() }.exceptionOrNull() as ApiFailure).status)
        path.writeText("{")
        assertTrue(runCatching { offline.load() }.exceptionOrNull() is IOException)
    }
}
