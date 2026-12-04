package cn.xueba.client.feature.practice

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.PracticeSession
import cn.xueba.client.core.network.Settlement
import cn.xueba.client.core.network.Step
import cn.xueba.client.core.network.Word
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** A row contains the issued questions, the last acknowledged cursor and the local attempts. */
@Serializable
internal data class PkEntry(
    val session: PracticeSession,
    val steps: List<Step> = emptyList(),
    val finished: Boolean = false,
    val result: Settlement? = null,
    val delivered: Boolean = false,
    val dismissed: Boolean = false,
    val failure: PkFailure? = null,
    val awaitingHomeResult: Boolean = false,
    val vocabWords: List<Word> = emptyList()
) {
    val id get() = session.sessionId
    fun withCompletion(): PkEntry {
        val complete = PracticeEngine(session, steps).question == null
        return copy(finished = complete)
    }
}

@Serializable
internal data class PkFailure(val status: Int, val code: String, val requestId: String) {
    fun apiError() = ApiFailure(status, code, requestId)
}

internal interface PkStore : java.io.Closeable {
    fun all(): List<PkEntry>
    fun put(entry: PkEntry)
    fun delete(id: String)
}

private val format = Json { ignoreUnknownKeys = true }

private class PkDatabase(context: Context) : SQLiteOpenHelper(context, "study-pk.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE rounds (
            account TEXT NOT NULL, session TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(account,session))""")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) =
        error("Unsupported PK database upgrade from $oldVersion to $newVersion")
}

internal class SqlitePkStore(context: Context, private val account: String) : PkStore {
    private val database = PkDatabase(context.applicationContext)
    override fun close() = database.close()

    override fun all(): List<PkEntry> = database.readableDatabase.query(
        "rounds", arrayOf("payload"), "account=?", arrayOf(account), null, null, "rowid"
    ).use { rows ->
        buildList {
            while (rows.moveToNext()) add(format.decodeFromString(PkEntry.serializer(), rows.getString(0)))
        }
    }

    override fun put(entry: PkEntry) {
        val values = ContentValues().apply {
            put("account", account)
            put("session", entry.id)
            put("payload", format.encodeToString(PkEntry.serializer(), entry))
        }
        database.writableDatabase.insertWithOnConflict("rounds", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            .also { check(it != -1L) { "Unable to save PK round" } }
    }

    override fun delete(id: String) {
        database.writableDatabase.delete("rounds", "account=? AND session=?", arrayOf(account, id))
    }
}
