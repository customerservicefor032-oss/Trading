package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.Quote

/**
 * Séries synthétiques déterministes, calibrées pour que les filtres du moteur
 * soient réellement satisfaits (valeurs vérifiées par une implémentation Python
 * indépendante des mêmes formules).
 *
 * Aucune de ces séries n'est affichée dans l'application : elles ne servent qu'aux tests.
 */
object SignalFixtures {

    private const val START = 1_700_000_000L
    private const val COUNT = 220
    private const val TREND_BARS = 198
    private const val PULLBACK_BARS = 10
    private const val DIP = 0.65
    private const val RESUME = 0.30
    private const val WICK = 0.30
    const val M5 = 300L
    const val M15 = 900L

    /** Tendance haussière puis repli de 10 bougies et reprise : croisement EMA9/21 sur la dernière bougie. */
    fun closes(down: Boolean = false): List<Double> {
        var price = 2400.0
        val out = ArrayList<Double>(COUNT)
        for (i in 0 until COUNT) {
            price += when {
                i < TREND_BARS -> if (i % 4 != 3) 0.30 else -0.10
                i < TREND_BARS + PULLBACK_BARS -> -DIP
                else -> RESUME
            }
            out += if (down) 4800.0 - price else price
        }
        return out
    }

    fun m5(down: Boolean = false): List<Candle> = build(closes(down))

    /** Marché sans direction : alternance régulière, ADX très bas. */
    fun rangeM5(): List<Candle> {
        var price = 2400.0
        val closes = ArrayList<Double>(COUNT)
        for (i in 0 until COUNT) {
            price += if ((i / 3) % 2 == 0) 0.55 else -0.55
            closes += price
        }
        return build(closes)
    }

    fun m15(from: List<Candle>): List<Candle> =
        (0..from.size - 3 step 3).map { i ->
            val a = from[i]
            val b = from[i + 1]
            val c = from[i + 2]
            Candle(
                epochSeconds = a.epochSeconds,
                open = a.open,
                high = maxOf(a.high, b.high, c.high),
                low = minOf(a.low, b.low, c.low),
                close = c.close,
            )
        }

    /** Cotation cohérente avec la dernière bougie, spread de 0,20 USD par défaut. */
    fun quote(m5: List<Candle>, spread: Double = 0.20, offset: Double = 0.15): Quote {
        val price = m5.last().close + offset
        return Quote(
            symbol = "frxXAUUSD",
            price = price,
            bid = price - spread / 2,
            ask = price + spread / 2,
            epochSeconds = m5.last().epochSeconds + M5 - 5,
        )
    }

    fun now(m5: List<Candle>): Long = m5.last().epochSeconds + M5

    /** Bougie suivante, à partir d'un prix de clôture donné. */
    fun nextCandle(previous: Candle, close: Double, high: Double? = null, low: Double? = null): Candle =
        Candle(
            epochSeconds = previous.epochSeconds + M5,
            open = previous.close,
            high = high ?: maxOf(previous.close, close) + WICK,
            low = low ?: minOf(previous.close, close) - WICK,
            close = close,
        )

    private fun build(closes: List<Double>): List<Candle> {
        var previous = closes.first() - 0.2
        return closes.mapIndexed { index, close ->
            val open = previous
            previous = close
            Candle(
                epochSeconds = START + index * M5,
                open = open,
                high = maxOf(open, close) + WICK,
                low = minOf(open, close) - WICK,
                close = close,
            )
        }
    }
}
