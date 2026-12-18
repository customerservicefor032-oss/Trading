package com.goldsniper.pro.engine.analysis

/**
 * Seuils de l'analyse directionnelle, en un seul endroit.
 *
 * Les points du score somment exactement à 100 : chaque famille de critères ne peut donc
 * compter qu'une fois. Le spread, l'ATR et la fraîcheur ne donnent aucun point — ce sont des
 * portes, pour ne pas compter deux fois le coût.
 */
data class AnalysisSettings(
    val emaFast: Int = 9,
    val emaMid: Int = 21,
    val emaSlow: Int = 50,
    val emaTrend: Int = 200,
    val rsiPeriod: Int = 14,
    val adxPeriod: Int = 14,
    val atrPeriod: Int = 14,
    val rsiBuyMin: Double = 52.0,
    val rsiBuyMax: Double = 70.0,
    val rsiSellMin: Double = 30.0,
    val rsiSellMax: Double = 48.0,
    val adxMin: Double = 20.0,
    val adxStrong: Double = 35.0,
    /** Écart minimal entre les preuves des deux sens pour trancher ; en dessous : NEUTRE. */
    val directionMargin: Double = 15.0,
    /** Score minimal d'un signal confirmé. */
    val confirmScore: Int = 70,
    val maxSpreadUsd: Double = 1.50,
    val maxSpreadAtrRatio: Double = 0.30,
    /** Âge maximal de la dernière bougie clôturée. */
    val maxCandleAgeSeconds: Long = 900,
    val maxQuoteAgeSeconds: Long = 90,
    val swingSpan: Int = 2,
    val lookback: Int = 120,
    /** Bougies minimales pour que l'analyse soit publiée. */
    val minCandles: Int = 60,
    val tp1R: Double = 1.0,
    val tp2R: Double = 1.5,
    val tp3R: Double = 2.0,
    val entryZoneAtr: Double = 0.15,
    val points: ScorePoints = ScorePoints(),
)

/** Barème : la somme vaut 100, chaque famille une seule fois. */
data class ScorePoints(
    val ema: Int = 20,
    val structure: Int = 20,
    val rsi: Int = 10,
    val macd: Int = 10,
    val adx: Int = 15,
    val confirmation: Int = 15,
    val context: Int = 10,
) {
    val total: Int get() = ema + structure + rsi + macd + adx + confirmation + context
}
