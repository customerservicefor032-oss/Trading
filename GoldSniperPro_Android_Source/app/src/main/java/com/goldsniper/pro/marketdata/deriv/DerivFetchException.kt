package com.goldsniper.pro.marketdata.deriv

import java.util.concurrent.RejectedExecutionException

/**
 * Erreur de récupération typée. Une erreur d'exécuteur n'est PAS une erreur réseau :
 * les confondre a masqué un bug réel (LOT 18.4.1).
 */
class DerivFetchException(
    val kind: Kind,
    message: String,
    cause: Throwable? = null,
) : Exception(message, cause) {

    enum class Kind { CONNECTION, TIMEOUT, WEBSOCKET, API, EXECUTOR }

    val label: String
        get() = when (kind) {
            Kind.CONNECTION -> "connexion"
            Kind.TIMEOUT -> "délai dépassé"
            Kind.WEBSOCKET -> "websocket"
            Kind.API -> "API"
            Kind.EXECUTOR -> "exécuteur"
        }

    companion object {
        fun classify(t: Throwable): DerivFetchException = when {
            t is DerivFetchException -> t
            t is RejectedExecutionException ->
                DerivFetchException(Kind.EXECUTOR, "executor rejected (${t.message})", t)
            t is java.net.SocketTimeoutException || t is java.io.InterruptedIOException ->
                DerivFetchException(Kind.TIMEOUT, t.message ?: "délai dépassé", t)
            t is java.net.UnknownHostException || t is java.net.ConnectException ->
                DerivFetchException(Kind.CONNECTION, t.message ?: "connexion impossible", t)
            else -> DerivFetchException(Kind.WEBSOCKET, t.message ?: t::class.simpleName.orEmpty(), t)
        }
    }
}
