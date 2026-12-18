package com.goldsniper.pro.data.spread

import com.goldsniper.pro.data.db.SessionAggregate
import com.goldsniper.pro.data.db.SpreadDao
import com.goldsniper.pro.data.db.SpreadTickEntity
import com.goldsniper.pro.domain.spread.MarketSession
import com.goldsniper.pro.domain.spread.SessionSpread
import com.goldsniper.pro.domain.spread.SpreadSample
import com.goldsniper.pro.domain.spread.SpreadSnapshot
import com.goldsniper.pro.domain.spread.SpreadStats
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.Locale

/**
 * Collecte du spread : persistance, agrégats et export.
 *
 * Les statistiques sont recalculées **à partir de la base**, pas d'un tampon mémoire :
 * après un redémarrage, l'écran montre la même chose qu'avant. Les percentiles sont lus
 * par rang (une ligne par percentile), sans charger toute la table.
 */
class SpreadRepository(
    private val dao: SpreadDao,
    private val scope: CoroutineScope,
    private val recorder: SpreadRecorder = SpreadRecorder(),
    private val clockMillis: () -> Long = { System.currentTimeMillis() },
    private val retentionSeconds: Long = 7L * 24 * 3600,
) {

    private val _state = MutableStateFlow(SpreadSnapshot())
    val state: StateFlow<SpreadSnapshot> = _state.asStateFlow()

    @Volatile
    var collecting: Boolean = false
        private set

    private var writesSinceRefresh = 0
    private var refreshInFlight = false

    fun counters(): SpreadRecorder.Counters = recorder.counters()

    /** Ouvre ou ferme la collecte. Aucun échantillon n'est enregistré quand elle est fermée. */
    fun setCollecting(active: Boolean) {
        if (collecting == active) return
        collecting = active
        if (active) {
            scope.launch { purge(); refreshNow() }
        } else {
            _state.value = _state.value.copy(collecting = false)
            scope.launch { refreshNow() }
        }
    }

    fun onConnectionState(connected: Boolean) = recorder.onConnectionState(connected)

    /**
     * Point d'entrée unique appelé à chaque cotation reçue. Ne bloque pas, ne lève pas :
     * une erreur d'écriture ne doit jamais interrompre la surveillance du marché.
     */
    fun onSample(sample: SpreadSample) {
        if (!collecting) return
        if (!recorder.accept(sample)) {
            maybeRefresh()
            return
        }
        scope.launch {
            runCatching { dao.insert(sample.toEntity()) }
            writesSinceRefresh++
            if (writesSinceRefresh >= REFRESH_EVERY || writesSinceRefresh == 1) {
                writesSinceRefresh = 0
                refreshNow()
            }
        }
    }

    suspend fun refreshNow() {
        if (refreshInFlight) return
        refreshInFlight = true
        try {
            _state.value = snapshot()
        } finally {
            refreshInFlight = false
        }
    }

    suspend fun snapshot(): SpreadSnapshot {
        val count = dao.count()
        if (count == 0) {
            return SpreadSnapshot(collecting = collecting)
        }
        val bySession = dao.bySession().map { aggregate ->
            SessionSpread(
                session = MarketSession.fromLabel(aggregate.session) ?: MarketSession.FERME,
                count = aggregate.count,
                median = sessionMedian(aggregate),
                mean = aggregate.avg_spread,
            )
        }
        return SpreadSnapshot(
            count = count,
            current = dao.latestSpread(),
            median = medianOf(count) { dao.spreadAtOffset(it) },
            p90 = dao.spreadAtOffset(SpreadStats.offsetFor(0.90, count)),
            p95 = dao.spreadAtOffset(SpreadStats.offsetFor(0.95, count)),
            min = dao.minSpread(),
            max = dao.maxSpread(),
            mean = dao.meanSpread(),
            meanQuoteAgeSeconds = dao.meanQuoteAge(),
            meanAtr = dao.meanAtr(),
            firstEpochSeconds = dao.firstEpochSeconds(),
            lastEpochSeconds = dao.lastEpochSeconds(),
            bySession = bySession,
            collecting = collecting,
        )
    }

    suspend fun purge() {
        val cutoff = clockMillis() / 1000 - retentionSeconds
        runCatching { dao.deleteBefore(cutoff) }
    }

    suspend fun clear() {
        runCatching { dao.clear() }
        recorder.reset()
        refreshNow()
    }

    /** CSV brut : une ligne par tick, horodatage UTC en clair et en epoch. */
    suspend fun exportCsv(): String {
        val rows = dao.all()
        val builder = StringBuilder(CSV_HEADER).append('\n')
        rows.forEach { row ->
            builder.append(csvRow(row)).append('\n')
        }
        return builder.toString()
    }

    private suspend fun sessionMedian(aggregate: SessionAggregate): Double? =
        medianOf(aggregate.count) { dao.sessionSpreadAtOffset(aggregate.session, it) }

    /** Médiane exacte : moyenne des deux valeurs centrales quand l'effectif est pair. */
    private suspend fun medianOf(count: Int, reader: suspend (Int) -> Double?): Double? {
        if (count <= 0) return null
        val middle = count / 2
        return if (count % 2 == 1) reader(middle)
        else {
            val low = reader(middle - 1)
            val high = reader(middle)
            if (low == null || high == null) low ?: high else (low + high) / 2.0
        }
    }

    private fun maybeRefresh() {
        scope.launch { refreshNow() }
    }

    private fun SpreadSample.toEntity() = SpreadTickEntity(
        epochSeconds = epochSeconds,
        receivedAtMillis = receivedAtMillis,
        bid = bid,
        ask = ask,
        spread = spread,
        mid = mid,
        atrM5 = atrM5,
        sessionNy = session.label,
        quoteAgeSeconds = quoteAgeSeconds,
        wsState = wsState,
        symbol = symbol,
    )

    companion object {
        const val REFRESH_EVERY = 20
        const val CSV_HEADER =
            "timestamp_utc,epoch_seconds,received_at_ms,bid,ask,spread,mid,atr_m5,session_ny," +
                "quote_age_seconds,ws_state,symbol"

        fun csvRow(row: SpreadTickEntity): String {
            val iso = Instant.ofEpochSecond(row.epochSeconds).toString()
            return listOf(
                iso,
                row.epochSeconds.toString(),
                row.receivedAtMillis.toString(),
                price(row.bid),
                price(row.ask),
                price(row.spread),
                price(row.mid),
                row.atrM5?.let { price(it) } ?: "",
                row.sessionNy,
                row.quoteAgeSeconds.toString(),
                row.wsState,
                row.symbol,
            ).joinToString(",") { escape(it) }
        }

        private fun price(value: Double): String = String.format(Locale.US, "%.2f", value)

        private fun escape(value: String): String =
            if (value.contains(',') || value.contains('"')) "\"${value.replace("\"", "\"\"")}\""
            else value
    }
}
