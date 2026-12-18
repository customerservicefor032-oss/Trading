package com.goldsniper.pro.engine

import java.util.Locale
import kotlin.math.floor

/**
 * Dimensionnement théorique d'une position XAUUSD.
 *
 * Le volume minimum du broker ne doit **jamais** être forcé : si 0,01 lot risque plus
 * que le budget autorisé, la fonction renvoie `lots = null` et l'explique.
 */
object PositionSizing {

    /** 1 lot XAUUSD = 100 onces : un mouvement de 1 USD vaut 100 USD par lot. */
    const val CONTRACT_SIZE_OZ = 100.0

    data class Plan(
        val riskBudgetUsd: Double,
        val riskPerUnit: Double,
        val riskPerLotUsd: Double,
        val rawLots: Double,
        val lots: Double?,
        val minVolume: Double,
        val minVolumeRiskUsd: Double,
        val message: String,
    ) {
        val isTradeable: Boolean get() = lots != null
    }

    fun plan(
        capitalUsd: Double,
        riskPercent: Double,
        riskPerUnit: Double,
        minVolume: Double = 0.01,
        volumeStep: Double = 0.01,
    ): Plan {
        val budget = capitalUsd * riskPercent / 100.0
        if (riskPerUnit <= 0.0 || budget <= 0.0) {
            return Plan(
                riskBudgetUsd = budget,
                riskPerUnit = riskPerUnit,
                riskPerLotUsd = riskPerUnit * CONTRACT_SIZE_OZ,
                rawLots = 0.0,
                lots = null,
                minVolume = minVolume,
                minVolumeRiskUsd = riskPerUnit * CONTRACT_SIZE_OZ * minVolume,
                message = "Capital ou risque invalide : aucun volume calculable.",
            )
        }
        val riskPerLot = riskPerUnit * CONTRACT_SIZE_OZ
        val rawLots = budget / riskPerLot
        val minVolumeRisk = riskPerLot * minVolume

        if (rawLots < minVolume) {
            return Plan(
                riskBudgetUsd = budget,
                riskPerUnit = riskPerUnit,
                riskPerLotUsd = riskPerLot,
                rawLots = rawLots,
                lots = null,
                minVolume = minVolume,
                minVolumeRiskUsd = minVolumeRisk,
                message = "Volume minimum ${fmtVolume(minVolume)} lot = ${fmtUsd(minVolumeRisk)} de risque, " +
                    "au-delà du budget de ${fmtUsd(budget)}. Ne pas forcer ce volume : trade à écarter " +
                    "ou stop à resserrer.",
            )
        }

        val stepped = floor(rawLots / volumeStep) * volumeStep
        val lots = if (stepped >= minVolume) stepped else null
        return Plan(
            riskBudgetUsd = budget,
            riskPerUnit = riskPerUnit,
            riskPerLotUsd = riskPerLot,
            rawLots = rawLots,
            lots = lots,
            minVolume = minVolume,
            minVolumeRiskUsd = minVolumeRisk,
            message = if (lots == null) {
                "Volume inférieur au minimum du broker : trade à écarter."
            } else {
                "Volume théorique ${fmtVolume(lots)} lot pour ${fmtUsd(lots * riskPerLot)} de risque."
            },
        )
    }

    private fun fmtVolume(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)

    private fun fmtUsd(value: Double): String = String.format(Locale.FRANCE, "%.2f USD", value)
}
