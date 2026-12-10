package cn.xueba.client.game

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder

/** The game's binding keeps the main process available for heartbeats and session refresh. */
class GameHostService : Service() {
    private val binder = Binder()
    override fun onBind(intent: Intent): IBinder = binder
}
