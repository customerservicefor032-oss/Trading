package com.goldsniper.pro.runtime

import com.goldsniper.pro.data.spread.SpreadRepository
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.quoteAgeSeconds
import com.goldsniper.pro.domain.spread.SpreadSample
import com.goldsniper.pro.engine.Indicators

/**
 * Transforme l'état de marché réellement reçu en échantillon de spread.
 *
 * Lecture seule sur [MarketState] : rien n'est modifié, rien n'est recalculé pour le
 * moteur. Si le bid ou le ask manque, l'échantillon n'existe pas — aucune valeur n'est
 * déduite du milieu.
 */
class SpreadCollector(
    private val repository: SpreadRepository,
    private val nowMillis: () -> Long = { System.currentTimeMillis() },
) {

    fun onMarketState(market: MarketState, nowEpochSeconds: Long) {
        val connected = market.connection is ConnectionState.Connected
        repository.onConnectionState(connected)

        // L'état du WebSocket est transmis même quand la collecte est fermée : une
        // déconnexion doit remettre la cadence à zéro pour le tick de reconnexion.
        if (!repository.collecting) return
        // Hors connexion, une cotation qui traîne n'est pas une cotation actuelle.
        if (!connected) return

        val quote = market.quote ?: return
        val bid = quote.bid ?: return
        val ask = quote.ask ?: return

        val age = market.quoteAgeSeconds(nowEpochSeconds) ?: (nowEpochSeconds - quote.epochSeconds)
        val received = quote.receivedAtEpochSeconds?.times(1000) ?: nowMillis()
        val atr = Indicators.atr(market.m5).lastOrNull()

        repository.onSample(
            SpreadSample(
                epochSeconds = quote.epochSeconds,
                receivedAtMillis = received,
                bid = bid,
                ask = ask,
                atrM5 = atr,
                quoteAgeSeconds = age,
                wsState = describe(market.connection),
                symbol = quote.symbol,
            )
        )
    }

    private fun describe(connection: ConnectionState): String = when (connection) {
        is ConnectionState.Connected -> "Connecté"
        is ConnectionState.WaitingForMarket -> "Marché fermé"
        is ConnectionState.Idle -> "Arrêté"
        else -> connection.toString()
    }
}
