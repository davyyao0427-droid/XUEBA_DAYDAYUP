package cn.xueba.client.core.ui

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private fun openGate(context: Context): ParentGate {
    val prefs = context.getSharedPreferences("parent_verification", Context.MODE_PRIVATE)
    val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    val failures = prefs.getInt("failures", 0)
    val savedDeadline = prefs.getLong("unlock_at", 0)
    // elapsedRealtime starts at zero on a new boot; a previous lock expires after at most 30s of uptime.
    val deadline = if (savedDeadline != 0L && prefs.getInt("boot", boot) != boot) ParentGate.LOCK_MS else savedDeadline
    return ParentGate(Attempts(failures, deadline), SystemClock::elapsedRealtime) { state ->
        prefs.edit().putInt("failures", state.failures)
            .putLong("unlock_at", state.unlockAt).putInt("boot", boot).apply()
    }
}

@Composable
fun ParentVerificationDialog(onDismiss: () -> Unit, onVerified: () -> Unit) {
    val context = LocalContext.current
    val gate = remember(context) { openGate(context) }
    var matched by remember(gate) { mutableIntStateOf(0) }
    var seconds by remember(gate) { mutableIntStateOf(gate.remainingSeconds()) }
    var wrong by remember { mutableStateOf(false) }
    LaunchedEffect(gate, seconds > 0) {
        while (seconds > 0) {
            delay(200)
            seconds = gate.remainingSeconds()
        }
    }
    XuebaDialog(stringResource(R.string.ui_parent_title), onDismiss) {
        val digits = stringArrayResource(R.array.ui_chinese_digits)
        val (a, b, c) = gate.instruction.map { digits[it - 1] }
        val instruction = stringResource(R.string.ui_parent_instruction, a, b, c)
        Text(if (seconds > 0) stringResource(R.string.ui_parent_wait, seconds) else instruction,
            Modifier.background(colorResource(R.color.design_accent).copy(alpha = .34f), CircleShape)
                .padding(horizontal = dimensionResource(R.dimen.spacing_md), vertical = dimensionResource(R.dimen.spacing_xs)),
            fontSize = typeSize(R.dimen.typography_button), fontWeight = FontWeight.Bold,
            color = colorResource(if (seconds > 0) R.color.design_error else R.color.design_text))
        if (wrong) Text(stringResource(R.string.ui_parent_wrong), fontSize = typeSize(R.dimen.typography_caption),
            color = colorResource(R.color.design_error))
        Row(horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_sm))) {
            repeat(3) { i ->
                val color = colorResource(if (i < matched) R.color.design_accent else R.color.design_surface)
                Spacer(Modifier.size(dimensionResource(R.dimen.spacing_md)).background(color, CircleShape)
                    .border(1.dp, colorResource(R.color.design_text).copy(alpha = .5f), CircleShape))
            }
        }
        for (row in 0..2) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.spacing_xs)),
                verticalAlignment = Alignment.CenterVertically) {
                for (col in 1..3) {
                    val digit = row * 3 + col
                    XuebaPrimaryButton(stringResource(R.string.ui_digit, digit), {
                        val result = gate.press(digit)
                        matched = gate.matched
                        seconds = gate.remainingSeconds()
                        wrong = result == PressResult.Wrong
                        if (result == PressResult.Verified) onVerified()
                    }, Modifier.weight(1f), enabled = seconds == 0)
                }
            }
        }
    }
}
