package com.goldsniper.pro.domain.risk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RiskGateTest {

    private fun decide(
        capital: Double = 50.0,
        profile: RiskProfile = RiskProfile.EQUILIBRE,
        entry: Double = 3500.0,
        stop: Double = 3499.0,
        spread: Double = 0.10,
        openPositions: Int = 0,
        openRisk: Double = 0.0,
        dailyLoss: Double = 0.0,
        fresh: Boolean = true,
    ) = RiskGate.evaluate(
        capitalUsd = capital,
        profile = profile,
        entryPrice = entry,
        stopLoss = stop,
        spreadUsd = spread,
        openPositions = openPositions,
        openRiskUsd = openRisk,
        dailyRealizedLossUsd = dailyLoss,
        dataFresh = fresh,
    )

    @Test
    fun les_trois_profils_donnent_25_50_et_100_pour_50_usd() {
        assertEquals(0.25, riskBudgetUsd(50.0, RiskProfile.CONSERVATEUR), 1e-9)
        assertEquals(0.50, riskBudgetUsd(50.0, RiskProfile.EQUILIBRE), 1e-9)
        assertEquals(1.00, riskBudgetUsd(50.0, RiskProfile.DYNAMIQUE), 1e-9)
    }

    @Test
    fun le_budget_suit_le_capital() {
        assertEquals(1.00, riskBudgetUsd(100.0, RiskProfile.EQUILIBRE), 1e-9)
        assertEquals(0.0, riskBudgetUsd(0.0, RiskProfile.EQUILIBRE), 1e-9)
    }

    @Test
    fun le_lot_minimum_n_est_jamais_force() {
        // Stop à 1,00 USD + spread 0,10 + slippage 0,05 = 1,15 USD/oz → 1,15 USD au lot mini,
        // au-delà du budget de 0,50 USD.
        val d = decide()
        assertEquals(RiskGate.Status.REFUSE_LOT_MINIMUM, d.status)
        assertNull("aucun volume ne doit être proposé", d.lots)
        assertFalse(d.allowed)
        assertEquals(1.15, d.minLotRiskUsd, 1e-9)
        assertEquals(0.50, d.budgetUsd, 1e-9)
    }

    @Test
    fun un_stop_serre_passe_et_le_volume_respecte_le_budget() {
        // Stop 0,10 + coûts 0,15 = 0,25 USD/oz → 25 USD par lot ; budget 0,50 → 0,02 lot.
        val d = decide(stop = 3499.90)
        assertEquals(RiskGate.Status.AUTORISE, d.status)
        assertEquals(0.02, d.lots!!, 1e-9)
        assertEquals(0.50, d.riskUsd, 1e-9)
        assertTrue("le risque ne dépasse jamais le budget", d.riskUsd <= d.budgetUsd + 1e-9)
        assertEquals(1.0, d.riskPercent, 1e-9)
    }

    @Test
    fun les_couts_sont_comptes_dans_le_risque() {
        val sansSpread = RiskGate.evaluate(
            capitalUsd = 50.0, profile = RiskProfile.EQUILIBRE,
            entryPrice = 3500.0, stopLoss = 3499.9, spreadUsd = 0.0, slippageUsd = 0.0,
        )
        val avecCouts = RiskGate.evaluate(
            capitalUsd = 50.0, profile = RiskProfile.EQUILIBRE,
            entryPrice = 3500.0, stopLoss = 3499.9, spreadUsd = 0.30, slippageUsd = 0.05,
        )
        assertTrue(
            "le risque doit augmenter avec le spread et le slippage",
            avecCouts.minLotRiskUsd > sansSpread.minLotRiskUsd,
        )
        assertEquals(0.10, sansSpread.minLotRiskUsd, 1e-9)
        assertEquals(0.45, avecCouts.minLotRiskUsd, 1e-9)
    }

    @Test
    fun deux_positions_ouvertes_bloquent_la_troisieme() {
        val d = decide(stop = 3499.90, openPositions = 2)
        assertEquals(RiskGate.Status.REFUSE_POSITIONS, d.status)
        assertNull(d.lots)
    }

    @Test
    fun la_perte_journaliere_de_3_pourcent_arrete_les_entrees() {
        val d = decide(stop = 3499.90, dailyLoss = 1.50)
        assertEquals(RiskGate.Status.REFUSE_JOURNALIER, d.status)
        assertNull(d.lots)
        assertEquals(1.50, d.dailyLimitUsd, 1e-9)
    }

    @Test
    fun le_risque_cumule_plafonne_a_2_pourcent() {
        // Plafond 1,00 USD ; 0,90 déjà engagés : 0,10 de place, moins que le lot minimum (0,25).
        val d = decide(stop = 3499.90, openRisk = 0.90)
        assertEquals(RiskGate.Status.REFUSE_CUMUL, d.status)
        assertNull(d.lots)
    }

    @Test
    fun le_risque_cumule_reduit_le_volume_avant_de_refuser() {
        // Place 0,60 USD : le budget (0,50) tient, le volume reste 0,02 lot.
        val d = decide(stop = 3499.90, openRisk = 0.40)
        assertEquals(RiskGate.Status.AUTORISE, d.status)
        assertTrue("le cumul doit rester sous 1,00 USD", d.cumulativeRiskUsd <= 1.0 + 1e-9)
    }

    @Test
    fun une_cotation_perimee_refuse_l_entree() {
        val d = decide(stop = 3499.90, fresh = false)
        assertEquals(RiskGate.Status.REFUSE_DONNEES, d.status)
        assertNull(d.lots)
    }

    @Test
    fun entree_et_stop_confondus_sont_refuses() {
        val d = decide(stop = 3500.0)
        assertEquals(RiskGate.Status.REFUSE_DONNEES, d.status)
    }

    @Test
    fun le_profil_dynamique_respecte_les_plafonds_globaux() {
        // 2 % de 50 = 1,00 USD de budget, mais plafond cumulé = 1,00 USD.
        val d = decide(profile = RiskProfile.DYNAMIQUE, stop = 3499.90, openRisk = 0.90)
        assertTrue("le profil dynamique ne lève pas le plafond cumulé", !d.allowed)
    }

    @Test
    fun la_commission_entre_dans_le_risque() {
        val avec = RiskGate.evaluate(
            capitalUsd = 50.0, profile = RiskProfile.EQUILIBRE,
            entryPrice = 3500.0, stopLoss = 3499.9, spreadUsd = 0.0, slippageUsd = 0.0,
            contract = RiskGate.Contract(commissionPerLotUsd = 7.0),
        )
        assertTrue("une commission augmente le risque au lot minimum", avec.minLotRiskUsd > 0.10)
    }
}
