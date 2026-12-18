package com.goldsniper.pro.notify

import android.os.Build

/**
 * Décide s'il faut demander la permission POST_NOTIFICATIONS.
 *
 * Défaut corrigé : l'application ne demandait la permission **que** si l'utilisateur
 * touchait le bouton de test. Sur Android 13+, la permission est refusée par défaut : sans
 * cette demande, aucune notification BUY/SELL ne pouvait jamais s'afficher, et l'échec était
 * silencieux (`postTradeEvent` renvoyait `false`, personne ne le lisait).
 */
object NotificationPermission {

    const val MIN_SDK_FOR_PERMISSION = Build.VERSION_CODES.TIRAMISU

    fun shouldRequest(sdkInt: Int, granted: Boolean, alreadyRequestedThisSession: Boolean): Boolean =
        sdkInt >= MIN_SDK_FOR_PERMISSION && !granted && !alreadyRequestedThisSession

    /** Message exact affiché quand la permission manque au démarrage du service. */
    fun explainMissingPermission(): String =
        "Notifications non autorisées : le service analyse et alimente le journal, " +
            "mais aucune alerte BUY/SELL ne peut s'afficher. Autorise les notifications dans les réglages Android."
}
