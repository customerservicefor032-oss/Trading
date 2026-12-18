package com.goldsniper.pro.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 19.0 : phrases exactes, anti-répétition, alertes de test non déguisées. */
class GoldVoiceTest {

    @Test
    fun les_quatre_phrases_sont_exactes() {
        assertEquals(
            "Attention ! BUY potentiel non confirmé sur GOLD M5. Attendez la confirmation.",
            GoldVoiceScript.sentence(GoldVoiceKind.POTENTIAL_BUY, "M5", isTest = false),
        )
        assertEquals(
            "Attention ! SELL potentiel non confirmé sur GOLD M5. Attendez la confirmation.",
            GoldVoiceScript.sentence(GoldVoiceKind.POTENTIAL_SELL, "M5", isTest = false),
        )
        assertEquals(
            "BUY confirmé sur GOLD M5. Vérifiez les conditions de risque avant toute entrée.",
            GoldVoiceScript.sentence(GoldVoiceKind.CONFIRMED_BUY, "M5", isTest = false),
        )
        assertEquals(
            "SELL confirmé sur GOLD M5. Vérifiez les conditions de risque avant toute entrée.",
            GoldVoiceScript.sentence(GoldVoiceKind.CONFIRMED_SELL, "M5", isTest = false),
        )
    }

    @Test
    fun un_potentiel_reste_annonce_comme_non_confirme() {
        val texte = GoldVoiceScript.sentence(GoldVoiceKind.POTENTIAL_BUY, "M15", isTest = false)
        assertTrue(texte.contains("non confirmé"))
        assertTrue(texte.contains("Attendez la confirmation"))
        assertTrue(!texte.contains("BUY confirmé sur"))
    }

    @Test
    fun une_alerte_de_test_est_annoncee_comme_telle() {
        val texte = GoldVoiceScript.sentence(GoldVoiceKind.CONFIRMED_BUY, "M5", isTest = true)
        assertTrue(texte.startsWith("Alerte de test."))
    }

    @Test
    fun aucun_signal_ne_declenche_aucune_voix() {
        val announcer = VoiceAnnouncer()
        assertNull(announcer.onSignal(null, "M5", isTest = false, nowMillis = 1_000L))
    }

    @Test
    fun pas_de_repetition_pour_un_meme_signal() {
        val announcer = VoiceAnnouncer(cooldownMillis = 90_000)
        val premier = announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", false, 1_000L)
        val second = announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", false, 60_000L)
        val apresDelai = announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", false, 200_000L)

        assertTrue(premier != null)
        assertNull("répétition interdite avant le délai", second)
        assertTrue("nouvelle annonce autorisée après le délai", apresDelai != null)
    }

    @Test
    fun un_autre_timeframe_n_est_pas_bloque() {
        val announcer = VoiceAnnouncer()
        assertTrue(announcer.onSignal(GoldVoiceKind.CONFIRMED_SELL, "M5", false, 1_000L) != null)
        assertTrue(announcer.onSignal(GoldVoiceKind.CONFIRMED_SELL, "M15", false, 1_001L) != null)
    }

    @Test
    fun la_voix_desactivee_ne_prononce_rien() {
        val announcer = VoiceAnnouncer()
        assertNull(announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", false, 1_000L, enabled = false))
    }

    @Test
    fun une_alerte_de_test_et_un_vrai_signal_sont_dissocies() {
        val announcer = VoiceAnnouncer()
        val test = announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", isTest = true, nowMillis = 1_000L)
        val reel = announcer.onSignal(GoldVoiceKind.CONFIRMED_BUY, "M5", isTest = false, nowMillis = 1_001L)
        assertTrue(test!!.startsWith("Alerte de test."))
        assertTrue(!reel!!.startsWith("Alerte de test."))
    }
}
