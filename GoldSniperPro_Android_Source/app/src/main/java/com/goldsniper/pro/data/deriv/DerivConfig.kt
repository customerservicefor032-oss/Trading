package com.goldsniper.pro.data.deriv

/**
 * Configuration de la liaison Deriv. L'`app_id` n'est jamais inventé :
 * il reste vide tant que l'utilisateur n'a pas enregistré son propre identifiant
 * sur developers.deriv.com. L'application fonctionne sans, mais le serveur
 * peut alors refuser la connexion, et l'erreur est affichée telle quelle.
 */
data class DerivConfig(
    val endpoint: String = DEFAULT_ENDPOINT,
    val appId: String = "",
) {
    val hasAppId: Boolean get() = appId.isNotBlank()

    fun webSocketUrl(): String {
        if (!hasAppId) return endpoint
        val separator = if (endpoint.contains('?')) '&' else '?'
        return "$endpoint$separator" + "app_id=" + appId
    }

    companion object {
        /** Endpoint public documenté (aucune authentification requise pour les cotations). */
        const val DEFAULT_ENDPOINT = "wss://api.derivws.com/trading/v1/options/ws/public"
    }
}
