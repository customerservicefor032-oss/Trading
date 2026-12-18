package com.goldsniper.pro.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.goldsniper.pro.voice.GoldVoiceBridge
import com.goldsniper.pro.voice.VoiceSettings
import com.goldsniper.pro.voice.VoiceSettingsHolder
import java.util.Locale

/**
 * Reglages de la lecture vocale GOLD. Ces interrupteurs ne touchent QUE la voix :
 * les notifications visuelles restent identiques, quel que soit le reglage.
 */
@Composable
fun VoiceSettingsScreen(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var settings by remember { mutableStateOf(VoiceSettingsHolder.settings()) }
    val frenchAvailable = remember {
        java.util.Locale.getAvailableLocales().any { it.language == "fr" }
    }

    fun apply(updated: VoiceSettings) {
        settings = updated
        VoiceSettingsHolder.update { updated }
    }

    Column(
        modifier = modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Lecture vocale", style = MaterialTheme.typography.titleLarge)
        Text(
            "Les annonces vocales completent les notifications. Les desactiver ne supprime aucune notification.",
            style = MaterialTheme.typography.bodySmall,
        )

        ToggleRow("Activer les annonces vocales", settings.enabled) { apply(settings.copy(enabled = it)) }
        ToggleRow("BUY / SELL potentiels", settings.potential) { apply(settings.copy(potential = it)) }
        ToggleRow("BUY / SELL confirmes", settings.confirmed) { apply(settings.copy(confirmed = it)) }
        ToggleRow("Alertes de risque et de securite", settings.risk) { apply(settings.copy(risk = it)) }
        ToggleRow("Alertes techniques et d'analyse", settings.technical) { apply(settings.copy(technical = it)) }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Vitesse : " + String.format(Locale.ROOT, "%.1f", settings.rate) + "x")
                Slider(
                    value = settings.rate,
                    onValueChange = { apply(settings.withRate(it)) },
                    valueRange = 0.5f..1.5f,
                    steps = 3,
                )
            }
        }

        Button(onClick = { GoldVoiceBridge.testVoice(context) }) { Text("TEST VOCAL") }

        if (!frenchAvailable) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Voix francaise absente", style = MaterialTheme.typography.titleSmall)
                    Text(
                        "Installez une voix francaise : Parametres Android > Systeme > Langues et saisie > " +
                            "Synthese vocale > Moteur Google > Installer les donnees vocales > Francais.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }

        Text(
            "Anti-repetition : 90 secondes par signal. Aucune annonce CFD.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
