package cn.xueba.client

import android.app.Activity
import cn.xueba.client.core.network.Analytics
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import cn.xueba.client.game.ForestHost
import cn.xueba.client.game.LaunchStore
import com.cocos.lib.R as ForestR
import kotlinx.serialization.json.*

private const val LOCAL_USER_ID = "20201"

@Composable
internal fun ForestDebugButton(modifier: Modifier) {
    val activity = LocalContext.current as Activity
    var playing by rememberSaveable { mutableStateOf(false) }
    var interrupted by rememberSaveable { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        LaunchStore(activity.filesDir).clear()
        interrupted = result.resultCode != Activity.RESULT_OK
        playing = false
    }
    Button(modifier = modifier, enabled = !playing, onClick = {
        if (playing) return@Button
        playing = true
        try {
            val intent = ForestHost.intent(activity, debugLaunch(activity), refresh = { LOCAL_USER_ID },
                report = Analytics::forestEvent)
            launcher.launch(intent)
        } catch (_: Exception) {
            LaunchStore(activity.filesDir).clear()
            playing = false
            interrupted = true
        }
    }) { Text(stringResource(ForestR.string.forest_debug_start)) }
    if (interrupted) {
        AlertDialog(onDismissRequest = { interrupted = false },
            text = { Text(stringResource(ForestR.string.forest_interrupted)) },
            confirmButton = { TextButton(onClick = { interrupted = false }) {
                Text(stringResource(ForestR.string.forest_back_home))
            } })
    }
}

private fun debugLaunch(activity: Activity) = buildJsonObject {
    put("userId", LOCAL_USER_ID)
    put("session", LOCAL_USER_ID)
    put("apiBase", BuildConfig.API_BASE_URL)
    put("entry", "forest")
    put("trainerId", "blue")
    put("skinId", "classic")
    putJsonObject("activeSprite") { put("cardNo", 129); put("level", 1) }
    deviceInfo(activity).forEach { (key, value) -> put(key, value) }
}
