package cn.xueba.client.core.assets

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.min
import kotlin.math.roundToInt

@Composable
fun SpritePlayer(cardNo: Int, motion: SpriteMotion, contentDescription: String, modifier: Modifier = Modifier) =
    ActorPlayer("actors/sprites/$cardNo", motion, contentDescription, modifier)

@Composable
fun TrainerPlayer(trainerId: String, skinId: String, motion: SpriteMotion,
                  contentDescription: String, modifier: Modifier = Modifier) =
    ActorPlayer("actors/trainers/$skinId/$trainerId", motion, contentDescription, modifier)

private data class Sheet(val atlas: ImageBitmap, val clips: Map<SpriteMotion, FrameSequence>)

@Composable
private fun ActorPlayer(directory: String, motion: SpriteMotion, label: String, modifier: Modifier) = key(directory) {
    val assets = LocalContext.current.assets
    val sheet by produceState<Sheet?>(null, assets) {
        value = withContext(Dispatchers.IO) {
            val media = PackagedMedia(assets)
            media.sheet(directory)?.let { (atlas, clips) -> Sheet(atlas.asImageBitmap(), clips) }
                ?: Sheet(media.image(null).asImageBitmap(), emptyMap())
        }
    }
    val current = sheet
    val sequence = current?.clips?.get(motion)
    var frame by remember(sequence) { mutableStateOf(sequence?.at(0)) }
    LaunchedEffect(sequence) {
        if (sequence != null) {
            val start = withFrameMillis { it }
            while (true) withFrameMillis { frame = sequence.at(it - start) }
        }
    }
    Canvas(modifier.semantics { contentDescription = label }) {
        if (current != null) {
            val atlas = current.atlas
            val region = frame ?: AtlasFrame(0, 0, atlas.width, atlas.height, 1)
            val scale = min(size.width / region.width, size.height / region.height)
            val destination = IntSize((region.width * scale).roundToInt(), (region.height * scale).roundToInt())
            drawImage(atlas, IntOffset(region.x, region.y), IntSize(region.width, region.height),
                IntOffset(((size.width - destination.width) / 2).roundToInt(),
                    ((size.height - destination.height) / 2).roundToInt()),
                destination, filterQuality = FilterQuality.None)
        }
    }
}
