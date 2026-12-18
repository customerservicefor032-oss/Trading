package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import java.io.File
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Backtest **du même code que l'application** (`DirectionalAnalyzer`), sur des bougies réelles
 * Deriv, sans look-ahead : à chaque bougie clôturée, l'analyseur ne voit que le passé.
 *
 * Coûts : spread mesuré au lot 8.6 (0,62 USD) + slippage 0,10 USD, convertis en R par le
 * risque de la configuration. Sortie au premier des deux : TP1 (1R) ou stop (−1R), stop
 * prioritaire si les deux sont touchés dans la même bougie (convention du lot 8.5).
 */
object AnalysisBacktestRunner {

    private const val WINDOW = 600
    private const val MAX_BARS_IN_TRADE = 24
    private const val SPREAD_USD = 0.62
    private const val SLIPPAGE_USD = 0.10

    data class Trade(val index: Int, val r: Double, val won: Boolean, val bars: Int)

    private data class Split(val label: String, val trades: List<Double>, val days: Double, val wins: Int)

    @JvmStatic
    fun main(args: Array<String>) {
        val m5 = load(args.getOrNull(0) ?: "/tmp/long_m5.json", 300L)
        val m15 = load(args.getOrNull(1) ?: "/tmp/long_m15.json", 900L)
        val limit = args.getOrNull(2)?.toIntOrNull()
        val m5Series = if (limit != null) m5.take(limit) else m5
        val m15Series = m15.filter { it.epochSeconds <= m5Series.last().epochSeconds }
        println("M5 : ${m5Series.size} bougies · M15 : ${m15Series.size} bougies")
        println(
            "Période : ${stamp(m5Series.first().epochSeconds)} → ${stamp(m5Series.last().epochSeconds)}",
        )

        AnalysisMode.entries.forEach { mode ->
            report(mode, m5Series, m15Series)
        }
    }

    private fun report(mode: AnalysisMode, m5: List<Candle>, m15: List<Candle>) {
        val analyzer = DirectionalAnalyzer()
        val entry = if (mode == AnalysisMode.M5_SCALPING) m5 else CandleAggregator.aggregate(m15, 900L, 3600L).let { _ -> m15 }
        val trades = mutableListOf<Trade>()
        var busyUntil = -1
        var confirmations = 0
        var executable = 0

        for (index in 100 until entry.size) {
            val candle = entry[index]
            val now = candle.epochSeconds + mode.entrySeconds
            val prepared = AnalysisInputs.prepare(
                mode = mode,
                m5 = m5.filter { it.epochSeconds <= now && it.epochSeconds > now - WINDOW * 300L },
                m15 = m15.filter { it.epochSeconds <= now && it.epochSeconds > now - WINDOW * 900L },
                nowEpochSeconds = now,
            )
            if (prepared.entry.size < 60) continue
            val snapshot = analyzer.analyze(
                mode = mode,
                entryCandles = prepared.entry,
                confirmCandles = prepared.confirm,
                contextCandles = prepared.context,
                bid = candle.close - SPREAD_USD / 2,
                ask = candle.close + SPREAD_USD / 2,
                nowEpochSeconds = now,
                quoteAgeSeconds = 0,
            )
            if (snapshot.state != AnalysisState.CONFIRME) continue
            confirmations++
            if (!snapshot.executionBlocked) executable++
            if (busyUntil >= index) continue
            val levels = snapshot.levels ?: continue
            val risk = levels.riskPerUnit
            if (risk <= 0) continue
            val costR = (SPREAD_USD + SLIPPAGE_USD) / risk
            val outcome = simulate(mode, entry, index, levels, costR)
            trades += Trade(index, outcome.first, outcome.first > 0, outcome.second)
            busyUntil = index + outcome.second
        }

        val days = (entry.last().epochSeconds - entry.first().epochSeconds) / 86_400.0
        val n = trades.size
        val splits = listOf(
            Split("Développement", trades.filter { it.index < entry.size * 0.5 }.map { it.r },
                days * 0.5, trades.filter { it.index < entry.size * 0.5 }.count { it.won }),
            Split("Validation", trades.filter { it.index in (entry.size * 0.5).toInt() until (entry.size * 0.75).toInt() }.map { it.r },
                days * 0.25, trades.filter { it.index in (entry.size * 0.5).toInt() until (entry.size * 0.75).toInt() }.count { it.won }),
            Split("Test", trades.filter { it.index >= entry.size * 0.75 }.map { it.r },
                days * 0.25, trades.filter { it.index >= entry.size * 0.75 }.count { it.won }),
        )

        println()
        println("=".repeat(78))
        println("MODE ${mode.label} (entrée ${mode.entryLabel}, confirmation ${mode.confirmLabel}, contexte ${mode.contextLabel})")
        println("Confirmations techniques : $confirmations · exécutables à 50 USD / 0,25 USD : $executable")
        println("Trades simulés : $n sur ${String.format(Locale.FRANCE, "%.1f", days)} jours")
        println()
        println(String.format(Locale.FRANCE, "%-14s %6s %7s %8s %8s %7s %8s %8s",
            "Échantillon", "Trades", "/jour", "TP1 %", "Esp.(R)", "PF", "DD(R)", "IC 95 %"))
        splits.forEach { split -> printSplit(split) }
        printSplit(Split("Total", trades.map { it.r }, days, trades.count { it.won }))
    }

    private fun simulate(
        mode: AnalysisMode,
        entry: List<Candle>,
        index: Int,
        levels: TradeLevels,
        costR: Double,
    ): Pair<Double, Int> {
        val buy = levels.direction == AnalysisDirection.BUY
        val reference = entry[index].close
        val stop = levels.stopLoss
        val target = levels.tp1
        val end = minOf(index + MAX_BARS_IN_TRADE, entry.size - 1)
        for (i in index + 1..end) {
            val bar = entry[i]
            val hitStop = if (buy) bar.low <= stop else bar.high >= stop
            val hitTarget = if (buy) bar.high >= target else bar.low <= target
            if (hitStop) return (-1.0 - costR) to (i - index)
            if (hitTarget) return (1.0 - costR) to (i - index)
        }
        val exit = entry[end].close
        val gross = if (buy) (exit - reference) else (reference - exit)
        return (gross / levels.riskPerUnit - costR) to (end - index)
    }

    private fun printSplit(split: Split) {
        val n = split.trades.size
        if (n == 0) {
            println(String.format(Locale.FRANCE, "%-14s %6d", split.label, 0))
            return
        }
        val expectancy = split.trades.average()
        val gains = split.trades.filter { it > 0 }.sum()
        val losses = -split.trades.filter { it < 0 }.sum()
        val pf = if (losses > 0) gains / losses else Double.POSITIVE_INFINITY
        var running = 0.0
        var peak = 0.0
        var dd = 0.0
        split.trades.forEach { r ->
            running += r
            peak = maxOf(peak, running)
            dd = maxOf(dd, peak - running)
        }
        val rate = split.wins.toDouble() / n
        val ci = 1.96 * Math.sqrt(rate * (1 - rate) / n)
        println(String.format(
            Locale.FRANCE, "%-14s %6d %7.2f %7.1f%% %8.3f %7.2f %8.2f  [%.0f%% ; %.0f%%]",
            split.label, n, n / split.days, rate * 100, expectancy, pf, dd,
            (rate - ci) * 100, (rate + ci) * 100,
        ))
    }

    private fun load(path: String, seconds: Long): List<Candle> {
        val text = File(path).readText()
        val array = Json.parseToJsonElement(text).jsonArray
        return array.map { element ->
            val obj = element.jsonObject
            Candle(
                epochSeconds = obj.getValue("epoch").jsonPrimitive.content.toLong(),
                open = obj.getValue("open").jsonPrimitive.content.toDouble(),
                high = obj.getValue("high").jsonPrimitive.content.toDouble(),
                low = obj.getValue("low").jsonPrimitive.content.toDouble(),
                close = obj.getValue("close").jsonPrimitive.content.toDouble(),
            )
        }.sortedBy { it.epochSeconds }
    }

    private fun stamp(epochSeconds: Long): String =
        java.time.Instant.ofEpochSecond(epochSeconds).toString().substring(0, 10)
}
