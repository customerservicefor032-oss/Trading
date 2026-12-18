package com.goldsniper.pro.domain.spread

import java.util.Locale

/** Répartition du spread par session. */
data class SessionSpread(
    val session: MarketSession,
    val count: Int,
    val median: Double?,
    val mean: Double?,
)

/**
 * Photographie de la collecte. Les valeurs sont calculées sur les lignes réellement
 * présentes en base ; un champ vaut null quand aucune mesure ne l'alimente.
 */
data class SpreadSnapshot(
    val count: Int = 0,
    val current: Double? = null,
    val median: Double? = null,
    val p90: Double? = null,
    val p95: Double? = null,
    val min: Double? = null,
    val max: Double? = null,
    val mean: Double? = null,
    val meanQuoteAgeSeconds: Double? = null,
    val meanAtr: Double? = null,
    val firstEpochSeconds: Long? = null,
    val lastEpochSeconds: Long? = null,
    val bySession: List<SessionSpread> = emptyList(),
    val collecting: Boolean = false,
) {
    val isEmpty: Boolean get() = count == 0

    /** Durée de collecte observée, en secondes (dernier tick − premier tick). */
    val durationSeconds: Long?
        get() {
            val first = firstEpochSeconds ?: return null
            val last = lastEpochSeconds ?: return null
            return (last - first).coerceAtLeast(0)
        }

    fun currentText(): String = price(current)

    private fun price(value: Double?): String =
        value?.let { String.format(Locale.FRANCE, "%.2f", it) } ?: "—"
}

/** Calculs de percentiles, isolés pour être testables sans base de données. */
object SpreadStats {

    /** Rang le plus proche, sans interpolation : offset = floor(p × (n − 1)). */
    fun offsetFor(p: Double, count: Int): Int {
        if (count <= 0) return 0
        return (p * (count - 1)).toInt().coerceIn(0, count - 1)
    }

    fun median(sorted: List<Double>): Double? {
        if (sorted.isEmpty()) return null
        val middle = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[middle]
        else (sorted[middle - 1] + sorted[middle]) / 2.0
    }

    fun of(samples: List<SpreadSample>, collecting: Boolean): SpreadSnapshot {
        if (samples.isEmpty()) return SpreadSnapshot(collecting = collecting)
        val spreads = samples.map { it.spread }.sorted()
        return SpreadSnapshot(
            count = samples.size,
            current = samples.last().spread,
            median = median(spreads),
            p90 = spreads[offsetFor(0.90, spreads.size)],
            p95 = spreads[offsetFor(0.95, spreads.size)],
            min = spreads.first(),
            max = spreads.last(),
            mean = spreads.average(),
            meanQuoteAgeSeconds = samples.map { it.quoteAgeSeconds }.average(),
            meanAtr = samples.mapNotNull { it.atrM5 }.takeIf { it.isNotEmpty() }?.average(),
            firstEpochSeconds = samples.minOf { it.epochSeconds },
            lastEpochSeconds = samples.maxOf { it.epochSeconds },
            bySession = bySession(samples),
            collecting = collecting,
        )
    }

    fun bySession(samples: List<SpreadSample>): List<SessionSpread> =
        MarketSession.values().mapNotNull { session ->
            val group = samples.filter { it.session == session }
            if (group.isEmpty()) null
            else SessionSpread(
                session = session,
                count = group.size,
                median = median(group.map { it.spread }.sorted()),
                mean = group.map { it.spread }.average(),
            )
        }
}
