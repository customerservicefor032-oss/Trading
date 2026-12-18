package com.goldsniper.pro.domain.cfd.signal

import org.json.JSONArray
import org.json.JSONObject

/** Une analyse CFD enregistrée. `executable` est figé à false : aucun signal n'est activable. */
data class CfdAnalysisRecord(
    val analysedAtEpochSeconds: Long,
    val symbol: String,
    val timeframe: String,
    val direction: String,
    val state: String,
    val confirmations: Int,
    val confirmationReasons: String,
    val blockers: String,
    val source: String,
    val dataQuality: String,
    val executable: Boolean = false,
) {
    val key: String get() = "$symbol|$timeframe|$analysedAtEpochSeconds"

    fun toCsvRow(): String = listOf(
        analysedAtEpochSeconds.toString(), symbol, timeframe, direction, state,
        confirmations.toString(), confirmationReasons, blockers, source, dataQuality,
        if (executable) "OUI" else "NON",
    ).joinToString(";") { escape(it) }

    fun toJson(): JSONObject = JSONObject()
        .put("t", analysedAtEpochSeconds).put("s", symbol).put("tf", timeframe)
        .put("d", direction).put("st", state).put("c", confirmations)
        .put("r", confirmationReasons).put("b", blockers).put("src", source)
        .put("q", dataQuality)

    companion object {
        fun escape(v: String): String = "\"" + v.replace("\"", "\"\"") + "\""

        fun fromJson(o: JSONObject) = CfdAnalysisRecord(
            analysedAtEpochSeconds = o.getLong("t"), symbol = o.getString("s"),
            timeframe = o.getString("tf"), direction = o.optString("d", "aucune"),
            state = o.optString("st", "ATTENDRE"), confirmations = o.optInt("c", 0),
            confirmationReasons = o.optString("r", ""), blockers = o.optString("b", ""),
            source = o.optString("src", "DERIV_API_PUBLIC"), dataQuality = o.optString("q", ""),
        )
    }
}

/** Stockage de l'historique, indépendant de la base GOLD. */
interface CfdHistoryStore {
    fun load(): List<CfdAnalysisRecord>
    fun save(records: List<CfdAnalysisRecord>)
}

class InMemoryCfdHistoryStore : CfdHistoryStore {
    private var records: List<CfdAnalysisRecord> = emptyList()
    override fun load() = records
    override fun save(records: List<CfdAnalysisRecord>) { this.records = records }
}

/**
 * Historique des analyses CFD : borné en mémoire et sur disque, sans doublon.
 * Aucune dépendance à `data/db/` (base GOLD) : stockage séparé.
 */
class CfdAnalysisHistory(
    private val store: CfdHistoryStore = InMemoryCfdHistoryStore(),
    private val maxRecords: Int = DEFAULT_MAX,
) {
    private var cache: MutableList<CfdAnalysisRecord>? = null

    private fun items(): MutableList<CfdAnalysisRecord> =
        cache ?: store.load().toMutableList().also { cache = it }

    /** Retourne false si l'analyse est un doublon (même instrument, timeframe et horodatage). */
    fun record(record: CfdAnalysisRecord): Boolean {
        val list = items()
        if (list.any { it.key == record.key }) return false
        list.add(record)
        while (list.size > maxRecords) list.removeAt(0)
        store.save(list)
        return true
    }

    fun record(signal: CfdSignal, source: String, analysedAtEpochSeconds: Long, dataQuality: String): Boolean =
        record(
            CfdAnalysisRecord(
                analysedAtEpochSeconds = analysedAtEpochSeconds,
                symbol = signal.symbol,
                timeframe = signal.timeframe.name,
                direction = if (signal.direction == CfdDirection.NONE) "aucune" else signal.direction.name,
                state = signal.label,
                confirmations = signal.score,
                confirmationReasons = signal.reasons.joinToString(" · "),
                blockers = signal.blockers.joinToString(" · "),
                source = source,
                dataQuality = dataQuality,
            ),
        )

    fun all(): List<CfdAnalysisRecord> = items().toList()

    fun clear() { items().clear(); store.save(emptyList()) }

    /** CSV lisible sur Android et Excel : UTF-8 avec BOM, séparateur point-virgule. */
    fun toCsv(): String = buildString {
        append('\uFEFF')
        append("horodatage_utc;instrument;timeframe;direction;etat;confirmations;")
        append("confirmations_obtenues;blocages;source;qualite_donnees;executable\n")
        items().forEach { append(it.toCsvRow()).append('\n') }
    }

    companion object {
        const val DEFAULT_MAX = 500
    }
}

/** Instance unique du module CFD, indépendante de tout état GOLD. */
object CfdHistory {
    @Volatile
    var store: CfdHistoryStore = InMemoryCfdHistoryStore()

    private var history = CfdAnalysisHistory(store)

    fun attach(newStore: CfdHistoryStore) {
        store = newStore
        history = CfdAnalysisHistory(newStore)
    }

    fun record(signal: CfdSignal, source: String, at: Long, quality: String): Boolean =
        history.record(signal, source, at, quality)

    fun all(): List<CfdAnalysisRecord> = history.all()

    fun toCsv(): String = history.toCsv()
}
