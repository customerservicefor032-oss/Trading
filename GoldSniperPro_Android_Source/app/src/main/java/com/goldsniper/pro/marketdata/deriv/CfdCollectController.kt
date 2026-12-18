package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Orchestrateur : séquentiel (jamais deux collectes en parallèle), pausable, annulable.
 * Écrit chaque série dès qu'elle est terminée, puis passe à la suivante : la mémoire ne contient
 * jamais les neuf instruments en même temps.
 */
class CfdCollectController(
    private val fetcher: DerivCandleFetcher,
    private val store: HistoryStore,
    private val scope: CoroutineScope,
    private val pageDelayMillis: Long = 800,
) {
    private val state = CfdCollectState()
    private val _snapshot = MutableStateFlow(state.current)
    val snapshot: StateFlow<CfdCollectState.Snapshot> = _snapshot.asStateFlow()

    private var job: Job? = null
    private val reports = linkedMapOf<com.goldsniper.pro.marketdata.SeriesKey, DerivPublicCollector.Report>()
    private var lastKey: com.goldsniper.pro.marketdata.SeriesKey? = null

    fun start(symbols: List<String>, timeframes: List<Timeframe>) {
        if (!state.start(symbols.size * timeframes.size)) return
        publish()
        job = scope.launch {
            val collector = DerivPublicCollector(fetcher, store)
            var done = 0
            for (symbol in symbols) {
                for (timeframe in timeframes) {
                    if (!isActive) break
                    while (state.current.paused && isActive) delay(200)
                    if (!isActive || !state.current.running) break
                    done++
                    state.onSeries(symbol, timeframe, done)
                    publish()
                    val report = collector.collect(symbol, timeframe)
                    reports[report.key] = report
                    lastKey = report.key
                    state.onPage(report.pages, report.stored, report.depthDays, report.verdict,
                        report.stopReason, report.error)
                    state.onGaps(gapText(report))
                    state.onSummary(report.summary())
                    publish()
                    delay(pageDelayMillis)
                }
            }
            state.finish(if (state.current.cancelled) "annulé" else "terminé")
            publish()
        }
    }

    /** Réinterroge uniquement les intervalles manquants de la dernière série. */
    fun repairLast() {
        val key = lastKey ?: return
        val report = reports[key] ?: return
        scope.launch {
            val repaired = DerivPublicCollector(fetcher, store).fillGaps(report)
            reports[key] = repaired
            state.onPage(repaired.pages, repaired.stored, repaired.depthDays, repaired.verdict,
                repaired.stopReason, repaired.error)
            state.onGaps(gapText(repaired))
            state.onSummary("RÉPARATION ${repaired.summary()}")
            publish()
        }
    }

    fun gapText(report: DerivPublicCollector.Report): String {
        if (report.gapsList.isEmpty()) return "aucun trou"
        val fmt = java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm").withZone(java.time.ZoneOffset.UTC)
        return report.gapsList.joinToString(" · ") { gap ->
            "${fmt.format(java.time.Instant.ofEpochSecond(gap.afterEpoch))} → " +
                "${fmt.format(java.time.Instant.ofEpochSecond(gap.beforeEpoch))} " +
                "(${gap.missingBars} barre(s))"
        }
    }

    /** Diagnostic en lecture seule de la dernière série : aucun signal émis, rien d'exécutable. */
    fun diagnoseLast() {
        val key = lastKey ?: return
        val bars = store.bars(key).map {
            com.goldsniper.pro.domain.cfd.CfdBar(it.epochSeconds, it.open, it.high, it.low, it.close)
        }
        val family = if (key.symbol.startsWith("BOOM") || key.symbol.startsWith("CRASH"))
            com.goldsniper.pro.domain.cfd.CfdFamily.BOOM_CRASH
        else com.goldsniper.pro.domain.cfd.CfdFamily.VOLATILITY
        val signal = com.goldsniper.pro.domain.cfd.signal.CfdSignalEngine().evaluate(
            key.symbol, key.timeframe, bars,
            com.goldsniper.pro.domain.cfd.CfdProfile(family = family),
        )
        val now = System.currentTimeMillis() / 1000
        com.goldsniper.pro.domain.cfd.signal.CfdHistory.record(
            signal, key.source.name, now, "${bars.size} barre(s)",
        )
        state.onDiagnostic(
            com.goldsniper.pro.domain.cfd.signal.CfdDiagnostic
                .of(signal, key.source.name, now)
                .lines + "Historique : ${com.goldsniper.pro.domain.cfd.signal.CfdHistory.all().size} analyse(s)",
        )
        publish()
    }

    fun pause() { if (state.pause()) publish() }

    fun resume() { if (state.resume()) publish() }

    fun cancel() {
        state.cancel()
        job?.cancel()
        publish()
    }

    private fun publish() { _snapshot.value = state.current }
}
