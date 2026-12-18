package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.Timeframe

/**
 * Machine à états de la collecte CFD. Pure : testable sans Android, sans coroutine, sans réseau.
 *
 * Invariants :
 *  - une seule collecte à la fois (`start` refusé si `running`) ;
 *  - `pause` n'a d'effet que sur une collecte en cours ;
 *  - `cancel` remet l'état à zéro et marque l'annulation ;
 *  - aucune donnée n'est produite ici : uniquement de l'affichage de progression.
 */
class CfdCollectState {

    data class Snapshot(
        val running: Boolean = false,
        val paused: Boolean = false,
        val cancelled: Boolean = false,
        val symbol: String? = null,
        val timeframe: Timeframe? = null,
        val pages: Int = 0,
        val bars: Int = 0,
        val depthDays: Double = 0.0,
        val verdict: String = "",
        val stopReason: String = "",
        val error: String? = null,
        val current: String = "",
        val done: Int = 0,
        val total: Int = 0,
        val gapsText: String = "",
        val lines: List<String> = emptyList(),
        val diagnostic: List<String> = emptyList(),
    ) {
        val progressLabel: String
            get() = if (total > 0) "$done / $total séries" else "—"
    }

    private var snapshot = Snapshot()

    val current: Snapshot get() = snapshot

    /** Refuse une seconde collecte simultanée : protège mémoire et batterie. */
    fun start(total: Int): Boolean {
        if (snapshot.running) return false
        snapshot = Snapshot(running = true, total = total, current = "démarrage")
        return true
    }

    fun onSeries(symbol: String, timeframe: Timeframe, done: Int) {
        if (!snapshot.running) return
        snapshot = snapshot.copy(symbol = symbol, timeframe = timeframe, done = done,
            current = "$symbol ${timeframe}")
    }

    fun onPage(pages: Int, bars: Int, depthDays: Double, verdict: String, stopReason: String, error: String?) {
        if (!snapshot.running) return
        snapshot = snapshot.copy(pages = pages, bars = bars, depthDays = depthDays,
            verdict = verdict, stopReason = stopReason, error = error)
    }

    /** Affichage seul : les trous restent nommés, datés et chiffrés. */
    fun onGaps(text: String) { snapshot = snapshot.copy(gapsText = text) }

    fun onDiagnostic(lines: List<String>) { snapshot = snapshot.copy(diagnostic = lines) }

    fun onSummary(line: String) { snapshot = snapshot.copy(lines = (snapshot.lines + line).takeLast(40)) }

    fun finish(stopReason: String = "terminé") {
        if (!snapshot.running) return
        snapshot = snapshot.copy(running = false, paused = false, stopReason = stopReason, current = "")
    }

    fun pause(): Boolean {
        if (!snapshot.running || snapshot.paused) return false
        snapshot = snapshot.copy(paused = true, current = "en pause")
        return true
    }

    fun resume(): Boolean {
        if (!snapshot.running || !snapshot.paused) return false
        snapshot = snapshot.copy(paused = false)
        return true
    }

    fun cancel() {
        if (!snapshot.running) return
        snapshot = snapshot.copy(running = false, paused = false, cancelled = true,
            stopReason = "annulé par l'utilisateur", current = "")
    }

    /** Reprise après relance : on repart de l'état stocké, jamais d'une promesse de reprise. */
    fun restorePersisted(symbol: String?, timeframe: Timeframe?, bars: Int, pages: Int) {
        if (snapshot.running) return
        snapshot = snapshot.copy(symbol = symbol, timeframe = timeframe, bars = bars, pages = pages,
            stopReason = "reprise depuis un état sauvegardé")
    }
}
