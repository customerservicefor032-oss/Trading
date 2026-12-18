package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.MAX_CANDLE_AGE_SECONDS
import com.goldsniper.pro.domain.MAX_QUOTE_AGE_SECONDS

/** Profil de calcul du score. [V1_LEGACY] conserve exactement le calcul v1.7, pour comparer. */
enum class ScoreProfile { V1_LEGACY, V2_FAMILIES }

/**
 * Paramètres du moteur. Valeurs par défaut = scalping XAUUSD « équilibré » :
 * une configuration par bougie M5 clôturée, filtres stricts, aucun ordre.
 *
 * Ces paramètres seront exposés dans les réglages au lot 6 ; ils sont déjà
 * centralisés ici pour que les tests et l'interface utilisent les mêmes valeurs.
 */

data class EngineSettings(
    val emaFast: Int = 9,
    val emaMid: Int = 21,
    val emaSlow: Int = 50,
    val emaTrend: Int = 200,
    val rsiPeriod: Int = 14,
    val macdFast: Int = 12,
    val macdSlow: Int = 26,
    val macdSignal: Int = 9,
    val adxPeriod: Int = 14,
    val atrPeriod: Int = 14,
    val m15EmaFast: Int = 21,
    val m15EmaSlow: Int = 50,
    /** Nombre de bougies M5 après le croisement pendant lesquelles le signal reste valable. */
    val crossLookback: Int = 2,
    val adxMin: Double = 20.0,
    val adxStrong: Double = 35.0,
    /**
     * Zones RSI disjointes (v1.8) : l'ancienne configuration (45–70 achat, 30–55 vente)
     * se recouvrait entre 45 et 55, si bien que RSI 50 satisfaisait les deux sens et que
     * le filtre n'éliminait que les extrêmes. Les zones sont désormais séparées par une
     * bande neutre 48–52 où aucun signal n'est émis.
     */
    val rsiBuyMin: Double = 52.0,
    val rsiBuyMax: Double = 70.0,
    val rsiSellMin: Double = 30.0,
    val rsiSellMax: Double = 48.0,
    /**
     * Plafond absolu de spread accepté, en USD par once.
     *
     * Calibré sur le flux réel Deriv du 25/11/2026 : 40 cotations XAUUSD relevées,
     * spread de 0,74 à 1,24 USD (médiane 0,92). Un plafond à 0,50 bloquait 100 % des
     * cotations et rendait l'application silencieuse. Le spread du flux Deriv n'est pas
     * celui payé sur MT5 : ce filtre sert à écarter une anomalie, pas à arbitrer le coût.
     */
    val maxSpreadUsd: Double = 1.50,
    /**
     * Spread maximal en fraction de l'ATR.
     *
     * ATR M5 réel mesuré sur la même capture : 3,40 USD. À 0,25 le plafond tombait à
     * 0,85 USD, sous la médiane du broker ; 0,30 laisse passer une cotation normale
     * (1,02 USD) tout en bloquant les pics de spread.
     */
    val maxSpreadAtrRatio: Double = 0.30,
    /** Fenêtre d'historique ATR pour le filtre de volatilité. */
    val atrLookback: Int = 100,
    val atrPercentileLow: Double = 0.20,
    val atrPercentileHigh: Double = 0.95,
    /** Marge relative autour de la bande ATR : 2 % d'écart n'est pas une volatilité « extrême ». */
    val atrBandTolerance: Double = 0.02,
    val slAtrMultiplier: Double = 1.2,
    val slSpreadMultiplier: Double = 2.0,
    val tp1Ratio: Double = 1.0,
    val tp2Ratio: Double = 1.6,
    val tp3Ratio: Double = 2.2,
    /** Demi-largeur de la zone d'entrée, en fraction de l'ATR. */
    val entryToleranceAtr: Double = 0.15,
    /** Durée de validité d'un signal, en bougies M5. */
    val expiryCandles: Int = 2,
    /** Au-delà de cet âge, une cotation est considérée comme périmée (même seuil que l'interface). */
    val maxQuoteAgeSeconds: Long = MAX_QUOTE_AGE_SECONDS,
    /** Au-delà de cet âge, la dernière bougie clôturée est périmée (même seuil que l'interface). */
    val maxCandleAgeSeconds: Long = MAX_CANDLE_AGE_SECONDS,
    /**
     * Score minimal pour qu'un signal soit émis.
     *
     * Fonctionnel depuis la v1.8 : à 0 le seuil ne filtrait rien. Valeur retenue par la
     * règle « plus petit seuil qui retire au moins 10 % des signaux sans abaisser le taux
     * de réussite mesuré » sur 83 jours de M5 XAUUSD (16 038 bougies) :
     * 112 → 91 signaux, 48,2 % → 49,5 % de TP1 atteint avant le stop, espérance
     * −0,229 R → −0,201 R. L'écart reste dans l'intervalle de confiance : ce seuil est
     * une mesure, pas une optimisation, et doit être réévalué hors échantillon.
     */
    val minScore: Int = 50,
    /**
     * [ScoreProfile.V2_FAMILIES] : une famille = un seul critère, plus de double comptage
     * (le momentum n'est plus compté par EMA9/21 **et** par MACD, l'ADX et le spread ne
     * rapportent plus de points puisqu'ils sont déjà des filtres binaires).
     */
    val scoreProfile: ScoreProfile = ScoreProfile.V2_FAMILIES,
    /**
     * Politique de sortie appliquée. **Seule [ExitPolicy.TP_FIXE] est active** : l'étude du
     * lot 8.2 n'a montré aucun avantage robuste hors échantillon pour les autres politiques,
     * qui restent dans le code pour être testées à nouveau (lot 8.6).
     */
    val exitPolicy: ExitPolicy = ExitPolicy.TP_FIXE,
) {
    companion object {
        const val M5_SECONDS = com.goldsniper.pro.domain.CANDLE_M5_SECONDS
        const val M15_SECONDS = com.goldsniper.pro.domain.CANDLE_M15_SECONDS
    }
}
