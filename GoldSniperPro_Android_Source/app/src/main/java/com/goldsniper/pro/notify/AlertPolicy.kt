package com.goldsniper.pro.notify

/**
 * Ce que l'utilisateur accepte de recevoir, catégorie par catégorie.
 *
 * Un seul interrupteur global (« alertes d'analyse ») ne suffisait pas : il ne permettait ni de
 * couper les potentiels sans perdre les confirmations, ni de distinguer BUY de SELL. Chaque
 * catégorie est donc indépendante, et toutes sont actives par défaut.
 */
data class AlertPolicy(
    val analysisEnabled: Boolean = true,
    val buyPotential: Boolean = true,
    val sellPotential: Boolean = true,
    val buyConfirmed: Boolean = true,
    val sellConfirmed: Boolean = true,
    val riskRefused: Boolean = true,
    val buyAuthorized: Boolean = true,
    val sellAuthorized: Boolean = true,
) {
    fun allows(event: AnalysisEvent): Boolean {
        if (!analysisEnabled) return false
        return when (event) {
            AnalysisEvent.BUY_POTENTIEL -> buyPotential
            AnalysisEvent.SELL_POTENTIEL -> sellPotential
            AnalysisEvent.BUY_CONFIRME -> buyConfirmed
            AnalysisEvent.SELL_CONFIRME -> sellConfirmed
            AnalysisEvent.BUY_AUTORISE -> buyAuthorized
            AnalysisEvent.SELL_AUTORISE -> sellAuthorized
            AnalysisEvent.RISQUE_REFUSE -> riskRefused
            // L'invalidation suit le signal qui l'a produite : elle n'a pas d'interrupteur propre.
            AnalysisEvent.INVALIDATION -> true
            AnalysisEvent.AUCUN -> false
        }
    }

    companion object {
        /** Tout activé : c'est l'état livré, l'utilisateur peut tout couper ensuite. */
        val PAR_DEFAUT = AlertPolicy()
    }
}
