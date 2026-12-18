package com.goldsniper.pro.marketdata

import com.goldsniper.pro.domain.instrument.DataSource

enum class Timeframe(val seconds: Long) { M1(60), M5(300), M15(900), H1(3600) }

data class Bar(
    val epochSeconds: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
    val volume: Double? = null,
)

data class Tick(val epochSeconds: Long, val bid: Double, val ask: Double) {
    val mid: Double get() = (bid + ask) / 2.0
    val spread: Double get() = ask - bid
}

/**
 * Clé de stockage. La source fait partie de la clé : une série TEST et une série MT5_REAL du
 * même symbole ne peuvent pas se mélanger, même par accident.
 */
data class SeriesKey(val symbol: String, val timeframe: Timeframe, val source: DataSource)

/**
 * Stockage d'historiques, séparé par instrument, timeframe et source.
 * Implémentation en mémoire : la persistance (Room) viendra quand les données réelles existeront.
 */
class HistoryStore {

    private val barsByKey = linkedMapOf<SeriesKey, List<Bar>>()
    private val ticksByKey = linkedMapOf<SeriesKey, List<Tick>>()

    fun putBars(key: SeriesKey, bars: List<Bar>) {
        barsByKey[key] = bars.sortedBy { it.epochSeconds }
    }

    fun bars(key: SeriesKey): List<Bar> = barsByKey[key].orEmpty()

    fun putTicks(key: SeriesKey, ticks: List<Tick>) {
        ticksByKey[key] = ticks.sortedBy { it.epochSeconds }
    }

    fun ticks(key: SeriesKey): List<Tick> = ticksByKey[key].orEmpty()

    fun keys(): Set<SeriesKey> = barsByKey.keys + ticksByKey.keys

    fun count(source: DataSource): Int = keys().count { it.source == source }

    /** Suppression ciblée : empêche qu'un jeu de test survive à une mise en production. */
    fun clear(source: DataSource) {
        barsByKey.keys.filter { it.source == source }.forEach { barsByKey.remove(it) }
        ticksByKey.keys.filter { it.source == source }.forEach { ticksByKey.remove(it) }
    }

    fun clearAll() {
        barsByKey.clear()
        ticksByKey.clear()
    }
}
