package cn.xueba.client.game

import android.graphics.Color
import android.graphics.PorterDuff
import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.os.Bundle
import android.os.Process
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import com.cocos.lib.CocosHelper
import com.cocos.lib.CocosJavascriptJavaBridge
import com.cocos.lib.CocosActivity
import com.cocos.lib.R
import kotlinx.serialization.json.JsonObject
import cn.xueba.client.core.ui.R as ThemeR
import cn.xueba.client.core.assets.PackagedMedia

class ForestActivity : CocosActivity(), ForestActions {
    private val launchStore by lazy { LaunchStore(filesDir) }
    private val host by lazy { HostClient(intent.extras?.getBinder(HOST_KEY)) { if (!isFinishing && !isDestroyed) quit("normal", null) } }
    private var loading: View? = null
    private val hostConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, service: IBinder) = Unit
        override fun onServiceDisconnected(name: ComponentName) = Unit
    }
    private var ready = false
    internal val protocol = BridgeProtocol(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        ForestBridge.activity = this
        super.onCreate(savedInstanceState)
        bindService(Intent(this, GameHostService::class.java), hostConnection, BIND_AUTO_CREATE)
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::backToForestMenu)
        }
        val overlay = layoutInflater.inflate(R.layout.forest_loading, null)
        loading = overlay
        val ink = getColor(ThemeR.color.design_text)
        overlay.findViewById<ImageView>(R.id.loading_woods).setColorFilter(
            Color.argb(110, Color.red(ink), Color.green(ink), Color.blue(ink)), PorterDuff.Mode.SRC_ATOP)
        val sprite = overlay.findViewById<ImageView>(R.id.loading_sprite)
        val card = intent.getIntExtra(LOADING_CARD, 129)
        sprite.setImageBitmap(PackagedMedia(assets).spriteThumbnail(card))
        addContentView(overlay, ViewGroup.LayoutParams(-1, -1))
        // Two poses per second keep the loading window quiet during native shader compilation.
        val hop = resources.getDimension(ThemeR.dimen.spacing_xs)
        sprite.post(object : Runnable {
            override fun run() {
                if (ready || loading !== overlay || isFinishing || isDestroyed) return
                sprite.translationY = if (sprite.translationY == 0f) -hop else 0f
                sprite.postDelayed(this, 500L)
            }
        })
    }

    private fun showStage(stage: Int) {
        val fill = loading?.findViewById<View>(R.id.loading_stage) ?: return
        val params = fill.layoutParams as LinearLayout.LayoutParams
        params.weight = stage.toFloat()
        fill.layoutParams = params
    }

    internal fun consume(): String {
        val launch = launchStore.consume()
        runOnUiThread { if (!ready) showStage(2) }
        return launch.toString()
    }

    internal fun ready() = runOnUiThread {
        val overlay = loading ?: return@runOnUiThread
        if (ready || isFinishing || isDestroyed) return@runOnUiThread
        ready = true
        showStage(3)
        overlay.animate().alpha(0f).setDuration(220L).withEndAction {
            (overlay.parent as? ViewGroup)?.removeView(overlay)
            loading = null
        }.start()
    }

    internal fun failed() = runOnUiThread { setResult(Activity.RESULT_CANCELED); finish() }

    override fun refreshSession() = host.refresh()
    override fun report(name: String, params: JsonObject) = host.report(name, params)
    override fun vibrate(ms: Long) {
        if (ms > 0L) getSystemService(Vibrator::class.java)?.vibrate(
            VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
    }
    override fun keepAwake(on: Boolean) = runOnUiThread {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (on) window.addFlags(flag) else window.clearFlags(flag)
    }
    override fun quit(reason: String, runId: String?) = runOnUiThread {
        setResult(Activity.RESULT_OK, Intent().putExtra("reason", reason).putExtra("runId", runId))
        finish()
    }
    @Deprecated("Cocos GameActivity uses the platform back callback")
    override fun onBackPressed() = backToForestMenu()

    // GameActivity forwards hardware keys directly to the game surface, including Back.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) backToForestMenu()
        return true
    }

    private fun backToForestMenu() {
        if (ready) {
            CocosHelper.runOnGameThread { CocosJavascriptJavaBridge.evalString("if (globalThis.xuebaForestBack) globalThis.xuebaForestBack()") }
        } else {
            // Wait for the first frame so an in-flight opening request gets its finish path.
            loading?.announceForAccessibility(getString(R.string.forest_loading_title))
        }
    }

    override fun onStart() {
        super.onStart()
        host.visibility(true)
    }

    override fun onStop() {
        host.visibility(false)
        super.onStop()
    }

    override fun onDestroy() {
        ForestBridge.activity = null
        loading?.animate()?.cancel()
        loading = null
        unbindService(hostConnection)
        super.onDestroy()
        // finish() has already delivered the result to ActivityTaskManager.
        if (isFinishing) Process.killProcess(Process.myPid())
    }
}

object ForestBridge {
    @Volatile internal var activity: ForestActivity? = null
    @JvmStatic fun consumeLaunch(): String = try {
        activity?.consume().orEmpty()
    } catch (_: Exception) {
        ""
    }
    @JvmStatic fun sceneReady() { activity?.ready() }
    @JvmStatic fun sceneFailed() { activity?.failed() }
    @JvmStatic fun dispatch(message: String): String =
        activity?.protocol?.dispatch(message) ?: """{"ok":false,"error":"unavailable"}"""
}
