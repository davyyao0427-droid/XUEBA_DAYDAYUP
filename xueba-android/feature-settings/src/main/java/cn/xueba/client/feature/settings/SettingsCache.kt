package cn.xueba.client.feature.settings

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import java.io.File
import java.io.IOException
import java.nio.file.*
import java.nio.file.attribute.BasicFileAttributes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Only Context.cacheDir is supplied. walkFileTree never follows links unless explicitly requested. */
internal class SettingsCache(private val directory: File) {
    fun bytes(): Long = visit(clear = false)
    fun clear() { visit(clear = true) }

    private fun visit(clear: Boolean): Long {
        val root = directory.toPath()
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return 0
        var bytes = 0L
        Files.walkFileTree(root, object : SimpleFileVisitor<Path>() {
            override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                if (attrs.isRegularFile) bytes += attrs.size()
                if (clear) Files.deleteIfExists(file)
                return FileVisitResult.CONTINUE
            }
            override fun visitFileFailed(file: Path, exc: IOException): FileVisitResult {
                if (exc is NoSuchFileException) return FileVisitResult.CONTINUE
                throw exc
            }
            override fun postVisitDirectory(dir: Path, exc: IOException?): FileVisitResult {
                if (exc != null && exc !is NoSuchFileException) throw exc
                if (clear && dir != root) Files.deleteIfExists(dir)
                return FileVisitResult.CONTINUE
            }
        })
        return bytes
    }
}

internal class CacheModel(private val cache: SettingsCache) : ViewModel() {
    var bytes by mutableStateOf<Long?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var cleared by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Exception?>(null)
        private set
    private val lock = Mutex()

    suspend fun refresh(clear: Boolean = false) = lock.withLock {
        busy = true
        cleared = false
        failure = null
        try {
            bytes = withContext(Dispatchers.IO) {
                if (clear) cache.clear()
                cache.bytes()
            }
            cleared = clear
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            bytes = null
            failure = e
        } finally {
            busy = false
        }
    }
}
