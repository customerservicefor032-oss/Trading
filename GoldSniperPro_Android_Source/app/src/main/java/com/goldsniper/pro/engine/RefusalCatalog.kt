package com.goldsniper.pro.engine

/**
 * Classement des motifs de refus du moteur, pour un affichage lisible.
 *
 * Les libellés sont produits par [SignalEngine] et [TrendAnalysis] ; ce catalogue ne fait
 * que les ranger en familles. Un test vérifie que chaque message réellement émis trouve sa
 * famille : ajouter un motif sans le classer fait échouer la suite de tests.
 */
enum class RefusalCategory(val title: String) {
    VOLATILITE_FAIBLE("Volatilité trop faible"),
    VOLATILITE_EXTREME("Volatilité extrême"),
    SPREAD("Spread trop élevé"),
    TENDANCE_INDECISE("Tendance indécise"),
    REPLI("Repli dans la tendance"),
    SANS_CROISEMENT("Absence de croisement"),
    M15_ABSENT("Confirmation M15 absente"),
    MOMENTUM("Momentum insuffisant"),
    SCORE("Score insuffisant"),
    DONNEES_PERIMEES("Données périmées"),
    DONNEES_INSUFFISANTES("Données insuffisantes"),
    AUTRES_FILTRES("Autres filtres"),
}

object RefusalCatalog {

    fun of(message: String): RefusalCategory = when {
        message.startsWith("Volatilité trop faible") -> RefusalCategory.VOLATILITE_FAIBLE
        message.startsWith("Volatilité extrême") -> RefusalCategory.VOLATILITE_EXTREME
        message.startsWith("Spread") -> RefusalCategory.SPREAD

        // Trois situations distinctes derrière un même refus de tendance.
        message.startsWith("Tendance M5") && message.contains("mais prix") -> RefusalCategory.REPLI
        message.startsWith("Tendance M5") -> RefusalCategory.TENDANCE_INDECISE
        message.startsWith("EMA50 et EMA200 non alignées") -> RefusalCategory.TENDANCE_INDECISE
        message.startsWith("ADX insuffisant") -> RefusalCategory.TENDANCE_INDECISE
        message.startsWith("DI+") || message.startsWith("DI-") -> RefusalCategory.TENDANCE_INDECISE

        message.startsWith("RSI ") -> RefusalCategory.MOMENTUM
        message.startsWith("MACD") -> RefusalCategory.MOMENTUM
        message.startsWith("Aucun croisement") -> RefusalCategory.SANS_CROISEMENT
        message.startsWith("Confirmation M15 absente") -> RefusalCategory.M15_ABSENT
        message.startsWith("M15 contredit M5") -> RefusalCategory.M15_ABSENT
        message.startsWith("Qualité du setup insuffisante") -> RefusalCategory.SCORE
        message.startsWith("Cotation périmée") -> RefusalCategory.DONNEES_PERIMEES
        message.startsWith("Bougies M5 périmées") || message.startsWith("Bougies M15 périmées") ->
            RefusalCategory.DONNEES_PERIMEES
        message.startsWith("Aucune cotation") -> RefusalCategory.DONNEES_PERIMEES
        message.startsWith("Données insuffisantes") -> RefusalCategory.DONNEES_INSUFFISANTES
        message.startsWith("Indicateurs incomplets") -> RefusalCategory.DONNEES_INSUFFISANTES
        message.startsWith("ATR indisponible") -> RefusalCategory.DONNEES_INSUFFISANTES
        else -> RefusalCategory.AUTRES_FILTRES
    }

    /** Regroupe les motifs par famille, dans l'ordre où le moteur les a produits. */
    fun group(messages: List<String>): List<Pair<RefusalCategory, List<String>>> {
        val order = LinkedHashMap<RefusalCategory, MutableList<String>>()
        messages.forEach { message -> order.getOrPut(of(message)) { mutableListOf() }.add(message) }
        return order.map { (category, list) -> category to list.toList() }
    }
}
