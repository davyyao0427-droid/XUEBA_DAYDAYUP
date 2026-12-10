package cn.xueba.client.game

import android.content.Context
import android.content.Intent
import android.os.Binder
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.IBinder
import android.os.Parcel
import android.os.ResultReceiver
import kotlinx.serialization.json.*

// The capability goes directly from the host to its private activity. Credentials never enter the Intent.
internal const val LOADING_CARD = "cn.xueba.client.game.LOADING_CARD"
internal const val HOST_KEY = "cn.xueba.client.game.HOST"
private const val DESCRIPTOR = "cn.xueba.client.game.ForestHost"
private const val REFRESH = IBinder.FIRST_CALL_TRANSACTION
private const val EVENT = REFRESH + 1
private const val VISIBILITY = EVENT + 1

object ForestHost {
    fun intent(context: Context, launch: JsonObject, refresh: () -> String,
               visibility: (Boolean) -> Unit = {},
               resultScreen: ((() -> Unit)?) -> Unit = {}, report: (String, JsonObject) -> Unit): Intent {
        val main = Handler(Looper.getMainLooper())
        val link = object : Binder() {
            private val death = IBinder.DeathRecipient { main.post { visibility(false) } }
            override fun onTransact(code: Int, data: Parcel, reply: Parcel?, flags: Int): Boolean {
                if (code !in REFRESH..VISIBILITY) return super.onTransact(code, data, reply, flags)
                data.enforceInterface(DESCRIPTOR)
                when (code) {
                    VISIBILITY -> {
                        val visible = data.readInt() != 0
                        val process = requireNotNull(data.readStrongBinder())
                        // A killed game process receives no onStop callback.
                        main.post {
                            if (visible) {
                                try {
                                    process.linkToDeath(death, 0)
                                    visibility(true)
                                } catch (_: android.os.DeadObjectException) {
                                    visibility(false)
                                }
                            } else {
                                runCatching { process.unlinkToDeath(death, 0) }
                                visibility(false)
                            }
                        }
                    }
                    REFRESH -> {
                        val fresh = refresh()
                        reply?.writeNoException()
                        reply?.writeString(fresh)
                    }
                    EVENT -> {
                        val name = requireNotNull(data.readString())
                        val json = kotlinx.serialization.json.Json.parseToJsonElement(requireNotNull(data.readString()))
                        if (name == "fun_end") {
                            val receiver = ResultReceiver.CREATOR.createFromParcel(data)
                            main.post { resultScreen { receiver.send(0, null) } }
                        } else if (name == "fun_start_request" || name == "plaza_settlement_choice") {
                            main.post { resultScreen(null) }
                        }
                        report(name, json as JsonObject)
                        reply?.writeNoException()
                    }
                }
                return true
            }
        }
        LaunchStore(context.filesDir).write(launch)
        return Intent(context, ForestActivity::class.java).apply {
            putExtra(LOADING_CARD, launch.getValue("activeSprite").jsonObject.getValue("cardNo").jsonPrimitive.int)
            putExtras(Bundle().apply { putBinder(HOST_KEY, link) })
        }
    }
}

internal class HostClient(private val binder: IBinder?, onRestAfterRound: () -> Unit) {
    private fun <T> transact(code: Int, write: (Parcel) -> Unit, read: (Parcel) -> T): T {
        val data = Parcel.obtain()
        val reply = Parcel.obtain()
        try {
            data.writeInterfaceToken(DESCRIPTOR)
            write(data)
            check(binder?.transact(code, data, reply, 0) == true)
            reply.readException()
            return read(reply)
        } finally {
            data.recycle()
            reply.recycle()
        }
    }

    private val returnToHost = object : ResultReceiver(Handler(Looper.getMainLooper())) {
        override fun onReceiveResult(resultCode: Int, resultData: Bundle?) = onRestAfterRound()
    }
    private val process = Binder()
    fun visibility(visible: Boolean) {
        val data = Parcel.obtain()
        try {
            data.writeInterfaceToken(DESCRIPTOR)
            data.writeInt(if (visible) 1 else 0)
            data.writeStrongBinder(process)
            binder?.transact(VISIBILITY, data, null, IBinder.FLAG_ONEWAY)
        } catch (_: android.os.DeadObjectException) {
            // The host was reclaimed. No account remains there to receive heartbeats.
        } finally {
            data.recycle()
        }
    }

    fun refresh(): String = transact(REFRESH, {}, { checkNotNull(it.readString()) })
    fun report(name: String, params: JsonObject) = transact(EVENT, {
        it.writeString(name)
        it.writeString(params.toString())
        if (name == "fun_end") returnToHost.writeToParcel(it, 0)
    }, {})
}
