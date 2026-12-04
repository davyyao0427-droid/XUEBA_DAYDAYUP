package cn.xueba.client.core.assets

import java.io.File
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class F02AssetTest {
    private val assets = File(requireNotNull(System.getProperty("actors")))

    // Atlas hashes and south-facing frame rectangles are from the three forest source sheets.
    private fun assertSprite(cardNo: Int, motion: SpriteMotion, elapsedMs: Long, expectedX: Int, expected: String) {
        val dir = assets.resolve("actors/sprites/$cardNo")
        val clips = dir.resolve("frames.tsv").reader().use(FrameSequence::read)
        val frame = clips.getValue(motion).at(elapsedMs)
        assertEquals(listOf(expectedX, 0, 64, 64), listOf(frame.x, frame.y, frame.width, frame.height))
        val bytes = dir.resolve("atlas.png").readBytes()
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        assertEquals(expected, hash)
    }

    @Test fun f02IdleSprite129() = assertSprite(129, SpriteMotion.Idle, 180, 64,
        "d00d925c2f8e7423e7531bdb65a44a5e97cd7c2757ac602b91423bb5dc466850")

    @Test fun f02HappySprite130() = assertSprite(130, SpriteMotion.Happy, 200, 384,
        "cced1ec4832d01dabea4f48cab96b6499f95f7ad9dfc93248a9ef6ab6635e86a")

    @Test fun f02EncouragingSprite132() = assertSprite(132, SpriteMotion.Encourage, 360, 832,
        "1cc612b43368624792d7f662b7a0ac1ad340446fabb6a3b292be1bcb3348ed17")

    @Test fun f02LoopBoundaryAndTrainerIdentity() {
        for (skin in listOf("classic", "knight")) {
            for (id in listOf("blue", "orange", "green", "purple")) {
                val dir = assets.resolve("actors/trainers/$skin/$id")
                assertArrayEquals(byteArrayOf(-119, 80, 78, 71), dir.resolve("thumbnail.png").readBytes().copyOf(4))
                val clips = dir.resolve("frames.tsv").reader().use(FrameSequence::read)
                val seq = clips.getValue(SpriteMotion.Idle)
                assertEquals(seq.frames.first(), seq.at(seq.frames.sumOf { it.durationMs.toLong() }))
                assertEquals(seq.frames.last(), seq.at(seq.frames.sumOf { it.durationMs.toLong() } - 1))
            }
        }
    }
}
