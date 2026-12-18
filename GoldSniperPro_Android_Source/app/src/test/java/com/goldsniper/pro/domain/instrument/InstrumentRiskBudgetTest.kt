package com.goldsniper.pro.domain.instrument

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 15/16 : budget 0,50 USD par instrument, volume minimum jamais forcé. */
class InstrumentRiskBudgetTest {

    private val contract = ContractSpec(
        contractSize = 1.0, volumeMin = 0.001, volumeStep = 0.001, volumeMax = 100.0,
        tickSize = 0.01, tickValue = 0.01, commissionPerLotUsd = 0.0, currency = "USD", leverage = 100,
    )

    private fun spec(c: ContractSpec = contract) = InstrumentSpec(
        displayName = "Volatility 50 Index", technicalSymbol = "R_50", kind = InstrumentKind.VOLATILITY,
        source = DataSource.MT5_REAL, contract = c, verifiedAtEpochSeconds = 1_795_700_000L,
    )

    @Test
    fun le_risque_est_proportionnel_au_volume_et_a_la_distance() {
        // 100 ticks de 0,01 pour un stop de 1,00 -> 100 * 0,01 * 0,001 lot = 0,001 USD
        val risk = InstrumentRiskBudget.riskUsd(contract, 0.001, 1.0)
        assertEquals(0.001, risk!!, 1e-9)
    }

    @Test
    fun un_volume_raisonnable_est_accepte() {
        val v = InstrumentRiskBudget.evaluate(spec(), slDistancePrice = 1.0, volumeLots = 0.1)
        assertTrue(v.allowed)
        assertTrue(v.riskUsd!! <= InstrumentRiskBudget.MAX_RISK_USD)
    }

    @Test
    fun un_volume_trop_gros_est_refuse() {
        val v = InstrumentRiskBudget.evaluate(spec(), slDistancePrice = 10.0, volumeLots = 10.0)
        assertFalse(v.allowed)
        assertTrue(v.reason.contains("budget"))
    }

    @Test
    fun l_instrument_non_verifie_est_refuse_avant_tout_calcul() {
        val test = InstrumentSpec(
            "Volatility 50 Index", "R_50", InstrumentKind.VOLATILITY, DataSource.TEST, contract, null,
        )
        val v = InstrumentRiskBudget.evaluate(test, 1.0, 0.01)
        assertFalse(v.allowed)
        assertTrue(v.reason.contains("non activable"))
    }

    @Test
    fun le_volume_minimum_n_est_jamais_force_au_dela_du_budget() {
        // Volume min 1 lot, valeur de tick énorme : même le minimum dépasse 0,50 USD.
        val cher = contract.copy(volumeMin = 1.0, volumeStep = 1.0, tickValue = 10.0)
        assertNull(InstrumentRiskBudget.maxVolume(cher, slDistancePrice = 1.0))
        val v = InstrumentRiskBudget.evaluate(spec(cher), slDistancePrice = 1.0, volumeLots = 1.0)
        assertFalse(v.allowed)
    }

    @Test
    fun le_volume_maximal_respecte_le_pas_et_le_minimum() {
        val v = InstrumentRiskBudget.maxVolume(contract, slDistancePrice = 1.0)
        assertTrue(v != null && v >= contract.volumeMin!!)
        val risk = InstrumentRiskBudget.riskUsd(contract, v!!, 1.0)!!
        assertTrue(risk <= InstrumentRiskBudget.MAX_RISK_USD)
    }

    @Test
    fun les_specs_incompletes_rendent_le_risque_incalculable() {
        assertNull(InstrumentRiskBudget.riskUsd(contract.copy(tickValue = null), 0.01, 1.0))
    }
}
