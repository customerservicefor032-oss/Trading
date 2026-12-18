package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle

/**
 * Indicateurs techniques calculés localement à partir de bougies réelles.
 *
 * Toutes les fonctions renvoient une liste alignée sur l'entrée : les positions
 * antérieures à la période de chauffe valent `null`, jamais une valeur inventée.
 * Aucun accès Android, aucun état : utilisable et testable en JVM.
 */
object Indicators {

    fun sma(values: List<Double>, period: Int): List<Double?> {
        if (period <= 0 || values.size < period) return List(values.size) { null }
        val out = MutableList<Double?>(values.size) { null }
        var sum = 0.0
        for (i in values.indices) {
            sum += values[i]
            if (i >= period) sum -= values[i - period]
            if (i >= period - 1) out[i] = sum / period
        }
        return out
    }

    /** EMA amorcée par une moyenne simple, comme la convention MetaTrader/TradingView. */
    fun ema(values: List<Double>, period: Int): List<Double?> {
        if (period <= 0 || values.size < period) return List(values.size) { null }
        val out = MutableList<Double?>(values.size) { null }
        val k = 2.0 / (period + 1)
        var seed = 0.0
        for (i in 0 until period) seed += values[i]
        out[period - 1] = seed / period
        for (i in period until values.size) {
            out[i] = values[i] * k + out[i - 1]!! * (1 - k)
        }
        return out
    }

    /**
     * Bougies nécessaires pour que l'influence de l'amorce SMA d'une EMA tombe sous
     * [tolerance] : la contribution de l'écart initial décroît en (1 − k)^n avec
     * k = 2/(period + 1), d'où n = ln(tolerance) / ln(1 − k).
     *
     * EMA200 → 691 bougies de lissage, soit 891 bougies au total : demander 300 bougies
     * laissait l'EMA200 à 0,5 ATR de sa valeur convergée.
     */
    fun emaWarmupBars(period: Int, tolerance: Double = 1e-3): Int {
        if (period <= 0 || tolerance <= 0.0 || tolerance >= 1.0) return 0
        val k = 2.0 / (period + 1)
        return kotlin.math.ceil(kotlin.math.ln(tolerance) / kotlin.math.ln(1 - k)).toInt()
    }

    /** Bougies totales nécessaires pour qu'une EMA de [period] soit convergée. */
    fun emaTotalBars(period: Int, tolerance: Double = 1e-3): Int = period + emaWarmupBars(period, tolerance)

    /** RSI de Wilder (lissage exponentiel 1/period). */
    fun rsi(closes: List<Double>, period: Int = 14): List<Double?> {
        if (period <= 0 || closes.size < period + 1) return List(closes.size) { null }
        val out = MutableList<Double?>(closes.size) { null }
        var avgGain = 0.0
        var avgLoss = 0.0
        for (i in 1..period) {
            val change = closes[i] - closes[i - 1]
            avgGain += if (change > 0) change else 0.0
            avgLoss += if (change < 0) -change else 0.0
        }
        avgGain /= period
        avgLoss /= period
        out[period] = rsiValue(avgGain, avgLoss)
        for (i in period + 1 until closes.size) {
            val change = closes[i] - closes[i - 1]
            val gain = if (change > 0) change else 0.0
            val loss = if (change < 0) -change else 0.0
            avgGain = (avgGain * (period - 1) + gain) / period
            avgLoss = (avgLoss * (period - 1) + loss) / period
            out[i] = rsiValue(avgGain, avgLoss)
        }
        return out
    }

    private fun rsiValue(avgGain: Double, avgLoss: Double): Double =
        if (avgLoss == 0.0) 100.0 else 100.0 - 100.0 / (1.0 + avgGain / avgLoss)

    fun macd(
        closes: List<Double>,
        fastPeriod: Int = 12,
        slowPeriod: Int = 26,
        signalPeriod: Int = 9,
    ): MacdResult {
        val fast = ema(closes, fastPeriod)
        val slow = ema(closes, slowPeriod)
        val line = List(closes.size) { i ->
            val f = fast[i]
            val s = slow[i]
            if (f != null && s != null) f - s else null
        }
        val compact = line.filterNotNull()
        val signalCompact = ema(compact, signalPeriod)
        val signal = MutableList<Double?>(closes.size) { null }
        var j = 0
        for (i in line.indices) {
            if (line[i] != null) {
                signal[i] = signalCompact[j]
                j++
            }
        }
        val histogram = List(closes.size) { i ->
            val l = line[i]
            val s = signal[i]
            if (l != null && s != null) l - s else null
        }
        return MacdResult(line, signal, histogram)
    }

    /** True Range de chaque bougie (la première n'a pas de clôture précédente). */
    fun trueRanges(candles: List<Candle>): List<Double> = candles.mapIndexed { i, c ->
        if (i == 0) {
            c.high - c.low
        } else {
            val previousClose = candles[i - 1].close
            maxOf(c.high - c.low, kotlin.math.abs(c.high - previousClose), kotlin.math.abs(c.low - previousClose))
        }
    }

    /** ATR de Wilder. */
    fun atr(candles: List<Candle>, period: Int = 14): List<Double?> {
        if (period <= 0 || candles.size < period) return List(candles.size) { null }
        val tr = trueRanges(candles)
        val out = MutableList<Double?>(candles.size) { null }
        var sum = 0.0
        for (i in 0 until period) sum += tr[i]
        out[period - 1] = sum / period
        for (i in period until candles.size) {
            out[i] = (out[i - 1]!! * (period - 1) + tr[i]) / period
        }
        return out
    }

    /** ADX de Wilder avec +DI et -DI. Le premier ADX apparaît à l'indice 2 × period - 1. */
    fun adx(candles: List<Candle>, period: Int = 14): AdxResult {
        val size = candles.size
        val empty = AdxResult(List(size) { null }, List(size) { null }, List(size) { null })
        if (period <= 0 || size < 2 * period) return empty

        val tr = DoubleArray(size)
        val plusDm = DoubleArray(size)
        val minusDm = DoubleArray(size)
        for (i in 1 until size) {
            val c = candles[i]
            val previous = candles[i - 1]
            val upMove = c.high - previous.high
            val downMove = previous.low - c.low
            plusDm[i] = if (upMove > downMove && upMove > 0) upMove else 0.0
            minusDm[i] = if (downMove > upMove && downMove > 0) downMove else 0.0
            tr[i] = maxOf(
                c.high - c.low,
                kotlin.math.abs(c.high - previous.close),
                kotlin.math.abs(c.low - previous.close),
            )
        }

        val plusDi = MutableList<Double?>(size) { null }
        val minusDi = MutableList<Double?>(size) { null }
        val dx = MutableList<Double?>(size) { null }
        val adxOut = MutableList<Double?>(size) { null }

        var smoothedTr = 0.0
        var smoothedPlus = 0.0
        var smoothedMinus = 0.0
        for (i in 1..period) {
            smoothedTr += tr[i]
            smoothedPlus += plusDm[i]
            smoothedMinus += minusDm[i]
        }

        for (i in period until size) {
            if (i > period) {
                smoothedTr = smoothedTr - smoothedTr / period + tr[i]
                smoothedPlus = smoothedPlus - smoothedPlus / period + plusDm[i]
                smoothedMinus = smoothedMinus - smoothedMinus / period + minusDm[i]
            }
            val plus = if (smoothedTr == 0.0) 0.0 else 100.0 * smoothedPlus / smoothedTr
            val minus = if (smoothedTr == 0.0) 0.0 else 100.0 * smoothedMinus / smoothedTr
            plusDi[i] = plus
            minusDi[i] = minus
            val sum = plus + minus
            dx[i] = if (sum == 0.0) 0.0 else 100.0 * kotlin.math.abs(plus - minus) / sum
        }

        val firstAdx = 2 * period - 1
        var sum = 0.0
        for (i in period until firstAdx + 1) sum += dx[i]!!
        adxOut[firstAdx] = sum / period
        for (i in firstAdx + 1 until size) {
            adxOut[i] = (adxOut[i - 1]!! * (period - 1) + dx[i]!!) / period
        }
        return AdxResult(adxOut, plusDi, minusDi)
    }
}

data class MacdResult(
    val macd: List<Double?>,
    val signal: List<Double?>,
    val histogram: List<Double?>,
)

data class AdxResult(
    val adx: List<Double?>,
    val plusDi: List<Double?>,
    val minusDi: List<Double?>,
)
