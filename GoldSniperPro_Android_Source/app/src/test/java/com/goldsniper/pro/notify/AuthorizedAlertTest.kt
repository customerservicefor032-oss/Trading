package com.goldsniper.pro.notify

import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import com.goldsniper.pro.engine.analysis.TradeLevels
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 10.4 : quatre états distincts. Un signal confirmé n'est jamais annoncé comme autorisé,
 * et un refus du RiskGate produit un événement propre.
 */
class AuthorizedAlertTest {

    private val levels = TradeLevels(
        direction = AnalysisDirection.BUY,
        entryLow = 3499.90, entryHigh = 3500.10, stopLoss = 3499.00,
        tp1 = 3501.00, tp2 = 3501.50, tp3 = 3502.00,
        riskPerUnit = 1.0, rewardRisk1 = 1.0, rewardRisk2 = 1.5, rewardRisk3 = 2.0,
        lots = 0.01, minLotRiskUsd = 0.45, riskBudgetUsd = 0.50,
    )

    private fun snapshot(
        state: AnalysisState,
        blocked: Boolean = false,
        riskStatus: String? = null,
        riskUsd: Double? = null,
        riskPercent: Double? = null,
        direction: AnalysisDirection = AnalysisDirection.BUY,
    ) = AnalysisSnapshot(
        mode = AnalysisMode.M5_SCALPING,
        direction = direction,
        state = state,
        score = 78,
        levels = levels.copy(direction = direction),
        price = 3500.0,
        triggerCandleEpoch = 1_000L,
        executionBlocked = blocked,
        riskStatus = riskStatus,
        riskUsd = riskUsd,
        riskPercent = riskPercent,
        reasons = listOf("Pullback sur EMA21 confirmé."),
    )

    @Test
    fun un_signal_autorise_produit_un_evenement_autorise() {
        val alert = AnalysisAlerts.decide(
            current = snapshot(
                AnalysisState.CONFIRME, riskStatus = "AUTORISE", riskUsd = 0.45, riskPercent = 0.9,
            ),
            previous = null,
        )
        assertEquals(AnalysisEvent.BUY_AUTORISE, alert.event)
        assertTrue("le corps annonce le risque réel", alert.body.contains("0,45 USD"))
    }

    @Test
    fun un_signal_confirme_sans_verdict_de_risque_reste_confirme() {
        val alert = AnalysisAlerts.decide(
            current = snapshot(AnalysisState.CONFIRME, riskStatus = null),
            previous = null,
        )
        assertEquals(AnalysisEvent.BUY_CONFIRME, alert.event)
        assertTrue(alert.body.contains("risque à vérifier"))
    }

    @Test
    fun un_refus_du_risk_gate_n_est_jamais_annonce_comme_une_entree() {
        val alert = AnalysisAlerts.decide(
            current = snapshot(AnalysisState.CONFIRME, blocked = true, riskStatus = "REFUSE_LOT_MINIMUM"),
            previous = null,
        )
        assertEquals(AnalysisEvent.RISQUE_REFUSE, alert.event)
        assertTrue(alert.body.contains("NON EXÉCUTABLE"))
    }

    @Test
    fun la_notification_contient_entree_sl_tp_et_score() {
        val body = AnalysisAlerts.decide(
            current = snapshot(
                AnalysisState.CONFIRME, riskStatus = "AUTORISE", riskUsd = 0.45, riskPercent = 0.9,
            ),
            previous = null,
        ).body
        listOf("Entrée", "SL 3499", "TP1", "TP2", "TP3", "78/100", "Pullback").forEach {
            assertTrue("le corps doit contenir « $it » :\n$body", body.contains(it))
        }
    }

    @Test
    fun sell_autorise_a_son_propre_evenement() {
        val alert = AnalysisAlerts.decide(
            current = snapshot(
                AnalysisState.CONFIRME,
                riskStatus = "AUTORISE",
                riskUsd = 0.45,
                riskPercent = 0.9,
                direction = AnalysisDirection.SELL,
            ),
            previous = null,
        )
        assertEquals(AnalysisEvent.SELL_AUTORISE, alert.event)
    }

    @Test
    fun aucun_doublon_sur_deux_bougies_identiques() {
        val s = snapshot(AnalysisState.CONFIRME, riskStatus = "AUTORISE", riskUsd = 0.45, riskPercent = 0.9)
        val second = AnalysisAlerts.decide(current = s, previous = s)
        assertEquals(AnalysisEvent.AUCUN, second.event)
        assertTrue(second.reason.contains("pas de répétition"))
    }

    @Test
    fun un_interrupteur_coupe_la_categorie_autorisee() {
        val alert = AnalysisAlerts.decide(
            current = snapshot(AnalysisState.CONFIRME, riskStatus = "AUTORISE", riskUsd = 0.45),
            previous = null,
            policy = AlertPolicy(buyAuthorized = false),
        )
        assertEquals(AnalysisEvent.AUCUN, alert.event)
    }
}
