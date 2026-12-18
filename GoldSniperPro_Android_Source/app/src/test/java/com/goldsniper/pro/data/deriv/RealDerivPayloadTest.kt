package com.goldsniper.pro.data.deriv

import com.goldsniper.pro.data.repo.FakeNetwork
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.repo.ScriptedDerivTransport
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.engine.EngineOutcome
import com.goldsniper.pro.engine.SignalEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Rejeu de trames réellement reçues de l'endpoint public Deriv
 * (wss://api.derivws.com/trading/v1/options/ws/public), capturées le 18/12/2026.
 *
 * Ces fichiers ne sont pas des données inventées : ce sont les réponses du serveur.
 * Ils figent le format réel (underlying_symbol, bougie en cours incluse) pour que
 * toute régression de parsing soit détectée sans réseau.
 */
class RealDerivPayloadTest {

    private fun payload(name: String): String =
        checkNotNull(javaClass.getResourceAsStream("/deriv/$name.json")) {
            "Fixture manquante : deriv/$name.json"
        }.bufferedReader().use { it.readText() }

    /** Instant de la capture, utilisé comme horloge pour un résultat reproductible. */
    private val capturedAt = 1_797_572_420L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    @Test
    fun realSymbolListContainsGoldUnderItsWireName() {
        val frame = DerivProtocol.parseFrame(payload("active_symbols"))
        val symbols = (frame as DerivFrame.ActiveSymbols).symbols

        assertEquals("L'endpoint public renvoie 95 symboles", 95, symbols.size)
        val gold = symbols.firstOrNull { it.symbol == "frxXAUUSD" }
        assertNotNull("frxXAUUSD doit être découvert", gold)
        assertEquals("Gold/USD", gold!!.displayName)
        assertEquals("commodities", gold.market)
        assertEquals("metals", gold.submarket)
        assertTrue("Le marché de l'or doit être ouvert dans la capture", gold.isOpen)
    }

    @Test
    fun realCandlesParseWithChronologicalOrder() {
        val m5 = DerivProtocol.parseFrame(payload("candles_m5")) as DerivFrame.Candles
        val m15 = DerivProtocol.parseFrame(payload("candles_m15")) as DerivFrame.Candles

        assertEquals("M5", m5.tag)
        assertEquals("M15", m15.tag)
        assertEquals(289, m5.candles.size)
        assertEquals(289, m15.candles.size)

        assertTrue(m5.candles.zipWithNext().all { (a, b) -> a.epochSeconds < b.epochSeconds })
        assertTrue(m5.candles.all { it.high >= it.low && it.high >= it.open && it.high >= it.close })
        // Dernière bougie M5 de la capture : ouverte à 1797572400, encore en formation.
        assertEquals(1_797_572_400L, m5.candles.last().epochSeconds)
    }

    @Test
    fun realTickParsesIntoAQuote() {
        val frame = DerivProtocol.parseFrame(payload("tick")) as DerivFrame.Tick
        val quote = frame.quote

        assertEquals("frxXAUUSD", quote.symbol)
        assertEquals(3674.31, quote.price, 1e-9)
        assertEquals(3673.90, quote.bid!!, 1e-9)
        assertEquals(3674.71, quote.ask!!, 1e-9)
        assertEquals(0.81, quote.spread!!, 1e-9)
    }

    @Test
    fun theRepositoryReplaysTheRealSessionAndDropsTheFormingCandle() = runBlocking {
        val transport = ScriptedDerivTransport(respond = { request ->
            when {
                request.contains("active_symbols") -> listOf(payload("active_symbols"))
                request.contains("\"granularity\":300") -> listOf(payload("candles_m5"))
                request.contains("\"granularity\":900") -> listOf(payload("candles_m15"))
                request.contains("\"subscribe\":1") -> listOf(payload("tick"))
                else -> emptyList()
            }
        })
        val repository = MarketRepository(
            config = DerivConfig("wss://api.derivws.com/trading/v1/options/ws/public", "1089"),
            network = FakeNetwork(),
            transportFactory = { transport },
            scope = scope,
            clock = { capturedAt },
        )

        try {
            repository.start()
            val state = withTimeout(5_000) { repository.state.first { it.hasLiveData } }

            assertTrue(state.connection is ConnectionState.Connected)
            assertEquals("frxXAUUSD", state.symbol?.symbol)
            assertEquals("Gold/USD", state.symbol?.displayName)
            assertEquals(3674.31, state.quote!!.price, 1e-9)
            assertEquals(capturedAt - 1, state.quote!!.epochSeconds)
            assertEquals("288 bougies M5 clôturées sur 289 reçues", 288L, state.m5.size.toLong())
            assertEquals("288 bougies M15 clôturées sur 289 reçues", 288L, state.m15.size.toLong())
            assertTrue(state.m5.all { it.epochSeconds + 300 <= capturedAt })
            assertTrue(state.m15.all { it.epochSeconds + 900 <= capturedAt })
        } finally {
            repository.stop()
        }
    }

    @Test
    fun theEngineHandlesRealCandlesAndKeepsLevelsCoherent() {
        val m5 = (DerivProtocol.parseFrame(payload("candles_m5")) as DerivFrame.Candles).candles
            .filter { it.epochSeconds + 300 <= capturedAt }
        val m15 = (DerivProtocol.parseFrame(payload("candles_m15")) as DerivFrame.Candles).candles
            .filter { it.epochSeconds + 900 <= capturedAt }
        val quote = (DerivProtocol.parseFrame(payload("tick")) as DerivFrame.Tick).quote

        val outcome = SignalEngine().evaluate("frxXAUUSD", m5, m15, quote, capturedAt)
        println("[MOTEUR] décision sur données réelles = $outcome")

        when (outcome) {
            is EngineOutcome.SignalReady -> {
                val levels = outcome.signal.levels
                assertTrue("Le signal doit être daté de la dernière bougie clôturée",
                    outcome.signal.triggerCandleEpochSeconds <= m5.last().epochSeconds)
                val lastClose = m5.last().close
                val distance = kotlin.math.abs(levels.entry - lastClose)
                assertTrue(
                    "L'entrée doit rester proche du dernier prix réel (écart $distance, ATR ${outcome.signal.atr})",
                    distance <= outcome.signal.atr * 3,
                )
                if (outcome.signal.isBuy) {
                    assertTrue(levels.stopLoss < levels.entry)
                    assertTrue(levels.entry < levels.tp1)
                    assertTrue(levels.tp1 < levels.tp2)
                    assertTrue(levels.tp2 < levels.tp3)
                } else {
                    assertTrue(levels.stopLoss > levels.entry)
                    assertTrue(levels.entry > levels.tp1)
                    assertTrue(levels.tp1 > levels.tp2)
                    assertTrue(levels.tp2 > levels.tp3)
                }
            }
            is EngineOutcome.NoSignal ->
                assertTrue("Un refus doit être motivé", outcome.reasons.isNotEmpty())
        }
    }
}
