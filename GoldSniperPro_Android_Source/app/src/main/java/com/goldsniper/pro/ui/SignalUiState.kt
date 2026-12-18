package com.goldsniper.pro.ui

import com.goldsniper.pro.engine.RefusalCode
import com.goldsniper.pro.engine.RefusalDetail
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalProgress

/** Ce que l'interface affiche au sujet du moteur : un signal suivi, ou les raisons de son absence. */
data class SignalUiState(
    val signal: Signal? = null,
    val progress: SignalProgress? = null,
    val reasons: List<String> = emptyList(),
    /** Barrière qui a bloqué la dernière évaluation, quand il n'y a pas de signal. */
    val refusalCode: RefusalCode? = null,
    /** Chiffres exacts du refus (ATR, bande, spread, ADX, RSI, score). */
    val refusalDetail: RefusalDetail? = null,
)
