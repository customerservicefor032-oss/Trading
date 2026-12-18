package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle

/**
 * Série de bougies synthétique et déterministe (LCG à graine fixe).
 * Elle sert uniquement à vérifier les calculs ; elle n'est jamais affichée
 * dans l'application et ne représente aucune cotation réelle.
 *
 * La même série est reproduite par une implémentation Python indépendante
 * (/tmp/gen_ref.py) qui a produit les valeurs attendues des tests.
 */
object Fixtures {

    fun candles(count: Int = 220, seed: Long = 20251124L): List<Candle> {
        var state = seed
        fun next(): Long {
            state = (state * 1103515245L + 12345L) % 2147483648L
            return state
        }

        val out = ArrayList<Candle>(count)
        var previousClose = 2400.0
        for (i in 0 until count) {
            val noise = (next() % 2000) / 100.0
            val close = 2400.0 + i * 0.05 + noise
            val open = previousClose
            val high = maxOf(open, close) + (next() % 100) / 100.0
            val low = minOf(open, close) - (next() % 100) / 100.0
            out += Candle(
                epochSeconds = 1_700_000_000L + i * 300L,
                open = open,
                high = high,
                low = low,
                close = close,
            )
            previousClose = close
        }
        return out
    }

    /** Série strictement croissante : sert à vérifier les cas limites du RSI. */
    fun trending(count: Int = 60, step: Double = 0.5): List<Candle> = (0 until count).map { i ->
        val close = 2400.0 + i * step
        Candle(
            epochSeconds = 1_700_000_000L + i * 300L,
            open = close - step / 2,
            high = close + 0.3,
            low = close - 0.3,
            close = close,
        )
    }
}
