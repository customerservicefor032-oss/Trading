package com.goldsniper.pro.engine.analysis

/** Direction affichée, y compris quand aucune entrée n'est autorisée. */
enum class AnalysisDirection(val label: String) {
    BUY("BUY"),
    SELL("SELL"),
    NEUTRE("NEUTRE"),
}

/** Trois états distincts : un potentiel n'est jamais une entrée exécutable. */
enum class AnalysisState(val label: String) {
    POTENTIEL("POTENTIEL"),
    CONFIRME("CONFIRMÉ"),
    ATTENDRE("ATTENDRE"),
}

/** Un facteur du score, tel qu'affiché : son libellé et ses points effectivement obtenus. */
data class ScoreFactor(
    val label: String,
    val points: Double,
    val maxPoints: Double,
    val positive: Boolean,
)

/** Niveaux calculés. `lots` vaut null quand le lot minimum dépasse le budget de risque. */
data class TradeLevels(
    val direction: AnalysisDirection,
    val entryLow: Double,
    val entryHigh: Double,
    val stopLoss: Double,
    val tp1: Double,
    val tp2: Double,
    val tp3: Double,
    val riskPerUnit: Double,
    val rewardRisk1: Double,
    val rewardRisk2: Double,
    val rewardRisk3: Double,
    val lots: Double?,
    val minLotRiskUsd: Double,
    val riskBudgetUsd: Double,
) {
    val isExecutable: Boolean get() = lots != null
}

/**
 * Photographie complète d'une analyse. `reasons` explique toujours pourquoi l'état n'est pas
 * « confirmé » : une analyse ne se contente jamais d'afficher une direction nue.
 */
data class AnalysisSnapshot(
    val mode: AnalysisMode,
    val direction: AnalysisDirection = AnalysisDirection.NEUTRE,
    val state: AnalysisState = AnalysisState.ATTENDRE,
    val score: Int = 0,
    val factors: List<ScoreFactor> = emptyList(),
    val levels: TradeLevels? = null,
    val price: Double? = null,
    val spread: Double? = null,
    val atr: Double? = null,
    val adx: Double? = null,
    val rsi: Double? = null,
    val structure: StructureSummary? = null,
    val confirmation: TimeframeReading? = null,
    val context: TimeframeReading? = null,
    /** Bougie clôturée qui a servi de base : identifie l'analyse sans ambiguïté. */
    val triggerCandleEpoch: Long? = null,
    val analyzedAtEpoch: Long? = null,
    val reasons: List<String> = emptyList(),
    /** Vrai quand le lot minimum dépasse le budget de risque : le signal n'est pas exécutable. */
    val executionBlocked: Boolean = false,
    /** Verdict du RiskGate, y compris les plafonds globaux (positions, cumul, journalier). */
    val riskStatus: String? = null,
    val riskUsd: Double? = null,
    val riskPercent: Double? = null,
    /** Configurations de price action détectées : informatives, sans point de score. */
    val priceAction: List<PriceActionEvent> = emptyList(),
) {
    /** Un signal confirmé mais non exécutable n'est jamais présenté comme une entrée. */
    val isActionable: Boolean get() = state == AnalysisState.CONFIRME && !executionBlocked

    /** Clé d'anti-répétition des notifications : une alerte par bougie et par état. */
    fun alertKey(): String = "$mode|$state|$direction|${triggerCandleEpoch ?: -1}"
}

/** Lecture d'un timeframe supérieur : tendance et alignement EMA, sans interprétation. */
data class TimeframeReading(
    val label: String,
    val emaFast: Double?,
    val emaSlow: Double?,
    val close: Double?,
    val aligned: Boolean,
    val direction: AnalysisDirection,
    val candles: Int,
)

/** Résumé de structure : ce qui est mesuré, sans jugement. */
data class StructureSummary(
    val trend: StructureTrend,
    val lastSwingHigh: Double?,
    val lastSwingLow: Double?,
    val bosUp: Boolean,
    val bosDown: Boolean,
    val chochUp: Boolean,
    val chochDown: Boolean,
    val support: Double?,
    val resistance: Double?,
    val pullback: Boolean,
) {
    val hasBreakout: Boolean get() = bosUp || bosDown || chochUp || chochDown
}

enum class StructureTrend(val label: String) {
    HAUSSIERE("HH / HL"),
    BAISSIERE("LH / LL"),
    INDECISE("Indécise"),
}
