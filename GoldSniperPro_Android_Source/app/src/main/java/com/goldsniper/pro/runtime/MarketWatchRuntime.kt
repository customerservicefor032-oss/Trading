package com.goldsniper.pro.runtime

import android.content.Context
import com.goldsniper.pro.BuildConfig
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.db.JournalRepository
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.deriv.OkHttpDerivTransport
import com.goldsniper.pro.data.network.AndroidNetworkMonitor
import com.goldsniper.pro.data.network.NetworkMonitor
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.spread.SpreadRecorder
import com.goldsniper.pro.data.spread.SpreadRepository
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.market.MarketSelection
import com.goldsniper.pro.domain.market.MarketSelector
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.domain.spread.SpreadSnapshot
import com.goldsniper.pro.engine.RefusalSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisInputs
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSettings
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.DirectionalAnalyzer
import com.goldsniper.pro.domain.risk.RiskExposure
import com.goldsniper.pro.engine.analysis.AnalysisState
import com.goldsniper.pro.engine.analysis.PriceAction
import com.goldsniper.pro.domain.risk.RiskGate
import com.goldsniper.pro.domain.risk.RiskPreferences
import com.goldsniper.pro.notify.AlertPreferences
import com.goldsniper.pro.notify.AnalysisAlerts
import com.goldsniper.pro.notify.AppNotifications
import com.goldsniper.pro.engine.RefusalStats
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalPipeline
import com.goldsniper.pro.engine.SignalProgress
import com.goldsniper.pro.ui.SignalUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Qui garde le flux ouvert : l'écran visible, le service de premier plan, ou les deux. */
enum class WatchCaller { SCREEN, SERVICE }

/**
 * Point d'entrée unique de la surveillance du marché.
 *
 * Une seule connexion Deriv existe pour tout le processus : l'écran et le service
 * demandent la surveillance, elle s'ouvre au premier demandeur et se ferme au dernier.
 * Sans ce compteur, ouvrir le service pendant que l'écran est visible créerait un
 * second WebSocket.
 */
class MarketWatchRuntime private constructor(
    context: Context,
    private val repository: MarketRepository,
    network: NetworkMonitor,
    private val scope: CoroutineScope,
) {

    private val appContext = context.applicationContext

    private val pipeline = SignalPipeline()
    private val journal = JournalRepository(JournalDatabase.get(appContext))

    /**
     * Collecte du spread : observation pure, en marge du moteur. Aucune de ses écritures
     * ne touche aux signaux, au suivi ou aux notifications.
     */
    private val spreadRepository = SpreadRepository(
        dao = JournalDatabase.get(appContext).spreadDao(),
        scope = scope,
    )
    private val spreadCollector = SpreadCollector(spreadRepository)

    val spreadState: StateFlow<SpreadSnapshot> = spreadRepository.state

    /**
     * Analyse directionnelle M5 et M15, en marge du moteur de signaux : elle observe le même
     * flux, ne modifie aucune règle et n'alimente jamais `SignalPipeline`.
     */
    private val analyzer = DirectionalAnalyzer(AnalysisSettings())
    private val alertPreferences = AlertPreferences(appContext)

    /** Capital et profil de risque : relus à chaque analyse, comme les interrupteurs d'alerte. */
    private val riskPreferences = RiskPreferences(appContext)
    private val previousAnalyses = mutableMapOf<AnalysisMode, AnalysisSnapshot>()

    private val _analysis = MutableStateFlow<Map<AnalysisMode, AnalysisSnapshot>>(emptyMap())
    val analysis: StateFlow<Map<AnalysisMode, AnalysisSnapshot>> = _analysis.asStateFlow()

    /**
     * Dernière décision d'alerte par mode : événement envoyé, ou motif de silence.
     * Sans cette valeur, une notification absente restait inexplicable pour l'utilisateur.
     */
    private val _lastAlerts = MutableStateFlow<Map<AnalysisMode, String>>(emptyMap())
    val lastAlerts: StateFlow<Map<AnalysisMode, String>> = _lastAlerts.asStateFlow()

    val marketState: StateFlow<MarketState> = repository.state

    private val _selection = MutableStateFlow<MarketSelection?>(null)

    /** Marché réellement sélectionné, recalculé à chaque actualisation de `MarketState`. */
    val selection: StateFlow<MarketSelection?> = _selection.asStateFlow()

    private fun refreshSelection(market: MarketState): MarketSelection = MarketSelector.fromState(
        symbol = market.symbol?.symbol,
        isOpen = market.symbol?.isOpen == true,
        tickEpochSeconds = market.quote?.epochSeconds ?: market.lastQuoteEpochSeconds,
        connected = market.connection is ConnectionState.Connected,
        now = Instant.now(),
    )

    /** Connectivité vue par le dépôt : la même que celle qui conditionne les reconnexions. */
    val online: StateFlow<Boolean> = network.online

    private val _signalState = MutableStateFlow(
        SignalUiState(reasons = listOf("Surveillance arrêtée : aucune donnée demandée."))
    )
    val signalState: StateFlow<SignalUiState> = _signalState.asStateFlow()

    private val refusals = RefusalStats()
    private val _refusalStats = MutableStateFlow(RefusalSnapshot())
    /** Histogramme des motifs de refus, pour répondre à « pourquoi aucun signal ? ». */
    val refusalStats: StateFlow<RefusalSnapshot> = _refusalStats.asStateFlow()

    private val _serviceRunning = MutableStateFlow(false)
    val serviceRunning: StateFlow<Boolean> = _serviceRunning.asStateFlow()

    private val callers = linkedSetOf<WatchCaller>()

    /** Identifiant du signal courant dans le journal. */
    private var journalId: Long? = null
    private var journalKey: String? = null

    /** Dernier statut écrit en base pour le signal courant : sert d'ancrage aux notifications. */
    private var persistedStatus: SignalStatus? = null

    init {
        scope.launch {
            repository.state.collect { market -> updateSignal(market) }
        }
        scope.launch {
            repository.state.collect { market -> _selection.value = refreshSelection(market) }
        }
    }

    val isWatching: Boolean
        @Synchronized get() = callers.isNotEmpty()

    @Synchronized
    fun acquire(caller: WatchCaller) {
        val wasEmpty = callers.isEmpty()
        callers += caller
        if (wasEmpty) repository.start()
    }

    @Synchronized
    fun release(caller: WatchCaller) {
        callers -= caller
        if (callers.isEmpty()) repository.stop()
    }

    fun setServiceRunning(running: Boolean) {
        _serviceRunning.value = running
        if (running) {
            refusals.reset()
            _refusalStats.value = refusals.snapshot()
        }
    }

    // ---------------------------------------------------------------- spread

    fun setSpreadCollecting(active: Boolean) = spreadRepository.setCollecting(active)

    fun spreadCounters(): SpreadRecorder.Counters = spreadRepository.counters()

    suspend fun exportSpreadCsv(): String = spreadRepository.exportCsv()

    suspend fun clearSpread(): Unit = spreadRepository.clear()

    suspend fun refreshSpread(): Unit = spreadRepository.refreshNow()

    /** Statut déjà enregistré pour le signal courant, null si rien n'est suivi. */
    fun persistedStatus(): SignalStatus? = persistedStatus

    fun currentSignal(): Signal? = pipeline.activeSignal()

    fun currentProgress(): SignalProgress? = _signalState.value.progress

    private suspend fun updateSignal(market: MarketState) {
        val now = System.currentTimeMillis() / 1000
        spreadCollector.onMarketState(market, now)
        analyze(market, now)
        val output = pipeline.onMarketState(market, now)

        val signal = output.signal
        if (signal != null && output.isNewSignal) {
            persist(signal)
        }
        if (signal != null && output.progress != null) {
            recordProgress(signal, output.progress, now)
        }

        if (output.evaluated) {
            output.refusalCode?.let { code ->
                refusals.record(code, output.reasons.firstOrNull(), output.refusalDetail)
                _refusalStats.value = refusals.snapshot()
            }
        }

        _signalState.value = SignalUiState(
            signal = signal,
            progress = output.progress,
            reasons = output.reasons,
            refusalCode = output.refusalCode,
            refusalDetail = output.refusalDetail,
        )
    }

    /**
     * Analyse les deux modes sur les mêmes données, sans jamais bloquer le moteur : chaque
     * mode garde son état, son analyseur et son anti-répétition.
     */
    private suspend fun analyze(market: MarketState, now: Long) {
        // Exposition réelle : relue à chaque mise à jour, une seule fois pour les deux modes.
        val exposure = runCatching { journal.exposure(now) }.getOrNull() ?: RiskExposure.AUCUNE
        val capital = riskPreferences.capitalUsd
        val profile = riskPreferences.profile
        val bid = market.quote?.bid
        val ask = market.quote?.ask
        val quoteAge = market.quote?.ageSeconds(now)
        val updated = _analysis.value.toMutableMap()
        val alerts = _lastAlerts.value.toMutableMap()

        AnalysisMode.entries.forEach { mode ->
            val prepared = AnalysisInputs.prepare(mode, market.m5, market.m15, now)
            var snapshot = analyzer.analyze(
                mode = mode,
                entryCandles = prepared.entry,
                confirmCandles = prepared.confirm,
                contextCandles = prepared.context,
                bid = bid,
                ask = ask,
                nowEpochSeconds = now,
                quoteAgeSeconds = quoteAge,
                capitalUsd = capital,
                riskPercent = profile.percent,
            )
            // Configurations mesurées, jamais notées : le barème reste à 100.
            snapshot = snapshot.copy(
                priceAction = PriceAction.detect(prepared.entry, snapshot.atr),
            )
            // La technique décide de la direction ; le RiskGate décide de la permission.
            if (snapshot.state == AnalysisState.CONFIRME && snapshot.levels != null) {
                val spread = if (bid != null && ask != null) (ask - bid).coerceAtLeast(0.0) else 0.0
                val decision = RiskGate.evaluate(
                    capitalUsd = capital,
                    profile = profile,
                    entryPrice = snapshot.price ?: snapshot.levels.entryHigh,
                    stopLoss = snapshot.levels.stopLoss,
                    spreadUsd = spread,
                    openPositions = exposure.openPositions,
                    openRiskUsd = exposure.openRiskUsd,
                    dailyRealizedLossUsd = exposure.dailyRealizedLossUsd,
                    dataFresh = quoteAge == null || quoteAge <= 90,
                )
                snapshot = snapshot.copy(
                    executionBlocked = snapshot.executionBlocked || !decision.allowed,
                    riskStatus = decision.status.name,
                    riskUsd = decision.riskUsd.takeIf { decision.allowed },
                    riskPercent = decision.riskPercent.takeIf { decision.allowed },
                    reasons = if (decision.allowed) snapshot.reasons
                    else snapshot.reasons + decision.reason,
                )
            }
            updated[mode] = snapshot

            // La politique est relue à chaque analyse : un interrupteur change sans redémarrer.
            val alert = AnalysisAlerts.decide(
                current = snapshot,
                previous = previousAnalyses[mode],
                policy = alertPreferences.policy(),
            )
            alerts[mode] = when {
                alert.notify && !AppNotifications.notificationsAllowed(appContext) ->
                    "${alert.event.name} : permission Android refusée"
                alert.notify -> {
                    val posted = AppNotifications.postAnalysis(appContext, alert)
                    if (posted) alert.event.name else "${alert.event.name} : publication refusée"
                }
                else -> "aucune alerte — ${alert.reason}"
            }
            previousAnalyses[mode] = snapshot
        }

        // La décision est publiée avant l'analyse : qui observe une analyse voit toujours la
        // décision qui lui correspond (Diagnostic et tests lisent les deux flux).
        _lastAlerts.value = alerts
        _analysis.value = updated
    }

    /** Écrit le signal une seule fois : un même déclencheur n'est jamais dupliqué. */
    private suspend fun persist(signal: Signal) {
        val key = SignalPipeline.keyOf(signal)
        if (journalKey == key && journalId != null) return
        journalId = runCatching { journal.recordSignal(signal) }.getOrNull()
        journalKey = key
        persistedStatus = SignalStatus.PENDING
    }

    private suspend fun recordProgress(signal: Signal, progress: SignalProgress, now: Long) {
        val id = journalId ?: return
        if (journalKey != SignalPipeline.keyOf(signal)) return
        persistedStatus = runCatching { journal.syncStatus(id, progress, now) }.getOrNull()
            ?: persistedStatus
    }

    companion object {
        @Volatile
        private var instance: MarketWatchRuntime? = null

        fun get(context: Context): MarketWatchRuntime = instance ?: synchronized(this) {
            instance ?: create(context).also { instance = it }
        }

        private fun create(context: Context): MarketWatchRuntime {
            val appContext = context.applicationContext
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val network = AndroidNetworkMonitor(appContext)
            val repository = MarketRepository(
                config = DerivConfig(
                    endpoint = BuildConfig.DERIV_WS_ENDPOINT,
                    appId = BuildConfig.DERIV_APP_ID,
                ),
                network = network,
                transportFactory = { OkHttpDerivTransport() },
                scope = scope,
            )
            return MarketWatchRuntime(appContext, repository, network, scope)
        }

        /** Remplace le runtime par une instance pilotée par un transport de test. */
        internal fun installForTest(
            context: Context,
            repository: MarketRepository,
            scope: CoroutineScope,
            network: NetworkMonitor = object : NetworkMonitor {
                override val online: StateFlow<Boolean> = MutableStateFlow(true)
            },
        ): MarketWatchRuntime = synchronized(this) {
            MarketWatchRuntime(context.applicationContext, repository, network, scope)
                .also { instance = it }
        }

        internal fun resetForTest() {
            synchronized(this) { instance = null }
        }
    }
}
