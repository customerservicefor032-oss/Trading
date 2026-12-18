package com.goldsniper.pro.notify

import android.content.Context

/**
 * Options d'alerte persistées.
 *
 * Changement de la v2.0.2 : les alertes « potentiel » sont **activées par défaut**. En v2.0.1
 * elles étaient coupées par défaut, donc un BUY POTENTIEL affiché à l'écran ne produisait
 * aucune notification — c'est précisément le défaut signalé.
 */
class AlertPreferences(context: Context) {

    private val prefs = context.applicationContext
        .getSharedPreferences("alertes_analyse", Context.MODE_PRIVATE)

    var analysisAlertsEnabled: Boolean
        get() = prefs.getBoolean(KEY_ANALYSIS, true)
        set(value) = prefs.edit().putBoolean(KEY_ANALYSIS, value).apply()

    var buyPotential: Boolean
        get() = prefs.getBoolean(KEY_BUY_POTENTIAL, true)
        set(value) = prefs.edit().putBoolean(KEY_BUY_POTENTIAL, value).apply()

    var sellPotential: Boolean
        get() = prefs.getBoolean(KEY_SELL_POTENTIAL, true)
        set(value) = prefs.edit().putBoolean(KEY_SELL_POTENTIAL, value).apply()

    var buyConfirmed: Boolean
        get() = prefs.getBoolean(KEY_BUY_CONFIRMED, true)
        set(value) = prefs.edit().putBoolean(KEY_BUY_CONFIRMED, value).apply()

    var sellConfirmed: Boolean
        get() = prefs.getBoolean(KEY_SELL_CONFIRMED, true)
        set(value) = prefs.edit().putBoolean(KEY_SELL_CONFIRMED, value).apply()

    var riskRefused: Boolean
        get() = prefs.getBoolean(KEY_RISK_REFUSED, true)
        set(value) = prefs.edit().putBoolean(KEY_RISK_REFUSED, value).apply()

    /** Les deux potentiels d'un coup : utilisé par l'interrupteur rapide de l'onglet Scalp. */
    var potentialAlertsEnabled: Boolean
        get() = buyPotential && sellPotential
        set(value) {
            buyPotential = value
            sellPotential = value
        }

    fun policy(): AlertPolicy = AlertPolicy(
        analysisEnabled = analysisAlertsEnabled,
        buyPotential = buyPotential,
        sellPotential = sellPotential,
        buyConfirmed = buyConfirmed,
        sellConfirmed = sellConfirmed,
        riskRefused = riskRefused,
    )

    private companion object {
        const val KEY_ANALYSIS = "alertes_analyse_actives"
        const val KEY_BUY_POTENTIAL = "alertes_buy_potentiel"
        const val KEY_SELL_POTENTIAL = "alertes_sell_potentiel"
        const val KEY_BUY_CONFIRMED = "alertes_buy_confirme"
        const val KEY_SELL_CONFIRMED = "alertes_sell_confirme"
        const val KEY_RISK_REFUSED = "alertes_risque_refuse"
    }
}
