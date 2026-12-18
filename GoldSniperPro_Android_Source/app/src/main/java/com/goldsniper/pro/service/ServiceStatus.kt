package com.goldsniper.pro.service

import android.content.Context
import java.util.Locale

/**
 * Trace de vie du service de surveillance.
 *
 * Android peut tuer un service de premier plan sans prévenir (optimisation de batterie,
 * pression mémoire, constructeur agressif). Le service écrit un battement de cœur ; au
 * retour dans l'application, l'absence de battement récent sans arrêt demandé par
 * l'utilisateur signale une interruption système. Aucune reprise automatique n'est
 * tentée : c'est l'utilisateur qui redémarre.
 */
interface ServiceStatusStorage {
    fun getLong(key: String): Long?
    fun putLong(key: String, value: Long)
    fun getInt(key: String): Int
    fun putInt(key: String, value: Int)
}

data class ServiceSnapshot(
    val starts: Int = 0,
    val lastStart: Long? = null,
    val lastHeartbeat: Long? = null,
    val lastUserStop: Long? = null,
)

enum class ServiceVerdict {
    RUNNING,
    NEVER_STARTED,
    STOPPED_BY_USER,
    KILLED_BY_SYSTEM,
    STOPPING,
}

data class ServiceDiagnosis(
    val verdict: ServiceVerdict,
    val snapshot: ServiceSnapshot,
)

class ServiceStatusStore(private val storage: ServiceStatusStorage) {

    fun snapshot(): ServiceSnapshot = ServiceSnapshot(
        starts = storage.getInt(KEY_STARTS),
        lastStart = storage.getLong(KEY_LAST_START),
        lastHeartbeat = storage.getLong(KEY_LAST_HEARTBEAT),
        lastUserStop = storage.getLong(KEY_LAST_USER_STOP),
    )

    fun markStarted(atEpochSeconds: Long): ServiceSnapshot {
        val snapshot = snapshot()
        storage.putInt(KEY_STARTS, snapshot.starts + 1)
        storage.putLong(KEY_LAST_START, atEpochSeconds)
        storage.putLong(KEY_LAST_HEARTBEAT, atEpochSeconds)
        return snapshot()
    }

    fun heartbeat(atEpochSeconds: Long) {
        storage.putLong(KEY_LAST_HEARTBEAT, atEpochSeconds)
    }

    fun markUserStopped(atEpochSeconds: Long) {
        storage.putLong(KEY_LAST_USER_STOP, atEpochSeconds)
    }

    /**
     * Verdict affiché dans le diagnostic.
     *
     * [heartbeatTimeoutSeconds] laisse au système le temps de notifier une coupure :
     * en dessous, on considère le service encore en cours de démarrage ou d'arrêt.
     */
    fun diagnose(
        nowEpochSeconds: Long,
        running: Boolean,
        heartbeatTimeoutSeconds: Long = 180,
    ): ServiceDiagnosis {
        val snapshot = snapshot()
        val verdict = when {
            running -> ServiceVerdict.RUNNING
            snapshot.lastHeartbeat == null -> ServiceVerdict.NEVER_STARTED
            snapshot.lastUserStop != null && snapshot.lastUserStop >= (snapshot.lastHeartbeat ?: 0) ->
                ServiceVerdict.STOPPED_BY_USER
            nowEpochSeconds - snapshot.lastHeartbeat > heartbeatTimeoutSeconds -> ServiceVerdict.KILLED_BY_SYSTEM
            else -> ServiceVerdict.STOPPING
        }
        return ServiceDiagnosis(verdict, snapshot)
    }

    private companion object {
        const val KEY_STARTS = "starts"
        const val KEY_LAST_START = "last_start"
        const val KEY_LAST_HEARTBEAT = "last_heartbeat"
        const val KEY_LAST_USER_STOP = "last_user_stop"
    }
}

/** Stockage réel : SharedPreferences, sans dépendance à l'interface. */
class PrefsServiceStatusStorage(context: Context) : ServiceStatusStorage {
    private val prefs = context.applicationContext.getSharedPreferences("service_status", Context.MODE_PRIVATE)

    override fun getLong(key: String): Long? = if (prefs.contains(key)) prefs.getLong(key, 0) else null
    override fun putLong(key: String, value: Long) = prefs.edit().putLong(key, value).apply()
    override fun getInt(key: String): Int = prefs.getInt(key, 0)
    override fun putInt(key: String, value: Int) = prefs.edit().putInt(key, value).apply()
}

/** Libellé lisible d'un verdict, avec l'heure quand elle est connue. */
fun ServiceDiagnosis.describe(): String = when (verdict) {
    ServiceVerdict.RUNNING -> "Service actif"
    ServiceVerdict.NEVER_STARTED -> "Jamais démarré"
    ServiceVerdict.STOPPED_BY_USER ->
        "Arrêté par toi à ${clock(snapshot.lastUserStop)}"
    ServiceVerdict.KILLED_BY_SYSTEM ->
        "Interrompu par Android après ${clock(snapshot.lastHeartbeat)} (dernier battement)"
    ServiceVerdict.STOPPING -> "Arrêt en cours"
}

private fun clock(epochSeconds: Long?): String {
    if (epochSeconds == null) return "—"
    val format = java.text.SimpleDateFormat("HH:mm:ss", Locale.FRANCE)
    return format.format(java.util.Date(epochSeconds * 1000))
}
