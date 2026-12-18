package com.goldsniper.pro.notify

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Chaque catégorie se coupe seule, sans toucher aux autres. */
class AlertPolicyTest {

    private val all = AlertPolicy.PAR_DEFAUT

    @Test
    fun everything_is_enabled_by_default() {
        AnalysisEvent.entries.filter { it != AnalysisEvent.AUCUN }.forEach {
            assertTrue("$it doit être actif par défaut", all.allows(it))
        }
        assertFalse(all.allows(AnalysisEvent.AUCUN))
    }

    @Test
    fun buy_and_sell_potential_are_independent() {
        val buyOff = all.copy(buyPotential = false)

        assertFalse(buyOff.allows(AnalysisEvent.BUY_POTENTIEL))
        assertTrue(buyOff.allows(AnalysisEvent.SELL_POTENTIEL))
        assertTrue(buyOff.allows(AnalysisEvent.BUY_CONFIRME))

        val sellOff = all.copy(sellPotential = false)
        assertFalse(sellOff.allows(AnalysisEvent.SELL_POTENTIEL))
        assertTrue(sellOff.allows(AnalysisEvent.BUY_POTENTIEL))
    }

    @Test
    fun buy_and_sell_confirmations_are_independent() {
        val buyOff = all.copy(buyConfirmed = false)

        assertFalse(buyOff.allows(AnalysisEvent.BUY_CONFIRME))
        assertTrue(buyOff.allows(AnalysisEvent.SELL_CONFIRME))
        assertTrue(buyOff.allows(AnalysisEvent.BUY_POTENTIEL))
    }

    @Test
    fun the_risk_refusal_has_its_own_switch() {
        val off = all.copy(riskRefused = false)

        assertFalse(off.allows(AnalysisEvent.RISQUE_REFUSE))
        assertTrue(off.allows(AnalysisEvent.BUY_CONFIRME))
    }

    @Test
    fun the_master_switch_silences_every_category() {
        val off = all.copy(analysisEnabled = false)

        AnalysisEvent.entries.filter { it != AnalysisEvent.AUCUN }.forEach {
            assertFalse("$it doit être coupé par l'interrupteur général", off.allows(it))
        }
    }
}
