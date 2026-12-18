package com.goldsniper.pro.data.deriv

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.Quote
import com.goldsniper.pro.domain.SymbolInfo
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/** Trame reçue du flux Deriv, déjà interprétée. */
sealed interface DerivFrame {
    data class ActiveSymbols(val symbols: List<SymbolInfo>) : DerivFrame
    data class Candles(val candles: List<Candle>, val tag: String?) : DerivFrame
    data class Tick(val quote: Quote) : DerivFrame
    data class ServerError(val code: String?, val message: String) : DerivFrame
    data class Other(val msgType: String?) : DerivFrame
}

/**
 * Sérialisation des requêtes et lecture des réponses de l'API publique Deriv.
 * Fonctions pures : testables avec des trames enregistrées, sans réseau.
 *
 * Les champs facultatifs sont lus de façon tolérante : la documentation officielle
 * expose `display_name` (ancienne API) ou `underlying_symbol_name` (schémas actuels).
 */
object DerivProtocol {

    const val GOLD_SYMBOL = "frxXAUUSD"
    const val GRANULARITY_M5 = 300
    const val GRANULARITY_M15 = 900
    /**
     * Bougies demandées par unité de temps.
     *
     * EMA200 est amorcée par une moyenne simple : l'influence de cette amorce décroît en
     * (1 − 2/201)^n. Avec 300 bougies, il ne restait que 100 bougies de lissage et l'EMA200
     * différait de 2,27 USD de sa valeur convergée (0,5 ATR), ce qui changeait l'état de
     * tendance sur 3,83 % des bougies. 1 000 bougies (5 × la période) ramènent l'influence
     * de l'amorce sous 0,04 % — voir [com.goldsniper.pro.engine.Indicators.emaWarmupBars].
     */
    const val CANDLE_COUNT = 1000

    /**
     * M15 : EMA50 demande 250 bougies pour la même convergence. 1 000 laisse une large marge
     * **et** permet d'agréger le contexte H4 du mode SCALPING M15 (≈ 62 bougies H4), sans quoi
     * ce contexte resterait systématiquement insuffisant. Aucune règle du moteur ne change :
     * il ne lit que la queue de la série.
     */
    const val CANDLE_COUNT_M15 = 1000
    const val TAG_M5 = "M5"
    const val TAG_M15 = "M15"

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /**
     * Erreurs qui ne signifient **pas** « connexion cassée » : le marché est simplement fermé.
     * Les traiter comme une panne provoquait une boucle de reconnexion infinie, affichée
     * « CONNEXION… » alors que le WebSocket était ouvert et l'historique chargé.
     */
    fun isMarketClosed(code: String?): Boolean = when (code) {
        "MarketIsClosed", "MarketIsClosedForSymbol", "TradingIsNotAllowed" -> true
        else -> false
    }

    /** Erreur qui ne doit pas faire tomber la session : on réessaiera l'abonnement. */
    fun isRecoverableSubscriptionError(code: String?): Boolean =
        isMarketClosed(code) || code == "AlreadySubscribed"

    fun activeSymbolsRequest(): String = buildJsonObject {
        put("active_symbols", "brief")
    }.toString()

    fun candlesRequest(
        symbol: String,
        granularitySeconds: Int,
        tag: String,
        count: Int = CANDLE_COUNT,
    ): String = buildJsonObject {
        put("ticks_history", symbol)
        put("granularity", granularitySeconds)
        put("style", "candles")
        put("count", count)
        put("end", "latest")
        put("passthrough", buildJsonObject { put("tf", tag) })
    }.toString()

    fun ticksSubscribeRequest(symbol: String): String = buildJsonObject {
        put("ticks", symbol)
        put("subscribe", 1)
    }.toString()

    fun parseFrame(raw: String): DerivFrame {
        val root = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject
            ?: return DerivFrame.Other(null)
        // Une erreur peut arriver avec le `msg_type` de la requête (`ticks`, `candles`…) et non
        // « error » : c'est le cas de `MarketIsClosed` sur un abonnement. Se fier au seul
        // `msg_type` faisait disparaître la cause réelle d'un flux muet.
        root.obj("error")?.let { error ->
            return DerivFrame.ServerError(
                code = error.string("code"),
                message = error.string("message") ?: "Erreur serveur sans message",
            )
        }
        return when (root.string("msg_type")) {
            "active_symbols" -> DerivFrame.ActiveSymbols(
                root.array("active_symbols").mapNotNull { (it as? JsonObject)?.toSymbolInfo() }
            )
            "candles" -> DerivFrame.Candles(
                candles = root.array("candles").mapNotNull { (it as? JsonObject)?.toCandle() },
                tag = root.obj("echo_req")?.obj("passthrough")?.string("tf"),
            )
            "tick" -> root.obj("tick")?.toQuote()?.let { DerivFrame.Tick(it) } ?: DerivFrame.Other("tick")
            "error" -> {
                val error = root.obj("error")
                DerivFrame.ServerError(error?.string("code"), error?.string("message") ?: "Erreur serveur sans message")
            }
            else -> DerivFrame.Other(root.string("msg_type"))
        }
    }

    /**
     * Choisit le symbole or dans la liste officielle. Aucun repli inventé :
     * si aucun candidat crédible n'existe, renvoie null et l'appelant signale l'absence.
     */
    fun selectGoldSymbol(symbols: List<SymbolInfo>): SymbolInfo? {
        symbols.firstOrNull { it.symbol.equals(GOLD_SYMBOL, ignoreCase = true) }?.let { return it }
        symbols.firstOrNull { it.symbol.contains("XAUUSD", ignoreCase = true) }?.let { return it }
        return symbols.firstOrNull { it.displayName.contains("Gold", ignoreCase = true) }
    }

    private fun JsonObject.toSymbolInfo(): SymbolInfo? {
        val symbol = string("symbol") ?: string("underlying_symbol") ?: return null
        return SymbolInfo(
            symbol = symbol,
            displayName = string("display_name") ?: string("underlying_symbol_name") ?: symbol,
            market = string("market"),
            submarket = string("submarket"),
            isOpen = int("exchange_is_open") == 1,
        )
    }

    private fun JsonObject.toCandle(): Candle? {
        val epoch = long("epoch") ?: return null
        return Candle(
            epochSeconds = epoch,
            open = number("open") ?: return null,
            high = number("high") ?: return null,
            low = number("low") ?: return null,
            close = number("close") ?: return null,
        )
    }

    private fun JsonObject.toQuote(): Quote? {
        val symbol = string("symbol") ?: return null
        val price = number("quote") ?: return null
        val epoch = long("epoch") ?: return null
        return Quote(
            symbol = symbol,
            price = price,
            bid = number("bid"),
            ask = number("ask"),
            epochSeconds = epoch,
        )
    }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }

    private fun JsonObject.number(key: String): Double? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()

    private fun JsonObject.long(key: String): Long? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.toLongOrNull()

    private fun JsonObject.int(key: String): Int? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.toIntOrNull()

    private fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject

    private fun JsonObject.array(key: String): JsonArray = this[key] as? JsonArray ?: JsonArray(emptyList())
}
