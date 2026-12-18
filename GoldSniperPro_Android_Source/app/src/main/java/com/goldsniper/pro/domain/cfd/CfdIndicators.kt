package com.goldsniper.pro.domain.cfd

import kotlin.math.abs

/**
 * Indicateurs CFD, **indépendants** de ceux du moteur GOLD (aucun seuil repris).
 *
 * Convention : chaque fonction renvoie une liste de la **même taille** que l'entrée, avec `null`
 * là où la valeur n'est pas définie (période insuffisante, donnée invalide). Aucune valeur
 * inventée, aucune extrapolation.
 */
object CfdIndicators {

    private fun Double.isInvalid(): Boolean = isNaN() || isInfinite()

    private fun <T> List<T>.nulls(): List<Double?> = List(size) { null }

    /** EMA classique, amorcée par la moyenne simple des `period` premières valeurs. */
    fun ema(values: List<Double>, period: Int): List<Double?> {
        if (period <= 0 || values.size < period) return values.nulls()
        if (values.any { it.isInvalid() }) return values.nulls()
        val out = MutableList<Double?>(values.size) { null }
        var prev = values.take(period).sum() / period
        out[period - 1] = prev
        val k = 2.0 / (period + 1)
        for (i in period until values.size) {
            prev += (values[i] - prev) * k
            out[i] = prev
        }
        return out
    }

    /** RSI de Wilder. Série plate → 50 ; hausse continue → 100 ; baisse continue → 0. */
    fun rsi(values: List<Double>, period: Int): List<Double?> {
        if (period <= 0 || values.size <= period) return values.nulls()
        if (values.any { it.isInvalid() }) return values.nulls()
        val out = MutableList<Double?>(values.size) { null }
        var gain = 0.0
        var loss = 0.0
        for (i in 1..period) {
            val d = values[i] - values[i - 1]
            if (d > 0) gain += d else loss += -d
        }
        var avgGain = gain / period
        var avgLoss = loss / period
        out[period] = fromGains(avgGain, avgLoss)
        for (i in period + 1 until values.size) {
            val d = values[i] - values[i - 1]
            avgGain = (avgGain * (period - 1) + if (d > 0) d else 0.0) / period
            avgLoss = (avgLoss * (period - 1) + if (d < 0) -d else 0.0) / period
            out[i] = fromGains(avgGain, avgLoss)
        }
        return out
    }

    private fun fromGains(g: Double, l: Double): Double = when {
        g == 0.0 && l == 0.0 -> 50.0
        l == 0.0 -> 100.0
        g == 0.0 -> 0.0
        else -> 100.0 - 100.0 / (1.0 + g / l)
    }

    data class Macd(
        val macd: List<Double?>,
        val signal: List<Double?>,
        val histogram: List<Double?>,
    )

    fun macd(
        values: List<Double>,
        fastPeriod: Int = 12,
        slowPeriod: Int = 26,
        signalPeriod: Int = 9,
    ): Macd {
        val empty = Macd(values.nulls(), values.nulls(), values.nulls())
        if (fastPeriod <= 0 || slowPeriod <= fastPeriod || signalPeriod <= 0) return empty
        if (values.size < slowPeriod + signalPeriod - 1) return empty
        val fast = ema(values, fastPeriod)
        val slow = ema(values, slowPeriod)
        if (fast.all { it == null } || slow.all { it == null }) return empty

        val line = MutableList<Double?>(values.size) { null }
        for (i in slowPeriod - 1 until values.size) {
            val f = fast[i] ?: continue
            val s = slow[i] ?: continue
            line[i] = f - s
        }

        val signal = MutableList<Double?>(values.size) { null }
        val start = slowPeriod - 1
        val compact = (start until values.size).mapNotNull { line[it] }
        val signalCompact = ema(compact, signalPeriod)
        signalCompact.forEachIndexed { idx, v -> if (v != null) signal[start + idx] = v }

        val hist = MutableList<Double?>(values.size) { null }
        for (i in values.indices) {
            val m = line[i] ?: continue
            val s = signal[i] ?: continue
            hist[i] = m - s
        }
        return Macd(line, signal, hist)
    }

    /** ATR de Wilder, vraie amplitude incluant le gap par rapport à la clôture précédente. */
    fun atr(bars: List<CfdBar>, period: Int): List<Double?> {
        if (period <= 0 || bars.size < period) return List(bars.size) { null }
        if (bars.any { it.high.isInvalid() || it.low.isInvalid() || it.close.isInvalid() }) {
            return List(bars.size) { null }
        }
        val tr = DoubleArray(bars.size)
        tr[0] = bars[0].high - bars[0].low
        for (i in 1 until bars.size) {
            val b = bars[i]
            val prevClose = bars[i - 1].close
            tr[i] = maxOf(b.high - b.low, abs(b.high - prevClose), abs(b.low - prevClose))
        }
        val out = MutableList<Double?>(bars.size) { null }
        var prev = (0 until period).sumOf { tr[it] } / period
        out[period - 1] = prev
        for (i in period until bars.size) {
            prev = (prev * (period - 1) + tr[i]) / period
            out[i] = prev
        }
        return out
    }

    data class Adx(
        val adx: List<Double?>,
        val plusDi: List<Double?>,
        val minusDi: List<Double?>,
    )

    /** ADX de Wilder avec +DI / -DI. */
    fun adx(bars: List<CfdBar>, period: Int): Adx {
        val nulls = List<Double?>(bars.size) { null }
        if (period <= 0 || bars.size < period + 1) return Adx(nulls, nulls, nulls)
        if (bars.any { it.high.isInvalid() || it.low.isInvalid() || it.close.isInvalid() }) {
            return Adx(nulls, nulls, nulls)
        }

        val n = bars.size
        val plusDm = DoubleArray(n)
        val minusDm = DoubleArray(n)
        val tr = DoubleArray(n)
        for (i in 1 until n) {
            val upMove = bars[i].high - bars[i - 1].high
            val downMove = bars[i - 1].low - bars[i].low
            plusDm[i] = if (upMove > downMove && upMove > 0.0) upMove else 0.0
            minusDm[i] = if (downMove > upMove && downMove > 0.0) downMove else 0.0
            val prevClose = bars[i - 1].close
            tr[i] = maxOf(
                bars[i].high - bars[i].low,
                abs(bars[i].high - prevClose),
                abs(bars[i].low - prevClose),
            )
        }

        var sPlus = (1..period).sumOf { plusDm[it] }
        var sMinus = (1..period).sumOf { minusDm[it] }
        var sTr = (1..period).sumOf { tr[it] }
        if (sTr <= 0.0) return Adx(nulls, nulls, nulls)

        val adxOut = MutableList<Double?>(n) { null }
        val plusOut = MutableList<Double?>(n) { null }
        val minusOut = MutableList<Double?>(n) { null }

        var plus = 100.0 * sPlus / sTr
        var minus = 100.0 * sMinus / sTr
        var dx = if (plus + minus == 0.0) 0.0 else 100.0 * abs(plus - minus) / (plus + minus)
        plusOut[period] = plus
        minusOut[period] = minus
        adxOut[period] = dx

        for (i in period + 1 until n) {
            sPlus = sPlus - sPlus / period + plusDm[i]
            sMinus = sMinus - sMinus / period + minusDm[i]
            sTr = sTr - sTr / period + tr[i]
            if (sTr <= 0.0) continue
            plus = 100.0 * sPlus / sTr
            minus = 100.0 * sMinus / sTr
            dx = if (plus + minus == 0.0) 0.0 else 100.0 * abs(plus - minus) / (plus + minus)
            plusOut[i] = plus
            minusOut[i] = minus
            adxOut[i] = ((adxOut[i - 1] ?: dx) * (period - 1) + dx) / period
        }
        return Adx(adxOut, plusOut, minusOut)
    }

    data class MarketStructure(
        val bias: StructureBias,
        val swingHigh: Double?,
        val swingLow: Double?,
    ) {
        /** Vrai si la structure est exploitable comme tendance. */
        val trending: Boolean get() = bias != StructureBias.RANGE
    }

    /**
     * Structure de marché : compare les extrêmes de la moitié récente à ceux de la moitié
     * précédente. Sommets et creux plus hauts → hausse ; plus bas → baisse ; sinon range.
     */
    fun structure(bars: List<CfdBar>, lookback: Int): MarketStructure {
        if (lookback <= 0 || bars.size < lookback * 2) return MarketStructure(StructureBias.RANGE, null, null)
        val window = bars.takeLast(lookback * 2)
        val previous = window.take(lookback)
        val recent = window.takeLast(lookback)
        val prevHigh = previous.maxOf { it.high }
        val prevLow = previous.minOf { it.low }
        val recentHigh = recent.maxOf { it.high }
        val recentLow = recent.minOf { it.low }
        val bias = when {
            recentHigh > prevHigh && recentLow > prevLow -> StructureBias.UP
            recentHigh < prevHigh && recentLow < prevLow -> StructureBias.DOWN
            else -> StructureBias.RANGE
        }
        return MarketStructure(bias, recentHigh, recentLow)
    }

    /** Contrôles de qualité d'une série, avant tout calcul. */
    fun validate(bars: List<CfdBar>, minBars: Int): List<String> = buildList {
        if (bars.size < minBars) add("barres insuffisantes : ${bars.size} < $minBars")
        if (bars.isEmpty()) return@buildList
        bars.forEachIndexed { i, b ->
            if (b.high.isInvalid() || b.low.isInvalid() || b.close.isInvalid() || b.open.isInvalid())
                add("barre $i : valeur invalide (NaN/infini)")
            else if (b.high < b.low) add("barre $i : high < low")
            else if (b.close <= 0.0) add("barre $i : clôture non positive")
        }
        if (bars.size > 1 && bars.zipWithNext().any { (a, b) -> b.epochSeconds <= a.epochSeconds })
            add("horodatages non strictement croissants")
    }
}
