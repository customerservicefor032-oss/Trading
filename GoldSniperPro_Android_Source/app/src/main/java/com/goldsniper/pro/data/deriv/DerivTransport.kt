package com.goldsniper.pro.data.deriv

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/** Abstraction du transport, pour pouvoir rejouer des trames sans réseau dans les tests. */
interface DerivTransport {

    interface Listener {
        fun onOpen()
        fun onText(text: String)
        fun onFailure(error: Throwable)
        fun onClosed(code: Int, reason: String)
    }

    fun open(url: String, listener: Listener)
    fun send(payload: String)
    fun close()
}

/** Implémentation OkHttp : ping applicatif pour détecter les coupures silencieuses. */
class OkHttpDerivTransport(private val client: OkHttpClient = defaultClient()) : DerivTransport {

    private var socket: WebSocket? = null

    override fun open(url: String, listener: DerivTransport.Listener) {
        val request = Request.Builder().url(url).build()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = listener.onOpen()

            override fun onMessage(webSocket: WebSocket, text: String) = listener.onText(text)

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) =
                listener.onFailure(t)

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) =
                listener.onClosed(code, reason)
        })
    }

    override fun send(payload: String) {
        socket?.send(payload)
    }

    override fun close() {
        socket?.close(NORMAL_CLOSURE, "arrêt")
        socket = null
    }

    companion object {
        private const val NORMAL_CLOSURE = 1000

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .pingInterval(20, TimeUnit.SECONDS)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }
}
