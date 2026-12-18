package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle

/**
 * Structure de marché sur bougies **clôturées** uniquement.
 *
 * Un swing est un extrême strict entouré de `span` bougies plus basses (ou plus hautes) de
 * chaque côté : il n'est donc connu qu'après la clôture des bougies suivantes, ce qui interdit
 * tout look-ahead. Un BOS est une **clôture** au-delà du dernier swing confirmé ; une mèche ne
 * suffit pas.
 */
object MarketStructure {

    fun analyze(
        candles: List<Candle>,
        span: Int = 2,
        lookback: Int = 120,
    ): StructureSummary {
        if (candles.size < span * 2 + 3) {
            return StructureSummary(
                trend = StructureTrend.INDECISE,
                lastSwingHigh = null,
                lastSwingLow = null,
                bosUp = false,
                bosDown = false,
                chochUp = false,
                chochDown = false,
                support = null,
                resistance = null,
                pullback = false,
            )
        }
        val window = candles.takeLast(lookback.coerceAtMost(candles.size))
        val offset = candles.size - window.size

        val swingHighs = mutableListOf<Int>()
        val swingLows = mutableListOf<Int>()
        for (i in span until window.size - span) {
            val high = window[i].high
            val low = window[i].low
            val isHigh = (1..span).all { window[i - it].high < high && window[i + it].high < high }
            val isLow = (1..span).all { window[i - it].low > low && window[i + it].low > low }
            if (isHigh) swingHighs += i
            if (isLow) swingLows += i
        }

        val lastHighIndex = swingHighs.lastOrNull()
        val lastLowIndex = swingLows.lastOrNull()
        val prevHighIndex = swingHighs.dropLast(1).lastOrNull()
        val prevLowIndex = swingLows.dropLast(1).lastOrNull()

        val lastHigh = lastHighIndex?.let { window[it].high }
        val lastLow = lastLowIndex?.let { window[it].low }
        val prevHigh = prevHighIndex?.let { window[it].high }
        val prevLow = prevLowIndex?.let { window[it].low }

        val trend = when {
            lastHigh == null || lastLow == null -> StructureTrend.INDECISE
            prevHigh == null || prevLow == null -> StructureTrend.INDECISE
            lastHigh > prevHigh && lastLow > prevLow -> StructureTrend.HAUSSIERE
            lastHigh < prevHigh && lastLow < prevLow -> StructureTrend.BAISSIERE
            else -> StructureTrend.INDECISE
        }

        val lastClose = window.last().close
        // Un BOS exige que la clôture dépasse le swing, et que ce swing soit antérieur.
        val bosUp = lastHigh != null && lastHighIndex != null && lastHighIndex < window.lastIndex &&
            lastClose > lastHigh
        val bosDown = lastLow != null && lastLowIndex != null && lastLowIndex < window.lastIndex &&
            lastClose < lastLow
        val chochUp = bosUp && trend == StructureTrend.BAISSIERE
        val chochDown = bosDown && trend == StructureTrend.HAUSSIERE

        // Support / résistance : le swing le plus proche du prix courant, dans chaque sens.
        val support = swingLows
            .map { window[it].low }
            .filter { it <= lastClose }
            .maxOrNull()
        val resistance = swingHighs
            .map { window[it].high }
            .filter { it >= lastClose }
            .minOrNull()

        return StructureSummary(
            trend = trend,
            lastSwingHigh = lastHigh,
            lastSwingLow = lastLow,
            bosUp = bosUp,
            bosDown = bosDown,
            chochUp = chochUp,
            chochDown = chochDown,
            support = support,
            resistance = resistance,
            pullback = false,
        )
    }

    /** Index du dernier swing, exposé pour les tests (et pour la lisibilité). */
    internal fun swingIndices(candles: List<Candle>, span: Int): Pair<List<Int>, List<Int>> {
        val highs = mutableListOf<Int>()
        val lows = mutableListOf<Int>()
        for (i in span until (candles.size - span)) {
            val high = candles[i].high
            val low = candles[i].low
            if ((1..span).all { candles[i - it].high < high && candles[i + it].high < high }) highs += i
            if ((1..span).all { candles[i - it].low > low && candles[i + it].low > low }) lows += i
        }
        return highs to lows
    }
}
