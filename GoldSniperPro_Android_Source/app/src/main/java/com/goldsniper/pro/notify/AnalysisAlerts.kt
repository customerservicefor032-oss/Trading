package com.goldsniper.pro.notify

import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import java.util.Locale

/** Événement d'alerte, un par transition réellement nouvelle. */
enum class AnalysisEvent(val label: String) {
    BUY_POTENTIEL("BUY POTENTIEL"),
    SELL_POTENTIEL("SELL POTENTIEL"),
    BUY_CONFIRME("BUY CONFIRMÉ"),
    SELL_CONFIRME("SELL CONFIRMÉ"),
    BUY_AUTORISE("BUY AUTORISÉ"),
    SELL_AUTORISE("SELL AUTORISÉ"),
    RISQUE_REFUSE("RISQUE REFUSÉ"),
    INVALIDATION("Signal invalidé"),
    AUCUN("—"),
}

/** Décision d'alerte : ce qui doit être notifié, et pourquoi rien ne l'est sinon. */
data class AnalysisAlert(
    val event: AnalysisEvent,
    val mode: AnalysisMode,
    val title: String,
    val body: String,
    /** Identité de l'alerte : une par événement et par signal, jamais deux fois la même. */
    val signature: String,
    /** Motif lisible quand aucune alerte n'est émise. */
    val reason: String = "",
) {
    val notify: Boolean get() = event != AnalysisEvent.AUCUN
}

/**
 * Anti-répétition et rédaction des alertes d'analyse.
 *
 * Une notification n'est émise que lorsqu'une **transition** apparaît : la signature
 * `mode | état | direction` change. Deux bougies successives dans le même état ne notifient
 * donc rien, même si le prix a bougé.
 *
 * Un signal confirmé mais bloqué par le budget de risque (0,25 USD) n'est jamais présenté
 * comme une entrée : il devient un événement `RISQUE_REFUSE`, avec son propre interrupteur.
 */
object AnalysisAlerts {

    fun signature(snapshot: AnalysisSnapshot): String =
        "${snapshot.mode}|${snapshot.state}|${snapshot.direction}"

    fun decide(
        current: AnalysisSnapshot?,
        previous: AnalysisSnapshot?,
        policy: AlertPolicy = AlertPolicy.PAR_DEFAUT,
    ): AnalysisAlert {
        val mode = current?.mode ?: previous?.mode ?: AnalysisMode.M5_SCALPING
        if (current == null) {
            return none(mode, "Aucune analyse disponible.")
        }
        if (current.triggerCandleEpoch == null) {
            return none(mode, "Données insuffisantes : aucune alerte.")
        }
        // Anti-répétition : tant que la signature (mode | état | direction) ne change pas,
        // aucune nouvelle alerte n'est émise, même sur une nouvelle bougie.
        if (previous != null &&
            previous.mode == current.mode &&
            signature(previous) == signature(current)
        ) {
            return none(mode, "État inchangé : pas de répétition.")
        }

        val previousWasActionable = previous?.isActionable == true ||
            previous?.state == AnalysisState.POTENTIEL
        val signature = current.alertKey()
        val blocked = current.state == AnalysisState.CONFIRME && current.executionBlocked

        if (current.state == AnalysisState.CONFIRME && !blocked) {
            // Technique confirmée. La permission vient du RiskGate : sans verdict de risque,
            // le signal reste CONFIRMÉ (à vérifier), jamais AUTORISÉ.
            val authorised = current.riskStatus == "AUTORISE"
            val event = when {
                authorised && current.direction == AnalysisDirection.BUY -> AnalysisEvent.BUY_AUTORISE
                authorised -> AnalysisEvent.SELL_AUTORISE
                current.direction == AnalysisDirection.BUY -> AnalysisEvent.BUY_CONFIRME
                else -> AnalysisEvent.SELL_CONFIRME
            }
            val headline = if (authorised) {
                "AUTORISÉ — risque ${risk(current)} : entrée manuelle possible"
            } else {
                "CONFIRMÉ — entrée manuelle à recaler sur MT5, risque à vérifier"
            }
            return gated(
                event = event,
                mode = current.mode,
                policy = policy,
                title = "${event.label} — ${current.mode.entryLabel}",
                body = body(current, headline),
                signature = signature,
            )
        }

        if (blocked) {
            return gated(
                event = AnalysisEvent.RISQUE_REFUSE,
                mode = current.mode,
                policy = policy,
                title = "${AnalysisEvent.RISQUE_REFUSE.label} — ${current.mode.entryLabel}",
                body = body(
                    current,
                    "CONFIRMÉ mais NON EXÉCUTABLE — le lot minimum dépasse le budget de " +
                        "${budget(current)} : aucune entrée, ne rien recopier sur MT5",
                ),
                signature = signature,
            )
        }

        if (previousWasActionable && current.state == AnalysisState.ATTENDRE) {
            return gated(
                event = AnalysisEvent.INVALIDATION,
                mode = current.mode,
                policy = policy,
                title = "${AnalysisEvent.INVALIDATION.label} — ${current.mode.entryLabel}",
                body = body(current, current.reasons.firstOrNull() ?: "Conditions perdues."),
                signature = signature,
            )
        }

        if (current.state == AnalysisState.POTENTIEL) {
            val event = if (current.direction == AnalysisDirection.BUY) {
                AnalysisEvent.BUY_POTENTIEL
            } else {
                AnalysisEvent.SELL_POTENTIEL
            }
            return gated(
                event = event,
                mode = current.mode,
                policy = policy,
                title = "${event.label} — ${current.mode.entryLabel}",
                body = body(current, "POTENTIEL — non confirmé, NE PAS EXÉCUTER"),
                signature = signature,
            )
        }

        return none(mode, "Transition sans alerte.")
    }

    /** Risque réel autorisé, en USD et en pourcentage du capital. */
    private fun risk(snapshot: AnalysisSnapshot): String {
        val usd = snapshot.riskUsd ?: return "non chiffré"
        val percent = snapshot.riskPercent?.let { String.format(Locale.FRANCE, "%.2f %%", it) } ?: "?"
        return "${format(usd)} USD ($percent du capital)"
    }

    /** Budget de risque réel de l'analyse, jamais un chiffre recopié à la main. */
    private fun budget(snapshot: AnalysisSnapshot): String =
        snapshot.levels?.riskBudgetUsd?.let { "${format(it)} USD" } ?: "0,25 USD"

    private fun gated(
        event: AnalysisEvent,
        mode: AnalysisMode,
        policy: AlertPolicy,
        title: String,
        body: String,
        signature: String,
    ): AnalysisAlert = if (policy.allows(event)) {
        AnalysisAlert(event, mode, title, body, signature)
    } else {
        none(mode, "Catégorie désactivée dans les réglages : ${event.label}.")
    }

    /**
     * Corps de la notification : mode, statut, direction, prix, score et niveaux.
     * Chaque ligne est facultative : rien n'est inventé quand la donnée manque.
     */
    private fun body(snapshot: AnalysisSnapshot, headline: String): String {
        val price = snapshot.price?.let { format(it) } ?: "—"
        val levels = snapshot.levels
        val lines = mutableListOf<String>()
        lines += headline
        lines += "Mode ${snapshot.mode.label} (entrée ${snapshot.mode.entryLabel}, " +
            "confirmation ${snapshot.mode.confirmLabel}, contexte ${snapshot.mode.contextLabel})"
        lines += "Direction ${snapshot.direction.label} · Statut ${snapshot.state.label} · " +
            "Score ${snapshot.score}/100"
        lines += "Prix $price USD"
        if (levels != null) {
            lines += "Entrée ${format(levels.entryLow)}–${format(levels.entryHigh)} · " +
                "SL ${format(levels.stopLoss)}"
            lines += "TP1 ${format(levels.tp1)} · TP2 ${format(levels.tp2)} · TP3 ${format(levels.tp3)}"
        } else {
            lines += "Niveaux non calculés"
        }
        snapshot.reasons.firstOrNull()?.takeIf { it.isNotBlank() }?.let { lines += it }
        return lines.joinToString("\n")
    }

    private fun format(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)

    private fun none(mode: AnalysisMode, reason: String) = AnalysisAlert(
        event = AnalysisEvent.AUCUN,
        mode = mode,
        title = "",
        body = reason,
        signature = "",
        reason = reason,
    )
}
