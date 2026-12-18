package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.goldsniper.pro.domain.journal.JournalStats
import com.goldsniper.pro.domain.journal.ManualTradeRecord
import com.goldsniper.pro.domain.journal.SignalRecord
import com.goldsniper.pro.domain.journal.SignalStatus
import java.util.Locale

private enum class JournalFilter(val label: String) {
    ALL("Tous"),
    OPEN("En cours"),
    WON("TP atteint"),
    LOST("Stop"),
    EXPIRED("Expirés"),
    INVALIDATED("Invalidés"),
}

@Composable
fun JournalScreen(modifier: Modifier) {
    val viewModel: JournalViewModel = viewModel()
    val signals by viewModel.signals.collectAsStateWithLifecycle()
    val trades by viewModel.manualTrades.collectAsStateWithLifecycle()
    val stats by viewModel.stats.collectAsStateWithLifecycle()
    val message by viewModel.message.collectAsStateWithLifecycle()

    var filter by rememberSaveable { mutableStateOf(JournalFilter.ALL) }
    var executing by remember { mutableStateOf<SignalRecord?>(null) }
    var closing by remember { mutableStateOf<ManualTradeRecord?>(null) }

    val filtered = remember(signals, filter) {
        signals.filter { record ->
            when (filter) {
                JournalFilter.ALL -> true
                JournalFilter.OPEN -> record.status.isOpen
                JournalFilter.WON -> record.status == SignalStatus.TP3
                JournalFilter.LOST -> record.status == SignalStatus.SL
                JournalFilter.EXPIRED -> record.status == SignalStatus.EXPIRED
                JournalFilter.INVALIDATED -> record.status == SignalStatus.INVALIDATED
            }
        }
    }

    LazyColumn(
        modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item { SectionTitle("JOURNAL DES SIGNAUX") }

        if (message != null) {
            item {
                Card {
                    Column(
                        Modifier.fillMaxWidth().padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(message!!, color = Ink, fontSize = 12.sp)
                        TextButton(onClick = { viewModel.consumeMessage() }) { Text("Fermer") }
                    }
                }
            }
        }

        item { StatsCard(stats) }

        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(JournalFilter.entries.toList()) { entry ->
                    FilterChip(
                        selected = filter == entry,
                        onClick = { filter = entry },
                        label = { Text(entry.label, fontSize = 12.sp) },
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Card {
                    Column(
                        Modifier.fillMaxWidth().padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text("Aucun signal dans cette catégorie", fontWeight = FontWeight.Bold, color = Navy)
                        Text(
                            "Le journal ne contient que des signaux réellement produits par le moteur, " +
                                "sur des bougies reçues. Rien n'est pré-rempli.",
                            color = Muted,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
        } else {
            items(filtered, key = { it.id }) { record ->
                SignalJournalCard(record, onExecuted = { executing = record })
            }
        }

        item {
            Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SectionTitle("POSITIONS RÉELLES (SAISIE MANUELLE)")
                Text(
                    "Ces lignes sont les seules à représenter de l'argent réel. Elles ne sont jamais créées " +
                        "automatiquement : tu les saisis après avoir exécuté l'ordre sur MT5.",
                    color = Muted,
                    fontSize = 11.sp,
                )
            }
        }

        if (trades.isEmpty()) {
            item {
                Card {
                    Text(
                        "Aucune position réelle enregistrée.",
                        color = Muted,
                        fontSize = 12.sp,
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                    )
                }
            }
        } else {
            items(trades, key = { "trade-${it.id}" }) { trade ->
                ManualTradeCard(trade, onClose = { closing = trade })
            }
        }

        item {
            Text(
                "Les signaux sont théoriques : leur R vient du suivi sur les bougies reçues " +
                    "(TP3 = +2,2R, stop = −1R), jamais d'une performance de compte. Aucun résultat " +
                    "n'est affiché sans donnée de prix réelle.",
                color = Muted,
                fontSize = 11.sp,
                modifier = Modifier.padding(bottom = 20.dp),
            )
        }
    }

    executing?.let { record ->
        ExecutionDialog(
            record = record,
            onDismiss = { executing = null },
            onConfirm = { entry, volume ->
                viewModel.markExecuted(record, entry, volume)
                executing = null
            },
        )
    }

    closing?.let { trade ->
        CloseTradeDialog(
            trade = trade,
            onDismiss = { closing = null },
            onConfirm = { exit ->
                viewModel.closeTrade(trade, exit)
                closing = null
            },
        )
    }
}

@Composable
private fun StatsCard(stats: JournalStats) {
    Card {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row {
                Text("STATISTIQUES", color = Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Text(
                    "Cumul : ${signedR(stats.totalR)}",
                    color = if (stats.totalR >= 0) Green else Red,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                StatBlock("Signaux", stats.total.toString())
                StatBlock("BUY", stats.buyCount.toString())
                StatBlock("SELL", stats.sellCount.toString())
                StatBlock("En cours", stats.openCount.toString())
            }
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                StatBlock("TP1", stats.tp1Count.toString(), Green)
                StatBlock("TP2", stats.tp2Count.toString(), Green)
                StatBlock("TP3", stats.tp3Count.toString(), Green)
                StatBlock("Stop", stats.slCount.toString(), Red)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                StatBlock("Expirés", stats.expiredCount.toString(), Muted)
                StatBlock("Invalidés", stats.invalidatedCount.toString(), Muted)
                StatBlock("Avec R", stats.settledCount.toString())
            }
            Text(
                "« Avec R » = signaux arrivés à TP3 ou au stop sur des bougies réelles. " +
                    "Les expirations et invalidations ne produisent ni gain ni perte.",
                color = Muted,
                fontSize = 11.sp,
            )
        }
    }
}

@Composable
private fun StatBlock(label: String, value: String, color: Color = Navy) {
    Column {
        Text(value, color = color, fontSize = 17.sp, fontWeight = FontWeight.Bold)
        Text(label, color = Muted, fontSize = 10.sp)
    }
}

@Composable
private fun SignalJournalCard(record: SignalRecord, onExecuted: () -> Unit) {
    val tone = when {
        record.status == SignalStatus.TP3 -> Green
        record.status == SignalStatus.SL -> Red
        record.status.isOpen -> Blue
        else -> Muted
    }
    Card {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row {
                StatusPill(if (record.isBuy) "BUY" else "SELL", tone.copy(alpha = 0.12f), tone)
                Spacer(Modifier.width(8.dp))
                StatusPill(record.status.label, tone.copy(alpha = 0.12f), tone)
                Spacer(Modifier.weight(1f))
                Text(formatDateTime(record.createdAtEpochSeconds), color = Muted, fontSize = 11.sp)
            }
            Text(
                "${record.symbol}  •  entrée ${formatPrice(record.entry)}  •  stop ${formatPrice(record.stopLoss)}",
                color = Ink,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                "TP1 ${formatPrice(record.tp1)}   TP2 ${formatPrice(record.tp2)}   TP3 ${formatPrice(record.tp3)}",
                color = Ink,
                fontSize = 12.sp,
            )
            Text(
                "Score ${record.score}/100  •  ATR ${formatPrice(record.atr)}  •  " +
                    "ADX ${formatPrice(record.adx)}  •  RSI ${formatPrice(record.rsi)}  •  " +
                    "spread ${formatPrice(record.spread)}",
                color = Muted,
                fontSize = 11.sp,
            )
            Text(
                "Source : ${record.quoteSource}  •  " +
                    (record.resultR?.let { "résultat ${signedR(it)}" } ?: "résultat non calculé"),
                color = when {
                    record.resultR == null -> Muted
                    record.resultR!! >= 0.0 -> Green
                    else -> Red
                },
                fontSize = 11.sp,
            )
            if (record.status.isOpen) {
                TextButton(onClick = onExecuted) {
                    Text("J'ai exécuté ce signal sur MT5", fontSize = 12.sp)
                }
            }
        }
    }
}

@Composable
private fun ManualTradeCard(trade: ManualTradeRecord, onClose: () -> Unit) {
    val tone = if (trade.isBuy) Green else Red
    Card {
        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row {
                StatusPill(if (trade.isBuy) "BUY" else "SELL", tone.copy(alpha = 0.12f), tone)
                Spacer(Modifier.width(8.dp))
                StatusPill(
                    if (trade.isClosed) "CLÔTURÉE" else "OUVERTE",
                    if (trade.isClosed) Muted.copy(alpha = 0.12f) else Amber.copy(alpha = 0.2f),
                    if (trade.isClosed) Muted else Navy,
                )
                Spacer(Modifier.weight(1f))
                Text(formatDateTime(trade.openedAtEpochSeconds), color = Muted, fontSize = 11.sp)
            }
            Text(
                "${trade.symbol}  •  ${formatVolume(trade.volumeLots)} lot  •  " +
                    "entrée ${formatPrice(trade.entryPrice)}  •  stop ${formatPrice(trade.stopLoss)}",
                color = Ink,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            val exit = trade.exitPrice
            Text(
                if (exit == null) {
                    "Sortie non saisie : aucun résultat n'est calculé."
                } else {
                    "Sortie ${formatPrice(exit)}  •  résultat ${signedR(trade.resultR ?: 0.0)}"
                },
                color = when {
                    trade.resultR == null -> Muted
                    trade.resultR!! >= 0.0 -> Green
                    else -> Red
                },
                fontSize = 12.sp,
            )
            if (!trade.isClosed) {
                TextButton(onClick = onClose) { Text("Saisir le prix de sortie", fontSize = 12.sp) }
            }
        }
    }
}

@Composable
private fun ExecutionDialog(
    record: SignalRecord,
    onDismiss: () -> Unit,
    onConfirm: (entry: Double, volume: Double) -> Unit,
) {
    var entry by remember { mutableStateOf(formatPrice(record.entry)) }
    var volume by remember { mutableStateOf("0.01") }
    val entryValue = entry.replace(',', '.').toDoubleOrNull()
    val volumeValue = volume.replace(',', '.').toDoubleOrNull()
    val valid = entryValue != null && entryValue > 0.0 && volumeValue != null && volumeValue > 0.0

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Exécution manuelle sur MT5", fontSize = 16.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Saisis le prix réellement obtenu sur MT5 et ton volume. Aucun résultat n'est " +
                        "calculé avant la saisie du prix de sortie.",
                    fontSize = 12.sp,
                    color = Muted,
                )
                OutlinedTextField(
                    value = entry,
                    onValueChange = { entry = it },
                    label = { Text("Prix d'entrée réel") },
                    singleLine = true,
                )
                OutlinedTextField(
                    value = volume,
                    onValueChange = { volume = it },
                    label = { Text("Volume (lots)") },
                    singleLine = true,
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = valid,
                onClick = { if (entryValue != null && volumeValue != null) onConfirm(entryValue, volumeValue) },
            ) { Text("Enregistrer") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Annuler") } },
    )
}

@Composable
private fun CloseTradeDialog(
    trade: ManualTradeRecord,
    onDismiss: () -> Unit,
    onConfirm: (exit: Double) -> Unit,
) {
    var exit by remember { mutableStateOf("") }
    val value = exit.replace(',', '.').toDoubleOrNull()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Clôture de la position", fontSize = 16.sp) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Saisis le prix de sortie réel de ton ordre MT5. Le résultat en R est calculé " +
                        "à partir de ce prix et du stop enregistré.",
                    fontSize = 12.sp,
                    color = Muted,
                )
                OutlinedTextField(
                    value = exit,
                    onValueChange = { exit = it },
                    label = { Text("Prix de sortie réel") },
                    singleLine = true,
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = value != null && value > 0.0,
                onClick = { if (value != null) onConfirm(value) },
            ) { Text("Clôturer") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Annuler") } },
    )
}

private fun signedR(value: Double): String = String.format(Locale.FRANCE, "%+.2f R", value)

private fun formatVolume(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)
