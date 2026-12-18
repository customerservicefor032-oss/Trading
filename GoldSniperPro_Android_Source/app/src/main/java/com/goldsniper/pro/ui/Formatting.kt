package com.goldsniper.pro.ui

import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.label
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val clockFormatter: DateTimeFormatter =
    DateTimeFormatter.ofPattern("HH:mm:ss", Locale.FRANCE).withZone(ZoneId.systemDefault())

/** Heure locale de réception d'une cotation, jamais une heure inventée. */
fun formatClock(epochSeconds: Long): String = clockFormatter.format(Instant.ofEpochSecond(epochSeconds))

private val dateTimeFormatter: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm", Locale.FRANCE).withZone(ZoneId.systemDefault())

/** Date et heure locales d'un enregistrement du journal. */
fun formatDateTime(epochSeconds: Long): String =
    dateTimeFormatter.format(Instant.ofEpochSecond(epochSeconds))

fun connectionLabel(state: ConnectionState): String = state.label

fun formatPrice(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)

fun formatSpread(value: Double?): String =
    if (value == null) "—" else String.format(Locale.FRANCE, "%.2f", value)
