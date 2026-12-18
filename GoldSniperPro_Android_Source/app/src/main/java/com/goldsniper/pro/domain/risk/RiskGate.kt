package com.goldsniper.pro.domain.risk

import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

/**
 * Seule autorité de trading : la confirmation technique vient du moteur d'analyse, la
 * **permission** vient d'ici. Un signal techniquement confirmé peut donc être refusé.
 *
 * Le risque est calculé sur la distance réelle entrée → stop, augmentée du spread et du
 * slippage estimé, puis converti par les spécifications du contrat (100 onces par lot).
 * Le volume minimum n'est **jamais** forcé : s'il dépasse le budget, le trade est refusé.
 */
object RiskGate {

    /** Spécifications XAUUSD du broker (Deriv MT5). */
    data class Contract(
        val contractSizeOz: Double = 100.0,
        val minVolumeLots: Double = 0.01,
        val volumeStepLots: Double = 0.01,
        /** Commission aller-retour par lot ; 0 si le broker n'en prend pas. */
        val commissionPerLotUsd: Double = 0.0,
    )

    enum class Status(val label: String) {
        AUTORISE("AUTORISÉ"),
        REFUSE_LOT_MINIMUM("RISQUE REFUSÉ — lot minimum"),
        REFUSE_POSITIONS("RISQUE REFUSÉ — 2 positions ouvertes"),
        REFUSE_CUMUL("RISQUE REFUSÉ — risque cumulé 2 %"),
        REFUSE_JOURNALIER("ENTRÉES ARRÊTÉES — perte journalière 3 %"),
        REFUSE_DONNEES("REFUSÉ — données non exploitables"),
    }

    data class Decision(
        val status: Status,
        val reason: String,
        val budgetUsd: Double,
        val riskUsd: Double,
        val riskPercent: Double,
        val minLotRiskUsd: Double,
        val lots: Double?,
        val cumulativeRiskUsd: Double,
        val cumulativeLimitUsd: Double,
        val dailyLossUsd: Double,
        val dailyLimitUsd: Double,
        val openPositions: Int,
        val maxPositions: Int,
    ) {
        val allowed: Boolean get() = status == Status.AUTORISE
    }

    fun evaluate(
        capitalUsd: Double,
        profile: RiskProfile,
        entryPrice: Double,
        stopLoss: Double,
        spreadUsd: Double,
        slippageUsd: Double = SLIPPAGE_USD,
        contract: Contract = Contract(),
        openPositions: Int = 0,
        openRiskUsd: Double = 0.0,
        dailyRealizedLossUsd: Double = 0.0,
        limits: RiskLimits = RiskLimits(),
        dataFresh: Boolean = true,
    ): Decision {
        val budget = riskBudgetUsd(capitalUsd, profile)
        val cumulativeLimit = capitalUsd * limits.maxCumulativeRiskPercent / 100.0
        val dailyLimit = capitalUsd * limits.maxDailyLossPercent / 100.0

        fun refuse(status: Status, reason: String, riskUsd: Double = 0.0, minLot: Double = 0.0) =
            Decision(
                status = status,
                reason = reason,
                budgetUsd = budget,
                riskUsd = riskUsd,
                riskPercent = percent(riskUsd, capitalUsd),
                minLotRiskUsd = minLot,
                lots = null,
                cumulativeRiskUsd = openRiskUsd,
                cumulativeLimitUsd = cumulativeLimit,
                dailyLossUsd = dailyRealizedLossUsd,
                dailyLimitUsd = dailyLimit,
                openPositions = openPositions,
                maxPositions = limits.maxConcurrentPositions,
            )

        if (!dataFresh) return refuse(Status.REFUSE_DONNEES, "Cotation périmée : aucune entrée.")
        if (capitalUsd <= 0.0) return refuse(Status.REFUSE_DONNEES, "Capital inconnu : aucun risque calculable.")

        val distance = abs(entryPrice - stopLoss)
        if (distance <= 0.0 || entryPrice <= 0.0) {
            return refuse(Status.REFUSE_DONNEES, "Entrée et stop confondus : risque non mesurable.")
        }

        val costPerUnit = spreadUsd.coerceAtLeast(0.0) + slippageUsd.coerceAtLeast(0.0)
        val riskPerUnit = distance + costPerUnit
        val riskPerLot = riskPerUnit * contract.contractSizeOz + contract.commissionPerLotUsd
        val minLotRisk = riskPerLot * contract.minVolumeLots

        if (openPositions >= limits.maxConcurrentPositions) {
            return refuse(
                Status.REFUSE_POSITIONS,
                "Déjà $openPositions position(s) ouverte(s) : maximum ${limits.maxConcurrentPositions}.",
                minLot = minLotRisk,
            )
        }
        if (dailyRealizedLossUsd >= dailyLimit) {
            return refuse(
                Status.REFUSE_JOURNALIER,
                "Perte du jour ${fmt(dailyRealizedLossUsd)} USD sur une limite de " +
                    "${fmt(dailyLimit)} USD : nouvelles entrées arrêtées.",
                minLot = minLotRisk,
            )
        }
        if (minLotRisk > budget) {
            return refuse(
                Status.REFUSE_LOT_MINIMUM,
                "Lot minimum ${fmtVol(contract.minVolumeLots)} = ${fmt(minLotRisk)} USD de risque " +
                    "pour un budget de ${fmt(budget)} USD : trade écarté, volume non forcé.",
                minLot = minLotRisk,
            )
        }

        val rawLots = budget / riskPerLot
        var lots = floor(rawLots / contract.volumeStepLots) * contract.volumeStepLots

        // Plafond de risque cumulé : on réduit le volume, jamais le stop.
        val headroom = (cumulativeLimit - openRiskUsd).coerceAtLeast(0.0)
        if (lots * riskPerLot > headroom) {
            lots = floor(headroom / riskPerLot / contract.volumeStepLots) * contract.volumeStepLots
        }
        if (lots < contract.minVolumeLots) {
            return refuse(
                Status.REFUSE_CUMUL,
                "Risque cumulé ${fmt(openRiskUsd)} USD sur un plafond de ${fmt(cumulativeLimit)} USD : " +
                    "aucune place pour ce trade.",
                minLot = minLotRisk,
            )
        }

        val riskUsd = lots * riskPerLot
        return Decision(
            status = Status.AUTORISE,
            reason = "Risque ${fmt(riskUsd)} USD (${fmtPercent(riskUsd, capitalUsd)} du capital) " +
                "pour ${fmtVol(lots)} lot, stop à ${fmt(distance)} USD, " +
                "coûts ${fmt(costPerUnit)} USD/oz inclus.",
            budgetUsd = budget,
            riskUsd = riskUsd,
            riskPercent = percent(riskUsd, capitalUsd),
            minLotRiskUsd = minLotRisk,
            lots = lots,
            cumulativeRiskUsd = openRiskUsd + riskUsd,
            cumulativeLimitUsd = cumulativeLimit,
            dailyLossUsd = dailyRealizedLossUsd,
            dailyLimitUsd = dailyLimit,
            openPositions = openPositions,
            maxPositions = limits.maxConcurrentPositions,
        )
    }

    /** Hypothèse de slippage par once, en USD : 0,05 USD ≈ 5 cents sur l'or. */
    const val SLIPPAGE_USD = 0.05

    private fun percent(value: Double, capital: Double): Double =
        if (capital <= 0.0) 0.0 else value / capital * 100.0

    private fun fmt(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)
    private fun fmtVol(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)
    private fun fmtPercent(value: Double, capital: Double): String =
        String.format(Locale.FRANCE, "%.2f %%", percent(value, capital))
}
