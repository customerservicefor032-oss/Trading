package com.goldsniper.pro.domain

/** Calculs de risque purement arithmétiques. Aucun accès réseau ni broker. */
object RiskMath {

    /** Montant théorique risqué en USD pour un capital et un pourcentage de risque. */
    fun riskAmountUsd(capital: String, riskPercent: String): Double {
        val capitalValue = capital.toDoubleOrNull() ?: 0.0
        val riskValue = riskPercent.toDoubleOrNull() ?: 0.0
        return capitalValue * riskValue / 100.0
    }
}
