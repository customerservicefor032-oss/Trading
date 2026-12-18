package com.goldsniper.pro.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.ui.cfd.CfdDataScreen
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.risk.RiskPreferences
import com.goldsniper.pro.domain.risk.RiskProfile
import com.goldsniper.pro.notify.AlertPolicy
import kotlinx.coroutines.launch

/** Icône « chandeliers » dessinée à la main : évite d'ajouter material-icons-extended. */
@Composable
private fun CandleIcon(tint: Color = androidx.compose.material3.LocalContentColor.current) {
    androidx.compose.foundation.Canvas(Modifier.width(20.dp).height(18.dp)) {
        val w = size.width
        val h = size.height
        fun candle(cx: Float, top: Float, bottom: Float, bodyTop: Float, bodyBottom: Float) {
            drawLine(tint, Offset(cx, top * h), Offset(cx, bottom * h), strokeWidth = 1.4f)
            drawRect(
                color = tint,
                topLeft = Offset(cx - w * 0.11f, bodyTop * h),
                size = androidx.compose.ui.geometry.Size(w * 0.22f, (bodyBottom - bodyTop) * h),
            )
        }
        candle(w * 0.2f, 0.15f, 0.9f, 0.35f, 0.7f)
        candle(w * 0.5f, 0.05f, 0.75f, 0.2f, 0.55f)
        candle(w * 0.8f, 0.3f, 1f, 0.45f, 0.85f)
    }
}

@Composable
fun GoldSniperApp(
    market: MarketState,
    signalState: SignalUiState,
    notificationsAllowed: Boolean,
    serviceRunning: Boolean,
    onStartService: () -> Unit,
    onStopService: () -> Unit,
    onTestNotification: (direction: com.goldsniper.pro.engine.SignalDirection, onDenied: () -> Unit) -> Unit,
    diagnosticViewModel: DiagnosticViewModel,
    analysisViewModel: AnalysisViewModel,
    batteryOptimized: Boolean = false,
    onOpenBatterySettings: () -> Unit = {},
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val riskPreferences = remember { RiskPreferences(context) }

    var page by rememberSaveable { mutableStateOf(0) }
    // Capital et profil persistés : le moteur d'analyse les relit à chaque bougie.
    var capital by rememberSaveable {
        mutableStateOf(
            String.format(java.util.Locale.FRANCE, "%.2f", riskPreferences.capitalUsd)
                .trimEnd('0').trimEnd(',', '.'),
        )
    }
    var riskProfileName by rememberSaveable { mutableStateOf(riskPreferences.profile.name) }
    var risk by rememberSaveable { mutableStateOf("0.5") }
    var automation by rememberSaveable { mutableStateOf(false) }
    var broker by rememberSaveable { mutableStateOf("Deriv MT5") }
    val snackbarHostState = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    val showDenied: () -> Unit = {
        scope.launch {
            snackbarHostState.showSnackbar(
                message = "Notifications refusées : autorise-les dans les réglages Android pour recevoir les alertes.",
                duration = SnackbarDuration.Long,
            )
        }
    }

    val onTest: () -> Unit = {
        onTestNotification(com.goldsniper.pro.engine.SignalDirection.BUY, showDenied)
    }

    MaterialTheme(
        colorScheme = lightColorScheme(primary = Blue, background = Surface, surface = Color.White)
    ) {
        val voiceOpen = androidx.compose.runtime.remember {
            androidx.compose.runtime.mutableStateOf(false)
        }
        Scaffold(
            containerColor = Surface,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                androidx.compose.foundation.layout.Row(
                    Modifier.fillMaxWidth().background(Navy).padding(horizontal = 20.dp, vertical = 17.dp),
                    verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("GOLD SNIPER PRO", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        Text("XAUUSD  •  Centre de trading", color = Color(0xFFB8D5F8), fontSize = 12.sp)
                    }
                    IconButton(onClick = { voiceOpen.value = true }) {
                        Icon(
                            Icons.Default.VolumeUp,
                            contentDescription = "Réglages vocaux",
                            tint = Color.White,
                        )
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = Color.White) {
                    val labels = listOf(
                        "Accueil", "Graphique", "Signaux", "Scalp", "Journal", "Diagno", "CFD", "Réglages",
                    )
                    val icons = listOf(
                        Icons.Default.Dashboard,
                        null,
                        Icons.Default.Notifications,
                        Icons.Default.Star,
                        Icons.Default.History,
                        Icons.Default.Build,
                        Icons.Default.Build,
                        Icons.Default.Settings,
                    )
                    labels.forEachIndexed { index, label ->
                        NavigationBarItem(
                            selected = page == index,
                            onClick = { page = index },
                            icon = {
                                val icon = icons[index]
                                if (icon == null) CandleIcon() else Icon(icon, contentDescription = label)
                            },
                            // Sept onglets : à 9 sp les libellés se coupaient en deux lignes
                            // sur un téléphone de 360 dp. Une seule ligne, 8 sp, jamais repliée.
                            label = {
                                Text(
                                    label,
                                    fontSize = 8.sp,
                                    maxLines = 1,
                                    softWrap = false,
                                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                )
                            },
                        )
                    }
                }
            },
        ) { padding ->
            if (voiceOpen.value) {
                androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().padding(padding)) {
                    androidx.compose.material3.OutlinedButton(
                        onClick = { voiceOpen.value = false },
                        modifier = Modifier.padding(androidx.compose.ui.unit.Dp(12f)),
                    ) { Text("Retour") }
                    com.goldsniper.pro.ui.settings.VoiceSettingsScreen(Modifier.weight(1f))
                }
            } else when (page) {
                0 -> DashboardScreen(
                    Modifier.padding(padding), market, signalState, capital, risk,
                    notificationsAllowed, serviceRunning, onStartService, onStopService, onTest,
                    batteryOptimized, onOpenBatterySettings,
                )
                1 -> ChartScreen(Modifier.padding(padding), market, signalState)
                2 -> SignalsScreen(Modifier.padding(padding), market, signalState, capital, risk)
                3 -> AnalysisScreen(Modifier.padding(padding), analysisViewModel)
                4 -> JournalScreen(Modifier.padding(padding))
                5 -> DiagnosticScreen(diagnosticViewModel, Modifier.padding(padding))
                6 -> CfdDataScreen(Modifier.padding(padding))
                else -> {
                    val alertSettings: AlertSettingsViewModel = androidx.lifecycle.viewmodel.compose.viewModel()
                    val alertPolicy by alertSettings.policy.collectAsState()
                    SettingsScreen(
                        Modifier.padding(padding),
                        capital,
                        { value ->
                            capital = value
                            value.toDoubleOrNull()?.let { riskPreferences.capitalUsd = it }
                        },
                        broker, { broker = it },
                        automation, { automation = it },
                        notificationsAllowed, market, onTest,
                        alertPolicy = alertPolicy,
                        onAlertPolicy = alertSettings,
                        riskProfile = RiskProfile.of(riskProfileName),
                        onRiskProfile = { profile ->
                            riskProfileName = profile.name
                            riskPreferences.profile = profile
                        },
                    )
                }
            }
        }
    }
}
