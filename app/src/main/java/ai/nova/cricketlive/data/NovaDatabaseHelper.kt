package ai.nova.cricketlive.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

class NovaDatabaseHelper(context: Context) : SQLiteOpenHelper(context, "nova_cricket.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS matches (
                id TEXT PRIMARY KEY,
                json_data TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS matches")
        onCreate(db)
    }

    fun upsertMatch(id: String, jsonData: String) {
        val cv = ContentValues().apply {
            put("id", id)
            put("json_data", jsonData)
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("matches", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getMatch(id: String): String? {
        readableDatabase.rawQuery("SELECT json_data FROM matches WHERE id = ?", arrayOf(id)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }
}
