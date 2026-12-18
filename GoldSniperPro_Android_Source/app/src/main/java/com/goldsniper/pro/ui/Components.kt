package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.assess
import com.goldsniper.pro.domain.formatAge
import kotlinx.coroutines.delay

/** Secondes courantes, rafraîchies chaque seconde : sert à afficher l'âge des données. */
@Composable
fun rememberNowSeconds(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis() / 1000) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis() / 1000
            delay(1_000)
        }
    }
    return now
}

/**
 * Libellé et tonalité du bandeau de qualité des données.
 *
 * Le verdict vient de [assess] : l'accueil, l'écran Signaux et le diagnostic affichent
 * donc exactement la même décision, et le texte cite le motif mesuré.
 */
fun healthBanner(market: MarketState, now: Long): Triple<String, String, Color> {
    val report = market.assess(now)
    return when (report.health) {
        DataHealth.LIVE -> Triple(
            "DONNÉES FRAÎCHES",
            "Cotation reçue il y a ${formatAge(report.quoteAgeSeconds ?: 0)} • " +
                "${market.m5.size} bougies M5 clôturées • ${market.m15.size} bougies M15 " +
                "(dernière clôture il y a ${formatAge(report.m15AgeSeconds ?: 0)}).",
            Green,
        )
        DataHealth.STALE -> Triple(
            "DONNÉES PÉRIMÉES — SIGNAL NON EXPLOITABLE",
            report.reasons.joinToString(" ") +
                " N'utilise aucun niveau affiché tant que le flux n'est pas revenu.",
            Amber,
        )
        DataHealth.UNAVAILABLE -> Triple(
            "AUCUNE DONNÉE",
            report.reasons.joinToString(" ").ifBlank {
                "Sans cotation ni bougies réelles, aucun signal n'est calculé."
            },
            Red,
        )
    }
}

@Composable
fun SectionTitle(text: String) {
    Text(text, color = Ink, fontSize = 17.sp, fontWeight = FontWeight.Bold)
}

@Composable
fun MetricCard(title: String, value: String, modifier: Modifier = Modifier) {
    Card(modifier = modifier) {
        Column(Modifier.padding(15.dp)) {
            Text(title, color = Muted, fontSize = 12.sp)
            Spacer(Modifier.height(5.dp))
            Text(value, color = Navy, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
fun InfoLine(label: String, value: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = Ink, fontSize = 13.sp, modifier = Modifier.weight(1f))
        Text(value, color = color, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun StatusPill(text: String, background: Color, foreground: Color) {
    Surface(color = background, shape = RoundedCornerShape(50)) {
        Text(
            text,
            color = foreground,
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

/** Bandeau d'état de la source de données, affiché sur tous les écrans. */
@Composable
fun ConnectionBanner(title: String, detail: String, tone: Color) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = tone.copy(alpha = 0.10f)),
        shape = RoundedCornerShape(14.dp),
    ) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(title, color = tone, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Text(detail, color = Ink, fontSize = 12.sp)
        }
    }
}
