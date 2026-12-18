package com.goldsniper.pro.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.db.JournalRepository
import com.goldsniper.pro.domain.journal.JournalStats
import com.goldsniper.pro.domain.journal.ManualTradeRecord
import com.goldsniper.pro.domain.journal.SignalRecord
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class JournalViewModel(application: Application) : AndroidViewModel(application) {

    private val repository = JournalRepository(JournalDatabase.get(application))

    val signals: StateFlow<List<SignalRecord>> = repository.observeSignals()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val manualTrades: StateFlow<List<ManualTradeRecord>> = repository.observeManualTrades()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val stats: StateFlow<JournalStats> = signals
        .map { JournalStats.from(it) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), JournalStats())

    private val _message = MutableStateFlow<String?>(null)
    val message: StateFlow<String?> = _message.asStateFlow()

    fun consumeMessage() {
        _message.value = null
    }

    /** Enregistre une position réellement ouverte sur MT5 (saisie manuelle). */
    fun markExecuted(record: SignalRecord, entryPrice: Double, volumeLots: Double) {
        viewModelScope.launch {
            runCatching {
                repository.registerManualExecution(
                    signalId = record.id,
                    symbol = record.symbol,
                    direction = record.direction,
                    entryPrice = entryPrice,
                    stopLoss = record.stopLoss,
                    volumeLots = volumeLots,
                    openedAtEpochSeconds = System.currentTimeMillis() / 1000,
                    note = "Saisie manuelle après exécution sur MT5",
                )
            }.onSuccess {
                _message.value = "Position manuelle enregistrée. Aucun résultat n'est calculé avant la saisie du prix de sortie."
            }.onFailure {
                _message.value = "Saisie refusée : ${it.message}"
            }
        }
    }

    /** Clôture avec un prix de sortie réel saisi par l'utilisateur. */
    fun closeTrade(trade: ManualTradeRecord, exitPrice: Double) {
        viewModelScope.launch {
            val result = repository.closeManualTrade(
                tradeId = trade.id,
                exitPrice = exitPrice,
                closedAtEpochSeconds = System.currentTimeMillis() / 1000,
            )
            _message.value = if (result == null) {
                "Prix de sortie invalide : aucun résultat enregistré."
            } else {
                "Position clôturée : ${String.format(java.util.Locale.FRANCE, "%+.2f", result)} R."
            }
        }
    }
}
