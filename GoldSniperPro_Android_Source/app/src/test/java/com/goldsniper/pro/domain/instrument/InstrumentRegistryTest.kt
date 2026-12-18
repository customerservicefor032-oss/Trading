package com.goldsniper.pro.domain.instrument

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 16 : specs, registre, séparation TEST / MT5_REAL, blocage des non vérifiés. */
class InstrumentRegistryTest {

    private val complete = ContractSpec(
        contractSize = 1.0, volumeMin = 0.001, volumeStep = 0.001, volumeMax = 100.0,
        tickSize = 0.01, tickValue = 0.01, commissionPerLotUsd = 0.0, currency = "USD", leverage = 100,
    )

    private fun spec(
        symbol: String = "R_50",
        source: DataSource = DataSource.MT5_REAL,
        contract: ContractSpec? = complete,
        verified: Long? = 1_795_700_000L,
    ) = InstrumentSpec("Volatility 50 Index", symbol, InstrumentKind.VOLATILITY, source, contract, verified)

    @Test
    fun un_instrument_complet_et_reel_est_activable() {
        assertTrue(spec().tradable)
        assertTrue(spec().blockingReasons().isEmpty())
    }

    @Test
    fun des_donnees_de_test_ne_sont_jamais_activable() {
        val s = spec(source = DataSource.TEST)
        assertFalse(s.tradable)
        assertTrue(s.blockingReasons().any { it.contains("TEST") })
    }

    @Test
    fun un_champ_manquant_bloque_l_activation() {
        val partiel = complete.copy(tickValue = null, commissionPerLotUsd = null)
        val s = spec(contract = partiel)
        assertFalse(s.tradable)
        assertTrue(s.blockingReasons().any { it.contains("tickValue") })
        assertTrue(s.blockingReasons().any { it.contains("commission") })
    }

    @Test
    fun des_specs_absentes_bloquent_l_activation() {
        val s = spec(contract = null)
        assertFalse(s.tradable)
        assertTrue(s.blockingReasons().any { it.contains("absentes") })
    }

    @Test
    fun des_specs_incoherentes_bloquent_l_activation() {
        val s = spec(contract = complete.copy(tickValue = 0.0))
        assertFalse(s.tradable)
        assertTrue(s.blockingReasons().any { it.contains("invalide") })
    }

    @Test
    fun une_verification_non_datee_bloque_l_activation() {
        val s = spec(verified = null)
        assertFalse(s.tradable)
        assertTrue(s.symbolProvisional)
    }

    @Test
    fun le_catalogue_de_travail_est_entierement_bloque() {
        val r = InstrumentRegistry.provisionalCatalogue()
        assertEquals(10, r.all().size)
        assertTrue(r.tradable().isEmpty())
        assertEquals(10, r.blocked().size)
        assertTrue(r.all().all { it.source == DataSource.TEST })
    }

    @Test
    fun les_dix_instruments_confirmes_sont_presents() {
        val names = InstrumentRegistry.provisionalCatalogue().all().map { it.displayName }.toSet()
        listOf(
            "Boom 1000 Index", "Crash 1000 Index", "Boom 500 Index", "Crash 500 Index",
            "Volatility 10 Index", "Volatility 25 Index", "Volatility 50 Index",
            "Volatility 75 Index", "Volatility 100 Index", "Step Index",
        ).forEach { assertTrue("manquant : $it", names.contains(it)) }
    }

    @Test
    fun le_filtre_par_source_ne_melange_rien() {
        val r = InstrumentRegistry(listOf(spec("R_10", DataSource.MT5_REAL), spec("R_25", DataSource.TEST)))
        assertEquals(1, r.withSource(DataSource.MT5_REAL).size)
        assertEquals(1, r.withSource(DataSource.TEST).size)
        assertEquals(1, r.tradable().size)
    }

    @Test(expected = IllegalArgumentException::class)
    fun deux_fois_le_meme_symbole_est_refuse() {
        InstrumentRegistry(listOf(spec("R_50"), spec("R_50")))
    }

    @Test
    fun le_symbole_provisoire_ne_se_fait_pas_passer_pour_verifie() {
        val s = InstrumentRegistry.provisionalCatalogue().bySymbol("R_50")
        assertNotNull(s)
        assertTrue(s!!.symbolProvisional)
        assertEquals("Volatility 50 Index", s.displayName)
    }
}
