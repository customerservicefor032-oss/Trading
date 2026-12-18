package com.goldsniper.pro.domain

/** État de la liaison avec la source de cotations. */
sealed interface ConnectionState {

    /** Aucune tentative en cours (application en arrière-plan ou surveillance arrêtée). */
    data object Idle : ConnectionState

    /** Pas de réseau : on attend le retour de la connectivité sans consommer de batterie. */
    data object WaitingForNetwork : ConnectionState

    /** Handshake et chargement initial des bougies. */
    data object Connecting : ConnectionState

    /** Flux actif : les cotations arrivent. */
    data class Connected(val sinceEpochSeconds: Long) : ConnectionState

    /**
     * Session établie (WebSocket ouvert, référence et bougies chargées) mais **aucun tick ne
     * peut arriver** : le marché est fermé. Ce n'est pas une panne de connexion, donc ce n'est
     * ni « CONNEXION… » ni « RECONNEXION » — et surtout on ne reconnecte pas en boucle.
     */
    data class WaitingForMarket(val sinceEpochSeconds: Long, val reason: String) : ConnectionState

    /** Coupure : nouvelle tentative planifiée. */
    data class Retrying(val attempt: Int, val nextRetryInSeconds: Long, val reason: String) : ConnectionState

    /** Erreur non récupérable automatiquement (configuration, symbole absent...). */
    data class Failed(val message: String) : ConnectionState
}

/** Libellé court affiché dans l'application et dans la notification du service. */
val ConnectionState.label: String
    get() = when (this) {
        ConnectionState.Idle -> "SURVEILLANCE ARRÊTÉE"
        ConnectionState.WaitingForNetwork -> "HORS LIGNE"
        ConnectionState.Connecting -> "CONNEXION…"
        is ConnectionState.Connected -> "FLUX ACTIF"
        is ConnectionState.WaitingForMarket -> "MARCHÉ FERMÉ"
        is ConnectionState.Retrying -> "RECONNEXION ${nextRetryInSeconds} s"
        is ConnectionState.Failed -> "ERREUR"
    }
