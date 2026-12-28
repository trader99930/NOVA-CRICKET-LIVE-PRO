package ai.nova.cricketlive.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.novaDataStore by preferencesDataStore(name = "nova_settings")

class AppDataStore(private val context: Context) {

    suspend fun save(key: String, value: String) {
        context.novaDataStore.edit { prefs ->
            prefs[stringPreferencesKey(key)] = value
        }
    }

    suspend fun load(key: String): String {
        return context.novaDataStore.data
            .map { prefs -> prefs[stringPreferencesKey(key)] ?: "" }
            .first()
    }
}
