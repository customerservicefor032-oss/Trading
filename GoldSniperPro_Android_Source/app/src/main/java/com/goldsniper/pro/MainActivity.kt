package com.goldsniper.pro

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.notify.AppNotifications
import com.goldsniper.pro.notify.NotificationPermission
import com.goldsniper.pro.ui.AnalysisViewModel
import com.goldsniper.pro.ui.DiagnosticViewModel
import com.goldsniper.pro.ui.GoldSniperApp
import com.goldsniper.pro.ui.MarketViewModel

class MainActivity : ComponentActivity() {

    /** Action à exécuter une fois la réponse de permission connue. */
    private var onPermissionResult: ((granted: Boolean) -> Unit)? = null

    /** Une seule demande automatique par lancement : on ne harcèle pas l'utilisateur. */
    private var permissionRequestedThisSession = false

    /** Demande la permission, puis exécute [then] avec le résultat. */
    private fun requestNotifications(then: (granted: Boolean) -> Unit) {
        onPermissionResult = then
        permissionLauncherRef?.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    /** Renseigné par le contenu Compose : le lanceur n'existe que dans une composition. */
    private var permissionLauncherRef: androidx.activity.result.ActivityResultLauncher<String>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppNotifications.ensureChannels(this)
        // Réglages vocaux persistants : indépendants de tout état GOLD.
        com.goldsniper.pro.voice.VoiceSettingsHolder.store =
            com.goldsniper.pro.data.cfd.PrefsVoiceSettingsStore(this)
        setContent {
            val marketViewModel: MarketViewModel = viewModel()
            val diagnosticViewModel: DiagnosticViewModel = viewModel()
            val analysisViewModel: AnalysisViewModel = viewModel()
            val market by marketViewModel.state.collectAsStateWithLifecycle()
            val signalState by marketViewModel.signalState.collectAsStateWithLifecycle()
            val serviceRunning by marketViewModel.serviceRunning.collectAsStateWithLifecycle()
            var notificationsAllowed by remember { mutableStateOf(hasNotificationPermission()) }

            // Le flux n'est ouvert que lorsque l'écran est visible : économie de batterie.
            LifecycleResumeEffect(Unit) {
                marketViewModel.onScreenVisible()
                notificationsAllowed = hasNotificationPermission()
                onPauseOrDispose { marketViewModel.onScreenHidden() }
            }

            val permissionLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { granted ->
                notificationsAllowed = granted
                onPermissionResult?.invoke(granted)
                onPermissionResult = null
            }

            // Demande automatique au premier affichage : sans elle, Android 13+ refuse
            // toutes les alertes en silence (défaut corrigé en v1.8.2).
            androidx.compose.runtime.LaunchedEffect(Unit) {
                permissionLauncherRef = permissionLauncher
                if (NotificationPermission.shouldRequest(
                        Build.VERSION.SDK_INT,
                        hasNotificationPermission(),
                        permissionRequestedThisSession,
                    )
                ) {
                    permissionRequestedThisSession = true
                    permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }

            GoldSniperApp(
                market = market,
                signalState = signalState,
                notificationsAllowed = notificationsAllowed,
                serviceRunning = serviceRunning,
                onStartService = {
                    marketViewModel.startService()
                    if (!hasNotificationPermission()) {
                        requestNotifications { /* le service tourne, seules les alertes manquent */ }
                    }
                },
                onStopService = { marketViewModel.stopService() },
                onTestNotification = { direction, onDenied ->
                    if (hasNotificationPermission()) {
                        sendTestNotification(direction)
                    } else {
                        requestNotifications { granted ->
                            if (granted) sendTestNotification(direction) else onDenied()
                        }
                    }
                },
                diagnosticViewModel = diagnosticViewModel,
                analysisViewModel = analysisViewModel,
                batteryOptimized = diagnosticViewModel.batteryOptimized(),
                onOpenBatterySettings = { diagnosticViewModel.openBatterySettings() },
            )
        }
    }

    fun hasNotificationPermission(): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /**
     * Envoie une notification de test sur le **même canal** que les vraies alertes, pour que
     * le test prouve quelque chose. Elle porte « TEST » et n'est jamais enregistrée comme
     * signal.
     */
    fun sendTestNotification(direction: SignalDirection): Boolean =
        AppNotifications.postTest(this, direction)
}
