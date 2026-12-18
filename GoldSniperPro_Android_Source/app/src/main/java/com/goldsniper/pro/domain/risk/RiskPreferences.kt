package com.goldsniper.pro.domain.risk

import android.content.Context

/**
 * Capital et profil persistés. Le moteur d'analyse les relit à chaque analyse, donc un
 * changement dans Réglages s'applique sans redémarrer l'application.
 */
class RiskPreferences(context: Context) {

    private val prefs =
        context.applicationContext.getSharedPreferences("gold_sniper_risk", Context.MODE_PRIVATE)

    var capitalUsd: Double
        get() = prefs.getFloat(KEY_CAPITAL, DEFAULT_CAPITAL.toFloat()).toDouble()
        set(value) {
            if (value > 0.0) prefs.edit().putFloat(KEY_CAPITAL, value.toFloat()).apply()
        }

    var profile: RiskProfile
        get() = RiskProfile.of(prefs.getString(KEY_PROFILE, null))
        set(value) {
            prefs.edit().putString(KEY_PROFILE, value.name).apply()
        }

    /** Budget par trade courant, en USD. */
    fun budgetUsd(): Double = riskBudgetUsd(capitalUsd, profile)

    private companion object {
        const val KEY_CAPITAL = "capital_usd"
        const val KEY_PROFILE = "risk_profile"
        const val DEFAULT_CAPITAL = 50.0
    }
}
