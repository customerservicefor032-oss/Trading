package com.goldsniper.pro.domain

/**
 * Photographie complète de ce que l'application sait du marché.
 * [hasLiveData] est faux tant qu'aucune cotation réelle n'a été reçue :
 * l'interface doit alors afficher « DONNÉES NON CONNECTÉES ».
 */
data class MarketState(
    val connection: ConnectionState = ConnectionState.Idle,
    val symbol: SymbolInfo? = null,
    val quote: Quote? = null,
    val m5: List<Candle> = emptyList(),
    val m15: List<Candle> = emptyList(),
    val lastQuoteEpochSeconds: Long? = null,
    val appIdConfigured: Boolean = false,
    val endpoint: String = "",
    val diagnostics: DerivDiagnostics = DerivDiagnostics(),
) {
    val hasLiveData: Boolean get() = quote != null && m5.isNotEmpty()

    /**
     * Dernier prix connu : la cotation si elle existe, sinon la clôture de la dernière bougie
     * M5. Permet d'afficher un prix quand le marché est fermé, en le présentant comme tel.
     */
    val lastKnownPrice: Double? get() = quote?.price ?: m5.lastOrNull()?.close
}
