package com.goldsniper.pro.domain.cfd.signal

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** Lignes d'affichage du diagnostic CFD. Lecture seule : aucune action, aucun ordre. */
data class CfdDiagnostic(val lines: List<String>) {

    companion object {
        const val BANNER = "DIAGNOSTIC UNIQUEMENT — PAS UN SIGNAL DE TRADING"

        private val timeFormat: DateTimeFormatter =
            DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm:ss").withZone(ZoneOffset.UTC)

        fun of(signal: CfdSignal, source: String, analysedAtEpochSeconds: Long): CfdDiagnostic =
            CfdDiagnostic(
                buildList {
                    add(BANNER)
                    add("Instrument : ${signal.symbol}")
                    add("Timeframe : ${signal.timeframe}")
                    add("Direction : ${if (signal.direction == CfdDirection.NONE) "aucune" else signal.direction.name}")
                    add("État : ${signal.label}")
                    add("Confirmations : ${signal.score}" +
                        if (signal.reasons.isEmpty()) "" else " — ${signal.reasons.joinToString(" · ")}")
                    add("Blocages : " + signal.blockers.ifEmpty { listOf("aucun") }.joinToString(" · "))
                    add("Source : $source")
                    add("Analysé le : ${timeFormat.format(Instant.ofEpochSecond(analysedAtEpochSeconds))} UTC")
                    add("Exécutable : ${if (signal.executable) "oui" else "non"}")
                },
            )
    }
}
