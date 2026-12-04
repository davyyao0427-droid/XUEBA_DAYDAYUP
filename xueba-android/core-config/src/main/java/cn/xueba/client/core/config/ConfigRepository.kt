package cn.xueba.client.core.config

import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.AppConfig
import cn.xueba.client.core.network.ProfileApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/** Use one file per configured endpoint/source. Never reuse local fixtures for a live account. */
class ConfigRepository(private val api: ProfileApi, private val file: File) {
    private val lock = Mutex()

    suspend fun load(): AppConfig = withContext(Dispatchers.IO) {
        lock.withLock {
            val config = try {
                api.config()
            } catch (offline: IOException) {
                return@withLock cached() ?: throw offline
            } catch (failure: ApiFailure) {
                if (failure.status != 503) throw failure
                return@withLock cached() ?: throw failure
            }
            val directory = file.absoluteFile.parentFile!!
            directory.mkdirs()
            val pending = File.createTempFile("config-", ".json", directory)
            try {
                pending.writeText(config.toJson())
                Files.move(pending.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } finally {
                pending.delete()
            }
            config
        }
    }

    private fun cached(): AppConfig? = runCatching { AppConfig.fromJson(file.readText()) }.getOrNull()
}
