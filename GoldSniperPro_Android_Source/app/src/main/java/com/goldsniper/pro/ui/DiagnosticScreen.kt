package com.goldsniper.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Button
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.goldsniper.pro.BuildConfig
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.HandshakeState
import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.domain.HealthReport
import com.goldsniper.pro.domain.assess
import com.goldsniper.pro.domain.formatAge
import com.goldsniper.pro.domain.quoteAgeSeconds
import com.goldsniper.pro.engine.EngineSettings
import com.goldsniper.pro.service.ServiceVerdict
import com.goldsniper.pro.service.describe
import kotlinx.coroutines.delay
import java.util.Locale

/**
 * Diagnostic terrain : chaque ligne montre une donnée réellement reçue, ou dit
 * explicitement qu'elle manque. Aucune valeur de remplacement n'est affichée.
 */
@Composable
fun DiagnosticScreen(
    viewModel: DiagnosticViewModel,
    modifier: Modifier = Modifier,
) {
    val market by viewModel.marketState.collectAsStateWithLifecycle()
    val signal by viewModel.signalState.collectAsStateWithLifecycle()
    val serviceRunning by viewModel.serviceRunning.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val refusals by viewModel.refusalStats.collectAsStateWithLifecycle()
    val spread by viewModel.spreadState.collectAsStateWithLifecycle()
    var exportTick by remember { mutableIntStateOf(0) }
    var exportMessage by remember { mutableStateOf<String?>(null) }

    var now by remember { mutableLongStateOf(System.currentTimeMillis() / 1000) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis() / 1000
            delay(1_000)
        }
    }

    LaunchedEffect(Unit) { viewModel.refreshSpread() }
    LaunchedEffect(exportTick) {
        if (exportTick > 0) {
            exportMessage = "Export en cours..."
            exportMessage = viewModel.exportSpreadCsv()
        }
    }

    val report = market.assess(now)
    val health = report.health
    val notificationsAllowed = viewModel.notificationsAllowed()

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "DIAGNOSTIC TERRAIN",
            fontSize = 12.sp,
            letterSpacing = 2.sp,
            fontWeight = FontWeight.Bold,
            color = Muted,
        )

        ConnectionBanner(
            title = healthTitle(health),
            detail = healthDetail(report, market),
            tone = healthTone(health),
        )

        SectionTitle("CONNEXION DERIV")
        DiagnosticCard {
            InfoLine("Internet", if (online) "Disponible" else "Hors ligne", if (online) Green else Red)
            InfoLine("WebSocket", connectionLabel(market.connection), connectionColor(market.connection))
            InfoLine("Endpoint", viewModel.endpoint.removePrefix("wss://").removePrefix("ws://"), Ink)
            InfoLine(
                "Authentification",
                when {
                    viewModel.appIdConfigured -> "App ID fourni (facultatif)"
                    market.connection is ConnectionState.Connected ->
                        "Endpoint public — authentification non requise"
                    else -> "En attente du flux public"
                },
                when {
                    viewModel.appIdConfigured -> Green
                    market.connection is ConnectionState.Connected -> Green
                    else -> Amber
                },
            )
            InfoLine(
                "Identifiants de trading",
                "Aucun (ni mot de passe MT5, ni token de compte)",
                Green,
            )
        }

        SectionTitle("LIAISON WEBSOCKET (MESURES)")
        DiagnosticCard {
            val diag = market.diagnostics
            InfoLine("URL exacte", diag.url.ifBlank { viewModel.endpoint }, Ink)
            InfoLine(
                "Handshake HTTP",
                diag.handshakeLabel,
                when (diag.handshake) {
                    HandshakeState.OUVERT -> Green
                    HandshakeState.ECHEC -> Red
                    HandshakeState.AUCUN -> Amber
                },
            )
            InfoLine(
                "Ouvert à",
                diag.handshakeAtEpochSeconds?.let { formatClock(it) } ?: "—",
                if (diag.handshakeAtEpochSeconds != null) Ink else Muted,
            )
            InfoLine(
                "Dernier message",
                diag.lastMessageType?.let { "$it à ${diag.lastMessageAtEpochSeconds?.let { t -> formatClock(t) } ?: "—"}" }
                    ?: "Aucun message reçu",
                if (diag.lastMessageType != null) Ink else Amber,
            )
            InfoLine(
                "Dernière erreur",
                diag.lastError?.let {
                    "$it" + (diag.lastErrorAtEpochSeconds?.let { t -> " (${formatClock(t)})" } ?: "")
                } ?: "Aucune",
                if (diag.lastError == null) Green else Red,
            )
            InfoLine(
                "Code de fermeture",
                diag.lastCloseCode?.toString() ?: "Aucun (socket jamais fermé)",
                if (diag.lastCloseCode == null) Ink else Amber,
            )
            InfoLine(
                "Symbole détecté",
                diag.symbolDetected ?: "Non résolu",
                if (diag.symbolDetected != null) Green else Amber,
            )
            InfoLine(
                "Abonnement aux ticks",
                if (diag.ticksSubscribed) "Accepté" else "En attente (marché fermé ou souscription en cours)",
                if (diag.ticksSubscribed) Green else Amber,
            )
            InfoLine(
                "Ticks reçus",
                if (diag.tickCount == 0L) "Aucun" else "${diag.tickCount} · dernier à " +
                    (diag.lastTickAtEpochSeconds?.let { formatClock(it) } ?: "—"),
                if (diag.tickCount > 0) Green else Amber,
            )
            InfoLine(
                "Historique M5 / M15",
                "${diag.m5Count} / ${diag.m15Count} bougies",
                if (diag.m5Count > 0 && diag.m15Count > 0) Green else Amber,
            )
            InfoLine(
                "Agrégats H1 / H4",
                "${diag.h1Count} / ${diag.h4Count} bougies",
                if (diag.h1Count > 0 && diag.h4Count > 0) Green else Amber,
            )
            if (!diag.ticksSubscribed && diag.m5Count > 0) {
                Text(
                    "Socket ouvert, historique chargé, ticks absents : c'est le comportement normal " +
                        "quand le marché de l'or est fermé. Rien à corriger sur le téléphone.",
                    color = Amber,
                    fontSize = 11.sp,
                )
            }
        }

        SectionTitle("SYMBOLE ET COTATION")
        DiagnosticCard {
            val symbol = market.symbol
            if (symbol == null) {
                InfoLine("Symbole", "Aucun symbole détecté", Amber)
            } else {
                InfoLine("Symbole", "${symbol.symbol} · ${symbol.displayName}", Green)
                InfoLine(
                    "Marché",
                    listOfNotNull(symbol.market, symbol.submarket)
                        .joinToString(" / ")
                        .ifBlank { "Non précisé" },
                    Ink,
                )
                InfoLine(
                    "Négociation",
                    if (symbol.isOpen) "Ouverte" else "Fermée",
                    if (symbol.isOpen) Green else Red,
                )
            }

            val quote = market.quote
            if (quote == null) {
                InfoLine("Dernière cotation", "Aucune cotation reçue", Amber)
            } else {
                InfoLine("Dernière cotation", formatPrice(quote.price), Ink)
                InfoLine("Bid / Ask", bidAsk(quote.bid, quote.ask), Ink)
                val age = market.quoteAgeSeconds(now)
                InfoLine("Âge de la cotation", ageText(age), ageColor(age, health))
                InfoLine("Reçue à", formatClock(quote.epochSeconds), Ink)
                val offset = quote.clockOffsetSeconds
                InfoLine(
                    "Horloge serveur / téléphone",
                    clockOffsetText(offset),
                    if (offset == null || kotlin.math.abs(offset) <= CLOCK_SKEW_TOLERANCE_SECONDS) Green else Amber,
                )
            }
        }

        SectionTitle("BOUGIES")
        DiagnosticCard {
            InfoLine(
                "Bougies M5",
                candleCount(market.m5.size, report.m5AgeSeconds),
                countColor(market.m5.size),
            )
            InfoLine(
                "Bougies M15",
                candleCount(market.m15.size, report.m15AgeSeconds),
                countColor(market.m15.size),
            )
            InfoLine(
                "Dernière M5 clôturée",
                market.m5.lastOrNull()?.let { formatClock(it.epochSeconds) } ?: "Aucune",
                Ink,
            )
            InfoLine(
                "Dernière M15 clôturée",
                market.m15.lastOrNull()?.let { formatClock(it.epochSeconds) } ?: "Aucune",
                Ink,
            )
            Text(
                text = "Seules les bougies clôturées sont utilisées : la bougie en cours est ignorée. " +
                    "L'âge affiché se compte depuis la clôture, pas depuis l'ouverture.",
                fontSize = 11.sp,
                color = Muted,
                modifier = Modifier.padding(top = 4.dp),
            )
        }

        SectionTitle("ORIGINE DES DONNÉES")
        DiagnosticCard {
            InfoLine("Source", "Deriv WebSocket — ticks_history, style: candles", Ink)
            InfoLine("Granularités demandées", "300 s (M5) · 900 s (M15)", Ink)
            InfoLine(
                "Symbole négocié",
                market.symbol?.symbol ?: "Aucun symbole confirmé par Deriv",
                if (market.symbol != null) Green else Amber,
            )
            InfoLine(
                "Bougies clôturées reçues",
                "${market.m5.size} M5 · ${market.m15.size} M15",
                if (market.m5.isNotEmpty() && market.m15.isNotEmpty()) Green else Amber,
            )
            InfoLine(
                "Dernière bougie serveur",
                market.m5.lastOrNull()?.let { formatClock(it.epochSeconds) } ?: "Aucune",
                Ink,
            )
            InfoLine(
                "Dernière cotation serveur",
                market.quote?.let { formatClock(it.epochSeconds) } ?: "Aucune",
                if (market.quote != null) Green else Amber,
            )
            Text(
                text = "Ces valeurs proviennent uniquement des messages reçus : rien n'est simulé ni interpolé.",
                fontSize = 11.sp,
                color = Muted,
                modifier = Modifier.padding(top = 4.dp),
            )
        }

        SectionTitle("SERVICE DE SURVEILLANCE")
        DiagnosticCard {
            val diagnosis = viewModel.serviceDiagnosis()
            InfoLine(
                "État",
                diagnosis.describe(),
                when (diagnosis.verdict) {
                    ServiceVerdict.RUNNING -> Green
                    ServiceVerdict.KILLED_BY_SYSTEM -> Red
                    ServiceVerdict.STOPPED_BY_USER, ServiceVerdict.NEVER_STARTED -> Muted
                    ServiceVerdict.STOPPING -> Amber
                },
            )
            InfoLine("Démarrages enregistrés", "${diagnosis.snapshot.starts}", Ink)
            InfoLine(
                "Dernier battement",
                diagnosis.snapshot.lastHeartbeat?.let { formatClock(it) } ?: "Aucun",
                Ink,
            )
            InfoLine(
                "Optimisation de batterie",
                if (viewModel.batteryOptimized()) "Active (Android peut arrêter le service)" else "Désactivée pour l'application",
                if (viewModel.batteryOptimized()) Amber else Green,
            )
            if (diagnosis.verdict == ServiceVerdict.KILLED_BY_SYSTEM) {
                Text(
                    text = "Android a arrêté le service sans que tu le demandes. Redémarre-le depuis " +
                        "l'accueil et autorise l'application à tourner en arrière-plan.",
                    fontSize = 11.sp,
                    color = Red,
                )
            }
            Text(
                text = "Android ne garantit jamais une disponibilité permanente : constructeur, " +
                    "économie de batterie ou pression mémoire peuvent arrêter le service. Aucune reprise " +
                    "automatique au démarrage du téléphone n'est tentée.",
                fontSize = 11.sp,
                color = Muted,
            )
            TextButton(onClick = { viewModel.openBatterySettings() }) {
                Text("Ouvrir les réglages de batterie", fontSize = 12.sp)
            }
        }

        SectionTitle("MOTEUR DE SIGNAUX")
        DiagnosticCard {
            val current = signal.signal
            if (current == null) {
                InfoLine("État", "Aucun signal", Ink)
            } else {
                val phase = signal.progress?.phase
                InfoLine(
                    "État",
                    (phase?.name ?: "EN ATTENTE") + " · " + current.direction.name,
                    if (health == DataHealth.LIVE) Green else Amber,
                )
                InfoLine("Bougie déclencheuse", formatClock(current.triggerCandleEpochSeconds), Ink)
                InfoLine("Score", "${current.score.total}/100", Ink)
                InfoLine("Entrée", formatPrice(current.levels.entry), Ink)
                InfoLine("Stop", formatPrice(current.levels.stopLoss), Red)
                InfoLine(
                    "Objectifs",
                    "${formatPrice(current.levels.tp1)} / ${formatPrice(current.levels.tp2)} / " +
                        formatPrice(current.levels.tp3),
                    Green,
                )
            }
            val settings = EngineSettings()
            InfoLine(
                "Spread mesuré",
                market.quote?.spread?.let { "${formatPrice(it)} USD" } ?: "Non fourni",
                Ink,
            )
            InfoLine(
                "Plafond spread",
                "${formatPrice(settings.maxSpreadUsd)} USD ou " +
                    "${(settings.maxSpreadAtrRatio * 100).toInt()} % de l'ATR",
                Muted,
            )
            val reason = signal.reasons.firstOrNull()
            if (reason != null) {
                Text(reason, fontSize = 11.sp, color = Muted, modifier = Modifier.padding(top = 4.dp))
            }
        }

        SectionTitle("POURQUOI AUCUN SIGNAL ?")
        DiagnosticCard {
            if (refusals.isEmpty) {
                InfoLine(
                    "Évaluations",
                    if (serviceRunning) "Aucune bougie M5 clôturée depuis le démarrage" else "Service arrêté",
                    Amber,
                )
            } else {
                InfoLine(
                    "Bougies évaluées",
                    "${refusals.total} (dont ${refusals.signals} signal/signaux émis)",
                    if (refusals.signals > 0) Green else Ink,
                )
                val last = refusals.lastCode
                if (last != null) {
                    InfoLine(
                        "Dernier refus",
                        last.label,
                        if (last == com.goldsniper.pro.engine.RefusalCode.AUCUN) Green else Amber,
                    )
                    Text(last.explanation, fontSize = 11.sp, color = Muted)
                    refusals.lastDetail?.atrLine()?.let { atr ->
                        InfoLine("Volatilité", atr, Ink)
                    }
                    refusals.lastDetail?.let { detail ->
                        val numbers = buildList {
                            detail.spread?.let { add("spread ${String.format(Locale.FRANCE, "%.2f", it)}") }
                            detail.adx?.let { add("ADX ${String.format(Locale.FRANCE, "%.0f", it)}") }
                            detail.rsi?.let { add("RSI ${String.format(Locale.FRANCE, "%.1f", it)}") }
                            detail.score?.let { add("score $it/100") }
                        }
                        if (numbers.isNotEmpty()) {
                            InfoLine("Valeurs", numbers.joinToString(" · "), Ink)
                        }
                    }
                }
                Text(
                    "Répartition des refus depuis le démarrage (une entrée par bougie M5 clôturée) :",
                    fontSize = 11.sp,
                    color = Muted,
                    modifier = Modifier.padding(top = 6.dp),
                )
                refusals.counts.take(8).forEach { (code, count) ->
                    val share = refusals.share(code)
                    InfoLine(
                        code.label,
                        "$count · ${String.format(Locale.FRANCE, "%.0f", share)} %",
                        if (share >= 25.0) Red else Ink,
                    )
                }
                Text(
                    "Un motif dominant à lui seul n'explique pas l'absence de signal : c'est la " +
                        "succession des filtres qui réduit la fréquence à environ un signal par jour.",
                    fontSize = 11.sp,
                    color = Muted,
                )
            }
        }

        SectionTitle("COLLECTE DU SPREAD")
        DiagnosticCard {
            InfoLine(
                "État de la collecte",
                if (spread.collecting) "Active — enregistrement en cours" else "Arrêtée",
                if (spread.collecting) Green else Amber,
            )
            InfoLine(
                "Ticks enregistrés",
                if (spread.isEmpty) "Aucun" else spread.count.toString(),
                countColor(spread.count),
            )
            InfoLine("Spread actuel", spread.currentText() + " USD", Ink)
            InfoLine("Médiane", percentText(spread.median) + " USD", Ink)
            InfoLine("P90 / P95", percentText(spread.p90) + " / " + percentText(spread.p95) + " USD", Ink)
            InfoLine("Minimum / maximum", percentText(spread.min) + " / " + percentText(spread.max) + " USD", Ink)
            InfoLine("Moyenne", percentText(spread.mean) + " USD", Ink)
            InfoLine("Durée de collecte", durationText(spread.durationSeconds), Ink)
            InfoLine("Âge moyen des cotations", ageOfQuote(spread.meanQuoteAgeSeconds), Ink)
            InfoLine("ATR M5 moyen", percentText(spread.meanAtr) + " USD", Ink)

            val counters = viewModel.spreadCounters()
            InfoLine(
                "Écartés (périmés / doublons / invalides)",
                "${counters.stale} / ${counters.duplicate} / ${counters.invalid}",
                if (counters.rejected == 0) Green else Amber,
            )

            if (spread.bySession.isNotEmpty()) {
                Text(
                    "Répartition par session (heure de New York) :",
                    fontSize = 11.sp,
                    color = Muted,
                    modifier = Modifier.padding(top = 6.dp),
                )
                spread.bySession.forEach { entry ->
                    InfoLine(
                        "${entry.session.label} (${entry.session.range})",
                        "${entry.count} ticks · médiane ${percentText(entry.median)} USD",
                        Ink,
                    )
                }
            } else {
                Text(
                    "Aucune session mesurée pour l'instant : la répartition apparaîtra après " +
                        "les premières cotations enregistrées.",
                    fontSize = 11.sp,
                    color = Muted,
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { viewModel.toggleSpreadCollection() },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text(
                        if (spread.collecting) "ARRÊTER LA COLLECTE" else "DÉMARRER LA COLLECTE",
                        fontSize = 11.sp,
                    )
                }
                Button(
                    onClick = { exportTick++ },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                ) { Text("EXPORTER CSV", fontSize = 11.sp) }
            }
            exportMessage?.let { message ->
                Text(message, fontSize = 11.sp, color = Green)
            }
            Text(
                "Seules les cotations reçues avec bid et ask réels sont enregistrées. Une " +
                    "cotation de plus de 30 s est écartée et n'est jamais présentée comme " +
                    "actuelle. Cette collecte est une observation : elle ne modifie aucun " +
                    "signal, aucun suivi et aucune notification.",
                fontSize = 11.sp,
                color = Muted,
            )
        }

        SectionTitle("ALERTES BUY / SELL")
        DiagnosticCard {
            val policy = viewModel.alertPolicy()
            val alerts by viewModel.lastAlerts.collectAsStateWithLifecycle()
            InfoLine(
                "Permission Android",
                if (notificationsAllowed) "Accordée" else "Refusée — aucune alerte ne peut s'afficher",
                if (notificationsAllowed) Green else Red,
            )
            InfoLine("Canal « Analyse directionnelle »", viewModel.analysisChannelImportance(), Ink)
            InfoLine(
                "BUY potentiel",
                if (policy.buyPotential) "Activé" else "Désactivé",
                if (policy.buyPotential) Green else Muted,
            )
            InfoLine(
                "SELL potentiel",
                if (policy.sellPotential) "Activé" else "Désactivé",
                if (policy.sellPotential) Green else Muted,
            )
            InfoLine(
                "BUY confirmé",
                if (policy.buyConfirmed) "Activé" else "Désactivé",
                if (policy.buyConfirmed) Green else Muted,
            )
            InfoLine(
                "SELL confirmé",
                if (policy.sellConfirmed) "Activé" else "Désactivé",
                if (policy.sellConfirmed) Green else Muted,
            )
            InfoLine(
                "Risque refusé",
                if (policy.riskRefused) "Activé" else "Désactivé",
                if (policy.riskRefused) Green else Muted,
            )
            InfoLine(
                "Interrupteur général",
                if (policy.analysisEnabled) "Activé" else "Désactivé — tout est coupé",
                if (policy.analysisEnabled) Green else Red,
            )
            com.goldsniper.pro.engine.analysis.AnalysisMode.entries.forEach { mode ->
                InfoLine(
                    "Dernière décision ${mode.entryLabel}",
                    alerts[mode] ?: "Aucune analyse évaluée",
                    Muted,
                )
            }
            Text(
                "Un potentiel n'est jamais une entrée : la notification le dit explicitement. " +
                    "Une confirmation dont le lot minimum dépasse 0,25 USD est annoncée comme " +
                    "« RISQUE REFUSÉ », jamais comme exécutable.",
                fontSize = 11.sp,
                color = Muted,
            )
        }

        SectionTitle("SERVICE ET NOTIFICATIONS")
        DiagnosticCard {
            InfoLine(
                "Service de premier plan",
                if (serviceRunning) "Actif" else "Arrêté — aucune alerte ne peut arriver",
                if (serviceRunning) Green else Red,
            )
            InfoLine(
                "Notifications",
                if (notificationsAllowed) "Autorisées" else "Refusées — aucune alerte ne s'affichera",
                if (notificationsAllowed) Green else Red,
            )
            val log = viewModel.notificationSnapshot()
            InfoLine("Dernier signal calculé", log.lastSignalLabel ?: "Aucun depuis le démarrage", Ink)
            InfoLine("Dernier événement du suivi", log.lastEventLabel ?: "Aucun", Ink)
            InfoLine(
                "Dernière notification BUY",
                log.lastBuyNotification ?: "Aucune",
                if (log.lastBuyNotification != null) Green else Amber,
            )
            InfoLine(
                "Dernière notification SELL",
                log.lastSellNotification ?: "Aucune",
                if (log.lastSellNotification != null) Green else Amber,
            )
            InfoLine("Dernier test", log.lastTestLabel ?: "Aucun", Muted)
            InfoLine(
                "Dernière erreur de notification",
                log.lastError ?: "Aucune",
                if (log.lastError == null) Green else Red,
            )
            InfoLine(
                "Événements non émis",
                "${log.droppedCount} (${log.lastDropReason ?: "aucun motif"})",
                if (log.droppedCount == 0) Green else Amber,
            )
            if (!serviceRunning || !notificationsAllowed) {
                Text(
                    text = "Tant que le service est arrêté ou les notifications refusées, " +
                        "aucune alerte BUY/SELL ne peut être reçue, même si un signal existe.",
                    fontSize = 11.sp,
                    color = Red,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { viewModel.testNotification(SignalDirection.BUY) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                ) { Text("TESTER NOTIFICATION BUY", fontSize = 11.sp) }
                Button(
                    onClick = { viewModel.testNotification(SignalDirection.SELL) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                ) { Text("TESTER NOTIFICATION SELL", fontSize = 11.sp) }
            }
            Text(
                text = "Ces deux tests passent par le canal « Signaux de trading », celui des vraies " +
                    "alertes. Ils portent TEST et ne créent aucun signal : rien n'est enregistré " +
                    "dans le journal.",
                fontSize = 11.sp,
                color = Muted,
            )
        }

        Text(
            text = "Les prix Deriv peuvent différer de ceux affichés par MT5. " +
                "Aucun ordre n'est envoyé : les entrées et sorties restent manuelles sur MT5.",
            fontSize = 11.sp,
            color = Muted,
        )
        Text(
            text = "Version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
            fontSize = 11.sp,
            color = Muted,
        )
        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun DiagnosticCard(content: @Composable () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = LightBlue),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) { content() }
    }
}


/** Texte d'un spread ou d'un percentile : tiret quand la mesure n'existe pas. */
private fun percentText(value: Double?): String =
    value?.let { String.format(Locale.FRANCE, "%.2f", it) } ?: "—"

private fun ageOfQuote(seconds: Double?): String =
    seconds?.let { String.format(Locale.FRANCE, "%.1f s", it) } ?: "—"

/** Durée de collecte lisible, sans arrondi trompeur. */
private fun durationText(seconds: Long?): String {
    if (seconds == null) return "—"
    val hours = seconds / 3600
    val minutes = (seconds % 3600) / 60
    val rest = seconds % 60
    return when {
        hours > 0 -> "${hours} h ${minutes} min"
        minutes > 0 -> "${minutes} min ${rest} s"
        else -> "${rest} s"
    }
}

/** Écart d'horloge considéré comme normal entre le téléphone et le serveur Deriv. */
private const val CLOCK_SKEW_TOLERANCE_SECONDS: Long = 5

private fun healthTitle(health: DataHealth): String = when (health) {
    DataHealth.LIVE -> "DONNÉES FRAÎCHES"
    DataHealth.STALE -> "DONNÉES PÉRIMÉES — SIGNAL NON EXPLOITABLE"
    DataHealth.UNAVAILABLE -> "AUCUNE DONNÉE"
}

private fun healthDetail(report: HealthReport, market: MarketState): String = when (report.health) {
    DataHealth.LIVE ->
        "Cotation reçue il y a ${formatAge(report.quoteAgeSeconds ?: 0)} • " +
            "dernière clôture M5 il y a ${formatAge(report.m5AgeSeconds ?: 0)} • " +
            "M15 il y a ${formatAge(report.m15AgeSeconds ?: 0)}."
    DataHealth.STALE -> report.reasons.joinToString(" ") +
        " Aucun signal affiché ne doit être utilisé."
    DataHealth.UNAVAILABLE -> when {
        market.connection !is ConnectionState.Connected -> connectionLabel(market.connection)
        else -> report.reasons.joinToString(" ").ifBlank { "Aucune donnée reçue du flux." }
    }
}

private fun healthTone(health: DataHealth): Color = when (health) {
    DataHealth.LIVE -> Green
    DataHealth.STALE -> Amber
    DataHealth.UNAVAILABLE -> Red
}

private fun connectionColor(connection: ConnectionState): Color = when (connection) {
    is ConnectionState.WaitingForMarket -> Amber
    is ConnectionState.Connected -> Green
    is ConnectionState.Failed -> Red
    ConnectionState.WaitingForNetwork, is ConnectionState.Retrying -> Amber
    else -> Muted
}

private fun ageColor(age: Long?, health: DataHealth): Color = when {
    age == null -> Amber
    health == DataHealth.LIVE -> Green
    health == DataHealth.STALE -> Amber
    else -> Red
}

private fun countColor(count: Int): Color = if (count > 0) Green else Amber

private fun bidAsk(bid: Double?, ask: Double?): String {
    if (bid == null || ask == null) return "Non fournis"
    val base = "${formatPrice(bid)} / ${formatPrice(ask)}"
    val spread = if (ask >= bid) ask - bid else null
    return spread?.let { "$base (écart ${String.format(Locale.FRANCE, "%.2f", it)})" } ?: base
}

private fun candleCount(count: Int, ageSeconds: Long?): String = when {
    count == 0 -> "0 (aucune bougie clôturée)"
    ageSeconds == null -> "$count"
    else -> "$count (dernière clôture il y a ${formatAge(ageSeconds)})"
}

/** Un âge nul signifie « reçue à l'instant » : on n'affiche jamais « -1 s ». */
private fun ageText(ageSeconds: Long?): String = when {
    ageSeconds == null -> "—"
    ageSeconds <= 0 -> "à l'instant"
    else -> formatAge(ageSeconds)
}

private fun clockOffsetText(offsetSeconds: Long?): String = when {
    offsetSeconds == null -> "Non mesuré"
    kotlin.math.abs(offsetSeconds) <= CLOCK_SKEW_TOLERANCE_SECONDS -> "Synchronisée"
    offsetSeconds > 0 -> "Téléphone en retard de $offsetSeconds s"
    else -> "Téléphone en avance de ${-offsetSeconds} s"
}
