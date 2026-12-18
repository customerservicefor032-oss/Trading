package com.goldsniper.pro.domain

/** Bougie OHLC issue d'une source de marché réelle. */
data class Candle(
    val epochSeconds: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
) {
    val range: Double get() = high - low
}
