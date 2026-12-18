package com.goldsniper.pro.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Switch
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Onglet SCALP : analyse directionnelle et signal d'entrée, affichés **séparément**.
 * Le mode sélectionné ne partage rien avec l'autre : deux analyses, deux vies.
 */
@Composable
fun AnalysisScreen(modifier: Modifier, viewModel: AnalysisViewModel) {
    val analysis by viewModel.analysis.collectAsState()
    val selected by viewModel.selected.collectAsState()
    val potentialAlerts by viewModel.potentialAlerts.collectAsState()
    val analysisAlerts by viewModel.analysisAlerts.collectAsState()
    val lastAlerts by viewModel.lastAlerts.collectAsState()
    val selection by viewModel.selection.collectAsState()

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        MarketBadge(selection)
        ModeSelector(selected = selected, onSelect = viewModel::select)

        val snapshot = analysis[selected]
        if (snapshot == null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Text(
                    "Analyse en attente : la surveillance doit être active et l'historique " +
                        "suffisant (60 bougies clôturées).",
                    fontSize = 12.sp,
                    modifier = Modifier.padding(14.dp),
                )
            }
            return@Column
        }

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "ANALYSE DIRECTIONNELLE ${snapshot.mode.entryLabel}",
                color = Ink, fontSize = 17.sp, fontWeight = FontWeight.Bold,
            )
            Text(
                "Entrée ${snapshot.mode.entryLabel} · Confirmation ${snapshot.mode.confirmLabel} · " +
                    "Contexte ${snapshot.mode.contextLabel}",
                fontSize = 11.sp, color = Muted,
            )
        }

        DirectionCard(snapshot)
        ScoreCard(snapshot)
        LevelsCard(snapshot)
        FactorsCard(snapshot)
        AlertsCard(
            analysisAlerts = analysisAlerts,
            potentialAlerts = potentialAlerts,
            onAnalysisAlerts = viewModel::setAnalysisAlerts,
            onPotentialAlerts = viewModel::setPotentialAlerts,
            lastDecision = lastAlerts[snapshot.mode],
        )
        Text(
            "Le score mesure la qualité de la configuration, pas une probabilité de gain. " +
                "Aucun ordre n'est envoyé : l'exécution reste manuelle sur MT5.",
            fontSize = 10.sp, color = Muted,
        )
    }
}

/**
 * Sélecteur de mode : deux moitiés de largeur égale. Chaque moitié garde son libellé
 * complet et rappelle ses trois timeframes, donc le mode actif reste lisible sur un
 * petit écran comme avec une police agrandie.
 */
@Composable
private fun ModeSelector(selected: AnalysisMode, onSelect: (AnalysisMode) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AnalysisMode.entries.forEach { mode ->
            val isSelected = mode == selected
            val content = if (isSelected) Color.White else Ink
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (isSelected) Blue else Color.White)
                    .border(
                        1.5.dp,
                        if (isSelected) Blue else Color(0xFFCBD5E1),
                        RoundedCornerShape(12.dp),
                    )
                    .selectable(selected = isSelected, role = Role.Tab) { onSelect(mode) }
                    // Nom complet annoncé par TalkBack et utilisable par les tests.
                    .semantics { contentDescription = mode.label }
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                // « SCALPING » puis le timeframe en gros : même avec une police très
                // agrandie, M5 et M15 restent distinguables (seule la 3e ligne peut être
                // abrégée, et elle ne porte pas l'identité du mode).
                Text(
                    "SCALPING",
                    color = if (isSelected) Color.White.copy(alpha = 0.85f) else Muted,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Clip,
                )
                Text(
                    mode.entryLabel,
                    color = content,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Clip,
                )
                Text(
                    "Entrée ${mode.entryLabel} · Conf. ${mode.confirmLabel} · ${mode.contextLabel}",
                    color = if (isSelected) Color.White.copy(alpha = 0.85f) else Muted,
                    fontSize = 9.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun DirectionCard(snapshot: AnalysisSnapshot) {
    val color = when (snapshot.direction) {
        AnalysisDirection.BUY -> Green
        AnalysisDirection.SELL -> Red
        AnalysisDirection.NEUTRE -> Amber
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = LightBlue),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    snapshot.direction.label,
                    color = color, fontSize = 30.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f),
                )
                // Quatre états distincts : un confirmé n'est jamais présenté comme autorisé.
                val badge = when {
                    snapshot.state == AnalysisState.CONFIRME && snapshot.executionBlocked ->
                        "RISQUE REFUSÉ"
                    snapshot.state == AnalysisState.CONFIRME &&
                        snapshot.riskStatus == "AUTORISE" -> "AUTORISÉ"
                    snapshot.state == AnalysisState.CONFIRME -> "CONFIRMÉ"
                    snapshot.state == AnalysisState.POTENTIEL -> "POTENTIEL"
                    else -> "ATTENDRE"
                }
                Text(
                    badge,
                    color = when (badge) {
                        "RISQUE REFUSÉ" -> Red
                        "AUTORISÉ" -> Green
                        else -> color
                    },
                    fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                )
            }
            Text(
                when {
                    snapshot.state == AnalysisState.CONFIRME && snapshot.executionBlocked ->
                        "Signal techniquement confirmé, mais NON EXÉCUTABLE dans ce budget."
                    snapshot.state == AnalysisState.CONFIRME ->
                        "Toutes les conditions d'entrée sont réunies."
                    snapshot.state == AnalysisState.POTENTIEL ->
                        "Direction détectée, confirmation incomplète : ce n'est pas une entrée."
                    else -> "Aucune entrée autorisée dans l'état actuel des données."
                },
                fontSize = 12.sp, color = Ink,
            )
            Num("Prix actuel", num(snapshot.price) + " USD")
            Num("Spread reçu", snapshot.spread?.let { num(it) + " USD" } ?: "—")
            Num("ATR ${snapshot.mode.entryLabel}", snapshot.atr?.let { num(it) + " USD" } ?: "—")
            Num("ADX", snapshot.adx?.let { num(it) } ?: "—")
            Num("RSI", snapshot.rsi?.let { num(it) } ?: "—")
            snapshot.structure?.let { structure ->
                Num("Structure", structure.trend.label)
                Num("Cassure (BOS / CHOCH)",
                    listOfNotNull(
                        "BOS ↑".takeIf { structure.bosUp },
                        "BOS ↓".takeIf { structure.bosDown },
                        "CHOCH ↑".takeIf { structure.chochUp },
                        "CHOCH ↓".takeIf { structure.chochDown },
                    ).joinToString(" · ").ifEmpty { "aucune" })
                Num("Support / résistance",
                    "${num(structure.support)} / ${num(structure.resistance)}")
                Num("Pullback sur EMA 21", if (structure.pullback) "oui" else "non")
            }
            snapshot.confirmation?.let { reading ->
                Num(
                    "Confirmation ${reading.label}",
                    "${reading.direction.label} (${reading.candles} bougies)",
                    if (reading.aligned) Green else Amber,
                )
            }
            snapshot.context?.let { reading ->
                Num(
                    "Contexte ${reading.label}",
                    "${reading.direction.label} (${reading.candles} bougies)",
                    if (reading.aligned) Green else Amber,
                )
            }
            Num("Bougie analysée", stamp(snapshot.triggerCandleEpoch))
            snapshot.reasons.forEach { reason ->
                Text("• $reason", fontSize = 11.sp, color = Muted)
            }
        }
    }
}

@Composable
private fun ScoreCard(snapshot: AnalysisSnapshot) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "SCORE DE CONFIANCE ${snapshot.score}/100",
                fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Ink,
            )
            LinearProgressIndicator(
                progress = { snapshot.score / 100f },
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                "Indice de qualité de la configuration. Ce n'est pas une probabilité de gain.",
                fontSize = 10.sp, color = Muted,
            )
        }
    }
}

@Composable
private fun LevelsCard(snapshot: AnalysisSnapshot) {
    val levels = snapshot.levels
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                "SIGNAL D'ENTRÉE",
                fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Ink,
            )
            if (levels == null) {
                Text(
                    "Aucun niveau : aucune direction dominante.",
                    fontSize = 11.sp, color = Muted,
                )
                return@Column
            }
            Num("Zone d'entrée", "${num(levels.entryLow)} – ${num(levels.entryHigh)}")
            Num("Stop Loss", num(levels.stopLoss))
            Num("TP1 / TP2 / TP3",
                "${num(levels.tp1)} / ${num(levels.tp2)} / ${num(levels.tp3)}")
            Num(
                "Risque / rendement",
                String.format(Locale.FRANCE, "%.1f / %.1f / %.1f",
                    levels.rewardRisk1, levels.rewardRisk2, levels.rewardRisk3),
            )
            Num("Risque par unité", num(levels.riskPerUnit) + " USD")
            Num("Budget de risque", num(levels.riskBudgetUsd) + " USD")
            // Le risque au lot minimum est le chiffre qui décide : il est affiché avec son poids
            // réel dans le budget, jamais comme une probabilité.
            Num(
                "Risque lot mini",
                num(levels.minLotRiskUsd) + " USD" +
                    if (levels.riskBudgetUsd > 0.0) {
                        String.format(
                            Locale.FRANCE, " (%.0f %% du budget)",
                            levels.minLotRiskUsd / levels.riskBudgetUsd * 100.0,
                        )
                    } else "",
                if (levels.lots != null) Green else Red,
            )
            if (levels.lots != null) {
                Num("Volume calculé", String.format(Locale.FRANCE, "%.2f lot", levels.lots), Green)
            } else {
                Num(
                    "Volume refusé",
                    "lot mini ${num(levels.minLotRiskUsd)} USD > budget", Red,
                )
            }
            if (snapshot.priceAction.isNotEmpty()) {
                Text(
                    "Configurations : " + snapshot.priceAction.joinToString(" · ") {
                        "${it.name} (${it.direction.label})"
                    },
                    fontSize = 11.sp,
                    color = Ink,
                )
            }
            Text(
                "Niveaux d'analyse, à confirmer visuellement sur MT5. Entrée manuelle uniquement.",
                fontSize = 10.sp, color = Muted,
            )
        }
    }
}

@Composable
private fun FactorsCard(snapshot: AnalysisSnapshot) {
    if (snapshot.factors.isEmpty()) return
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "FACTEURS DU SCORE",
                fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Ink,
            )
            snapshot.factors.forEach { factor ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        factor.label,
                        fontSize = 11.sp,
                        color = if (factor.positive) Ink else Muted,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        String.format(Locale.FRANCE, "%.1f / %.0f",
                            factor.points, factor.maxPoints),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (factor.positive) Green else Red,
                    )
                }
            }
        }
    }
}

@Composable
private fun AlertsCard(
    analysisAlerts: Boolean,
    potentialAlerts: Boolean,
    onAnalysisAlerts: (Boolean) -> Unit,
    onPotentialAlerts: (Boolean) -> Unit,
    lastDecision: String?,
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "ALERTES", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Ink,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Alertes d'analyse (confirmé, invalidé)",
                    fontSize = 11.sp, modifier = Modifier.weight(1f),
                )
                Switch(checked = analysisAlerts, onCheckedChange = onAnalysisAlerts)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Alertes « potentiel » (plus fréquentes)",
                    fontSize = 11.sp, modifier = Modifier.weight(1f),
                )
                Switch(checked = potentialAlerts, onCheckedChange = onPotentialAlerts)
            }
            Text(
                "Dernière décision : ${lastDecision ?: "aucune analyse encore évaluée"}",
                fontSize = 11.sp,
                color = Muted,
            )
        }
    }
}

@Composable
private fun Num(label: String, value: String, color: Color = Ink) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 11.sp, color = Muted, modifier = Modifier.weight(1f))
        Text(value, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = color)
    }
}

private fun num(value: Double?): String =
    value?.let { String.format(Locale.FRANCE, "%.2f", it) } ?: "—"

private fun stamp(epochSeconds: Long?): String {
    if (epochSeconds == null) return "—"
    return Instant.ofEpochSecond(epochSeconds)
        .atZone(ZoneId.of("America/New_York"))
        .format(DateTimeFormatter.ofPattern("dd/MM HH:mm"))
}


/**
 * Trois états seulement, jamais un quatrième : GOLD, CFD vérifié, ou MARCHÉ INDISPONIBLE.
 * Aucun instrument n'est affiché s'il n'a pas été sélectionné par [MarketSelector].
 */
@Composable
private fun MarketBadge(selection: com.goldsniper.pro.domain.market.MarketSelection?) {
    val s = selection ?: return
    val label = when (s.kind) {
        com.goldsniper.pro.domain.market.MarketKind.GOLD -> "GOLD \u2014 XAUUSD"
        com.goldsniper.pro.domain.market.MarketKind.VOLATILITY ->
            "VOLATILITY CFD \u2014 ${s.label}"
        com.goldsniper.pro.domain.market.MarketKind.NONE -> "MARCH\u00c9 INDISPONIBLE"
    }
    Text(
        text = "$label  \u00b7  ${s.localTime}",
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
