package com.goldsniper.pro.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.goldsniper.pro.BuildConfig
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.engine.RefusalSnapshot
import com.goldsniper.pro.data.spread.SpreadRecorder
import com.goldsniper.pro.domain.spread.SpreadSnapshot
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.notify.AlertPolicy
import com.goldsniper.pro.notify.AlertPreferences
import com.goldsniper.pro.notify.AppNotifications
import com.goldsniper.pro.notify.NotificationLog
import com.goldsniper.pro.notify.NotificationSnapshot
import com.goldsniper.pro.runtime.MarketWatchRuntime
import com.goldsniper.pro.service.PrefsServiceStatusStorage
import com.goldsniper.pro.service.ServiceDiagnosis
import com.goldsniper.pro.service.ServiceStatusStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Données du diagnostic. Toutes les valeurs viennent du flux réel ou du système :
 * rien n'est simulé quand une donnée manque.
 */
class DiagnosticViewModel(application: Application) : AndroidViewModel(application) {

    private val runtime = MarketWatchRuntime.get(application)

    val marketState: StateFlow<MarketState> = runtime.marketState
    val signalState: StateFlow<SignalUiState> = runtime.signalState
    val serviceRunning: StateFlow<Boolean> = runtime.serviceRunning
    val online: StateFlow<Boolean> = runtime.online
    /** Histogramme des motifs de refus du moteur (une entrée par bougie évaluée). */
    val refusalStats: StateFlow<RefusalSnapshot> = runtime.refusalStats

    /** Collecte du spread : agrégats calculés en base, pas d'un tampon mémoire. */
    val spreadState: StateFlow<SpreadSnapshot> = runtime.spreadState

    val endpoint: String = BuildConfig.DERIV_WS_ENDPOINT
    val appIdConfigured: Boolean = BuildConfig.DERIV_APP_ID.isNotBlank()

    private val statusStore = ServiceStatusStore(PrefsServiceStatusStorage(application))

    fun notificationsAllowed(): Boolean = AppNotifications.notificationsAllowed(getApplication())

    /** Politique d'alerte telle qu'elle sera appliquée à la prochaine analyse. */
    fun alertPolicy(): AlertPolicy = AlertPreferences(getApplication()).policy()

    /** Dernière décision d'alerte par mode : événement envoyé, ou motif de silence. */
    val lastAlerts: StateFlow<Map<AnalysisMode, String>> = runtime.lastAlerts

    /** Importance réelle du canal Android utilisé par les alertes d'analyse. */
    fun analysisChannelImportance(): String {
        val manager = getApplication<Application>()
            .getSystemService(android.app.NotificationManager::class.java) ?: return "indisponible"
        val channel = manager.getNotificationChannel(AppNotifications.CHANNEL_ANALYSIS)
            ?: return "canal absent"
        return when (channel.importance) {
            android.app.NotificationManager.IMPORTANCE_NONE -> "bloqué"
            android.app.NotificationManager.IMPORTANCE_MIN -> "minimal"
            android.app.NotificationManager.IMPORTANCE_LOW -> "discret"
            android.app.NotificationManager.IMPORTANCE_DEFAULT -> "normal"
            else -> "prioritaire"
        }
    }

    /** Trace des notifications réellement tentées (BUY, SELL, tests, erreurs). */
    fun notificationSnapshot(): NotificationSnapshot = NotificationLog.snapshot()

    /** Notification de test BUY ou SELL : jamais enregistrée comme signal. */
    fun testNotification(direction: SignalDirection): Boolean =
        AppNotifications.postTest(getApplication(), direction)

    /** Verdict sur la vie du service : actif, arrêté par l'utilisateur, ou tué par Android. */
    fun serviceDiagnosis(): ServiceDiagnosis = statusStore.diagnose(
        nowEpochSeconds = System.currentTimeMillis() / 1000,
        running = serviceRunning.value,
    )

    // ------------------------------------------------------------ collecte du spread

    fun spreadCounters(): SpreadRecorder.Counters = runtime.spreadCounters()

    fun toggleSpreadCollection() {
        val next = !runtime.spreadState.value.collecting
        runtime.setSpreadCollecting(next)
    }

    suspend fun refreshSpread() = runtime.refreshSpread()

    suspend fun clearSpread() = runtime.clearSpread()

    /**
     * Écrit le CSV dans le dossier de l'application et renvoie un message lisible.
     * Aucune donnée n'est envoyée : le fichier reste sur l'appareil.
     */
    suspend fun exportSpreadCsv(): String {
        val csv = runtime.exportSpreadCsv()
        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
        val directory = getApplication<Application>().getExternalFilesDir(null)
            ?: getApplication<Application>().filesDir
        val file = withContext(Dispatchers.IO) {
            File(directory, "spread_export_$stamp.csv").apply { writeText(csv) }
        }
        val lines = csv.lines().count { it.isNotBlank() } - 1
        return "$lines ticks écrits\n${file.absolutePath}"
    }

    /** Vrai si l'application est encore soumise à l'optimisation de batterie du système. */
    fun batteryOptimized(): Boolean {
        val manager = getApplication<Application>().getSystemService(PowerManager::class.java) ?: return false
        return !manager.isIgnoringBatteryOptimizations(getApplication<Application>().packageName)
    }

    /** Ouvre l'écran système des optimisations de batterie (aucune permission spéciale demandée). */
    fun openBatterySettings() {
        val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { getApplication<Application>().startActivity(intent) }
            .onFailure {
                runCatching {
                    getApplication<Application>().startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.parse("package:${getApplication<Application>().packageName}"))
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                }
            }
    }
}
