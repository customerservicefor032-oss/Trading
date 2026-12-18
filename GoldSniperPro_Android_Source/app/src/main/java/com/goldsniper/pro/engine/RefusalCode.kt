package com.goldsniper.pro.engine

/**
 * Motif de refus, en clair et **machine-lisible**.
 *
 * Le moteur ne renvoyait que des phrases : impossible de compter combien de fois chaque
 * barrière bloquait, et donc impossible de répondre à « pourquoi aucun signal ? ».
 * Chaque sortie du moteur porte désormais un code, et l'écran Diagnostic en affiche
 * l'histogramme.
 */
enum class RefusalCode(val label: String, val explanation: String) {
    DONNEES(
        "Données insuffisantes",
        "Historique trop court pour calculer les indicateurs.",
    ),
    COTATION(
        "Aucune cotation",
        "Le flux ne fournit aucun prix d'entrée exploitable.",
    ),
    DONNEES_PERIMEES(
        "Données périmées",
        "Cotation ou bougies trop anciennes : aucune décision sur du vide.",
    ),
    SPREAD(
        "Spread trop large",
        "Le coût dépasse le plafond absolu ou la fraction d'ATR autorisée.",
    ),
    VOLATILITE_FAIBLE(
        "Volatilité trop faible",
        "ATR sous le seuil : le mouvement est trop petit pour payer le spread.",
    ),
    VOLATILITE_EXTREME(
        "Volatilité extrême",
        "ATR au-dessus du P95 : risque de faux départ.",
    ),
    TENDANCE(
        "Tendance indécise ou repli",
        "EMA50/EMA200 non alignées, ou prix du mauvais côté de l'EMA50.",
    ),
    M15(
        "Confirmation M15 absente",
        "Le M15 ne confirme pas le sens du M5.",
    ),
    CROISEMENT(
        "Aucun croisement récent",
        "Pas de croisement EMA9/EMA21 dans la fenêtre autorisée.",
    ),
    ADX(
        "ADX insuffisant",
        "Marché sans direction mesurable.",
    ),
    DI(
        "DI dominants inversés",
        "La pression dominante va contre le sens du signal.",
    ),
    RSI(
        "RSI hors zone",
        "Le RSI n'est pas dans la zone du sens.",
    ),
    MACD(
        "MACD défavorable",
        "L'histogramme MACD va contre le sens du signal.",
    ),
    SCORE(
        "Score insuffisant",
        "Le setup n'atteint pas le seuil de qualité.",
    ),
    AUCUN(
        "Aucun refus",
        "Toutes les barrières sont franchies : un signal est émis.",
    ),
}

/**
 * Valeurs chiffrées accompagnant un refus, pour que l'écran Diagnostic montre le chiffre
 * exact plutôt qu'une phrase. Toutes sont optionnelles : rien n'est inventé.
 */
data class RefusalDetail(
    val atr: Double? = null,
    val atrLow: Double? = null,
    val atrHigh: Double? = null,
    val spread: Double? = null,
    val adx: Double? = null,
    val rsi: Double? = null,
    val score: Int? = null,
) {
    /** « ATR 4,98 < 5,69 (P20) » — ou null si l'ATR n'est pas connu. */
    fun atrLine(): String? {
        val value = atr ?: return null
        val low = atrLow
        val high = atrHigh
        return when {
            low != null && value < low -> "ATR ${fmt(value)} < ${fmt(low)} (seuil bas)"
            high != null && value > high -> "ATR ${fmt(value)} > ${fmt(high)} (seuil haut)"
            low != null && high != null -> "ATR ${fmt(value)} dans la bande ${fmt(low)}–${fmt(high)}"
            else -> "ATR ${fmt(value)}"
        }
    }

    private fun fmt(value: Double): String = String.format(java.util.Locale.FRANCE, "%.2f", value)
}
