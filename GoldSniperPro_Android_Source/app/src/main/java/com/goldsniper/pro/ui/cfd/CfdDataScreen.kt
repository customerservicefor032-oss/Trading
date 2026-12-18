package com.goldsniper.pro.ui.cfd

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.goldsniper.pro.marketdata.Timeframe
import com.goldsniper.pro.marketdata.deriv.CfdCollectController
import com.goldsniper.pro.domain.cfd.signal.CfdDiagnostic
import com.goldsniper.pro.domain.cfd.signal.CfdHistory
import kotlinx.coroutines.launch
import com.goldsniper.pro.marketdata.deriv.CfdCollectState
import com.goldsniper.pro.marketdata.deriv.DerivPublicCollector

/**
 * Écran de collecte. Les données collectées portent la provenance DERIV_API_PUBLIC :
 * elles ne peuvent produire aucun signal et ne sont jamais assimilées à MT5_REAL.
 */
@Composable
fun CfdDataScreen(modifier: Modifier = Modifier) {
    val controller = com.goldsniper.pro.service.CfdCollectHolder.controller()
    val state by controller.snapshot.collectAsState()
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val exportMessage = androidx.compose.runtime.remember {
        androidx.compose.runtime.mutableStateOf<String?>(null)
    }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        com.goldsniper.pro.domain.cfd.signal.CfdHistory.attach(
            com.goldsniper.pro.data.cfd.PrefsCfdHistoryStore(context),
        )
    }
    val symbols = DerivPublicCollector.PRIORITY_SYMBOLS
    val timeframes = DerivPublicCollector.PRIORITY_TIMEFRAMES
    val selectedSymbols = rememberSelection(symbols)
    val selectedTimeframes = rememberSelection(timeframes)

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("DONNÉES CFD", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(
            "Source : API publique Deriv — DERIV_API_PUBLIC. Ces cotations ne sont pas des données " +
                "MT5 et ne peuvent activer aucun signal.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )

        Text("Instruments", style = MaterialTheme.typography.titleSmall)
        symbols.forEach { symbol ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                Checkbox(
                    checked = selectedSymbols.value.contains(symbol),
                    onCheckedChange = { checked ->
                        selectedSymbols.value = if (checked) selectedSymbols.value + symbol
                        else selectedSymbols.value - symbol
                    },
                    enabled = !state.running,
                )
                Text(symbol, modifier = Modifier.padding(top = 12.dp))
            }
        }

        Text("Timeframes", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            timeframes.forEach { timeframe ->
                Row {
                    Checkbox(
                        checked = selectedTimeframes.value.contains(timeframe),
                        onCheckedChange = { checked ->
                            selectedTimeframes.value = if (checked) selectedTimeframes.value + timeframe
                            else selectedTimeframes.value - timeframe
                        },
                        enabled = !state.running,
                    )
                    Text(timeframe.name, modifier = Modifier.padding(top = 12.dp))
                }
            }
        }

        // Cinq boutons dans une seule Row débordaient hors écran en 360 dp : le bouton
        // RÉPARER était présent mais invisible. Deux rangées, donc tous visibles.
        val selectedCount = selectedSymbols.value.size * selectedTimeframes.value.size
        Text(
            "$selectedCount série(s) sélectionnée(s) — ${selectedSymbols.value.size} instrument(s) × " +
                "${selectedTimeframes.value.size} timeframe(s)",
            style = MaterialTheme.typography.bodySmall,
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    controller.start(
                        selectedSymbols.value.toList().ifEmpty { symbols },
                        selectedTimeframes.value.toList().ifEmpty { timeframes },
                    )
                },
                enabled = !state.running,
            ) { Text("COLLECTER") }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { controller.pause() }, enabled = state.running && !state.paused) {
                Text("PAUSE")
            }
            OutlinedButton(onClick = { controller.resume() }, enabled = state.running && state.paused) {
                Text("REPRENDRE")
            }
            OutlinedButton(onClick = { controller.cancel() }, enabled = state.running) {
                Text("ANNULER")
            }
            OutlinedButton(onClick = { controller.repairLast() }, enabled = !state.running) {
                Text("RÉPARER")
            }
            OutlinedButton(onClick = { controller.diagnoseLast() }, enabled = !state.running) {
                Text("DIAGNOSTIC")
            }
            OutlinedButton(
                onClick = {
                    scope.launch {
                        val csv = com.goldsniper.pro.domain.cfd.signal.CfdHistory.toCsv()
                        val dir = context.getExternalFilesDir(null) ?: context.filesDir
                        val file = java.io.File(dir, "diagnostic_cfd.csv")
                        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { file.writeText(csv, Charsets.UTF_8) }
                        exportMessage.value = "Exporté : ${file.absolutePath} (${com.goldsniper.pro.domain.cfd.signal.CfdHistory.all().size} lignes)"
                    }
                },
                enabled = com.goldsniper.pro.domain.cfd.signal.CfdHistory.all().isNotEmpty(),
            ) { Text("EXPORT CSV") }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Progression", style = MaterialTheme.typography.titleSmall)
                Text(state.progressLabel)
                Text("En cours : ${state.current.ifBlank { "—" }}")
                Text("Instrument : ${state.symbol ?: "—"}  ${state.timeframe?.name ?: ""}")
                Text("Pages : ${state.pages}   Bougies : ${state.bars}")
                Text("Profondeur réellement obtenue : ${"%.1f".format(state.depthDays)} jours")
                Text("Arrêt : ${state.stopReason.ifBlank { "—" }}")
                Text("Qualité : ${state.verdict.ifBlank { "—" }}")
                Text("Trous : ${state.gapsText.ifBlank { "—" }}")
                if (state.error != null) {
                    Text("Erreur : ${state.error}", color = MaterialTheme.colorScheme.error)
                }
            }
        }

        exportMessage.value?.let { Text(it, style = MaterialTheme.typography.bodySmall) }

        if (state.diagnostic.isNotEmpty()) {
            CfdDiagnosticCard(CfdDiagnostic(state.diagnostic))
        }

        if (state.lines.isNotEmpty()) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("Séries collectées (${state.lines.size})", style = MaterialTheme.typography.titleSmall)
                    state.lines.forEach { Text(it, style = MaterialTheme.typography.bodySmall) }
                }
            }
        }
    }
}

@Composable
private fun <T> rememberSelection(all: List<T>) =
    androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(all.toSet()) }

/** Snapshot exposé pour les tests d'UI futurs : aucune logique ici. */
internal fun CfdCollectState.Snapshot.describe(): String =
    "$progressLabel · $pages pages · $bars bougies · ${"%.1f".format(depthDays)} j · $verdict"
