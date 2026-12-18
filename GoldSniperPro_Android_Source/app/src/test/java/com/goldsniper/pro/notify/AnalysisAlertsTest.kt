package com.goldsniper.pro.notify

import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Les quatre alertes demandées, l'invalidation, et surtout l'absence de répétition.
 */
class AnalysisAlertsTest {

    private fun snapshot(
        mode: AnalysisMode = AnalysisMode.M5_SCALPING,
        direction: AnalysisDirection = AnalysisDirection.BUY,
        state: AnalysisState = AnalysisState.CONFIRME,
        trigger: Long? = 1_795_700_100L,
        blocked: Boolean = false,
        reasons: List<String> = listOf("test"),
    ) = AnalysisSnapshot(
        mode = mode,
        direction = direction,
        state = state,
        score = 82,
        price = 3500.0,
        triggerCandleEpoch = trigger,
        analyzedAtEpoch = 1_795_700_400L,
        reasons = reasons,
        executionBlocked = blocked,
    )

    @Test
    fun a_confirmed_buy_is_announced() {
        val alert = AnalysisAlerts.decide(snapshot(), null, AlertPolicy(buyPotential = false, sellPotential = false))

        assertEquals(AnalysisEvent.BUY_CONFIRME, alert.event)
        assertTrue(alert.notify)
        assertTrue(alert.title.contains("M5"))
    }

    @Test
    fun a_confirmed_sell_is_announced() {
        val alert = AnalysisAlerts.decide(
            snapshot(direction = AnalysisDirection.SELL), null, AlertPolicy(buyPotential = false, sellPotential = false),
        )

        assertEquals(AnalysisEvent.SELL_CONFIRME, alert.event)
        assertTrue(alert.notify)
    }

    @Test
    fun a_potential_buy_is_silent_until_the_option_is_enabled() {
        val potential = snapshot(state = AnalysisState.POTENTIEL)

        val off = AnalysisAlerts.decide(potential, null, AlertPolicy(buyPotential = false))
        val on = AnalysisAlerts.decide(potential, null, AlertPolicy.PAR_DEFAUT)

        assertFalse(off.notify)
        assertEquals(AnalysisEvent.BUY_POTENTIEL, on.event)
        assertTrue(on.notify)
    }

    @Test
    fun a_potential_sell_uses_its_own_event() {
        val alert = AnalysisAlerts.decide(
            snapshot(direction = AnalysisDirection.SELL, state = AnalysisState.POTENTIEL),
            null,
            AlertPolicy.PAR_DEFAUT,
        )

        assertEquals(AnalysisEvent.SELL_POTENTIEL, alert.event)
    }

    @Test
    fun the_same_candle_and_state_never_alerts_twice() {
        val first = snapshot()
        val second = snapshot() // même bougie, même état

        val alert = AnalysisAlerts.decide(second, first, AlertPolicy.PAR_DEFAUT)

        assertFalse(alert.notify)
        assertEquals(AnalysisEvent.AUCUN, alert.event)
    }

    @Test
    fun two_consecutive_candles_in_the_same_state_alert_once() {
        val first = snapshot(trigger = 1_000L)
        val second = snapshot(trigger = 1_300L)

        val alert = AnalysisAlerts.decide(second, first, AlertPolicy.PAR_DEFAUT)

        assertFalse("pas de rappel à chaque bougie", alert.notify)
    }

    @Test
    fun losing_the_setup_produces_an_invalidation() {
        val confirmed = snapshot()
        val lost = snapshot(state = AnalysisState.ATTENDRE, trigger = 1_795_700_400L)

        val alert = AnalysisAlerts.decide(lost, confirmed, AlertPolicy(buyPotential = false, sellPotential = false))

        assertEquals(AnalysisEvent.INVALIDATION, alert.event)
        assertTrue(alert.notify)
    }

    @Test
    fun a_neutral_market_never_notifies() {
        val alert = AnalysisAlerts.decide(
            snapshot(direction = AnalysisDirection.NEUTRE, state = AnalysisState.ATTENDRE),
            null,
            AlertPolicy.PAR_DEFAUT,
        )

        assertFalse(alert.notify)
    }

    @Test
    fun missing_data_never_notifies() {
        val alert = AnalysisAlerts.decide(
            snapshot(trigger = null, state = AnalysisState.ATTENDRE),
            null,
            AlertPolicy.PAR_DEFAUT,
        )

        assertFalse(alert.notify)
    }

    @Test
    fun a_confirmed_but_unaffordable_signal_is_announced_as_refused_not_as_entry() {
        val unaffordable = snapshot(blocked = true)

        val alert = AnalysisAlerts.decide(unaffordable, null, AlertPolicy.PAR_DEFAUT)
        val off = AnalysisAlerts.decide(unaffordable, null, AlertPolicy(riskRefused = false))

        assertEquals(AnalysisEvent.RISQUE_REFUSE, alert.event)
        assertTrue("annoncé comme refusé, jamais comme entrée", alert.notify)
        assertFalse("le titre ne dit jamais confirmé", alert.title.contains("CONFIRMÉ"))
        assertFalse("catégorie coupée : silence", off.notify)
    }

    @Test
    fun the_two_modes_never_share_an_alert_signature() {
        val m5 = snapshot(mode = AnalysisMode.M5_SCALPING, trigger = 900L)
        val m15 = snapshot(mode = AnalysisMode.M15_SCALPING, trigger = 900L)

        val alert = AnalysisAlerts.decide(m15, m5, AlertPolicy(buyPotential = false, sellPotential = false))

        assertTrue("une alerte M15 ne doit pas être absorbée par l'état M5", alert.notify)
        assertEquals(AnalysisMode.M15_SCALPING, alert.mode)
    }
}
