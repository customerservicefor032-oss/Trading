package com.goldsniper.pro.domain.cfd.signal

import com.goldsniper.pro.marketdata.Timeframe

enum class CfdDirection { NONE, BUY, SELL }

/** États d'analyse. Seul AUTHORIZED serait exécutable — et il est verrouillé dans cette version. */
enum class CfdSignalState { WAIT, POTENTIAL, CONFIRMED, AUTHORIZED }

/**
 * Résultat d'analyse CFD. `executable` est **toujours faux** dans cette version : aucun signal
 * CFD ne peut déclencher de notification BUY/SELL ni d'ordre.
 */
data class CfdSignal(
    val symbol: String,
    val timeframe: Timeframe,
    val state: CfdSignalState,
    val direction: CfdDirection,
    val score: Int,
    val reasons: List<String>,
    val blockers: List<String>,
    val executable: Boolean = false,
) {
    val label: String
        get() = when (state) {
            CfdSignalState.WAIT -> "ATTENDRE"
            CfdSignalState.POTENTIAL -> "POTENTIEL"
            CfdSignalState.CONFIRMED -> "CONFIRMÉ"
            CfdSignalState.AUTHORIZED -> "AUTORISÉ"
        }
}
