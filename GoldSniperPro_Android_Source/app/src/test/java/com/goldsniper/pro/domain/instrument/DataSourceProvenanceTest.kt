package com.goldsniper.pro.domain.instrument

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** La provenance API publique est réelle mais NON activable : aucune spec contractuelle. */
class DataSourceProvenanceTest {

    private val contract = ContractSpec(
        contractSize = 1.0, volumeMin = 0.001, volumeStep = 0.001, volumeMax = 100.0,
        tickSize = 0.01, tickValue = 0.01, commissionPerLotUsd = 0.0, currency = "USD",
    )

    @Test
    fun les_donnees_api_publique_ne_sont_jamais_executables() {
        val s = InstrumentSpec("Volatility 50 Index", "R_50", InstrumentKind.VOLATILITY,
            DataSource.DERIV_API_PUBLIC, contract, 1_795_700_000L)
        assertFalse(s.tradable)
        assertTrue(s.blockingReasons().any { it.contains("DERIV_API_PUBLIC") })
    }

    @Test
    fun seul_mt5_real_active_un_instrument() {
        val mt5 = InstrumentSpec("Volatility 50 Index", "R_50", InstrumentKind.VOLATILITY,
            DataSource.MT5_REAL, contract, 1_795_700_000L)
        assertTrue(mt5.tradable)
        assertTrue(mt5.blockingReasons().isEmpty())
    }

    @Test
    fun les_trois_sources_sont_distinctes() {
        assertTrue(DataSource.values().toSet().size == 3)
        val values = DataSource.values().toList()
        assertTrue(values.contains(DataSource.TEST))
        assertTrue(values.contains(DataSource.DERIV_API_PUBLIC))
        assertTrue(values.contains(DataSource.MT5_REAL))
    }
}
