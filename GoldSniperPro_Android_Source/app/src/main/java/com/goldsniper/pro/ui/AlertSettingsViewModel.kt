package com.goldsniper.pro.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import com.goldsniper.pro.notify.AlertPolicy
import com.goldsniper.pro.notify.AlertPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Les cinq interrupteurs d'alerte, écrits immédiatement dans les préférences. */
class AlertSettingsViewModel(application: Application) : AndroidViewModel(application) {

    private val preferences = AlertPreferences(application)

    private val _policy = MutableStateFlow(preferences.policy())
    val policy: StateFlow<AlertPolicy> = _policy.asStateFlow()

    fun setAnalysisEnabled(enabled: Boolean) = commit { preferences.analysisAlertsEnabled = enabled }

    fun setBuyPotential(enabled: Boolean) = commit { preferences.buyPotential = enabled }

    fun setSellPotential(enabled: Boolean) = commit { preferences.sellPotential = enabled }

    fun setBuyConfirmed(enabled: Boolean) = commit { preferences.buyConfirmed = enabled }

    fun setSellConfirmed(enabled: Boolean) = commit { preferences.sellConfirmed = enabled }

    fun setRiskRefused(enabled: Boolean) = commit { preferences.riskRefused = enabled }

    private inline fun commit(write: () -> Unit) {
        write()
        _policy.value = preferences.policy()
    }
}
