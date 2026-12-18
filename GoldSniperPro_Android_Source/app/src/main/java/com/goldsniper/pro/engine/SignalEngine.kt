package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.Quote
import com.goldsniper.pro.domain.ageSeconds
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Moteur d'analyse XAUUSD (M5, confirmation M15).
 *
 * Règles :
 * - seules les bougies **clôturées** sont utilisées (la bougie en cours est écartée) ;
 * - tendance M5 (EMA50/EMA200) et M15 (EMA21/EMA50) doivent être alignées ;
 * - déclencheur : croisement EMA9/EMA21 dans le sens de la tendance, sur une des
 *   [EngineSettings.crossLookback] dernières bougies ;
 * - filtres de spread et de volatilité avant toute proposition ;
 * - niveaux dérivés de l'ATR, jamais d'un chiffre fixe.
 *
 * Aucun ordre n'est émis : la sortie est une proposition de niveaux à saisir manuellement.
 * Le score produit est une qualité de setup, jamais une probabilité de gain.
 */
class SignalEngine(private val settings: EngineSettings = EngineSettings()) {

    private companion object {
        /** Écart absolu minimal pour éviter les faux positifs sur séries à volatilité constante. */
        const val ATR_EPSILON = 1e-9
    }

    fun evaluate(
        symbol: String,
        m5: List<Candle>,
        m15: List<Candle>,
        quote: Quote?,
        nowEpochSeconds: Long,
    ): EngineOutcome {
        val closedM5 = closedCandles(m5, EngineSettings.M5_SECONDS, nowEpochSeconds)
        val closedM15 = closedCandles(m15, EngineSettings.M15_SECONDS, nowEpochSeconds)

        val minM5 = maxOf(settings.emaTrend + 1, 2 * settings.adxPeriod + 1, settings.atrPeriod + 1)
        if (closedM5.size < minM5) {
            return EngineOutcome.NoSignal(
                listOf("Données insuffisantes : ${closedM5.size} bougies M5 clôturées, $minM5 requises."),
                RefusalCode.DONNEES,
            )
        }
        val minM15 = settings.m15EmaSlow + 1
        if (closedM15.size < minM15) {
            return EngineOutcome.NoSignal(
                listOf("Données insuffisantes : ${closedM15.size} bougies M15 clôturées, $minM15 requises."),
                RefusalCode.DONNEES,
            )
        }
        if (quote == null) {
            return EngineOutcome.NoSignal(
                listOf("Aucune cotation reçue : impossible de calculer une entrée."),
                RefusalCode.COTATION,
            )
        }
        val quoteAge = quote.ageSeconds(nowEpochSeconds)
        if (quoteAge > settings.maxQuoteAgeSeconds) {
            return EngineOutcome.NoSignal(
                listOf("Cotation périmée ($quoteAge s) : signal refusé."),
                RefusalCode.DONNEES_PERIMEES,
            )
        }
        val lastCandle = closedM5.last()
        if (lastCandle.ageSeconds(nowEpochSeconds, EngineSettings.M5_SECONDS) > settings.maxCandleAgeSeconds) {
            return EngineOutcome.NoSignal(
                listOf("Bougies M5 périmées : le flux ne se met plus à jour."),
                RefusalCode.DONNEES_PERIMEES,
            )
        }
        val lastM15 = closedM15.last()
        if (lastM15.ageSeconds(nowEpochSeconds, EngineSettings.M15_SECONDS) > settings.maxCandleAgeSeconds) {
            return EngineOutcome.NoSignal(
                listOf("Bougies M15 périmées : la confirmation de tendance n'est plus à jour."),
                RefusalCode.DONNEES_PERIMEES,
            )
        }

        val closes = closedM5.map { it.close }
        val emaFast = Indicators.ema(closes, settings.emaFast)
        val emaMid = Indicators.ema(closes, settings.emaMid)
        val emaSlow = Indicators.ema(closes, settings.emaSlow)
        val emaTrend = Indicators.ema(closes, settings.emaTrend)
        val rsi = Indicators.rsi(closes, settings.rsiPeriod)
        val macd = Indicators.macd(closes, settings.macdFast, settings.macdSlow, settings.macdSignal)
        val adx = Indicators.adx(closedM5, settings.adxPeriod)
        val atrSeries = Indicators.atr(closedM5, settings.atrPeriod)

        val last = closedM5.lastIndex
        val atr = atrSeries[last]
            ?: return EngineOutcome.NoSignal(
                listOf("ATR indisponible : données insuffisantes."),
                RefusalCode.DONNEES,
            )
        val emaFastNow = emaFast[last] ?: return insufficient()
        val emaMidNow = emaMid[last] ?: return insufficient()
        val emaSlowNow = emaSlow[last] ?: return insufficient()
        val emaTrendNow = emaTrend[last] ?: return insufficient()
        val rsiNow = rsi[last] ?: return insufficient()
        val macdHist = macd.histogram[last] ?: return insufficient()
        val adxNow = adx.adx[last] ?: return insufficient()
        val plusDi = adx.plusDi[last] ?: return insufficient()
        val minusDi = adx.minusDi[last] ?: return insufficient()

        val spread = quote.spread
            ?: return EngineOutcome.NoSignal(
                listOf("Spread indisponible (bid/ask absents du flux)."),
                RefusalCode.SPREAD,
            )
        if (spread > settings.maxSpreadUsd) {
            return EngineOutcome.NoSignal(
                listOf("Spread excessif : ${fmt(spread)} USD > ${fmt(settings.maxSpreadUsd)} USD autorisé."),
                RefusalCode.SPREAD,
                RefusalDetail(atr = atr, spread = spread),
            )
        }
        if (spread > settings.maxSpreadAtrRatio * atr) {
            return EngineOutcome.NoSignal(
                listOf(
                    "Spread trop large face à la volatilité : ${fmt(spread)} USD " +
                        "> ${fmt(settings.maxSpreadAtrRatio * atr)} USD (30 % de l'ATR)."
                ),
                RefusalCode.SPREAD,
                RefusalDetail(atr = atr, spread = spread),
            )
        }
        val band = atrBand(atrSeries)
        if (band != null) {
            val lowBound = band.first * (1 - settings.atrBandTolerance)
            val highBound = band.second * (1 + settings.atrBandTolerance)
            if (atr < lowBound - ATR_EPSILON) {
                return EngineOutcome.NoSignal(
                    listOf("Volatilité trop faible : ATR ${fmt(atr)} < ${fmt(lowBound)} (P20 des 100 dernières bougies)."),
                    RefusalCode.VOLATILITE_FAIBLE,
                    RefusalDetail(atr = atr, atrLow = lowBound, atrHigh = highBound, spread = spread),
                )
            }
            if (atr > highBound + ATR_EPSILON) {
                return EngineOutcome.NoSignal(
                    listOf("Volatilité extrême : ATR ${fmt(atr)} > ${fmt(highBound)} (P95 des 100 dernières bougies)."),
                    RefusalCode.VOLATILITE_EXTREME,
                    RefusalDetail(atr = atr, atrLow = lowBound, atrHigh = highBound, spread = spread),
                )
            }
        }

        val m15Closes = closedM15.map { it.close }
        val m15Fast = Indicators.ema(m15Closes, settings.m15EmaFast).last()
        val m15Slow = Indicators.ema(m15Closes, settings.m15EmaSlow).last()
            ?: return insufficient()
        val m15Close = m15Closes.last()
        val m15Atr = Indicators.atr(closedM15, settings.atrPeriod).lastOrNull()

        val trend = TrendAnalysis.snapshot(emaSlowNow, emaTrendNow, lastCandle.close, atr)
        val bullishM5 = trend.side == TrendSide.HAUSSIERE
        val bearishM5 = trend.side == TrendSide.BAISSIERE
        val bullishM15 = m15Fast != null && m15Fast > m15Slow && m15Close > m15Slow
        val bearishM15 = m15Fast != null && m15Fast < m15Slow && m15Close < m15Slow

        val crossUp = crossedRecently(emaFast, emaMid, bullish = true)
        val crossDown = crossedRecently(emaFast, emaMid, bullish = false)

        val buyOk = bullishM5 && bullishM15 && crossUp &&
            rsiNow in settings.rsiBuyMin..settings.rsiBuyMax &&
            macdHist > 0 && adxNow >= settings.adxMin && plusDi > minusDi
        val sellOk = bearishM5 && bearishM15 && crossDown &&
            rsiNow in settings.rsiSellMin..settings.rsiSellMax &&
            macdHist < 0 && adxNow >= settings.adxMin && minusDi > plusDi

        if (!buyOk && !sellOk) {
            val reasons = rejectionReasons(
                trend, bullishM15, bearishM15,
                crossUp, crossDown, rsiNow, macdHist, adxNow, plusDi, minusDi,
            )
            return EngineOutcome.NoSignal(
                reasons = reasons,
                code = primaryCode(
                    trend, bullishM15, bearishM15, crossUp, crossDown,
                    rsiNow, macdHist, adxNow, plusDi, minusDi, reasons,
                ),
                detail = RefusalDetail(
                    atr = atr,
                    atrLow = band?.first?.times(1 - settings.atrBandTolerance),
                    atrHigh = band?.second?.times(1 + settings.atrBandTolerance),
                    spread = spread,
                    adx = adxNow,
                    rsi = rsiNow,
                ),
            )
        }

        val direction = if (buyOk) SignalDirection.BUY else SignalDirection.SELL
        val score = score(
            direction = direction,
            atr = atr,
            m15Atr = m15Atr,
            emaFast = emaFastNow,
            emaMid = emaMidNow,
            emaSlow = emaSlowNow,
            emaTrend = emaTrendNow,
            m15Fast = m15Fast ?: m15Slow,
            m15Slow = m15Slow,
            rsi = rsiNow,
            macdHist = macdHist,
            adx = adxNow,
            spread = spread,
        )
        if (score.total < settings.minScore) {
            return EngineOutcome.NoSignal(
                listOf("Qualité du setup insuffisante : ${score.total}/100 (minimum ${settings.minScore})."),
                RefusalCode.SCORE,
                RefusalDetail(
                    atr = atr,
                    atrLow = band?.first?.times(1 - settings.atrBandTolerance),
                    atrHigh = band?.second?.times(1 + settings.atrBandTolerance),
                    spread = spread,
                    adx = adxNow,
                    rsi = rsiNow,
                    score = score.total,
                ),
            )
        }

        val riskDistance = maxOf(settings.slAtrMultiplier * atr, settings.slSpreadMultiplier * spread)
        val entry = quote.price
        val sign = if (direction == SignalDirection.BUY) 1.0 else -1.0
        val levels = SignalLevels(
            entry = entry,
            stopLoss = entry - sign * riskDistance,
            tp1 = entry + sign * settings.tp1Ratio * riskDistance,
            tp2 = entry + sign * settings.tp2Ratio * riskDistance,
            tp3 = entry + sign * settings.tp3Ratio * riskDistance,
        )

        val signal = Signal(
            direction = direction,
            symbol = symbol,
            createdAtEpochSeconds = nowEpochSeconds,
            triggerCandleEpochSeconds = lastCandle.epochSeconds,
            levels = levels,
            score = score,
            atr = atr,
            spread = spread,
            adx = adxNow,
            rsi = rsiNow,
            expiresAtEpochSeconds = lastCandle.epochSeconds +
                (settings.expiryCandles + 1) * EngineSettings.M5_SECONDS,
            reasons = buildList {
                add(trend.message)
                add(if (direction == SignalDirection.BUY) "M15 aligné haussier" else "M15 aligné baissier")
                add(if (direction == SignalDirection.BUY) "Croisement EMA9/EMA21 haussier" else "Croisement EMA9/EMA21 baissier")
                add("RSI ${fmt(rsiNow)}")
                add("ADX ${fmt(adxNow)}")
                add("Spread ${fmt(spread)} USD")
            },
        )
        return EngineOutcome.SignalReady(signal)
    }

    private fun insufficient() = EngineOutcome.NoSignal(listOf("Indicateurs incomplets : données insuffisantes."))

    private fun closedCandles(candles: List<Candle>, granularitySeconds: Long, now: Long): List<Candle> =
        candles
            .filter { it.epochSeconds + granularitySeconds <= now }
            .sortedBy { it.epochSeconds }

    /** Vrai si le croisement a eu lieu sur une des dernières bougies (0 = bougie courante). */
    private fun crossedRecently(fast: List<Double?>, slow: List<Double?>, bullish: Boolean): Boolean {
        val last = fast.lastIndex
        for (offset in 0 until settings.crossLookback + 1) {
            val i = last - offset
            if (i < 1) return false
            val f = fast[i] ?: return false
            val s = slow[i] ?: return false
            val previousFast = fast[i - 1] ?: return false
            val previousSlow = slow[i - 1] ?: return false
            val crossed = if (bullish) f > s && previousFast <= previousSlow else f < s && previousFast >= previousSlow
            if (crossed) return true
        }
        return false
    }

    /** Bande P20/P95 de l'ATR des bougies précédentes (la bougie courante est exclue). */
    private fun atrBand(atr: List<Double?>): Pair<Double, Double>? {
        val history = atr.dropLast(1).filterNotNull().takeLast(settings.atrLookback).sorted()
        if (history.size < 20) return null
        return percentile(history, settings.atrPercentileLow) to percentile(history, settings.atrPercentileHigh)
    }

    private fun percentile(sorted: List<Double>, q: Double): Double {
        if (sorted.isEmpty()) return Double.NaN
        val position = (sorted.size - 1) * q
        val lower = kotlin.math.floor(position).toInt()
        val upper = kotlin.math.ceil(position).toInt()
        if (lower == upper) return sorted[lower]
        val weight = position - lower
        return sorted[lower] + (sorted[upper] - sorted[lower]) * weight
    }

    private fun score(
        direction: SignalDirection,
        atr: Double,
        m15Atr: Double?,
        emaFast: Double,
        emaMid: Double,
        emaSlow: Double,
        emaTrend: Double,
        m15Fast: Double,
        m15Slow: Double,
        rsi: Double,
        macdHist: Double,
        adx: Double,
        spread: Double,
    ): ScoreBreakdown {
        val sign = if (direction == SignalDirection.BUY) 1.0 else -1.0
        // Échelles v2 : un écart de 1,5 ATR (M5) ou 0,75 ATR (M15) sature la famille.
        // L'ancienne échelle MACD (0,15 ATR) était saturée presque en permanence : elle
        // n'apportait plus d'information, d'où le passage à 0,5 ATR.
        val trendScale = if (settings.scoreProfile == ScoreProfile.V1_LEGACY) 0.5 else 1.5
        val m15Scale = if (settings.scoreProfile == ScoreProfile.V1_LEGACY) 0.5 else 0.75
        val macdScale = if (settings.scoreProfile == ScoreProfile.V1_LEGACY) 0.15 else 0.5
        val trendSeparation = (sign * (emaSlow - emaTrend)) / max(atr * trendScale, 1e-9)
        val momentumSeparation = (sign * (emaFast - emaMid)) / max(atr * 0.3, 1e-9)
        val m15Reference = (m15Atr ?: atr) * m15Scale
        val m15Separation = (sign * (m15Fast - m15Slow)) / max(m15Reference, 1e-9)
        val macdRatio = abs(macdHist) / max(atr * macdScale, 1e-9)
        val adxRatio = (adx - settings.adxMin) / max(settings.adxStrong - settings.adxMin, 1e-9)
        val (rsiMin, rsiMax) = if (direction == SignalDirection.BUY) {
            settings.rsiBuyMin to settings.rsiBuyMax
        } else {
            settings.rsiSellMin to settings.rsiSellMax
        }
        val rsiCenter = (rsiMin + rsiMax) / 2
        val rsiHalf = max((rsiMax - rsiMin) / 2, 1e-9)
        val rsiQuality = 1 - abs(rsi - rsiCenter) / rsiHalf
        val spreadQuality = 1 - spread / max(settings.maxSpreadAtrRatio * atr, 1e-9)

        val components = when (settings.scoreProfile) {
            ScoreProfile.V1_LEGACY -> listOf(
                ScoreComponent("Alignement M5 (EMA50/EMA200)", points(trendSeparation, 20), 20),
                ScoreComponent("Confirmation M15", points(m15Separation, 20), 20),
                ScoreComponent("Momentum EMA9/EMA21", points(momentumSeparation, 15), 15),
                ScoreComponent("MACD", points(macdRatio, 15), 15),
                ScoreComponent("ADX", points(adxRatio, 15), 15),
                ScoreComponent("RSI", points(rsiQuality, 10), 10),
                ScoreComponent("Spread", points(spreadQuality, 5), 5),
            )

            ScoreProfile.V2_FAMILIES -> listOf(
                ScoreComponent("Tendance M5 (EMA50/EMA200)", points(trendSeparation, 40), 40),
                ScoreComponent("Confirmation M15", points(m15Separation, 30), 30),
                ScoreComponent("Momentum (MACD)", points(macdRatio, 20), 20),
                ScoreComponent("RSI", points(rsiQuality, 10), 10),
            )
        }
        return ScoreBreakdown(
            total = components.sumOf { it.points }.coerceIn(0, 100),
            components = components,
        )
    }

    private fun points(ratio: Double, maxPoints: Int): Int =
        (ratio.coerceIn(0.0, 1.0) * maxPoints).roundToInt()

    /**
     * Première barrière réellement bloquante, dans le même ordre que [rejectionReasons].
     * Elle sert au comptage du diagnostic ; elle ne modifie aucune décision.
     */
    private fun primaryCode(
        trend: TrendSnapshot,
        bullishM15: Boolean,
        bearishM15: Boolean,
        crossUp: Boolean,
        crossDown: Boolean,
        rsi: Double,
        macdHist: Double,
        adx: Double,
        plusDi: Double,
        minusDi: Double,
        reasons: List<String>,
    ): RefusalCode {
        val bullishM5 = trend.side == TrendSide.HAUSSIERE
        val bearishM5 = trend.side == TrendSide.BAISSIERE
        return when {
            !bullishM5 && !bearishM5 -> RefusalCode.TENDANCE
            bullishM5 && bearishM15 -> RefusalCode.M15
            bearishM5 && bullishM15 -> RefusalCode.M15
            !bullishM15 && !bearishM15 -> RefusalCode.M15
            !crossUp && !crossDown -> RefusalCode.CROISEMENT
            adx < settings.adxMin -> RefusalCode.ADX
            bullishM5 && plusDi <= minusDi -> RefusalCode.DI
            bearishM5 && minusDi <= plusDi -> RefusalCode.DI
            bullishM5 && rsi !in settings.rsiBuyMin..settings.rsiBuyMax -> RefusalCode.RSI
            bearishM5 && rsi !in settings.rsiSellMin..settings.rsiSellMax -> RefusalCode.RSI
            bullishM5 && macdHist <= 0 -> RefusalCode.MACD
            bearishM5 && macdHist >= 0 -> RefusalCode.MACD
            reasons.any { it.startsWith("Qualité du setup") } -> RefusalCode.SCORE
            else -> RefusalCode.AUCUN
        }
    }

    private fun rejectionReasons(
        trend: TrendSnapshot,
        bullishM15: Boolean,
        bearishM15: Boolean,
        crossUp: Boolean,
        crossDown: Boolean,
        rsi: Double,
        macdHist: Double,
        adx: Double,
        plusDi: Double,
        minusDi: Double,
    ): List<String> = buildList {
        val bullishM5 = trend.side == TrendSide.HAUSSIERE
        val bearishM5 = trend.side == TrendSide.BAISSIERE
        when {
            !bullishM5 && !bearishM5 -> add(trend.message)
            bullishM5 && bearishM15 -> add("M15 contredit M5 : tendance haussière en M5, baissière en M15.")
            bearishM5 && bullishM15 -> add("M15 contredit M5 : tendance baissière en M5, haussière en M15.")
        }
        if (bullishM5 || bearishM5) {
            if (!bullishM15 && !bearishM15) add("Confirmation M15 absente (EMA21/EMA50 non alignées).")
            if (!crossUp && !crossDown) add("Aucun croisement EMA9/EMA21 récent.")
            if (adx < settings.adxMin) add("ADX insuffisant : ${fmt(adx)} < ${fmt(settings.adxMin)} (marché sans direction).")
            if (plusDi <= minusDi && !bullishM5) add("DI+ ne domine pas : pression vendeuse.")
            if (minusDi <= plusDi && bullishM5) add("DI- ne domine pas : pression acheteuse.")
            if (rsi !in settings.rsiBuyMin..settings.rsiBuyMax && bullishM5) {
                add("RSI ${fmt(rsi)} hors zone d'achat ${fmt(settings.rsiBuyMin)}–${fmt(settings.rsiBuyMax)}.")
            }
            if (rsi !in settings.rsiSellMin..settings.rsiSellMax && bearishM5) {
                add("RSI ${fmt(rsi)} hors zone de vente ${fmt(settings.rsiSellMin)}–${fmt(settings.rsiSellMax)}.")
            }
            if (macdHist <= 0 && bullishM5) add("MACD défavorable (histogramme ≤ 0).")
            if (macdHist >= 0 && bearishM5) add("MACD défavorable (histogramme ≥ 0).")
        }
        if (isEmpty()) add("Configuration incomplète : aucun signal pris.")
    }

    private fun fmt(value: Double): String = String.format(java.util.Locale.FRANCE, "%.2f", value)
}
