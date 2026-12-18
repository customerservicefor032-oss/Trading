package com.goldsniper.pro.domain.risk

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.db.JournalRepository
import com.goldsniper.pro.engine.SignalDirection
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant
import java.time.ZoneId

/**
 * LOT 10.2b : l'exposition lue dans `manual_trades` est branchée sur le RiskGate.
 * Chaque test vérifie un cas annoncé, sur une vraie base SQLite (Robolectric).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RiskExposureJournalTest {

    private val app: Application = ApplicationProvider.getApplicationContext()
    private val zone = ZoneId.of("America/New_York")
    private lateinit var db: JournalDatabase
    private lateinit var repo: JournalRepository

    /** 12:00 heure de New York : le milieu de journée, loin des changements de date. */
    private val midi: Long = Instant.parse("2026-11-24T17:00:00Z").epochSecond

    @Before
    fun setUp() {
        db = JournalDatabase.build(app, name = "exposure_test.db", mainThreadQueries = true)
        repo = JournalRepository(db)
        runBlocking { db.manualTradeDao().clear() }
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun open(entry: Double = 3500.0, stop: Double = 3499.0, lots: Double = 0.01): Long =
        runBlocking {
            repo.registerManualExecution(
                signalId = null,
                symbol = "frxXAUUSD",
                direction = SignalDirection.BUY,
                entryPrice = entry,
                stopLoss = stop,
                volumeLots = lots,
                openedAtEpochSeconds = midi,
            )
        }

    private fun exposure(at: Long = midi) = runBlocking { repo.exposure(at) }

    /** Porte serrée : 0,25 USD de risque au lot minimum, sous le budget de 0,50 USD. */
    private fun gate(exposure: RiskExposure) = RiskGate.evaluate(
        capitalUsd = 50.0,
        profile = RiskProfile.EQUILIBRE,
        entryPrice = 3500.0,
        stopLoss = 3499.75,
        spreadUsd = 0.0,
        slippageUsd = 0.0,
        openPositions = exposure.openPositions,
        openRiskUsd = exposure.openRiskUsd,
        dailyRealizedLossUsd = exposure.dailyRealizedLossUsd,
    )

    @Test
    fun deux_positions_ouvertes_bloquent_la_troisieme() {
        open(stop = 3499.5, lots = 0.01)
        open(stop = 3499.5, lots = 0.01)
        val e = exposure()
        assertEquals(2, e.openPositions)
        assertEquals(RiskGate.Status.REFUSE_POSITIONS, gate(e).status)
        assertTrue("aucun volume proposé", gate(e).lots == null)
    }

    @Test
    fun la_perte_journaliere_de_1_50_sur_50_arrete_les_entrees() {
        // Risque 1,00 USD/oz × 0,015 lot = 1,50 USD, clôturé au stop.
        val id = open(entry = 3500.0, stop = 3499.0, lots = 0.015)
        runBlocking { repo.closeManualTrade(id, exitPrice = 3499.0, closedAtEpochSeconds = midi + 60) }

        val e = exposure()
        assertEquals(1.50, e.dailyRealizedLossUsd, 1e-6)
        assertEquals(0, e.openPositions)
        assertEquals(RiskGate.Status.REFUSE_JOURNALIER, gate(e).status)
    }

    @Test
    fun le_risque_cumule_de_0_90_sur_50_refuse_le_trade_suivant() {
        // Une seule position ouverte mais 0,90 USD déjà engagés (1,00 USD/oz × 0,009 lot) :
        // le plafond cumulé de 2 % (1,00 USD) ne laisse que 0,10 USD, moins que le lot minimum.
        open(stop = 3499.0, lots = 0.009)
        val e = exposure()
        assertEquals(1, e.openPositions)
        assertEquals(0.90, e.openRiskUsd, 1e-6)
        assertEquals(RiskGate.Status.REFUSE_CUMUL, gate(e).status)
    }

    @Test
    fun aucune_position_n_est_comptee_deux_fois() {
        open(stop = 3499.0, lots = 0.0045)
        open(stop = 3499.0, lots = 0.0045)
        val e = exposure()
        assertEquals("somme exacte, pas doublée", 0.90, e.openRiskUsd, 1e-6)
        assertEquals(2, e.openPositions)
    }

    @Test
    fun une_position_cloturee_n_est_plus_comptee() {
        val a = open(stop = 3499.0, lots = 0.0045)
        open(stop = 3499.0, lots = 0.0045)
        runBlocking { repo.closeManualTrade(a, exitPrice = 3501.0, closedAtEpochSeconds = midi + 60) }
        val e = exposure()
        assertEquals(1, e.openPositions)
        assertEquals(0.45, e.openRiskUsd, 1e-6)
    }

    @Test
    fun une_cloture_partielle_reduit_le_risque_proportionnellement() {
        val id = open(stop = 3499.0, lots = 0.02)   // 2,00 USD de risque
        val dao = db.manualTradeDao()
        val trade = runBlocking { dao.findById(id) }!!
        runBlocking { dao.update(trade.copy(closedVolumeLots = 0.01)) }

        val e = exposure()
        assertEquals(1, e.openPositions)
        assertEquals("seul le volume restant compte", 1.00, e.openRiskUsd, 1e-6)

        // Clôture totale du volume restant : la position ne compte plus.
        runBlocking { dao.update(trade.copy(closedVolumeLots = 0.02)) }
        assertEquals(0, exposure().openPositions)
    }

    @Test
    fun un_trade_de_la_veille_ne_compte_pas_dans_la_perte_du_jour() {
        val hier = midi - 24 * 3600
        val id = runBlocking {
            repo.registerManualExecution(
                signalId = null, symbol = "frxXAUUSD", direction = SignalDirection.BUY,
                entryPrice = 3500.0, stopLoss = 3499.0, volumeLots = 0.015,
                openedAtEpochSeconds = hier,
            )
        }
        runBlocking { repo.closeManualTrade(id, exitPrice = 3499.0, closedAtEpochSeconds = hier + 60) }

        assertEquals(0.0, exposure().dailyRealizedLossUsd, 1e-9)
        assertTrue("la porte reste ouverte", gate(exposure()).status != RiskGate.Status.REFUSE_JOURNALIER)
    }

    @Test
    fun le_changement_de_journee_remet_la_limite_a_zero() {
        val id = open(entry = 3500.0, stop = 3499.0, lots = 0.015)
        runBlocking { repo.closeManualTrade(id, exitPrice = 3499.0, closedAtEpochSeconds = midi + 60) }
        assertEquals(1.50, exposure().dailyRealizedLossUsd, 1e-6)

        val demain = RiskExposure.dayStartEpoch(midi) + 24 * 3600 + 60
        assertEquals("nouvelle journée, perte repart à zéro", 0.0, exposure(demain).dailyRealizedLossUsd, 1e-9)
    }

    @Test
    fun les_gains_ne_rachettent_pas_la_limite_journaliere() {
        val perte = open(entry = 3500.0, stop = 3499.0, lots = 0.015)
        runBlocking { repo.closeManualTrade(perte, exitPrice = 3499.0, closedAtEpochSeconds = midi + 60) }
        val gain = open(entry = 3500.0, stop = 3499.0, lots = 0.02)
        runBlocking { repo.closeManualTrade(gain, exitPrice = 3505.0, closedAtEpochSeconds = midi + 120) }

        assertEquals("seules les pertes sont cumulées", 1.50, exposure().dailyRealizedLossUsd, 1e-6)
    }

    @Test
    fun l_exposition_survit_au_redemarrage_de_l_application() {
        open(stop = 3499.0, lots = 0.0045)
        open(stop = 3499.0, lots = 0.0045)
        val avant = exposure()

        db.close()
        db = JournalDatabase.build(app, name = "exposure_test.db", mainThreadQueries = true)
        repo = JournalRepository(db)
        val apres = exposure()

        assertEquals(avant.openPositions, apres.openPositions)
        assertEquals(avant.openRiskUsd, apres.openRiskUsd, 1e-9)
        assertEquals(0.90, apres.openRiskUsd, 1e-6)
    }

    @Test
    fun la_journee_suit_le_fuseau_de_new_york() {
        // 03:30 UTC le 25/11 = 22:30 le 24/11 à New York : la journée n'a pas changé.
        val troisHeuresUtc = Instant.parse("2026-11-25T03:30:00Z").epochSecond
        val debut = RiskExposure.dayStartEpoch(troisHeuresUtc)
        val debutAttendu = Instant.parse("2026-11-24T05:00:00Z").epochSecond // minuit EST = 05:00 UTC
        assertEquals(debutAttendu, debut)
    }
}
