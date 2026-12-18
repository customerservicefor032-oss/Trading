package com.goldsniper.pro.domain

/** État du handshake, tel qu'observé et non tel qu'espéré. */
enum class HandshakeState { AUCUN, OUVERT, ECHEC }

/**
 * Traçabilité de la liaison Deriv, affichée dans l'écran Diagnostic.
 *
 * Rien n'est déduit : chaque champ est renseigné par un événement réel du transport
 * (onOpen, onMessage, onFailure, onClosed) ou par une réponse du serveur.
 */
data class DerivDiagnostics(
    val url: String = "",
    val handshake: HandshakeState = HandshakeState.AUCUN,
    val handshakeAtEpochSeconds: Long? = null,
    val lastError: String? = null,
    val lastErrorAtEpochSeconds: Long? = null,
    val lastCloseCode: Int? = null,
    val lastMessageType: String? = null,
    val lastMessageAtEpochSeconds: Long? = null,
    val symbolDetected: String? = null,
    val ticksSubscribed: Boolean = false,
    val tickCount: Long = 0,
    val lastTickAtEpochSeconds: Long? = null,
    val m5Count: Int = 0,
    val m15Count: Int = 0,
    val h1Count: Int = 0,
    val h4Count: Int = 0,
) {
    val handshakeLabel: String
        get() = when (handshake) {
            HandshakeState.AUCUN -> "non ouvert"
            HandshakeState.OUVERT -> "ouvert (HTTP 101)"
            HandshakeState.ECHEC -> "échoué"
        }
}
