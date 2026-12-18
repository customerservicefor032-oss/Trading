package com.goldsniper.pro.data.deriv

import com.goldsniper.pro.domain.SymbolInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Trames construites d'après les schémas officiels publiés par Deriv
 * (deriv-api-schemas) et la documentation de comparaison ancienne/nouvelle API.
 */
class DerivProtocolTest {

    private val activeSymbolsFrame = """
        {
          "active_symbols": [
            {"symbol":"frxEURUSD","display_name":"EUR/USD","market":"forex","submarket":"major_pairs","exchange_is_open":1},
            {"symbol":"frxXAUUSD","display_name":"Gold/USD","market":"commodities","submarket":"metals","exchange_is_open":1}
          ],
          "msg_type": "active_symbols"
        }
    """.trimIndent()

    private val newSchemaSymbolsFrame = """
        {
          "active_symbols": [
            {"underlying_symbol":"frxXAUUSD","underlying_symbol_name":"Gold/USD","market":"commodities","exchange_is_open":1}
          ],
          "msg_type": "active_symbols"
        }
    """.trimIndent()

    private val candlesFrame = """
        {
          "candles": [
            {"epoch":1700000000,"open":2400.10,"high":2401.50,"low":2399.80,"close":2401.10},
            {"epoch":1700000300,"open":2401.10,"high":2402.00,"low":2400.90,"close":2401.70}
          ],
          "echo_req": {"ticks_history":"frxXAUUSD","granularity":300,"style":"candles","passthrough":{"tf":"M5"}},
          "msg_type": "candles"
        }
    """.trimIndent()

    private val tickFrame = """
        {"tick":{"ask":2401.45,"bid":2401.15,"epoch":1700000350,"id":"abc","pip_size":2,"quote":2401.30,"symbol":"frxXAUUSD"},"msg_type":"tick"}
    """.trimIndent()

    @Test
    fun parsesActiveSymbolsWithLegacyFieldNames() {
        val frame = DerivProtocol.parseFrame(activeSymbolsFrame) as DerivFrame.ActiveSymbols
        assertEquals(2, frame.symbols.size)
        val gold = frame.symbols.first { it.symbol == "frxXAUUSD" }
        assertEquals("Gold/USD", gold.displayName)
        assertEquals("commodities", gold.market)
        assertTrue(gold.isOpen)
    }

    @Test
    fun parsesActiveSymbolsWithCurrentSchemaFieldNames() {
        val frame = DerivProtocol.parseFrame(newSchemaSymbolsFrame) as DerivFrame.ActiveSymbols
        assertEquals(1, frame.symbols.size)
        assertEquals("frxXAUUSD", frame.symbols.first().symbol)
        assertEquals("Gold/USD", frame.symbols.first().displayName)
    }

    @Test
    fun selectsGoldSymbolDeterministically() {
        val symbols = listOf(
            SymbolInfo("frxEURUSD", "EUR/USD"),
            SymbolInfo("frxXAUUSD", "Gold/USD"),
        )
        assertEquals("frxXAUUSD", DerivProtocol.selectGoldSymbol(symbols)?.symbol)
    }

    @Test
    fun selectsGoldByDisplayNameWhenSymbolCodeDiffers() {
        val symbols = listOf(
            SymbolInfo("cryBTCUSD", "BTC/USD"),
            SymbolInfo("frxXAGUSD", "Silver/USD"),
            SymbolInfo("frxXAUUSD_OT", "Gold/USD (OTC)"),
        )
        assertEquals("frxXAUUSD_OT", DerivProtocol.selectGoldSymbol(symbols)?.symbol)
    }

    @Test
    fun returnsNullWhenNoGoldSymbolExists() {
        val symbols = listOf(SymbolInfo("frxEURUSD", "EUR/USD"))
        assertNull(DerivProtocol.selectGoldSymbol(symbols))
    }

    @Test
    fun parsesCandlesAndPassthroughTag() {
        val frame = DerivProtocol.parseFrame(candlesFrame) as DerivFrame.Candles
        assertEquals("M5", frame.tag)
        assertEquals(2, frame.candles.size)
        val first = frame.candles.first()
        assertEquals(1_700_000_000L, first.epochSeconds)
        assertEquals(2400.10, first.open, 1e-9)
        assertEquals(2401.50, first.high, 1e-9)
        assertEquals(2399.80, first.low, 1e-9)
        assertEquals(2401.10, first.close, 1e-9)
    }

    @Test
    fun parsesTickWithSpread() {
        val frame = DerivProtocol.parseFrame(tickFrame) as DerivFrame.Tick
        assertEquals("frxXAUUSD", frame.quote.symbol)
        assertEquals(2401.30, frame.quote.price, 1e-9)
        assertEquals(0.30, frame.quote.spread!!, 1e-9)
        assertEquals(1_700_000_350L, frame.quote.epochSeconds)
    }

    @Test
    fun parsesServerErrorVerbatim() {
        val raw = """{"error":{"code":"InvalidAppID","message":"Application ID is not valid"},"msg_type":"error"}"""
        val frame = DerivProtocol.parseFrame(raw) as DerivFrame.ServerError
        assertEquals("InvalidAppID", frame.code)
        assertEquals("Application ID is not valid", frame.message)
    }

    @Test
    fun malformedPayloadNeverThrows() {
        assertTrue(DerivProtocol.parseFrame("pas du json") is DerivFrame.Other)
        assertTrue(DerivProtocol.parseFrame("") is DerivFrame.Other)
        assertTrue(DerivProtocol.parseFrame("""{"msg_type":"unknown"}""") is DerivFrame.Other)
    }

    @Test
    fun candlesWithoutRequiredFieldsAreDropped() {
        val raw = """{"candles":[{"epoch":1700000000,"open":2400.0},{"epoch":1700000300,"open":1,"high":2,"low":0.5,"close":1.5}],"msg_type":"candles"}"""
        val frame = DerivProtocol.parseFrame(raw) as DerivFrame.Candles
        assertEquals(1, frame.candles.size)
    }

    @Test
    fun buildsRequestsWithDocumentedFields() {
        val candlesRequest = DerivProtocol.candlesRequest("frxXAUUSD", 300, "M5", count = 200)
        assertTrue(candlesRequest.contains("\"ticks_history\":\"frxXAUUSD\""))
        assertTrue(candlesRequest.contains("\"granularity\":300"))
        assertTrue(candlesRequest.contains("\"style\":\"candles\""))
        assertTrue(candlesRequest.contains("\"count\":200"))
        assertTrue(candlesRequest.contains("\"end\":\"latest\""))

        val ticksRequest = DerivProtocol.ticksSubscribeRequest("frxXAUUSD")
        assertTrue(ticksRequest.contains("\"ticks\":\"frxXAUUSD\""))
        assertTrue(ticksRequest.contains("\"subscribe\":1"))

        val symbolsRequest = DerivProtocol.activeSymbolsRequest()
        assertTrue(symbolsRequest.contains("\"active_symbols\":\"brief\""))
    }

    @Test
    fun webSocketUrlOnlyAppendsConfiguredAppId() {
        val withoutId = DerivConfig("wss://example.test/ws", "")
        assertEquals("wss://example.test/ws", withoutId.webSocketUrl())
        assertEquals(false, withoutId.hasAppId)

        val withId = DerivConfig("wss://example.test/ws", "12345")
        assertEquals("wss://example.test/ws?app_id=12345", withId.webSocketUrl())

        val withQuery = DerivConfig("wss://example.test/ws?x=1", "12345")
        assertEquals("wss://example.test/ws?x=1&app_id=12345", withQuery.webSocketUrl())
    }
}
