package com.goldsniper.pro.engine

import java.util.Locale

/** Sens de la tendance M5 : alignement EMA50/EMA200 **et** position du prix. */
enum class TrendSide { HAUSSIERE, BAISSIERE, INDECISE }

/** Motif exact du refus de tendance, pour ne plus confondre structure et repli. */
enum class TrendRefusal {
    /** Aucun refus : la tendance est exploitable. */
    AUCUN,

    /** EMA50 et EMA200 trop proches : aucune structure directionnelle. */
    NON_ALIGNEES,

    /** Structure haussière, mais le prix a reculé sous l'EMA50. */
    REPLI_HAUSSIER,

    /** Structure baissière, mais le prix est remonté au-dessus de l'EMA50. */
    REPLI_BAISSIER,

    /** EMA ou ATR indisponibles : impossible de conclure. */
    INDETERMINEE,
}

/**
 * Photo de la tendance M5 à une bougie clôturée : valeurs brutes, écart normalisé
 * et libellé exact affiché à l'utilisateur.
 */
data class TrendSnapshot(
    val side: TrendSide,
    val ema50: Double,
    val ema200: Double,
    val close: Double,
    val atr: Double?,
    val separationAtr: Double?,
    val refusal: TrendRefusal,
    val message: String,
) {
    val isActionable: Boolean get() = side != TrendSide.INDECISE
}

/**
 * Règle de tendance M5, partagée par le moteur et le graphique.
 *
 * La décision est **identique** à la v1.7 :
 * `haussière ⇔ EMA50 > EMA200 ET close > EMA50`, `baissière` symétrique.
 * Ce fichier ne change pas la décision : il distingue enfin les trois situations
 * que le libellé unique « EMA50 et EMA200 non alignées » confondait
 * (non alignées, repli haussier, repli baissier).
 */
object TrendAnalysis {

    /**
     * Écart minimal, en ATR, sous lequel EMA50 et EMA200 sont dites « non alignées ».
     * Sert **uniquement au libellé** : aucun filtre n'est ajouté ici sans mesure.
     */
    const val FLAT_SEPARATION_ATR = 0.25

    fun snapshot(ema50: Double?, ema200: Double?, close: Double, atr: Double?): TrendSnapshot {
        if (ema50 == null || ema200 == null) {
            return TrendSnapshot(
                side = TrendSide.INDECISE,
                ema50 = ema50 ?: Double.NaN,
                ema200 = ema200 ?: Double.NaN,
                close = close,
                atr = atr,
                separationAtr = null,
                refusal = TrendRefusal.INDETERMINEE,
                message = "Tendance M5 indécise : EMA50 ou EMA200 indisponible.",
            )
        }
        val separation = if (atr != null && atr > 0.0) (ema50 - ema200) / atr else null
        val bullStructure = ema50 > ema200
        val bearStructure = ema50 < ema200
        val bullish = bullStructure && close > ema50
        val bearish = bearStructure && close < ema50

        val side = when {
            bullish -> TrendSide.HAUSSIERE
            bearish -> TrendSide.BAISSIERE
            else -> TrendSide.INDECISE
        }
        val refusal = when {
            side != TrendSide.INDECISE -> TrendRefusal.AUCUN
            separation == null -> TrendRefusal.INDETERMINEE
            kotlin.math.abs(separation) < FLAT_SEPARATION_ATR -> TrendRefusal.NON_ALIGNEES
            bullStructure -> TrendRefusal.REPLI_HAUSSIER
            bearStructure -> TrendRefusal.REPLI_BAISSIER
            else -> TrendRefusal.INDETERMINEE
        }
        return TrendSnapshot(
            side = side,
            ema50 = ema50,
            ema200 = ema200,
            close = close,
            atr = atr,
            separationAtr = separation,
            refusal = refusal,
            message = message(side, refusal, separation, ema50, ema200, close),
        )
    }

    private fun message(
        side: TrendSide,
        refusal: TrendRefusal,
        separation: Double?,
        ema50: Double,
        ema200: Double,
        close: Double,
    ): String {
        val sep = separation?.let { fmt(kotlin.math.abs(it)) } ?: "?"
        return when (refusal) {
            TrendRefusal.AUCUN -> if (side == TrendSide.HAUSSIERE) {
                "Tendance M5 haussière : EMA50 au-dessus de l'EMA200 de $sep ATR, prix au-dessus de l'EMA50."
            } else {
                "Tendance M5 baissière : EMA50 sous l'EMA200 de $sep ATR, prix sous l'EMA50."
            }

            TrendRefusal.NON_ALIGNEES ->
                "EMA50 et EMA200 non alignées : écart de $sep ATR (< " +
                    fmt(FLAT_SEPARATION_ATR) + " ATR), aucune structure directionnelle."

            TrendRefusal.REPLI_HAUSSIER ->
                "Tendance M5 haussière (EMA50 au-dessus de l'EMA200 de $sep ATR) mais prix " +
                    "${fmt(kotlin.math.abs(close - ema50))} USD sous l'EMA50 : repli, pas de signal."

            TrendRefusal.REPLI_BAISSIER ->
                "Tendance M5 baissière (EMA50 sous l'EMA200 de $sep ATR) mais prix " +
                    "${fmt(kotlin.math.abs(close - ema50))} USD au-dessus de l'EMA50 : rebond, pas de signal."

            TrendRefusal.INDETERMINEE ->
                "Tendance M5 indécise : EMA50, EMA200 ou ATR indisponible."
        }
    }

    fun fmt(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)
}
