package com.goldsniper.pro.data.cfd

import android.content.Context
import com.goldsniper.pro.domain.cfd.signal.CfdAnalysisRecord
import com.goldsniper.pro.domain.cfd.signal.CfdHistoryStore
import org.json.JSONArray

/**
 * Persistance de l'historique CFD dans des préférences dédiées.
 * Volontairement hors de la base Room GOLD : aucune migration, aucun risque pour le journal.
 */
class PrefsCfdHistoryStore(context: Context) : CfdHistoryStore {

    private val prefs = context.getSharedPreferences("cfd_diagnostic_history", Context.MODE_PRIVATE)

    override fun load(): List<CfdAnalysisRecord> = runCatching {
        val raw = prefs.getString(KEY, null) ?: return emptyList()
        val array = JSONArray(raw)
        (0 until array.length()).map { CfdAnalysisRecord.fromJson(array.getJSONObject(it)) }
    }.getOrElse { emptyList() }

    override fun save(records: List<CfdAnalysisRecord>) {
        val array = JSONArray()
        records.forEach { array.put(it.toJson()) }
        prefs.edit().putString(KEY, array.toString()).apply()
    }

    private companion object { const val KEY = "records" }
}
