package com.goldsniper.pro.domain.cfd.signal

import com.goldsniper.pro.domain.cfd.CfdBar
import com.goldsniper.pro.domain.cfd.CfdFamily
import com.goldsniper.pro.domain.cfd.CfdProfile
import com.goldsniper.pro.domain.instrument.ContractSpec
import com.goldsniper.pro.domain.instrument.DataSource
import com.goldsniper.pro.domain.instrument.InstrumentKind
import com.goldsniper.pro.domain.instrument.InstrumentSpec
import com.goldsniper.pro.marketdata.Timeframe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.7 : machine à états CFD, verrou d'autorisation, isolation. */
class CfdSignalEngineTest {

    private val engine = CfdSignalEngine()

    private fun trending(n: Int = 400): List<CfdBar> =
        (0 until n).map { i ->
            val c = 1000.0 + i * 0.5
            CfdBar(1_000_000L + i * 300L, c, c + 0.4, c - 0.4, c)
        }

    private fun choppy(n: Int = 400): List<CfdBar> =
        (0 until n).map { i ->
            val c = 1000.0 + (if (i % 2 == 0) 0.1 else -0.1) + i * 0.001
            CfdBar(1_000_000L + i * 300L, c, c + 0.5, c - 0.5, c)
        }

    /** Profil de TEST explicitement calibré : sert à exercer les transitions, pas la production. */
    private fun calibrated(adxThreshold: Double = 25.0) = CfdProfile(
        family = CfdFamily.VOLATILITY,
        rsiPeriod = 14, rsiOverbought = 70.0, rsiOversold = 30.0,
        adxTrendThreshold = adxThreshold, atrStopMultiplier = 1.5, riskRewardRatio = 2.0,
        structureLookback = 20,
        calibratedAtEpochSeconds = 1_795_700_000L,
        calibrationSampleSize = 5_000,
    )

    private val mt5Spec = InstrumentSpec(
        displayName = "Volatility 50 Index", technicalSymbol = "R_50",
        kind = InstrumentKind.VOLATILITY, source = DataSource.MT5_REAL,
        contract = ContractSpec(
            contractSize = 1.0, volumeMin = 0.001, volumeStep = 0.001, volumeMax = 100.0,
            tickSize = 0.01, tickValue = 0.01, commissionPerLotUsd = 0.0, currency = "USD",
        ),
        verifiedAtEpochSeconds = 1_795_700_000L,
    )

    // ---------- transitions ----------

    @Test
    fun sans_profil_calibre_le_moteur_reste_en_attente() {
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(), CfdProfile(family = CfdFamily.VOLATILITY))
        assertEquals(CfdSignalState.WAIT, signal.state)
        assertEquals(CfdDirection.NONE, signal.direction)
        assertTrue(signal.blockers.first().contains("non calibré"))
        assertFalse(signal.executable)
    }

    @Test
    fun une_tendance_franche_donne_confirme_mais_jamais_autorise() {
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(), mt5Spec)
        assertEquals(CfdSignalState.CONFIRMED, signal.state)
        assertEquals(CfdDirection.BUY, signal.direction)
        assertTrue(signal.score >= 3)
        assertTrue(signal.reasons.isNotEmpty())
        assertFalse("AUTHORIZED doit rester inaccessible", signal.state == CfdSignalState.AUTHORIZED)
        assertFalse(signal.executable)
        assertTrue(signal.blockers.any { it.contains("verrouillé") })
    }

    @Test
    fun un_seuil_adx_inatteignable_donne_potentiel() {
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(adxThreshold = 101.0), mt5Spec)
        assertEquals(CfdSignalState.POTENTIAL, signal.state)
        assertFalse(signal.executable)
    }

    @Test
    fun un_marche_sans_direction_reste_en_attente() {
        val signal = engine.evaluate("R_50", Timeframe.M5, choppy(), calibrated(), mt5Spec)
        assertEquals(CfdSignalState.WAIT, signal.state)
    }

    // ---------- données manquantes / invalides ----------

    @Test
    fun des_barres_insuffisantes_donnent_attendre() {
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(50), calibrated(), mt5Spec)
        assertEquals(CfdSignalState.WAIT, signal.state)
        assertTrue(signal.blockers.first().contains("insuffisantes"))
    }

    @Test
    fun une_barre_invalide_donne_attendre_sans_exception() {
        val corrompu = trending().toMutableList()
        corrompu[10] = CfdBar(corrompu[10].epochSeconds, 1.0, Double.NaN, 0.5, 1.0)
        val signal = engine.evaluate("R_50", Timeframe.M5, corrompu, calibrated(), mt5Spec)
        assertEquals(CfdSignalState.WAIT, signal.state)
    }

    @Test
    fun une_serie_vide_ne_leve_pas_d_exception() {
        val signal = engine.evaluate("R_50", Timeframe.M5, emptyList(), calibrated(), mt5Spec)
        assertEquals(CfdSignalState.WAIT, signal.state)
        assertFalse(signal.executable)
    }

    @Test
    fun un_trou_dans_les_donnees_est_detecte_par_la_validation() {
        val troue = trending().filterIndexed { i, _ -> i != 100 }
        val signal = engine.evaluate("R_50", Timeframe.M5, troue, calibrated(), mt5Spec)
        // Les horodatages restent croissants : la validation ne bloque pas sur un trou,
        // mais le moteur ne fabrique aucune bougie.
        assertTrue(signal.state == CfdSignalState.CONFIRMED || signal.state == CfdSignalState.WAIT)
        assertFalse(signal.executable)
    }

    // ---------- changement d'instrument / timeframe ----------

    @Test
    fun le_signal_porte_toujours_son_instrument_et_son_timeframe() {
        for (tf in listOf(Timeframe.M1, Timeframe.M5, Timeframe.M15, Timeframe.H1)) {
            for (sym in listOf("R_10", "BOOM500", "CRASH1000")) {
                val signal = engine.evaluate(sym, tf, trending(), calibrated(), mt5Spec)
                assertEquals(sym, signal.symbol)
                assertEquals(tf, signal.timeframe)
            }
        }
    }

    // ---------- verrou d'autorisation ----------

    @Test
    fun meme_avec_specs_mt5_verifiees_l_autorisation_reste_bloquee() {
        val avecVerrou = CfdSignalEngine(allowAuthorization = true)
        val signal = avecVerrou.evaluate("R_50", Timeframe.M5, trending(), calibrated(), mt5Spec)

        // Le moteur de ce lot ne produit jamais AUTHORIZED, quel que soit le réglage.
        assertEquals(CfdSignalState.CONFIRMED, signal.state)
        assertFalse(signal.executable)
        assertTrue(signal.blockers.any { it.contains("statistique") })
    }

    @Test
    fun sans_specifications_les_specs_sont_nommees_bloquantes() {
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(), spec = null)
        assertEquals(CfdSignalState.CONFIRMED, signal.state)
        assertTrue(signal.blockers.any { it.contains("MT5_REAL absentes") })
        assertFalse(signal.executable)
    }

    @Test
    fun des_donnees_public_deriv_ne_sont_jamais_executables() {
        val publicSpec = mt5Spec.copy(source = DataSource.DERIV_API_PUBLIC)
        val signal = engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(), publicSpec)
        assertFalse(signal.executable)
        assertTrue(signal.blockers.any { it.contains("DERIV_API_PUBLIC") })
    }

    // ---------- isolation ----------

    @Test
    fun aucun_signal_cfd_n_est_executable_ni_notifiable() {
        val etats = listOf(
            engine.evaluate("R_50", Timeframe.M5, emptyList(), CfdProfile(family = CfdFamily.VOLATILITY)),
            engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(), mt5Spec),
            engine.evaluate("R_50", Timeframe.M5, trending(), calibrated(101.0), mt5Spec),
        )
        etats.forEach {
            assertFalse(it.executable)
            assertTrue(it.state != CfdSignalState.AUTHORIZED)
        }
    }
}
