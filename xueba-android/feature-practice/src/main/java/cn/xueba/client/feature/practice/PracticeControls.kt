package cn.xueba.client.feature.practice

import android.content.Context
import android.media.MediaPlayer
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import cn.xueba.client.core.assets.PackagedMedia
import cn.xueba.client.core.assets.R as Art
import cn.xueba.client.core.ui.R as Theme
import cn.xueba.client.core.ui.xuebaLayout
import java.io.IOException

internal class PracticeAudio(private val context: Context) {
    private val media = PackagedMedia(context.assets)
    private var active: MediaPlayer? = null

    fun play(path: String?) {
        stop()
        val player = MediaPlayer()
        usePlayer(player)
        try {
            media.audio(path).use { fd -> player.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length) }
            player.setOnPreparedListener { if (active === it) it.start() }
            player.prepareAsync()
        } catch (_: IOException) {
            stop()
        }
    }

    fun result(correct: Boolean) {
        stop()
        val player = MediaPlayer.create(context, if (correct) Art.raw.art_sfx_correct else Art.raw.art_sfx_incorrect) ?: return
        usePlayer(player)
        player.start()
    }

    private fun usePlayer(player: MediaPlayer) {
        active = player
        player.setOnCompletionListener { if (active === it) stop() }
        player.setOnErrorListener { source, _, _ ->
            if (active === source) stop()
            true
        }
    }

    fun stop() {
        active?.release()
        active = null
    }
}

@Composable internal fun rememberPracticeAudio(): PracticeAudio {
    val context = LocalContext.current.applicationContext
    val audio = remember(context) { PracticeAudio(context) }
    DisposableEffect(audio) { onDispose { audio.stop() } }
    return audio
}

@Composable internal fun Label(text: String, modifier: Modifier = Modifier, small: Boolean = false) {
    val size = dimensionResource(if (small) Theme.dimen.typography_label else Theme.dimen.typography_button)
    val sp = with(LocalDensity.current) { size.toSp() }
    Text(text, modifier, fontSize = sp, lineHeight = sp * 1.14f, fontWeight = FontWeight.Bold,
        color = colorResource(Theme.color.design_text), textAlign = TextAlign.Center)
}

@Composable internal fun Tile(modifier: Modifier = Modifier,
    color: Color = colorResource(Theme.color.design_surface),
    outline: Color? = null,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
    content: @Composable BoxScope.() -> Unit
) {
    val shape = RoundedCornerShape(dimensionResource(Theme.dimen.radii_button))
    val touch = dimensionResource(Theme.dimen.layout_min_touch_dp)
    Box(modifier.shadow(dimensionResource(Theme.dimen.shadow_card_offset_ydp), shape)
        .clip(shape).background(color)
        .then(if (outline != null) Modifier.border(2.dp, outline, shape) else Modifier)
        .then(if (onClick != null) Modifier.sizeIn(minHeight = touch, minWidth = touch)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick) else Modifier),
        contentAlignment = Alignment.Center, content = content)
}

@Composable internal fun Title(text: String) {
    val layout = xuebaLayout()
    Box(contentAlignment = Alignment.BottomCenter) {
        Box(Modifier.matchParentSize().padding(top = layout.titleSize.value.dp * .65f)
            .clip(CircleShape).background(colorResource(Theme.color.design_secondary).copy(alpha = .50f)))
        Text(text, Modifier.padding(horizontal = layout.cardPadding), color = colorResource(Theme.color.design_text),
            fontSize = layout.titleSize, fontWeight = FontWeight.Black, lineHeight = layout.titleSize * 1.08f,
            textAlign = TextAlign.Center)
    }
}

@Composable internal fun PrintedImage(path: String?, label: String?, modifier: Modifier = Modifier) {
    val assets = LocalContext.current.assets
    val bitmap = remember(assets, path) { PackagedMedia(assets).image(path).asImageBitmap() }
    Image(bitmap, label, modifier, contentScale = ContentScale.Fit)
}

@Composable internal fun Speaker(onPlay: () -> Unit, modifier: Modifier = Modifier) {
    val desc = stringResource(R.string.practice_audio)
    val ink = colorResource(Theme.color.design_text)
    Box(modifier.size(xuebaLayout().buttonHeight).clip(CircleShape).background(colorResource(Theme.color.design_accent))
        .border(1.dp, ink, CircleShape).semantics { contentDescription = desc }.testTag("f03_audio")
        .clickable(role = Role.Button, onClick = onPlay), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize(.58f)) {
            val w = size.width
            val h = size.height
            val path = Path().apply {
                moveTo(.04f*w,.38f*h); lineTo(.23f*w,.38f*h); lineTo(.48f*w,.16f*h)
                lineTo(.48f*w,.84f*h); lineTo(.23f*w,.62f*h); lineTo(.04f*w,.62f*h); close()
            }
            drawPath(path, ink)
            for (r in listOf(.38f,.60f)) {
                drawArc(ink, -46f, 92f, false, Offset(w*(.38f-r),h*(.5f-r)), Size(2*r*w,2*r*h), style = Stroke(w*.055f))
            }
        }
    }
}
