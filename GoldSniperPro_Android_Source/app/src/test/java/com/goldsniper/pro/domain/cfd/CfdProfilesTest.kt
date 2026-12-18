package com.goldsniper.pro.domain.cfd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.2 : aucun paramètre CFD n'est actif par défaut, et les familles sont séparées. */
class CfdProfilesTest {

    @Test
    fun les_profils_par_defaut_sont_vides_et_desactives() {
        CfdProfileDefaults.all().forEach { p ->
            assertFalse(p.family.name, p.enabled)
            assertEquals(7, p.missingParameters().size)
            assertTrue(p.blockers().any { it.contains("non calibré") })
        }
    }

    @Test
    fun aucun_parametre_numerique_n_est_importe_par_defaut() {
        CfdProfileDefaults.all().forEach { p ->
            assertEquals(null, p.rsiOverbought)
            assertEquals(null, p.rsiOversold)
            assertEquals(null, p.adxTrendThreshold)
            assertEquals(null, p.atrStopMultiplier)
            assertEquals(null, p.riskRewardRatio)
        }
    }

    @Test
    fun un_profil_complet_mais_non_calibre_reste_desactive() {
        val p = CfdProfile(
            family = CfdFamily.VOLATILITY,
            rsiPeriod = 14, rsiOverbought = 70.0, rsiOversold = 30.0,
            adxTrendThreshold = 25.0, atrStopMultiplier = 1.5, riskRewardRatio = 2.0,
            structureLookback = 50,
        )
        assertFalse(p.enabled)
        assertTrue(p.blockers().any { it.contains("non calibré sur données réelles") })
    }

    @Test
    fun un_profil_complet_calibre_sur_un_echantillon_suffisant_s_active() {
        val p = CfdProfile(
            family = CfdFamily.VOLATILITY,
            rsiPeriod = 14, rsiOverbought = 70.0, rsiOversold = 30.0,
            adxTrendThreshold = 25.0, atrStopMultiplier = 1.5, riskRewardRatio = 2.0,
            structureLookback = 50,
            calibratedAtEpochSeconds = 1_795_700_000L,
            calibrationSampleSize = 5_000,
        )
        assertTrue(p.enabled)
        assertTrue(p.blockers().isEmpty())
    }

    @Test
    fun un_echantillon_de_calibration_trop_petit_bloque_l_activation() {
        val p = CfdProfile(
            family = CfdFamily.BOOM_CRASH,
            rsiPeriod = 14, rsiOverbought = 70.0, rsiOversold = 30.0,
            adxTrendThreshold = 25.0, atrStopMultiplier = 1.5, riskRewardRatio = 2.0,
            structureLookback = 50,
            calibratedAtEpochSeconds = 1_795_700_000L,
            calibrationSampleSize = 100,
        )
        assertFalse(p.enabled)
        assertTrue(p.blockers().any { it.contains("échantillon") })
    }

    @Test
    fun chaque_famille_a_son_propre_profil() {
        val all = CfdProfileDefaults.all()
        assertEquals(3, all.size)
        assertEquals(setOf(CfdFamily.VOLATILITY, CfdFamily.BOOM_CRASH, CfdFamily.STEP), all.map { it.family }.toSet())
    }

    @Test
    fun la_famille_boom_crash_est_identifiee() {
        assertTrue(CfdFamily.BOOM_CRASH.isBoomFamily)
        assertFalse(CfdFamily.VOLATILITY.isBoomFamily)
        assertFalse(CfdFamily.STEP.isBoomFamily)
    }
}
