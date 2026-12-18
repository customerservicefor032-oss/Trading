package com.goldsniper.pro.domain.risk

/**
 * Profil de risque choisi par l'utilisateur.
 *
 * Le pourcentage porte sur le **capital**, jamais sur un montant fixe : changer le capital
 * change le budget. Aucun profil ne lève les plafonds globaux (2 positions, 2 % cumulés,
 * 3 % de perte journalière) : ils sont dans [RiskLimits], pas ici.
 */
enum class RiskProfile(val label: String, val percent: Double, val description: String) {
    CONSERVATEUR("CONSERVATEUR", 0.5, "0,5 % du capital par trade"),
    EQUILIBRE("ÉQUILIBRÉ", 1.0, "1 % du capital par trade — profil par défaut"),
    DYNAMIQUE("DYNAMIQUE", 2.0, "2 % du capital par trade, plafonds globaux inchangés");

    companion object {
        val PAR_DEFAUT = EQUILIBRE

        fun of(name: String?): RiskProfile =
            entries.firstOrNull { it.name == name } ?: PAR_DEFAUT
    }
}

/**
 * Plafonds globaux, identiques pour tous les profils.
 * Ils s'appliquent en plus du budget par trade, jamais à sa place.
 */
data class RiskLimits(
    val maxConcurrentPositions: Int = 2,
    val maxCumulativeRiskPercent: Double = 2.0,
    val maxDailyLossPercent: Double = 3.0,
)

/** Budget par trade pour un capital et un profil : 50 USD × 1 % = 0,50 USD. */
fun riskBudgetUsd(capitalUsd: Double, profile: RiskProfile): Double =
    if (capitalUsd <= 0.0) 0.0 else capitalUsd * profile.percent / 100.0
