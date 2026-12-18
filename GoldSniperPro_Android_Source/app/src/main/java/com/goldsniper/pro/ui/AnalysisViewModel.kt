package com.goldsniper.pro.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.notify.AlertPreferences
import com.goldsniper.pro.runtime.MarketWatchRuntime
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Deux analyses indépendantes et deux options d'alerte, sans état partagé entre les modes. */
class AnalysisViewModel(application: Application) : AndroidViewModel(application) {

    private val runtime = MarketWatchRuntime.get(application)
    private val preferences = AlertPreferences(application)

    val analysis: StateFlow<Map<AnalysisMode, AnalysisSnapshot>> = runtime.analysis

    /** Dernière décision d'alerte par mode : événement envoyé, ou motif de silence. */
    val lastAlerts: StateFlow<Map<AnalysisMode, String>> = runtime.lastAlerts

    /** Marché réellement sélectionné (GOLD, CFD vérifié ou MARCHÉ INDISPONIBLE). */
    val selection = runtime.selection

    private val _selected = MutableStateFlow(AnalysisMode.M5_SCALPING)
    val selected: StateFlow<AnalysisMode> = _selected.asStateFlow()

    private val _potentialAlerts = MutableStateFlow(preferences.potentialAlertsEnabled)
    val potentialAlerts: StateFlow<Boolean> = _potentialAlerts.asStateFlow()

    private val _analysisAlerts = MutableStateFlow(preferences.analysisAlertsEnabled)
    val analysisAlerts: StateFlow<Boolean> = _analysisAlerts.asStateFlow()

    fun select(mode: AnalysisMode) {
        _selected.value = mode
    }

    fun setPotentialAlerts(enabled: Boolean) {
        preferences.potentialAlertsEnabled = enabled
        _potentialAlerts.value = enabled
    }

    fun setAnalysisAlerts(enabled: Boolean) {
        preferences.analysisAlertsEnabled = enabled
        _analysisAlerts.value = enabled
    }

    fun snapshot(mode: AnalysisMode): AnalysisSnapshot? = analysis.value[mode]
}
