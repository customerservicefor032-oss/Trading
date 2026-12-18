package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.notify.AlertPolicy
import com.goldsniper.pro.domain.RiskMath
import com.goldsniper.pro.data.deriv.DerivProtocol
import com.goldsniper.pro.engine.EngineSettings
import com.goldsniper.pro.domain.risk.RiskProfile
import com.goldsniper.pro.domain.risk.riskBudgetUsd
import com.goldsniper.pro.engine.ScoreProfile

@Composable
fun SettingsScreen(
    modifier: Modifier,
    capital: String,
    onCapital: (String) -> Unit,
    broker: String,
    onBroker: (String) -> Unit,
    automation: Boolean,
    onAutomation: (Boolean) -> Unit,
    notificationsAllowed: Boolean,
    market: MarketState,
    onTest: () -> Unit,
    alertPolicy: AlertPolicy,
    onAlertPolicy: AlertSettingsViewModel,
    riskProfile: RiskProfile,
    onRiskProfile: (RiskProfile) -> Unit,
) {
    Column(
        modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SectionTitle("PARAMÈTRES")

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Gestion du risque", fontWeight = FontWeight.Bold, color = Ink)
                OutlinedTextField(
                    value = capital,
                    onValueChange = onCapital,
                    label = { Text("Capital en USD") },
                    singleLine = true,
                )
                Text("Profil de risque", fontWeight = FontWeight.SemiBold, color = Ink)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RiskProfile.entries.forEach { profile ->
                        val selected = profile == riskProfile
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (selected) Blue else Color.White)
                                .border(
                                    1.dp,
                                    if (selected) Blue else Color(0xFFCBD5E1),
                                    RoundedCornerShape(10.dp),
                                )
                                .selectable(selected = selected, role = Role.RadioButton) {
                                    onRiskProfile(profile)
                                }
                                .padding(horizontal = 6.dp, vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(
                                profile.label,
                                color = if (selected) Color.White else Ink,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                "${profile.percent} %",
                                color = if (selected) Color.White else Muted,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                        }
                    }
                }
                Text(
                    "Budget par trade : " +
                        String.format(
                            java.util.Locale.FRANCE, "%.2f USD",
                            riskBudgetUsd(capital.toDoubleOrNull() ?: 0.0, riskProfile),
                        ) +
                        " (${riskProfile.description})",
                    color = Blue,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                )
                Text(
                    "Plafonds globaux, tous profils : 2 positions ouvertes, 2 % de risque cumulé, " +
                        "3 % de perte journalière. Le volume minimum n'est jamais forcé.",
                    fontSize = 10.sp,
                    color = Muted,
                )
            }
        }

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Moteur d'analyse", fontWeight = FontWeight.Bold, color = Ink)
                val s = EngineSettings()
                InfoLine("EMA", "${s.emaFast} / ${s.emaMid} / ${s.emaSlow} / ${s.emaTrend} (M5)", Ink)
                InfoLine("Confirmation M15", "EMA ${s.m15EmaFast} / ${s.m15EmaSlow}", Ink)
                InfoLine("RSI / MACD / ADX / ATR", "${s.rsiPeriod} / ${s.macdFast}-${s.macdSlow}-${s.macdSignal} / ${s.adxPeriod} / ${s.atrPeriod}", Ink)
                InfoLine("ADX minimum", "${s.adxMin.toInt()}", Ink)
                InfoLine(
                    "Zones RSI",
                    "achat ${s.rsiBuyMin.toInt()}–${s.rsiBuyMax.toInt()} • vente ${s.rsiSellMin.toInt()}–${s.rsiSellMax.toInt()} " +
                        "(bande neutre ${s.rsiSellMax.toInt()}–${s.rsiBuyMin.toInt()})",
                    Ink,
                )
                InfoLine("Spread maximum", "${formatPrice(s.maxSpreadUsd)} USD ou 30 % de l'ATR", Ink)
                InfoLine("Stop / objectifs", "${s.slAtrMultiplier} × ATR • TP 1R / ${s.tp2Ratio}R / ${s.tp3Ratio}R", Ink)
                InfoLine("Validité", "${s.expiryCandles} bougies M5", Ink)
                InfoLine("Score minimum", "${s.minScore}/100 — seuil actif", if (s.minScore > 0) Blue else Amber)
                InfoLine(
                    "Familles du score",
                    if (s.scoreProfile == ScoreProfile.V2_FAMILIES) {
                        "tendance 40 • M15 30 • momentum 20 • RSI 10"
                    } else {
                        "profil v1.7 (7 critères, double comptage)"
                    },
                    Ink,
                )
                InfoLine(
                    "Historique demandé",
                    "${DerivProtocol.CANDLE_COUNT} bougies M5 • ${DerivProtocol.CANDLE_COUNT_M15} bougies M15",
                    Ink,
                )
                Text(
                    "Le seuil de score a été choisi par mesure sur 83 jours de M5 XAUUSD " +
                        "(112 → 91 signaux, taux de TP1 48,2 % → 49,5 %) : c'est une observation, pas une garantie. " +
                        "Paramètres en lecture seule pour l'instant ; toute modification devra être validée " +
                        "par les tests du moteur et un contrôle hors échantillon.",
                    color = Muted,
                    fontSize = 11.sp,
                )
            }
        }

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Source de cotations", fontWeight = FontWeight.Bold, color = Ink)
                InfoLine(
                    "État",
                    connectionLabel(market.connection),
                    if (market.hasLiveData) Green else Muted,
                )
                InfoLine(
                    "Symbole",
                    market.symbol?.symbol ?: "Non résolu",
                    if (market.symbol != null) Green else Muted,
                )
                InfoLine(
                    "Dernière cotation",
                    market.lastQuoteEpochSeconds?.let { formatClock(it) } ?: "—",
                    if (market.lastQuoteEpochSeconds != null) Green else Muted,
                )
                InfoLine(
                    "app_id Deriv",
                    if (market.appIdConfigured) "Configuré" else "Non configuré",
                    if (market.appIdConfigured) Green else Amber,
                )
                Text(
                    "Endpoint : ${market.endpoint}",
                    color = Muted,
                    fontSize = 11.sp,
                )
                Text(
                    "Cotations issues de l'API publique Deriv (plateforme Options). Ce n'est pas le flux MT5 : " +
                        "les prix et spreads de ton compte Deriv MT5 peuvent différer. Recale les niveaux sur MT5 " +
                        "avant toute entrée manuelle.",
                    color = Muted,
                    fontSize = 12.sp,
                )
                Text(
                    "L'app_id est fourni à la compilation via la propriété Gradle derivAppId, après " +
                        "enregistrement sur developers.deriv.com. Aucun identifiant n'est fourni par défaut.",
                    color = Muted,
                    fontSize = 12.sp,
                )
            }
        }

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Connexion broker", fontWeight = FontWeight.Bold, color = Ink)
                OutlinedTextField(
                    value = broker,
                    onValueChange = onBroker,
                    label = { Text("Broker") },
                    singleLine = true,
                )
                Text(
                    "Aucun identifiant de trading n'est demandé ni stocké. Ne saisis jamais ton mot de passe MT5 " +
                        "dans cette application : elle ne se connecte pas à ton compte.",
                    color = Muted,
                    fontSize = 12.sp,
                )
            }
        }

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Alertes BUY / SELL", fontWeight = FontWeight.Bold, color = Ink)
                Text(
                    "Chaque catégorie s'active séparément. Un potentiel n'est jamais présenté " +
                        "comme une entrée, et une confirmation bloquée par le risque de 0,25 USD " +
                        "n'est jamais annoncée comme exécutable.",
                    color = Muted,
                    fontSize = 11.sp,
                )
                AlertSwitch(
                    "Notifications BUY potentielles",
                    alertPolicy.buyPotential,
                    onAlertPolicy::setBuyPotential,
                )
                AlertSwitch(
                    "Notifications SELL potentielles",
                    alertPolicy.sellPotential,
                    onAlertPolicy::setSellPotential,
                )
                AlertSwitch(
                    "Notifications BUY confirmées",
                    alertPolicy.buyConfirmed,
                    onAlertPolicy::setBuyConfirmed,
                )
                AlertSwitch(
                    "Notifications SELL confirmées",
                    alertPolicy.sellConfirmed,
                    onAlertPolicy::setSellConfirmed,
                )
                AlertSwitch(
                    "Notifications de risque refusé",
                    alertPolicy.riskRefused,
                    onAlertPolicy::setRiskRefused,
                )
                AlertSwitch(
                    "Alertes d'analyse (interrupteur général)",
                    alertPolicy.analysisEnabled,
                    onAlertPolicy::setAnalysisEnabled,
                )
                Text(
                    if (notificationsAllowed) {
                        "Permission Android accordée : les alertes cochées peuvent s'afficher."
                    } else {
                        "Permission Android refusée : aucune alerte ne peut s'afficher. " +
                            "Autorise les notifications pour Gold Sniper Pro dans les réglages Android."
                    },
                    color = if (notificationsAllowed) Green else Red,
                    fontSize = 11.sp,
                )
            }
        }

        Card {
            Column(Modifier.fillMaxWidth().padding(16.dp)) {
                Text("Automatisation", fontWeight = FontWeight.Bold, color = Ink)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Autoriser les ordres automatiques", Modifier.weight(1f), color = Ink, fontSize = 13.sp)
                    Switch(checked = automation, onCheckedChange = onAutomation)
                }
                Text(
                    "Indisponible : l'application n'exécute aucun ordre, quoi qu'il arrive. " +
                        "Les entrées et sorties restent manuelles sur MT5.",
                    color = Red,
                    fontSize = 12.sp,
                )
            }
        }

        OutlinedButton(onClick = onTest, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Default.NotificationsActive, null)
            Spacer(Modifier.width(8.dp))
            Text("Tester les notifications")
        }
        Text(
            if (notificationsAllowed) "Notifications autorisées sur ce téléphone."
            else "Notifications non autorisées : la demande sera affichée au prochain test.",
            color = if (notificationsAllowed) Green else Red,
            fontSize = 12.sp,
        )
        Text(
            "Version prototype 1.2 • Interface locale • Aucun accès à ton compte Deriv",
            color = Muted,
            fontSize = 11.sp,
        )
    }
}

@Composable
private fun AlertSwitch(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), color = Ink, fontSize = 13.sp)
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
