package cn.xueba.client.core.assets

import java.io.Reader

enum class SpriteMotion { Idle, Happy, Encourage }

internal data class AtlasFrame(
    val x: Int, val y: Int, val width: Int, val height: Int, val durationMs: Int
)

internal class FrameSequence(val frames: List<AtlasFrame>) {
    private val cycleMs = frames.sumOf { it.durationMs }.toLong()
    init {
        require(frames.isNotEmpty() && frames.all {
            it.durationMs > 0 && it.x >= 0 && it.y >= 0 && it.width > 0 && it.height > 0
        })
    }

    fun at(elapsedMs: Long): AtlasFrame {
        var remainder = elapsedMs.coerceAtLeast(0L) % cycleMs
        for (frame in frames) {
            if (remainder < frame.durationMs) return frame
            remainder -= frame.durationMs
        }
        return frames.last()
    }

    companion object {
        fun read(reader: Reader): Map<SpriteMotion, FrameSequence> {
            val clips = mutableMapOf<SpriteMotion, MutableList<AtlasFrame>>()
            reader.forEachLine { line ->
                val fields = line.split('\t')
                require(fields.size == 7)
                val frame = AtlasFrame(fields[2].toInt(), fields[3].toInt(), fields[4].toInt(),
                    fields[5].toInt(), fields[6].toInt())
                clips.getOrPut(SpriteMotion.valueOf(fields[0])) { mutableListOf() }.add(frame)
            }
            return SpriteMotion.entries.associateWith { FrameSequence(clips.getValue(it)) }
        }
    }
}
