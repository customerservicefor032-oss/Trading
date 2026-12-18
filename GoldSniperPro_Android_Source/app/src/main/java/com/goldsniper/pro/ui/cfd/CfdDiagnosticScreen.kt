package com.goldsniper.pro.ui.cfd

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.goldsniper.pro.domain.cfd.signal.CfdDiagnostic

/** Carte de diagnostic : texte seul, aucun bouton d'achat ou de vente. */
@Composable
fun CfdDiagnosticCard(diagnostic: CfdDiagnostic) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            diagnostic.lines.forEachIndexed { index, line ->
                Text(
                    line,
                    style = if (index == 0) MaterialTheme.typography.titleSmall
                    else MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
