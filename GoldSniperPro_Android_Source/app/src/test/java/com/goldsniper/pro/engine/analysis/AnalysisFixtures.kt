package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import kotlin.math.abs

/** Bougies synthétiques déterministes : aucune donnée de marché inventée n'est présentée. */
object AnalysisFixtures {

    /**
     * Tendance en escalier mesurable : trois poussées puis deux replis, répétés, et une
     * impulsion finale qui clôture au-delà de tous les extrêmes précédents (BOS).
     *
     * Toutes les distances sont proportionnelles à [step], donc la géométrie — et donc la
     * structure détectée — est identique quelle que soit l'amplitude choisie. Les mèches et les
     * petits écarts d'ouverture évitent deux extrêmes égaux, qui s'annuleraient.
     */
    fun trend(
        count: Int,
        start: Long = 1_700_000_000L - 1_700_000_000L % 300,
        seconds: Long = 300L,
        base: Double = 3500.0,
        step: Double = 1.0,
    ): List<Candle> {
        val scale = abs(step)
        val dir = if (step >= 0) 1.0 else -1.0
        val gap = 0.02 * scale
        val wick = 0.05 * scale
        val counterWick = 0.01 * scale
        val pull = 0.7 * scale
        val candles = mutableListOf<Candle>()
        var previous = base
        for (index in 0 until count - 1) {
            val against = index % 5 == 3 || index % 5 == 4
            val delta = if (against) -dir * pull else dir * scale
            val open = previous + if (delta > 0) gap else -gap
            val close = open + delta
            candles += Candle(
                epochSeconds = start + index * seconds,
                open = open,
                high = if (delta > 0) close + wick else open + counterWick,
                low = if (delta > 0) open - counterWick else close - wick,
                close = close,
            )
            previous = close
        }
        val extreme = if (dir > 0) candles.maxOf { it.high } else candles.minOf { it.low }
        val close = extreme + dir * 0.5 * scale
        val open = previous + if (close > previous) gap else -gap
        candles += Candle(
            epochSeconds = start + (count - 1) * seconds,
            open = open,
            high = if (close > open) close + wick else open + counterWick,
            low = if (close > open) open - counterWick else close - wick,
            close = close,
        )
        return candles
    }

    /**
     * Marché sans direction : alternance stricte hausse/baisse de même amplitude autour de la
     * base. Les moyennes restent collées, l'ADX reste bas et aucune direction ne domine.
     */
    fun range(
        count: Int,
        start: Long = 1_700_000_000L - 1_700_000_000L % 300,
        seconds: Long = 300L,
        base: Double = 3500.0,
        amplitude: Double = 1.0,
    ): List<Candle> = (0 until count).map { index ->
        val open = base + if (index % 2 == 0) -amplitude else amplitude
        val close = base + if (index % 2 == 0) amplitude else -amplitude
        Candle(
            epochSeconds = start + index * seconds,
            open = open,
            high = maxOf(open, close) + 0.3,
            low = minOf(open, close) - 0.3,
            close = close,
        )
    }

    /** Dernière période complète pour un timeframe donné. */
    fun alignTo(count: Int, seconds: Long, base: Long = 1_795_000_000L): Long {
        val start = base - base % seconds
        return start - count * seconds
    }
}
