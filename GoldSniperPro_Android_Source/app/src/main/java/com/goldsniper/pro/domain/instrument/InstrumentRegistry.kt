package com.goldsniper.pro.domain.instrument

/**
 * Registre des instruments CFD. Ne contient **que** ce qui a été déclaré ; l'activation est
 * déduite des spécifications, jamais décidée à la main.
 */
class InstrumentRegistry(specs: List<InstrumentSpec>) {

    private val bySymbol: Map<String, InstrumentSpec> = specs.also { list ->
        val dup = list.groupBy { it.technicalSymbol }.filterValues { it.size > 1 }.keys
        require(dup.isEmpty()) { "symboles techniques dupliqués : $dup" }
    }.associateBy { it.technicalSymbol }

    fun all(): List<InstrumentSpec> = bySymbol.values.toList()

    fun bySymbol(symbol: String): InstrumentSpec? = bySymbol[symbol]

    fun tradable(): List<InstrumentSpec> = all().filter { it.tradable }

    fun blocked(): Map<String, List<String>> =
        all().filterNot { it.tradable }.associate { it.technicalSymbol to it.blockingReasons() }

    fun withSource(source: DataSource): List<InstrumentSpec> = all().filter { it.source == source }

    companion object {
        /**
         * Catalogue de travail des 10 instruments confirmés visuellement par l'utilisateur.
         * Les symboles techniques sont **provisoires** et les spécifications **absentes** :
         * ce catalogue ne peut donc rien activer. Source TEST par construction.
         */
        fun provisionalCatalogue(): InstrumentRegistry = InstrumentRegistry(
            listOf(
                provisional("Boom 1000 Index", "BOOM1000", InstrumentKind.BOOM),
                provisional("Crash 1000 Index", "CRASH1000", InstrumentKind.CRASH),
                provisional("Boom 500 Index", "BOOM500", InstrumentKind.BOOM),
                provisional("Crash 500 Index", "CRASH500", InstrumentKind.CRASH),
                provisional("Volatility 10 Index", "R_10", InstrumentKind.VOLATILITY),
                provisional("Volatility 25 Index", "R_25", InstrumentKind.VOLATILITY),
                provisional("Volatility 50 Index", "R_50", InstrumentKind.VOLATILITY),
                provisional("Volatility 75 Index", "R_75", InstrumentKind.VOLATILITY),
                provisional("Volatility 100 Index", "R_100", InstrumentKind.VOLATILITY),
                provisional("Step Index", "stpRNG", InstrumentKind.STEP),
            )
        )

        private fun provisional(
            displayName: String,
            technicalSymbol: String,
            kind: InstrumentKind,
        ) = InstrumentSpec(
            displayName = displayName,
            technicalSymbol = technicalSymbol,
            kind = kind,
            source = DataSource.TEST,
            contract = null,
            verifiedAtEpochSeconds = null,
        )
    }
}
