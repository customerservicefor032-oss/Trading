package com.goldsniper.pro.tools

import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.deriv.DerivFrame
import com.goldsniper.pro.data.deriv.DerivProtocol
import com.goldsniper.pro.data.deriv.OkHttpDerivTransport
import com.goldsniper.pro.data.network.NetworkMonitor
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Contrôle de connexion **réelle** au WebSocket public Deriv.
 *
 * Aucune simulation : ce programme utilise le transport OkHttp, le protocole et la machine
 * à états de l'application, contre l'endpoint de production. Il se termine avec un code
 * non nul si le handshake, l'historique ou les ticks n'ont pas été réellement observés.
 *
 * Phase A — symbole de l'application (frxXAUUSD) via [MarketRepository] : handshake,
 *           active_symbols, bougies M5/M15, agrégats, abonnement aux ticks.
 * Phase B — indice synthétique ouvert 24/7 : preuve que la chaîne tick → [com.goldsniper.pro.domain.Quote]
 *           fonctionne, indépendamment de l'horaire du marché de l'or.
 */
object DerivLiveCheck {

    private class AlwaysOnline : NetworkMonitor {
        override val online: StateFlow<Boolean> = MutableStateFlow(true)
    }

    @JvmStatic
    fun main(args: Array<String>) {
        val seconds = (args.firstOrNull()?.toIntOrNull() ?: 30).coerceIn(10, 180)
        println("=== GOLD SNIPER PRO — contrôle de connexion Deriv réelle ===")
        println("Endpoint : ${DerivConfig.DEFAULT_ENDPOINT}")
        println("Durée d'observation : $seconds s")
        println("Horodatage : ${java.time.Instant.now()}")
        println()

        val phaseA = phaseA(seconds)
        println()
        val phaseB = phaseB(seconds.coerceAtMost(30))
        println()
        val phaseC = phaseC(seconds)
        println()
        println("=== RÉSULTAT ===")
        println("Phase A (frxXAUUSD, application) : ${if (phaseA) "OK" else "ÉCHEC"}")
        println("Phase B (ticks temps réel, indice 24/7) : ${if (phaseB) "OK" else "ÉCHEC"}")
        println("Phase C (alerte calculée sur données réelles) : ${if (phaseC) "OK" else "ÉCHEC"}")
        if (!phaseA) {
            println("ATTENTION : la phase A a échoué — la connexion réelle n'est pas prouvée.")
        }
        kotlin.system.exitProcess(if (phaseA && phaseB && phaseC) 0 else 1)
    }

    private fun phaseA(seconds: Int): Boolean {
        println("--- Phase A : machine à états de l'application, symbole frxXAUUSD ---")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val repository = MarketRepository(
            config = DerivConfig(),
            network = AlwaysOnline(),
            transportFactory = { OkHttpDerivTransport() },
            scope = scope,
        )
        var lastLabel = ""
        val watcher = scope.launch {
            repository.state.collect { state ->
                val label = describe(state)
                if (label != lastLabel) {
                    println("  [${state.connection::class.simpleName}] $label")
                    lastLabel = label
                }
            }
        }
        repository.start()
        val deadline = System.currentTimeMillis() + seconds * 1000L
        while (System.currentTimeMillis() < deadline) {
            val state = repository.state.value
            val settled = state.connection is ConnectionState.Connected ||
                state.connection is ConnectionState.WaitingForMarket
            if (settled && state.diagnostics.m5Count > 0 && state.diagnostics.m15Count > 0) break
            if (state.connection is ConnectionState.Failed) break
            Thread.sleep(250)
        }
        // On laisse ensuite la session vivre quelques secondes : c'est là qu'apparaît le cas
        // « marché fermé » (abonnement aux ticks refusé) qui bloquait l'application en v2.0.0.
        val settleDeadline = System.currentTimeMillis() + 8_000L
        while (System.currentTimeMillis() < settleDeadline) {
            val now = repository.state.value.connection
            if (now is ConnectionState.WaitingForMarket) break
            Thread.sleep(200)
        }
        val state = repository.state.value
        val diag = state.diagnostics
        println("  URL              : ${diag.url}")
        println("  Handshake        : ${diag.handshakeLabel}")
        println("  Symbole détecté  : ${diag.symbolDetected ?: "aucun"}")
        println("  Bougies M5 / M15 : ${diag.m5Count} / ${diag.m15Count}")
        println("  Agrégats H1 / H4 : ${diag.h1Count} / ${diag.h4Count}")
        println("  Ticks reçus      : ${diag.tickCount}")
        println("  Abonnement ticks : ${if (diag.ticksSubscribed) "accepté" else "refusé / en attente"}")
        println("  Dernière erreur  : ${diag.lastError ?: "aucune"}")
        println("  Code de fermeture: ${diag.lastCloseCode ?: "aucun"}")
        println("  État final       : ${state.connection::class.simpleName} — ${describe(state)}")

        val opened = diag.handshake.name == "OUVERT"
        val historyOk = diag.m5Count > 0 && diag.m15Count > 0
        val notStuck = state.connection !is ConnectionState.Connecting &&
            state.connection !is ConnectionState.Retrying
        println("  Verdict          : handshake=${opened}, historique=$historyOk, état non bloqué=$notStuck")

        repository.stop()
        watcher.cancel()
        scope.cancel()
        return opened && historyOk && notStuck
    }

    private fun phaseB(seconds: Int): Boolean {
        println("--- Phase B : flux de ticks réel sur un indice ouvert 24/7 ---")
        val transport = OkHttpDerivTransport()
        val ticks = AtomicInteger()
        val firstTick = java.util.concurrent.atomic.AtomicReference<String>()
        val lastTick = java.util.concurrent.atomic.AtomicReference<String>()
        val errors = java.util.concurrent.atomic.AtomicReference<String>()
        val symbolsLatch = CountDownLatch(1)
        val symbolRef = java.util.concurrent.atomic.AtomicReference<String>()

        transport.open(DerivConfig.DEFAULT_ENDPOINT, object : com.goldsniper.pro.data.deriv.DerivTransport.Listener {
            override fun onOpen() {
                println("  handshake HTTP 101 reçu")
                transport.send(DerivProtocol.activeSymbolsRequest())
            }

            override fun onText(text: String) {
                when (val frame = DerivProtocol.parseFrame(text)) {
                    is DerivFrame.ActiveSymbols -> {
                        val open = frame.symbols.filter { it.isOpen && it.market == "synthetic_index" }
                        val chosen = open.firstOrNull { it.symbol == "1HZ100V" } ?: open.firstOrNull()
                        symbolRef.set(chosen?.symbol)
                        symbolsLatch.countDown()
                        if (chosen != null) {
                            println("  ${frame.symbols.size} symboles reçus, indice retenu : ${chosen.symbol} (${chosen.displayName})")
                            transport.send(DerivProtocol.ticksSubscribeRequest(chosen.symbol))
                        }
                    }
                    is DerivFrame.Tick -> {
                        val n = ticks.incrementAndGet()
                        val line = "${frame.quote.symbol} ${frame.quote.price} (epoch ${frame.quote.epochSeconds})"
                        firstTick.compareAndSet(null, line)
                        lastTick.set(line)
                    }
                    is DerivFrame.ServerError -> errors.compareAndSet(null, "${frame.code} : ${frame.message}")
                    else -> Unit
                }
            }

            override fun onFailure(error: Throwable) {
                errors.compareAndSet(null, error.message ?: error.javaClass.simpleName)
            }

            override fun onClosed(code: Int, reason: String) {
                errors.compareAndSet(null, "fermé $code $reason")
            }
        })

        val deadline = System.currentTimeMillis() + seconds * 1000L
        while (System.currentTimeMillis() < deadline && ticks.get() < 5) {
            Thread.sleep(200)
        }
        transport.close()
        println("  Symbole testé    : ${symbolRef.get() ?: "aucun"}")
        println("  Ticks reçus      : ${ticks.get()}")
        println("  Premier tick     : ${firstTick.get() ?: "aucun"}")
        println("  Dernier tick     : ${lastTick.get() ?: "aucun"}")
        println("  Erreur           : ${errors.get() ?: "aucune"}")
        return ticks.get() > 0
    }

    /**
     * Phase C : sur les données **réelles** du moment, calcule l'analyse et la décision d'alerte
     * que le téléphone afficherait. Aucune notification n'est publiée ici (pas d'Android),
     * mais le texte est exactement celui qui serait envoyé.
     */
    private fun phaseC(seconds: Int): Boolean {
        println("--- Phase C : décision d'alerte sur données réelles (texte de notification) ---")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val repository = MarketRepository(
            config = DerivConfig(),
            network = AlwaysOnline(),
            transportFactory = { OkHttpDerivTransport() },
            scope = scope,
        )
        repository.start()
        val deadline = System.currentTimeMillis() + seconds * 1000L
        while (System.currentTimeMillis() < deadline) {
            val state = repository.state.value
            if (state.m5.size >= 60 && state.m15.size >= 20 && state.quote != null) break
            Thread.sleep(250)
        }
        val state = repository.state.value
        val now = System.currentTimeMillis() / 1000
        val bid = state.quote?.bid
        val ask = state.quote?.ask
        val quoteAge = state.quote?.ageSeconds(now)
        println("  Bougies M5/M15 : ${state.m5.size}/${state.m15.size} · cotation : " +
            (if (bid != null && ask != null) "réelle" else "absente") +
            " · âge : ${quoteAge ?: "—"} s")

        var any = false
        val analyzer = com.goldsniper.pro.engine.analysis.DirectionalAnalyzer()
        com.goldsniper.pro.engine.analysis.AnalysisMode.entries.forEach { mode ->
            val prepared = com.goldsniper.pro.engine.analysis.AnalysisInputs.prepare(
                mode, state.m5, state.m15, now,
            )
            val snapshot = analyzer.analyze(
                mode = mode,
                entryCandles = prepared.entry,
                confirmCandles = prepared.confirm,
                contextCandles = prepared.context,
                bid = bid,
                ask = ask,
                nowEpochSeconds = now,
                quoteAgeSeconds = quoteAge,
            )
            val alert = com.goldsniper.pro.notify.AnalysisAlerts.decide(
                snapshot, null, com.goldsniper.pro.notify.AlertPolicy.PAR_DEFAUT,
            )
            println("  ${mode.label} : état=${snapshot.state} sens=${snapshot.direction} " +
                "score=${snapshot.score} exécutable=${snapshot.isActionable}")
            println("    décision : ${if (alert.notify) "PUBLIER " + alert.event else "silence"} " +
                if (alert.notify) "« ${alert.title} »" else "(${alert.reason})")
            if (alert.notify) {
                alert.body.lines().forEach { println("      $it") }
                any = true
            } else {
                snapshot.reasons.take(3).forEach { println("      motif : $it") }
            }
        }
        repository.stop()
        scope.cancel()
        // La phase est informative : elle réussit dès que l'analyse a pu être calculée.
        return state.m5.size >= 60
    }

    private fun describe(state: MarketState): String {
        val diag = state.diagnostics
        return buildString {
            append(diag.m5Count).append(" bougies M5, ")
            append(diag.m15Count).append(" M15, ")
            append(diag.tickCount).append(" ticks")
            if (diag.lastError != null) append(" · ").append(diag.lastError)
        }
    }
}
