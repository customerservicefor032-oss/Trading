package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.engine.Indicators
import com.goldsniper.pro.engine.PositionSizing
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Analyse directionnelle continue, sans look-ahead.
 *
 * Le score (0–100) mesure la **qualité de la configuration**, jamais une probabilité de gain :
 * sept familles de critères, une seule fois chacune, et des portes qui ne rapportent aucun point.
 *
 * Trois refus distincts, jamais confondus :
 *  - portes de données et de coût → `ATTENDRE` (rien ne doit être présenté) ;
 *  - portes techniques → `POTENTIEL` (direction détectée, entrée non confirmée) ;
 *  - budget de risque insuffisant → le signal reste confirmé techniquement mais n'est
 *    **pas exécutable** : `executionBlocked`, et aucune alerte d'entrée n'est envoyée.
 */
class DirectionalAnalyzer(
    private val settings: AnalysisSettings = AnalysisSettings(),
) {

    fun analyze(
        mode: AnalysisMode,
        entryCandles: List<Candle>,
        confirmCandles: List<Candle>,
        contextCandles: List<Candle>,
        bid: Double?,
        ask: Double?,
        nowEpochSeconds: Long,
        quoteAgeSeconds: Long? = null,
        capitalUsd: Double = 50.0,
        riskPercent: Double = 0.5,
    ): AnalysisSnapshot {
        val entry = AnalysisInputs.closedOnly(entryCandles, mode.entrySeconds, nowEpochSeconds)
        val confirm = AnalysisInputs.closedOnly(confirmCandles, mode.confirmSeconds, nowEpochSeconds)
        val context = AnalysisInputs.closedOnly(contextCandles, mode.contextSeconds, nowEpochSeconds)

        if (entry.size < settings.minCandles) {
            return blocked(
                mode = mode,
                nowEpochSeconds = nowEpochSeconds,
                reason = "Historique ${mode.entryLabel} insuffisant : ${entry.size} bougies " +
                    "clôturées, ${settings.minCandles} nécessaires.",
                price = entry.lastOrNull()?.close,
            )
        }

        val last = entry.last()
        val closeAge = nowEpochSeconds - (last.epochSeconds + mode.entrySeconds)
        val spread = if (bid != null && ask != null && ask >= bid) ask - bid else null

        val closes = entry.map { it.close }
        val emaFast = Indicators.ema(closes, settings.emaFast).lastOrNull()
        val emaMid = Indicators.ema(closes, settings.emaMid).lastOrNull()
        val emaSlow = Indicators.ema(closes, settings.emaSlow).lastOrNull()
        val emaTrend = Indicators.ema(closes, settings.emaTrend).lastOrNull()
        val rsi = Indicators.rsi(closes, settings.rsiPeriod).lastOrNull()
        val macd = Indicators.macd(closes)
        val histogram = macd.histogram.lastOrNull()
        val previousHistogram = macd.histogram.dropLast(1).lastOrNull()
        val adx = Indicators.adx(entry, settings.adxPeriod).adx.lastOrNull()
        val atr = Indicators.atr(entry, settings.atrPeriod).lastOrNull()

        if (emaTrend == null || atr == null || rsi == null || adx == null) {
            return blocked(
                mode = mode,
                nowEpochSeconds = nowEpochSeconds,
                reason = "Indicateurs incomplets : ${entry.size} bougies ne suffisent pas pour " +
                    "EMA ${settings.emaTrend}, RSI, ADX et ATR.",
                price = last.close,
                trigger = last.epochSeconds,
            )
        }

        val structure = MarketStructure.analyze(entry, settings.swingSpan, settings.lookback)
        val structureWithPullback = structure.copy(pullback = pullbackTest(last, emaMid, structure))

        val confirmation = read(confirm, mode.confirmLabel, settings.emaMid, settings.emaSlow)
        val contextReading = read(context, mode.contextLabel, settings.emaSlow, settings.emaSlow)

        val buyFactors = factors(
            true, last.close, emaFast, emaMid, emaSlow, emaTrend, rsi, histogram,
            previousHistogram, adx, structureWithPullback, confirmation, contextReading,
        )
        val sellFactors = factors(
            false, last.close, emaFast, emaMid, emaSlow, emaTrend, rsi, histogram,
            previousHistogram, adx, structureWithPullback, confirmation, contextReading,
        )

        val buyScore = buyFactors.sumOf { it.points }
        val sellScore = sellFactors.sumOf { it.points }
        val direction = when {
            buyScore - sellScore >= settings.directionMargin -> AnalysisDirection.BUY
            sellScore - buyScore >= settings.directionMargin -> AnalysisDirection.SELL
            else -> AnalysisDirection.NEUTRE
        }
        val factors = when (direction) {
            AnalysisDirection.BUY -> buyFactors
            AnalysisDirection.SELL -> sellFactors
            AnalysisDirection.NEUTRE -> buyFactors + sellFactors
        }
        val score = when (direction) {
            AnalysisDirection.BUY -> buyScore
            AnalysisDirection.SELL -> sellScore
            AnalysisDirection.NEUTRE -> maxOf(buyScore, sellScore)
        }
        val levels = levels(direction, last.close, atr, mode, capitalUsd, riskPercent)

        val dataBlocks = mutableListOf<String>()
        val technicalGates = mutableListOf<String>()
        val executionNotes = mutableListOf<String>()

        if (closeAge !in 0..settings.maxCandleAgeSeconds) {
            dataBlocks += "Bougie ${mode.entryLabel} périmée : clôturée il y a $closeAge s " +
                "(maximum ${settings.maxCandleAgeSeconds} s)."
        }
        if (quoteAgeSeconds != null && quoteAgeSeconds > settings.maxQuoteAgeSeconds) {
            dataBlocks += "Cotation périmée : $quoteAgeSeconds s (maximum " +
                "${settings.maxQuoteAgeSeconds} s)."
        }
        if (spread == null) {
            dataBlocks += "Spread indisponible : aucun bid/ask réel reçu, entrée non autorisée."
        } else {
            if (spread > settings.maxSpreadUsd) {
                dataBlocks += "Spread $${fmt(spread)} au-dessus du plafond " +
                    "$${fmt(settings.maxSpreadUsd)}."
            }
            if (spread > settings.maxSpreadAtrRatio * atr) {
                dataBlocks += "Spread $${fmt(spread)} supérieur à " +
                    "${(settings.maxSpreadAtrRatio * 100).roundToInt()} % de l'ATR " +
                    "(${fmt(settings.maxSpreadAtrRatio * atr)})."
            }
        }
        if (direction != AnalysisDirection.NEUTRE) {
            if (!structureConfirmed(direction, structureWithPullback)) {
                technicalGates += "Structure non confirmée : aucun BOS/CHOCH ${direction.label} " +
                    "sur bougie clôturée (structure ${structureWithPullback.trend.label})."
            }
            if (!confirmation.aligned) {
                technicalGates += "Confirmation ${mode.confirmLabel} non alignée " +
                    "(EMA ${settings.emaMid}/${settings.emaSlow} " +
                    "${confirmation.direction.label})."
            }
            if (adx < settings.adxMin) {
                technicalGates += "ADX ${fmt(adx)} sous le seuil " +
                    "${settings.adxMin.roundToInt()} : pas de tendance exploitable."
            }
            if (score < settings.confirmScore) {
                technicalGates += "Score ${score.roundToInt()}/100 sous le seuil de " +
                    "confirmation ${settings.confirmScore}."
            }
        }

        val state = when {
            direction == AnalysisDirection.NEUTRE -> AnalysisState.ATTENDRE
            dataBlocks.isNotEmpty() -> AnalysisState.ATTENDRE
            technicalGates.isEmpty() -> AnalysisState.CONFIRME
            else -> AnalysisState.POTENTIEL
        }

        if (levels == null) {
            executionNotes += "Aucun niveau calculable : ATR indisponible."
        } else if (!levels.isExecutable) {
            executionNotes += "Lot minimum 0,01 refusé : il risquerait " +
                "$${fmt(levels.minLotRiskUsd)} pour un budget de " +
                "$${fmt(levels.riskBudgetUsd)} (capital × risque)."
        }

        val reasons = buildList {
            addAll(dataBlocks)
            addAll(technicalGates)
            addAll(executionNotes)
            if (isEmpty() && direction == AnalysisDirection.NEUTRE) {
                add(
                    "Aucune direction dominante : écart de preuves " +
                        "${abs(buyScore - sellScore).roundToInt()} points " +
                        "(minimum ${settings.directionMargin.roundToInt()}).",
                )
            }
            if (isEmpty()) {
                add(
                    "Toutes les conditions sont réunies sur la bougie ${mode.entryLabel} " +
                        "clôturée du ${stamp(last.epochSeconds)}.",
                )
            }
        }

        return AnalysisSnapshot(
            mode = mode,
            direction = direction,
            state = state,
            score = score.coerceIn(0.0, 100.0).roundToInt(),
            factors = factors,
            levels = levels,
            price = last.close,
            spread = spread,
            atr = atr,
            adx = adx,
            rsi = rsi,
            structure = structureWithPullback,
            confirmation = confirmation,
            context = contextReading,
            triggerCandleEpoch = last.epochSeconds,
            analyzedAtEpoch = nowEpochSeconds,
            reasons = reasons,
            executionBlocked = levels == null || !levels.isExecutable,
        )
    }

    // ------------------------------------------------------------------ score

    private fun factors(
        buy: Boolean,
        close: Double,
        emaFast: Double?,
        emaMid: Double?,
        emaSlow: Double?,
        emaTrend: Double?,
        rsi: Double,
        histogram: Double?,
        previousHistogram: Double?,
        adx: Double,
        structure: StructureSummary,
        confirmation: TimeframeReading,
        context: TimeframeReading,
    ): List<ScoreFactor> {
        val p = settings.points
        val sign = if (buy) 1.0 else -1.0
        val out = mutableListOf<ScoreFactor>()

        // 1. Alignement EMA : quatre conditions indépendantes, parts égales.
        val conditions = listOfNotNull(
            emaFast != null && emaMid != null && (emaFast - emaMid) * sign > 0,
            emaMid != null && emaSlow != null && (emaMid - emaSlow) * sign > 0,
            emaSlow != null && emaTrend != null && (emaSlow - emaTrend) * sign > 0,
            emaTrend != null && (close - emaTrend) * sign > 0,
        )
        val emaPoints = conditions.count { it } * (p.ema / 4.0)
        out += ScoreFactor(
            "Alignement EMA 9/21/50/200",
            emaPoints, p.ema.toDouble(), emaPoints >= p.ema * 0.6,
        )

        // 2. Structure : une seule famille, dégressive.
        val breakout = if (buy) {
            structure.bosUp || structure.chochUp
        } else {
            structure.bosDown || structure.chochDown
        }
        val trendOk = structure.trend ==
            (if (buy) StructureTrend.HAUSSIERE else StructureTrend.BAISSIERE)
        val structurePoints = when {
            breakout && trendOk -> p.structure.toDouble()
            breakout || trendOk -> p.structure * 0.5
            else -> 0.0
        }
        out += ScoreFactor(
            "Structure ${if (buy) "HH/HL" else "LH/LL"} et cassure",
            structurePoints, p.structure.toDouble(), structurePoints >= p.structure * 0.5,
        )

        // 3. RSI dans la zone directionnelle.
        val rsiOk = if (buy) {
            rsi in settings.rsiBuyMin..settings.rsiBuyMax
        } else {
            rsi in settings.rsiSellMin..settings.rsiSellMax
        }
        out += ScoreFactor(
            "RSI ${fmt(rsi)} dans la zone ${if (buy) "achat" else "vente"}",
            if (rsiOk) p.rsi.toDouble() else 0.0, p.rsi.toDouble(), rsiOk,
        )

        // 4. MACD : signe de l'histogramme, puis accélération.
        val histPositive = histogram != null && histogram * sign > 0
        val accelerating = histPositive && previousHistogram != null &&
            abs(histogram ?: 0.0) > abs(previousHistogram)
        val macdPoints = (if (histPositive) p.macd * 0.7 else 0.0) +
            (if (accelerating) p.macd * 0.3 else 0.0)
        out += ScoreFactor(
            "MACD histogramme", macdPoints, p.macd.toDouble(), macdPoints >= p.macd * 0.7,
        )

        // 5. Force de la tendance (ADX), progressive puis plafonnée.
        val adxPoints = when {
            adx >= settings.adxStrong -> p.adx.toDouble()
            adx <= settings.adxMin -> 0.0
            else -> p.adx * (adx - settings.adxMin) / (settings.adxStrong - settings.adxMin)
        }
        out += ScoreFactor(
            "ADX ${fmt(adx)}",
            adxPoints, p.adx.toDouble(), adxPoints >= p.adx * 0.5,
        )

        // 6. Confirmation du timeframe supérieur.
        val confirmOk = confirmation.aligned &&
            confirmation.direction == (if (buy) AnalysisDirection.BUY else AnalysisDirection.SELL)
        out += ScoreFactor(
            "Confirmation ${confirmation.label}",
            if (confirmOk) p.confirmation.toDouble() else 0.0,
            p.confirmation.toDouble(), confirmOk,
        )

        // 7. Contexte du timeframe supérieur.
        val contextOk = context.close != null && context.emaFast != null &&
            (context.close - context.emaFast) * sign > 0
        out += ScoreFactor(
            "Contexte ${context.label}",
            if (contextOk) p.context.toDouble() else 0.0, p.context.toDouble(), contextOk,
        )

        return out
    }

    // ------------------------------------------------------------------ niveaux

    private fun levels(
        direction: AnalysisDirection,
        close: Double,
        atr: Double,
        mode: AnalysisMode,
        capitalUsd: Double,
        riskPercent: Double,
    ): TradeLevels? {
        if (direction == AnalysisDirection.NEUTRE) return null
        val sign = if (direction == AnalysisDirection.BUY) 1.0 else -1.0
        val stop = close - sign * mode.stopsAtr * atr
        val risk = abs(close - stop)
        if (risk <= 0.0) return null
        val plan = PositionSizing.plan(
            capitalUsd = capitalUsd,
            riskPercent = riskPercent,
            riskPerUnit = risk,
        )
        return TradeLevels(
            direction = direction,
            entryLow = close - sign * settings.entryZoneAtr * atr,
            entryHigh = close + sign * settings.entryZoneAtr * atr,
            stopLoss = stop,
            tp1 = close + sign * settings.tp1R * risk,
            tp2 = close + sign * settings.tp2R * risk,
            tp3 = close + sign * settings.tp3R * risk,
            riskPerUnit = risk,
            rewardRisk1 = settings.tp1R,
            rewardRisk2 = settings.tp2R,
            rewardRisk3 = settings.tp3R,
            lots = plan.lots,
            minLotRiskUsd = plan.minVolumeRiskUsd,
            riskBudgetUsd = plan.riskBudgetUsd,
        )
    }

    // ------------------------------------------------------------------ outils

    private fun read(
        candles: List<Candle>,
        label: String,
        fastPeriod: Int,
        slowPeriod: Int,
    ): TimeframeReading {
        if (candles.size < slowPeriod + 1) {
            return TimeframeReading(
                label, null, null, null, false, AnalysisDirection.NEUTRE, candles.size,
            )
        }
        val closes = candles.map { it.close }
        val fast = Indicators.ema(closes, fastPeriod).lastOrNull()
        val slow = Indicators.ema(closes, slowPeriod).lastOrNull()
        val close = closes.last()
        val direction = when {
            fast == null || slow == null -> AnalysisDirection.NEUTRE
            fast > slow && close > fast -> AnalysisDirection.BUY
            fast < slow && close < fast -> AnalysisDirection.SELL
            else -> AnalysisDirection.NEUTRE
        }
        return TimeframeReading(
            label = label,
            emaFast = fast,
            emaSlow = slow,
            close = close,
            aligned = direction != AnalysisDirection.NEUTRE,
            direction = direction,
            candles = candles.size,
        )
    }

    private fun structureConfirmed(
        direction: AnalysisDirection,
        structure: StructureSummary,
    ): Boolean = when (direction) {
        AnalysisDirection.BUY ->
            (structure.bosUp || structure.chochUp) && structure.trend == StructureTrend.HAUSSIERE
        AnalysisDirection.SELL ->
            (structure.bosDown || structure.chochDown) && structure.trend == StructureTrend.BAISSIERE
        AnalysisDirection.NEUTRE -> false
    }

    /** Retest de l'EMA médiane dans le sens de la structure : mesuré, jamais supposé. */
    private fun pullbackTest(last: Candle, emaMid: Double?, structure: StructureSummary): Boolean {
        val mid = emaMid ?: return false
        return when (structure.trend) {
            StructureTrend.HAUSSIERE -> last.low <= mid && last.close >= mid
            StructureTrend.BAISSIERE -> last.high >= mid && last.close <= mid
            StructureTrend.INDECISE -> false
        }
    }

    private fun blocked(
        mode: AnalysisMode,
        nowEpochSeconds: Long,
        reason: String,
        price: Double?,
        trigger: Long? = null,
    ): AnalysisSnapshot = AnalysisSnapshot(
        mode = mode,
        direction = AnalysisDirection.NEUTRE,
        state = AnalysisState.ATTENDRE,
        price = price,
        triggerCandleEpoch = trigger,
        analyzedAtEpoch = nowEpochSeconds,
        reasons = listOf(reason),
        executionBlocked = true,
    )

    private fun fmt(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)

    private fun stamp(epochSeconds: Long): String =
        Instant.ofEpochSecond(epochSeconds)
            .atZone(ZoneId.of("America/New_York"))
            .format(DateTimeFormatter.ofPattern("dd/MM HH:mm"))
}
