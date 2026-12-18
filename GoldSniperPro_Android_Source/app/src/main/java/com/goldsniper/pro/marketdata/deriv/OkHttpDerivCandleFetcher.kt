package com.goldsniper.pro.marketdata.deriv

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Accès réel à l'API publique Deriv (aucun identifiant).
 *
 * Cause racine corrigée au LOT 18.4.1 : l'ancienne version appelait
 * `client.dispatcher.executorService.shutdown()` dans son `finally`. L'exécuteur était donc
 * détruit après la **première** requête, et toutes les suivantes échouaient avec
 * `RejectedExecutionException` (« executor rejected »). Le client vit maintenant aussi longtemps
 * que le fetcher ; il n'est jamais arrêté par une requête.
 */
class OkHttpDerivCandleFetcher(
    private val client: OkHttpClient = sharedClient(),
    private val url: String = DEFAULT_URL,
) : DerivCandleFetcher {

    override suspend fun fetch(
        symbol: String,
        granularitySeconds: Int,
        endEpoch: Long?,
        count: Int,
    ): List<DerivCandle> = withContext(Dispatchers.IO) {
        val payload = JSONObject()
            .put("ticks_history", symbol)
            .put("style", "candles")
            .put("granularity", granularitySeconds)
            .put("count", count)
            .put("end", endEpoch?.toString() ?: "latest")
            .put("req_id", 1)

        val latch = CountDownLatch(1)
        val result = AtomicReference<List<DerivCandle>?>(null)
        val failure = AtomicReference<DerivFetchException?>(null)

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(payload.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val json = JSONObject(text)
                if (json.has("error")) {
                    val err = json.getJSONObject("error")
                    failure.set(
                        DerivFetchException(
                            DerivFetchException.Kind.API,
                            "${err.optString("code", "?")} — ${err.optString("message", "erreur API")}",
                        )
                    )
                } else {
                    val candles = json.optJSONArray("candles")
                    result.set(
                        if (candles == null) emptyList() else buildList {
                            for (i in 0 until candles.length()) {
                                val c = candles.getJSONObject(i)
                                add(
                                    DerivCandle(
                                        epochSeconds = c.getLong("epoch"),
                                        open = c.getDouble("open"),
                                        high = c.getDouble("high"),
                                        low = c.getDouble("low"),
                                        close = c.getDouble("close"),
                                    )
                                )
                            }
                        }
                    )
                }
                webSocket.close(1000, null)
                latch.countDown()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                failure.set(DerivFetchException.classify(t))
                latch.countDown()
            }
        }

        val socket = try {
            client.newWebSocket(Request.Builder().url(url).build(), listener)
        } catch (e: Exception) {
            // C'est ici que « executor rejected » apparaissait : le diagnostic est désormais explicite.
            throw DerivFetchException.classify(e)
        }

        try {
            if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                socket.cancel()
                throw DerivFetchException(
                    DerivFetchException.Kind.TIMEOUT,
                    "aucune réponse en ${TIMEOUT_SECONDS}s ($symbol ${granularitySeconds}s)",
                )
            }
            failure.get()?.let { throw it }
            result.get() ?: emptyList()
        } finally {
            socket.close(1000, null)
            // AUCUN shutdown ici : le client est partagé et doit survivre à la requête.
        }
    }

    companion object {
        const val DEFAULT_URL = "wss://api.derivws.com/trading/v1/options/ws/public"
        private const val TIMEOUT_SECONDS = 45L

        private var shared: OkHttpClient? = null

        /** Un seul client pour toute l'application : sa durée de vie dépasse celle des requêtes. */
        @Synchronized
        fun sharedClient(): OkHttpClient =
            shared ?: OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build()
                .also { shared = it }
    }
}
