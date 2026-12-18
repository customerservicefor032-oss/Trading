package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Configurations de price action **mesurées, jamais notées**.
 *
 * Aucun point de score n'est accordé ici : le barème reste à 100 et les sept familles
 * existantes gardent leur poids. Ces détections sont donc affichées et journalisées pour être
 * évaluées hors échantillon (LOT 10.7) avant toute activation dans le score.
 */
data class PriceActionEvent(
    val name: String,
    val direction: AnalysisDirection,
    val detail: String,
)

object PriceAction {

    /** Une mèche est « de rejet » au-delà de la moitié du range et du double du corps. */
    private const val WICK_RANGE_RATIO = 0.5
    private const val WICK_BODY_RATIO = 2.0

    /** Corps « petit » d'un pin bar : au plus le tiers du range. */
    private const val PIN_BODY_RATIO = 1.0 / 3.0
    private const val PIN_WICK_RATIO = 0.6

    fun detect(candles: List<Candle>, atr: Double? = null): List<PriceActionEvent> {
        if (candles.size < 6) return emptyList()
        val events = mutableListOf<PriceActionEvent>()
        pinBar(candles)?.let(events::add)
        engulfing(candles)?.let(events::add)
        falseBreakout(candles)?.let(events::add)
        rejectionWick(candles)?.let(events::add)
        retest(candles, atr)?.let(events::add)
        return events
    }

    private fun pinBar(candles: List<Candle>): PriceActionEvent? {
        val c = candles.last()
        val range = c.high - c.low
        if (range <= 0.0) return null
        val body = abs(c.close - c.open)
        val lowerWick = min(c.open, c.close) - c.low
        val upperWick = c.high - max(c.open, c.close)
        if (body > range * PIN_BODY_RATIO) return null
        return when {
            lowerWick >= range * PIN_WICK_RATIO -> PriceActionEvent(
                "Pin bar haussier", AnalysisDirection.BUY,
                "mèche basse ${fmt(lowerWick)} sur un range de ${fmt(range)}",
            )
            upperWick >= range * PIN_WICK_RATIO -> PriceActionEvent(
                "Pin bar baissier", AnalysisDirection.SELL,
                "mèche haute ${fmt(upperWick)} sur un range de ${fmt(range)}",
            )
            else -> null
        }
    }

    private fun engulfing(candles: List<Candle>): PriceActionEvent? {
        val prev = candles[candles.size - 2]
        val last = candles.last()
        val prevBull = prev.close > prev.open
        val lastBull = last.close > last.open
        val prevBodyHigh = max(prev.open, prev.close)
        val prevBodyLow = min(prev.open, prev.close)
        return when {
            !prevBull && lastBull && last.close >= prevBodyHigh && last.open <= prevBodyLow ->
                PriceActionEvent("Engulfing haussier", AnalysisDirection.BUY, "corps avalé à la hausse")
            prevBull && !lastBull && last.close <= prevBodyLow && last.open >= prevBodyHigh ->
                PriceActionEvent("Engulfing baissier", AnalysisDirection.SELL, "corps avalé à la baisse")
            else -> null
        }
    }

    private fun falseBreakout(candles: List<Candle>): PriceActionEvent? {
        val last = candles.last()
        val before = candles.subList(max(0, candles.size - 4), candles.size - 1)
        val priorHigh = before.maxOf { it.high }
        val priorLow = before.minOf { it.low }
        return when {
            last.high > priorHigh && last.close < priorHigh -> PriceActionEvent(
                "Fausse cassure haussière", AnalysisDirection.SELL,
                "dépassement de ${fmt(priorHigh)} puis clôture en dessous",
            )
            last.low < priorLow && last.close > priorLow -> PriceActionEvent(
                "Fausse cassure baissière", AnalysisDirection.BUY,
                "percée de ${fmt(priorLow)} puis clôture au-dessus",
            )
            else -> null
        }
    }

    private fun rejectionWick(candles: List<Candle>): PriceActionEvent? {
        val c = candles.last()
        val range = c.high - c.low
        if (range <= 0.0) return null
        val body = abs(c.close - c.open)
        val lowerWick = min(c.open, c.close) - c.low
        val upperWick = c.high - max(c.open, c.close)
        // Un doji a deux mèches égales : ce n'est pas un rejet. Il faut une mèche dominante
        // et une mèche opposée courte, sinon un simple équilibre serait signalé à tort.
        val oppositeMax = range * 0.25
        return when {
            lowerWick >= range * WICK_RANGE_RATIO && lowerWick >= body * WICK_BODY_RATIO &&
                upperWick <= oppositeMax ->
                PriceActionEvent("Rejet par le bas", AnalysisDirection.BUY, "mèche basse dominante")
            upperWick >= range * WICK_RANGE_RATIO && upperWick >= body * WICK_BODY_RATIO &&
                lowerWick <= oppositeMax ->
                PriceActionEvent("Rejet par le haut", AnalysisDirection.SELL, "mèche haute dominante")
            else -> null
        }
    }

    /**
     * Retest : un niveau a été cassé récemment et le prix y revient à moins de 0,15 ATR.
     * Sans ATR, la détection est désactivée plutôt que devinée.
     */
    private fun retest(candles: List<Candle>, atr: Double?): PriceActionEvent? {
        if (atr == null || atr <= 0.0) return null
        val window = candles.takeLast(8)
        if (window.size < 8) return null
        val last = window.last()
        val priorHigh = window.subList(0, 6).maxOf { it.high }
        val priorLow = window.subList(0, 6).minOf { it.low }
        val brokeUp = window.subList(5, 7).any { it.close > priorHigh }
        val brokeDown = window.subList(5, 7).any { it.close < priorLow }
        val tolerance = atr * 0.15
        return when {
            brokeUp && abs(last.close - priorHigh) <= tolerance -> PriceActionEvent(
                "Retest de résistance cassée", AnalysisDirection.BUY,
                "retour à ${fmt(priorHigh)} à ${fmt(abs(last.close - priorHigh))} du niveau",
            )
            brokeDown && abs(last.close - priorLow) <= tolerance -> PriceActionEvent(
                "Retest de support cassé", AnalysisDirection.SELL,
                "retour à ${fmt(priorLow)} à ${fmt(abs(last.close - priorLow))} du niveau",
            )
            else -> null
        }
    }

    private fun fmt(value: Double): String = String.format(java.util.Locale.FRANCE, "%.2f", value)
}
