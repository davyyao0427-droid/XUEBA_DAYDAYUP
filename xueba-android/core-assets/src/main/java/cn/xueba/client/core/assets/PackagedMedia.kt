package cn.xueba.client.core.assets

import android.content.res.AssetFileDescriptor
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.IOException

/** Resolves API paths and forest IDs against the APK, including the offline fallbacks. */
class PackagedMedia(private val assets: AssetManager) {
    fun image(relativePath: String?): Bitmap = validPath(relativePath, ".png")?.let(::decode)
        ?: requireNotNull(decode("fallback/image.png"))

    fun audio(relativePath: String?): AssetFileDescriptor {
        val path = validPath(relativePath, ".mp3")
        if (path != null) {
            try {
                return assets.openFd(path)
            } catch (_: IOException) {
                // A later textbook revision can contain media absent from this APK.
            }
        }
        return assets.openFd("fallback/silence.mp3")
    }

    fun spriteThumbnail(cardNo: Int) = image("actors/sprites/$cardNo/thumbnail.png")
    fun trainerThumbnail(trainerId: String, skinId: String) =
        image("actors/trainers/$skinId/$trainerId/thumbnail.png")

    internal fun sheet(directory: String): Pair<Bitmap, Map<SpriteMotion, FrameSequence>>? {
        if (!relative.matches(directory)) return null
        return try {
            val clips = assets.open("$directory/frames.tsv").bufferedReader().use { FrameSequence.read(it) }
            decode("$directory/atlas.png")?.let { atlas -> atlas to clips }
        } catch (_: IOException) {
            null
        }
    }

    private fun decode(path: String) = try {
        assets.open(path).use { BitmapFactory.decodeStream(it) }
    } catch (_: IOException) {
        null
    }

    private fun validPath(path: String?, suffix: String) = path?.takeIf {
        it.endsWith(suffix) && relative.matches(it.removeSuffix(suffix))
    }

    private companion object {
        val relative = Regex("[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*")
    }
}
