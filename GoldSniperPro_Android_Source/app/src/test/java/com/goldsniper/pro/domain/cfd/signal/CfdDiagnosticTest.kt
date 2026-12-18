package com.goldsniper.pro.domain.cfd.signal

import com.goldsniper.pro.domain.cfd.CfdBar
import com.goldsniper.pro.domain.cfd.CfdFamily
import com.goldsniper.pro.domain.cfd.CfdProfile
import com.goldsniper.pro.marketdata.Timeframe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.8 : le diagnostic affiche, il ne signale pas. */
class CfdDiagnosticTest {

    private fun bars(n: Int = 400) = (0 until n).map { i ->
        val c = 1000.0 + i * 0.5
        CfdBar(1_000_000L + i * 300L, c, c + 0.4, c - 0.4, c)
    }

    private val calibrated = CfdProfile(
        family = CfdFamily.VOLATILITY,
        rsiPeriod = 14, rsiOverbought = 70.0, rsiOversold = 30.0, adxTrendThreshold = 25.0,
        atrStopMultiplier = 1.5, riskRewardRatio = 2.0, structureLookback = 20,
        calibratedAtEpochSeconds = 1_795_700_000L, calibrationSampleSize = 5_000,
    )

    @Test
    fun la_banniere_est_toujours_la_premiere_ligne() {
        val signal = CfdSignalEngine().evaluate("R_50", Timeframe.M5, bars(), calibrated)
        val diagnostic = CfdDiagnostic.of(signal, "DERIV_API_PUBLIC", 1_795_700_000L)
        assertEquals("DIAGNOSTIC UNIQUEMENT — PAS UN SIGNAL DE TRADING", diagnostic.lines.first())
    }

    @Test
    fun les_huit_informations_demandees_sont_presentes() {
        val signal = CfdSignalEngine().evaluate("R_50", Timeframe.M5, bars(), calibrated)
        val texte = CfdDiagnostic.of(signal, "DERIV_API_PUBLIC", 1_795_700_000L).lines.joinToString("\n")

        assertTrue(texte.contains("Instrument : R_50"))
        assertTrue(texte.contains("Timeframe : M5"))
        assertTrue(texte.contains("Direction : BUY"))
        assertTrue(texte.contains("État : CONFIRMÉ"))
        assertTrue(texte.contains("Confirmations :"))
        assertTrue(texte.contains("Blocages :"))
        assertTrue(texte.contains("Source : DERIV_API_PUBLIC"))
        assertTrue(texte.contains("Analysé le :"))
        assertTrue(texte.contains("Exécutable : non"))
    }

    @Test
    fun le_diagnostic_ne_rend_jamais_un_signal_executable() {
        val signal = CfdSignalEngine().evaluate("R_50", Timeframe.M5, bars(), calibrated)
        val texte = CfdDiagnostic.of(signal, "DERIV_API_PUBLIC", 1_795_700_000L).lines.joinToString("\n")
        assertTrue(texte.contains("Exécutable : non"))
        assertFalse(texte.contains("Exécutable : oui"))
        assertFalse(signal.executable)
    }

    @Test
    fun un_profil_desactive_affiche_le_blocage_et_attendre() {
        val signal = CfdSignalEngine().evaluate("R_50", Timeframe.M5, bars(), CfdProfile(family = CfdFamily.VOLATILITY))
        val texte = CfdDiagnostic.of(signal, "DERIV_API_PUBLIC", 1_795_700_000L).lines.joinToString("\n")
        assertTrue(texte.contains("État : ATTENDRE"))
        assertTrue(texte.contains("non calibré"))
        assertTrue(texte.contains("Exécutable : non"))
    }

    @Test
    fun aucun_mot_evoquant_un_ordre_ou_une_action() {
        val signal = CfdSignalEngine().evaluate("R_50", Timeframe.M5, bars(), calibrated)
        val texte = CfdDiagnostic.of(signal, "DERIV_API_PUBLIC", 1_795_700_000L).lines.joinToString(" ").lowercase()
        listOf("acheter", "vendre", "ordre", "lot", "position", "stop loss").forEach {
            assertFalse("le diagnostic ne doit pas contenir « $it »", texte.contains(it))
        }
    }
}
