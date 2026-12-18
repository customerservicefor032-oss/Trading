package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.health
import com.goldsniper.pro.domain.RiskMath
import com.goldsniper.pro.engine.PositionSizing

@Composable
fun DashboardScreen(
    modifier: Modifier,
    market: MarketState,
    signalState: SignalUiState,
    capital: String,
    risk: String,
    notificationsAllowed: Boolean,
    serviceRunning: Boolean,
    onStartService: () -> Unit,
    onStopService: () -> Unit,
    onTest: () -> Unit,
    batteryOptimized: Boolean = false,
    onOpenBatterySettings: () -> Unit = {},
) {
    val signal = signalState.signal
    val sizing = remember(signal, capital, risk) {
        signal?.let {
            PositionSizing.plan(
                capitalUsd = capital.toDoubleOrNull() ?: 0.0,
                riskPercent = risk.toDoubleOrNull() ?: 0.0,
                riskPerUnit = it.levels.riskPerUnit,
            )
        }
    }
    val now = rememberNowSeconds()
    val health = market.health(now)
    val quote = market.quote
    val connectionColor = when (market.connection) {
        is ConnectionState.Connected -> Green
        is ConnectionState.Failed -> Red
        ConnectionState.WaitingForNetwork, is ConnectionState.Retrying -> Amber
        is ConnectionState.WaitingForMarket -> Amber
        else -> Muted
    }

    LazyColumn(
        modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Card(colors = CardDefaults.cardColors(containerColor = Navy), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.fillMaxWidth().padding(18.dp)) {
                    Text("TABLEAU DE BORD", color = Color(0xFFB8D5F8), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(8.dp))
                    Text("XAUUSD  /  GOLD", color = Color.White, fontSize = 23.sp, fontWeight = FontWeight.Bold)
                    Text("M5 • Confirmation M15", color = Color(0xFFB8D5F8), fontSize = 13.sp)
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatusPill(connectionLabel(market.connection), connectionColor, Navy)
                        when {
                            market.hasLiveData -> StatusPill("COTATION REÇUE", Color(0xFFB8D5F8), Navy)
                            market.connection is ConnectionState.WaitingForMarket ->
                                StatusPill("MARCHÉ FERMÉ", Amber, Navy)
                            else -> StatusPill("DONNÉES NON CONNECTÉES", Amber, Navy)
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "Aucune exécution d'ordre : l'application affiche des niveaux, les entrées restent manuelles sur MT5.",
                        color = Color.White,
                        fontSize = 12.sp,
                    )
                }
            }
        }

        item {
            val (title, detail, tone) = healthBanner(market, now)
            ConnectionBanner(title = title, detail = detail, tone = tone)
        }

        item {
            Card {
                Column(
                    Modifier.fillMaxWidth().padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row {
                        Text("SURVEILLANCE EN ARRIÈRE-PLAN", color = Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.weight(1f))
                        StatusPill(
                            if (serviceRunning) "SERVICE ACTIF" else "SERVICE ARRÊTÉ",
                            (if (serviceRunning) Green else Muted).copy(alpha = 0.12f),
                            if (serviceRunning) Green else Muted,
                        )
                    }
                    InfoLine("Service", if (serviceRunning) "Actif" else "Arrêté", if (serviceRunning) Green else Muted)
                    InfoLine("Connexion Deriv", connectionLabel(market.connection), connectionColor)
                    InfoLine(
                        "Dernière donnée reçue",
                        market.lastQuoteEpochSeconds?.let { formatClock(it) } ?: "Aucune",
                        if (market.lastQuoteEpochSeconds != null) Green else Red,
                    )
                    if (!market.hasLiveData && market.connection is ConnectionState.WaitingForMarket) {
                        Text(
                            "MARCHÉ FERMÉ : la connexion et l'historique fonctionnent, mais Deriv ne diffuse " +
                                "aucun tick. Aucun signal n'est produit ; rien n'est à corriger sur le téléphone.",
                            color = Amber,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    } else if (!market.hasLiveData) {
                        Text(
                            "DONNÉES INDISPONIBLES : aucune cotation reçue. Aucun signal, aucune notification " +
                                "et aucun résultat ne sont produits tant que le flux est muet.",
                            color = Red,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    if (serviceRunning && !notificationsAllowed) {
                        Text(
                            "Notifications refusées : le service continue d'analyser et d'alimenter le journal, " +
                                "mais les alertes de trading ne s'affichent pas.",
                            color = Amber,
                            fontSize = 11.sp,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            onClick = onStartService,
                            enabled = !serviceRunning,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp),
                        ) { Text("DÉMARRER") }
                        OutlinedButton(
                            onClick = onStopService,
                            enabled = serviceRunning,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp),
                        ) { Text("ARRÊTER") }
                    }
                    InfoLine(
                        "Optimisation de batterie",
                        if (batteryOptimized) "Active — Android peut arrêter le service" else "Désactivée pour l'application",
                        if (batteryOptimized) Amber else Green,
                    )
                    if (batteryOptimized) {
                        OutlinedButton(
                            onClick = onOpenBatterySettings,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        ) { Text("AUTORISER L'ACTIVITÉ EN ARRIÈRE-PLAN") }
                    }
                    Text(
                        "Le service maintient la connexion Deriv et envoie les alertes. Il ne passe aucun ordre : " +
                            "les entrées et sorties restent manuelles sur MT5.",
                        color = Muted,
                        fontSize = 11.sp,
                    )
                    Text(
                        "Android ne garantit pas une disponibilité permanente : selon le constructeur, " +
                            "l'économie de batterie peut arrêter le service. Le diagnostic (onglet Diagno) " +
                            "indique s'il a été interrompu, et le redémarrage reste manuel.",
                        color = Muted,
                        fontSize = 11.sp,
                    )
                }
            }
        }

        item {
            Card {
                Column(Modifier.fillMaxWidth().padding(18.dp)) {
                    Text("DERNIÈRE COTATION", color = Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(6.dp))
                    if (quote != null) {
                        Text(
                            "${formatPrice(quote.price)} USD",
                            color = Navy,
                            fontSize = 28.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Bid ${quote.bid?.let { formatPrice(it) } ?: "—"}  •  " +
                                "Ask ${quote.ask?.let { formatPrice(it) } ?: "—"}  •  " +
                                "Spread ${formatSpread(quote.spread)}",
                            color = Ink,
                            fontSize = 12.sp,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text("Reçue à ${formatClock(quote.epochSeconds)}", color = Green, fontSize = 12.sp)
                    } else if (market.lastKnownPrice != null) {
                        Text(
                            "${formatPrice(market.lastKnownPrice!!)} USD",
                            color = Navy,
                            fontSize = 28.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "DERNIER PRIX CONNU — clôture de la dernière bougie M5, pas une cotation " +
                                "en direct. Aucun signal n'est produit sur cette base.",
                            color = Amber,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    } else {
                        Text("—", color = Muted, fontSize = 28.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Aucune cotation reçue. Aucun prix n'est affiché tant que le flux Deriv n'a rien envoyé.",
                            color = Muted,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
        }

        item {
            if (signal != null) {
                SignalCard(
                    signal = signal,
                    progress = signalState.progress,
                    sizing = sizing,
                    showBreakdown = false,
                    stale = health != DataHealth.LIVE,
                )
            } else {
                NoSignalCard(reasons = signalState.reasons.take(3))
            }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricCard("Capital", "$$capital", Modifier.weight(1f))
                MetricCard("Risque / trade", "$risk %", Modifier.weight(1f))
            }
        }

        item {
            SectionTitle("ÉTAT DE LA LIAISON")
            Card {
                Column(
                    Modifier.fillMaxWidth().padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    InfoLine("Flux de cotations Deriv", connectionLabel(market.connection), connectionColor)
                    InfoLine(
                        "Symbole découvert",
                        market.symbol?.let { "${it.displayName} (${it.symbol})" } ?: "Non résolu",
                        if (market.symbol != null) Green else Muted,
                    )
                    InfoLine(
                        "Bougies M5 / M15",
                        "${market.m5.size} / ${market.m15.size}",
                        if (market.m5.isNotEmpty()) Green else Muted,
                    )
                    InfoLine(
                        "Dernière cotation",
                        market.lastQuoteEpochSeconds?.let { formatClock(it) } ?: "—",
                        if (market.lastQuoteEpochSeconds != null) Green else Muted,
                    )
                    InfoLine("Alertes téléphone", if (notificationsAllowed) "Autorisées" else "Non autorisées",
                        if (notificationsAllowed) Green else Red)
                    InfoLine("Exécution MT5", "Désactivée (aucun ordre)", Muted)
                    InfoLine("app_id Deriv", if (market.appIdConfigured) "Configuré" else "Non configuré", 
                        if (market.appIdConfigured) Green else Amber)
                }
            }
        }

        item {
            Button(onClick = onTest, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                Icon(Icons.Default.NotificationsActive, null)
                Spacer(Modifier.width(8.dp))
                Text("Envoyer une notification de test")
            }
        }

        item {
            Text(
                "Risque monétaire théorique actuel : $${RiskMath.riskAmountUsd(capital, risk)}. " +
                    "Le lot réel dépend du contrat Deriv, du stop, du spread et du volume minimum.",
                color = Muted,
                fontSize = 11.sp,
            )
        }

        item {
            Text(
                "Source : API publique Deriv (plateforme Options). Les prix et spreads du compte MT5 " +
                    "peuvent différer légèrement : recale toujours les niveaux sur MT5 avant une entrée manuelle.",
                color = Muted,
                fontSize = 11.sp,
            )
        }
    }
}

private fun MarketState.connectionDetail(): String = when (val state = connection) {
    ConnectionState.Idle -> "Surveillance arrêtée (application en arrière-plan)."
    ConnectionState.WaitingForNetwork -> "Aucune connexion Internet détectée. Reprise automatique au retour du réseau."
    ConnectionState.Connecting -> "Connexion à Deriv et chargement des bougies M5/M15 en cours."
    is ConnectionState.Connected ->
        "Flux actif depuis ${formatClock(state.sinceEpochSeconds)}. Dernière cotation : " +
            (lastQuoteEpochSeconds?.let { formatClock(it) } ?: "—")
    is ConnectionState.Retrying ->
        "Coupure : ${state.reason}. Nouvelle tentative dans ${state.nextRetryInSeconds} s (essai ${state.attempt})."
    is ConnectionState.WaitingForMarket ->
        "Session ouverte et bougies chargées, mais Deriv refuse les ticks : ${state.reason} " +
            "Ce n'est pas une panne : l'abonnement est retenté automatiquement."
    is ConnectionState.Failed -> state.message
}
