package com.goldsniper.pro.domain.spread

/**
 * Une cotation observée, telle qu'elle doit être enregistrée : aucun champ n'est
 * reconstitué. Si le bid ou le ask manque, l'échantillon est invalide et n'est pas stocké.
 */
data class SpreadSample(
    /** Horodatage du serveur de cotation, en secondes UTC. */
    val epochSeconds: Long,
    /** Heure locale de réception, en millisecondes (mesure de l'âge). */
    val receivedAtMillis: Long,
    val bid: Double,
    val ask: Double,
    /** ATR M5 au moment de la cotation, null si l'historique est insuffisant. */
    val atrM5: Double?,
    /** Âge de la cotation à la réception, en secondes. */
    val quoteAgeSeconds: Long,
    /** État du WebSocket au moment de la réception. */
    val wsState: String,
    val symbol: String,
) {
    val spread: Double get() = ask - bid
    val mid: Double get() = (ask + bid) / 2.0
    val session: MarketSession get() = MarketSession.of(epochSeconds)

    val isValid: Boolean get() = bid > 0.0 && ask > 0.0 && ask >= bid

    /** Identité logique d'un tick : deux cotations identiques au même instant sont un doublon. */
    val key: String get() = "$epochSeconds|$bid|$ask"
}
