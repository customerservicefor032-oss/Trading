package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.health
import com.goldsniper.pro.engine.PositionSizing

@Composable
fun SignalsScreen(
    modifier: Modifier,
    market: MarketState,
    signalState: SignalUiState,
    capital: String,
    risk: String,
) {
    val now = rememberNowSeconds()
    val health = market.health(now)
    val (bannerTitle, bannerDetail, bannerTone) = healthBanner(market, now)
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

    Column(
        modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SectionTitle("ALERTES DE TRADING")

        ConnectionBanner(title = bannerTitle, detail = bannerDetail, tone = bannerTone)

        if (signal != null) {
            SignalCard(
                signal = signal,
                progress = signalState.progress,
                sizing = sizing,
                stale = health != DataHealth.LIVE,
            )
        } else {
            NoSignalCard(reasons = signalState.reasons)
        }

        Card {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("COMMENT LIRE", color = Navy, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Text(
                    "Entrée indicative : prix au moment du signal, à recaler sur MT5. " +
                        "Stop : 1,2 × ATR minimum. TP1/TP2/TP3 : 1R, 1,6R et 2,2R.",
                    color = Ink,
                    fontSize = 12.sp,
                )
                Text(
                    "Un signal reste valable 2 bougies M5. Il expire si l'entrée n'est pas atteinte, " +
                        "et il est invalidé si le stop est franchi avant l'entrée ou si la configuration disparaît.",
                    color = Ink,
                    fontSize = 12.sp,
                )
                Text(
                    "Le score mesure la qualité du setup, jamais une probabilité de gain. " +
                        "Aucun ordre n'est exécuté : les entrées et sorties restent manuelles sur MT5.",
                    color = Muted,
                    fontSize = 11.sp,
                )
                Text(
                    "Les prix Deriv peuvent différer de ceux de MT5 : recale toujours l'entrée sur ta plateforme.",
                    color = Muted,
                    fontSize = 11.sp,
                )
            }
        }
    }
}
