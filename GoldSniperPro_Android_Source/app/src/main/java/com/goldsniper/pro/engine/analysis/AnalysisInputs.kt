package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle

/**
 * Prépare les trois séries de bougies d'un mode, **clôturées uniquement**.
 *
 * M5 : entrée M5 réelle, confirmation M15 réelle, contexte H1 agrégé depuis M15.
 * M15 : entrée M15 réelle, confirmation H1 agrégée depuis M15, contexte H4 agrégé depuis H1.
 *
 * Cette fonction est le seul endroit où les timeframes sont assemblés : l'application et le
 * backtest passent donc exactement par le même chemin.
 */
object AnalysisInputs {

    data class Prepared(
        val mode: AnalysisMode,
        val entry: List<Candle>,
        val confirm: List<Candle>,
        val context: List<Candle>,
    )

    fun prepare(
        mode: AnalysisMode,
        m5: List<Candle>,
        m15: List<Candle>,
        nowEpochSeconds: Long,
    ): Prepared {
        return when (mode) {
            AnalysisMode.M5_SCALPING -> {
                val h1 = CandleAggregator.aggregate(m15, 900L, 3600L)
                Prepared(
                    mode = mode,
                    entry = closedOnly(m5, 300L, nowEpochSeconds),
                    confirm = closedOnly(m15, 900L, nowEpochSeconds),
                    context = closedOnly(h1, 3600L, nowEpochSeconds),
                )
            }
            AnalysisMode.M15_SCALPING -> {
                val h1 = CandleAggregator.aggregate(m15, 900L, 3600L)
                val h4 = CandleAggregator.aggregate(h1, 3600L, 14400L)
                Prepared(
                    mode = mode,
                    entry = closedOnly(m15, 900L, nowEpochSeconds),
                    confirm = closedOnly(h1, 3600L, nowEpochSeconds),
                    context = closedOnly(h4, 14400L, nowEpochSeconds),
                )
            }
        }
    }

    /** Ne garde que les bougies dont la clôture est déjà passée : aucun look-ahead possible. */
    fun closedOnly(candles: List<Candle>, seconds: Long, nowEpochSeconds: Long): List<Candle> =
        candles.filter { it.epochSeconds + seconds <= nowEpochSeconds }
}
