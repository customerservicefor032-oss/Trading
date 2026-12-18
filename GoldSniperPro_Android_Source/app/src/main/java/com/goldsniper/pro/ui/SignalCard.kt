package com.goldsniper.pro.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Card
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.engine.PositionSizing
import com.goldsniper.pro.engine.RefusalCatalog
import com.goldsniper.pro.engine.RefusalCategory
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalPhase
import com.goldsniper.pro.engine.SignalProgress

/**
 * Fiche de signal : niveaux, qualité du setup et suivi.
 * Aucun ordre n'est envoyé, aucune exécution n'est proposée.
 */
@Composable
fun SignalCard(
    signal: Signal,
    progress: SignalProgress?,
    sizing: PositionSizing.Plan?,
    modifier: Modifier = Modifier,
    showBreakdown: Boolean = true,
    stale: Boolean = false,
) {
    val color = if (signal.isBuy) Green else Red
    val directionLabel = if (signal.isBuy) "BUY — achat" else "SELL — vente"

    Card(modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            if (stale) {
                StatusPill("NON EXPLOITABLE — DONNÉES PÉRIMÉES", Amber.copy(alpha = 0.30f), Ink)
                Text(
                    "Le flux n'est plus à jour : ces niveaux ne doivent pas être utilisés en l'état.",
                    color = Red,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                StatusPill(directionLabel, color.copy(alpha = 0.12f), color)
                Spacer(Modifier.weight(1f))
                Text(
                    "Qualité du setup ${signal.score.total}/100",
                    color = Navy,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Text(
                "Score technique observable au moment du signal : ce n'est pas une probabilité de gain.",
                color = Muted,
                fontSize = 11.sp,
            )
            Text(
                "Entrée indicative ${formatPrice(signal.levels.entry)}   •   " +
                    "Stop ${formatPrice(signal.levels.stopLoss)}",
                color = Ink,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                "TP1 ${formatPrice(signal.levels.tp1)}    TP2 ${formatPrice(signal.levels.tp2)}    " +
                    "TP3 ${formatPrice(signal.levels.tp3)}",
                color = Ink,
                fontSize = 13.sp,
            )
            Text(
                "Risque par once ${formatPrice(signal.levels.riskPerUnit)} USD  •  " +
                    "Spread ${formatPrice(signal.spread)}  •  ATR ${formatPrice(signal.atr)}",
                color = Muted,
                fontSize = 12.sp,
            )
            Text(
                "ADX ${formatPrice(signal.adx)}  •  RSI ${formatPrice(signal.rsi)}  •  " +
                    "valable jusqu'à ${formatClock(signal.expiresAtEpochSeconds)}",
                color = Muted,
                fontSize = 12.sp,
            )

            if (progress != null) {
                ProgressLine(progress)
            }

            if (sizing != null) {
                Text(
                    sizing.message,
                    color = if (sizing.isTradeable) Ink else Red,
                    fontSize = 12.sp,
                )
            }

            if (showBreakdown) {
                signal.score.components.forEach { component ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row {
                            Text(component.label, color = Ink, fontSize = 11.sp, modifier = Modifier.weight(1f))
                            Text("${component.points}/${component.maxPoints}", color = Muted, fontSize = 11.sp)
                        }
                        LinearProgressIndicator(
                            progress = { component.points.toFloat() / component.maxPoints },
                            modifier = Modifier.fillMaxWidth().height(5.dp),
                        )
                    }
                }
            }

            Text(
                "Prix Deriv Options : ils peuvent différer de Deriv MT5. Recale les niveaux sur ton terminal " +
                    "MT5 avant toute entrée manuelle. Aucun ordre n'est envoyé par l'application.",
                color = Muted,
                fontSize = 11.sp,
            )
        }
    }
}

@Composable
private fun ProgressLine(progress: SignalProgress) {
    val label = when (progress.phase) {
        SignalPhase.PENDING -> "EN ATTENTE D'ENTRÉE"
        SignalPhase.ACTIVE -> "ENTRÉE ATTEINTE"
        SignalPhase.EXPIRED -> "EXPIRÉ"
        SignalPhase.INVALIDATED -> "INVALIDÉ"
        SignalPhase.FINISHED_TP3 -> "TP3 ATTEINT"
        SignalPhase.FINISHED_SL -> "STOP TOUCHÉ"
    }
    val tone = when (progress.phase) {
        SignalPhase.PENDING -> Amber
        SignalPhase.ACTIVE, SignalPhase.FINISHED_TP3 -> Green
        SignalPhase.EXPIRED -> Muted
        SignalPhase.INVALIDATED, SignalPhase.FINISHED_SL -> Red
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StatusPill(label, tone.copy(alpha = 0.12f), tone)
            Spacer(Modifier.weight(1f))
            progress.reason?.let { Text(it, color = Muted, fontSize = 11.sp) }
        }
        if (progress.entryReached) {
            Text(
                "TP1 ${if (progress.tp1Hit) "✓" else "—"}   " +
                    "TP2 ${if (progress.tp2Hit) "✓" else "—"}   " +
                    "TP3 ${if (progress.tp3Hit) "✓" else "—"}",
                color = Ink,
                fontSize = 12.sp,
            )
        }
    }
}

/** Affiche pourquoi le moteur refuse d'émettre un signal. */
@Composable
fun NoSignalCard(reasons: List<String>, modifier: Modifier = Modifier) {
    Card(modifier.fillMaxWidth()) {
        Column(
            Modifier.fillMaxWidth().padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("Aucun signal", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Navy)
            Text(
                "Le moteur refuse d'émettre dans ces conditions. Les filtres restent inchangés : " +
                    "aucun n'est assoupli pour forcer un signal.",
                color = Muted,
                fontSize = 12.sp,
            )
            RefusalCatalog.group(reasons).forEach { (category, messages) ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(refusalColor(category)),
                        )
                        Text(
                            "  ${category.title}",
                            color = refusalColor(category),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    messages.forEach { message ->
                        Text("    • $message", color = Ink, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

/** Tonalité par famille de refus : rouge = blocage dur, ambre = condition de marché. */
private fun refusalColor(category: RefusalCategory): Color = when (category) {
    RefusalCategory.VOLATILITE_EXTREME,
    RefusalCategory.SPREAD,
    RefusalCategory.DONNEES_PERIMEES,
    -> Red
    RefusalCategory.VOLATILITE_FAIBLE,
    RefusalCategory.TENDANCE_INDECISE,
    RefusalCategory.REPLI,
    RefusalCategory.SANS_CROISEMENT,
    RefusalCategory.M15_ABSENT,
    RefusalCategory.MOMENTUM,
    RefusalCategory.SCORE,
    -> Amber
    RefusalCategory.DONNEES_INSUFFISANTES,
    RefusalCategory.AUTRES_FILTRES,
    -> Muted
}

