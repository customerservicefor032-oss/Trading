package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle

/**
 * Construit un timeframe supérieur à partir de bougies plus courtes.
 *
 * Deux garanties, testées :
 *  1. seules les périodes **complètes** sont produites : une période partiellement couverte
 *     par les bougies sources est jetée, jamais complétée ;
 *  2. aucune bougie n'est inventée : chaque bougie produite est l'agrégat exact de bougies
 *     réelles (ouverture de la première, clôture de la dernière, extrêmes des extrêmes).
 */
object CandleAggregator {

    fun aggregate(source: List<Candle>, sourceSeconds: Long, targetSeconds: Long): List<Candle> {
        if (source.isEmpty() || targetSeconds <= sourceSeconds) return emptyList()
        require(targetSeconds % sourceSeconds == 0L) {
            "le timeframe cible doit être un multiple du timeframe source"
        }
        val perPeriod = targetSeconds / sourceSeconds
        val buckets = LinkedHashMap<Long, MutableList<Candle>>()
        source.forEach { candle ->
            val start = periodStart(candle.epochSeconds, targetSeconds)
            buckets.getOrPut(start) { mutableListOf() }.add(candle)
        }
        return buckets.entries
            .filter { (_, group) -> group.size == perPeriod.toInt() }
            .map { (start, group) ->
                Candle(
                    epochSeconds = start,
                    open = group.first().open,
                    high = group.maxOf { it.high },
                    low = group.minOf { it.low },
                    close = group.last().close,
                )
            }
    }

    /** Début de la période alignée sur l'epoch, comme le fait Deriv pour ses bougies. */
    fun periodStart(epochSeconds: Long, periodSeconds: Long): Long =
        epochSeconds - Math.floorMod(epochSeconds, periodSeconds)

    /** Vrai si la dernière bougie clôturée est assez fraîche pour être utilisée. */
    fun isFresh(lastClosed: Candle?, nowEpochSeconds: Long, maxAgeSeconds: Long): Boolean {
        if (lastClosed == null) return false
        val closeAge = nowEpochSeconds - (lastClosed.epochSeconds + 300L)
        return closeAge in 0..maxAgeSeconds
    }
}
