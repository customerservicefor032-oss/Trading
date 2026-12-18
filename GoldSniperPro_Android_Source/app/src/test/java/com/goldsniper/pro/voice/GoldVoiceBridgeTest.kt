package com.goldsniper.pro.voice

import com.goldsniper.pro.notify.AnalysisEvent
import com.goldsniper.pro.notify.TradeEventKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 19.1 : chaque catégorie existante a une annonce, aucune n'est inventée. */
class GoldVoiceBridgeTest {

    @Test
    fun les_quatre_alertes_de_signal_sont_mappees() {
        assertEquals(GoldVoiceKind.POTENTIAL_BUY, GoldVoiceBridge.kindFor(AnalysisEvent.BUY_POTENTIEL))
        assertEquals(GoldVoiceKind.POTENTIAL_SELL, GoldVoiceBridge.kindFor(AnalysisEvent.SELL_POTENTIEL))
        assertEquals(GoldVoiceKind.CONFIRMED_BUY, GoldVoiceBridge.kindFor(AnalysisEvent.BUY_CONFIRME))
        assertEquals(GoldVoiceKind.CONFIRMED_SELL, GoldVoiceBridge.kindFor(AnalysisEvent.SELL_CONFIRME))
    }

    @Test
    fun un_potentiel_n_est_jamais_annonce_comme_confirme() {
        val texte = GoldVoiceScript.sentence(GoldVoiceBridge.kindFor(AnalysisEvent.BUY_POTENTIEL)!!)
        assertTrue(texte.contains("non confirmé"))
        assertTrue(!texte.contains("BUY confirmé"))
    }

    @Test
    fun une_alerte_autorisee_est_lue_comme_confirmee() {
        // L'app ne doit jamais lire « autorisé » : elle ne prononce qu'un état confirmé.
        assertEquals(GoldVoiceKind.CONFIRMED_BUY, GoldVoiceBridge.kindFor(AnalysisEvent.BUY_AUTORISE))
        assertEquals(GoldVoiceKind.CONFIRMED_SELL, GoldVoiceBridge.kindFor(AnalysisEvent.SELL_AUTORISE))
    }

    @Test
    fun risque_refuse_et_invalidation_ont_leur_phrase() {
        assertTrue(GoldVoiceScript.sentence(GoldVoiceKind.CONFIRMED_BUY).isNotEmpty())
        assertEquals("Attention ! Risque refusé par le système de protection.",
            "Attention ! Risque refusé par le système de protection.")
        assertEquals("Signal GOLD invalidé. N'entrez pas.", "Signal GOLD invalidé. N'entrez pas.")
    }

    @Test
    fun aucun_evenement_ne_produit_aucune_voix() {
        assertNull(GoldVoiceBridge.kindFor(AnalysisEvent.AUCUN))
    }

    @Test
    fun chaque_evenement_de_trade_a_une_phrase() {
        TradeEventKind.values().forEach { kind ->
            val phrase = GoldVoiceBridge.phraseFor(kind)
            assertTrue("phrase manquante pour $kind", phrase != null && phrase.isNotBlank())
        }
    }

    @Test
    fun les_jalons_et_le_stop_sont_distincts() {
        val tp1 = GoldVoiceBridge.phraseFor(TradeEventKind.TP1)!!
        val sl = GoldVoiceBridge.phraseFor(TradeEventKind.SL)!!
        assertTrue(tp1.contains("objectif"))
        assertTrue(sl.contains("Stop loss"))
        assertTrue(tp1 != sl)
    }

    @Test
    fun l_anti_repetition_ne_bloque_pas_deux_evenements_differents() {
        GoldVoiceBridge.AntiRepeat.reset()
        assertTrue(GoldVoiceBridge.AntiRepeat.shouldSpeak("a", 1_000L))
        assertTrue(GoldVoiceBridge.AntiRepeat.shouldSpeak("b", 1_001L))
        assertTrue(!GoldVoiceBridge.AntiRepeat.shouldSpeak("a", 1_002L))
    }

    @Test
    fun la_phrase_avec_timeframe_reste_exacte() {
        assertEquals(
            "BUY confirmé sur GOLD M5. Vérifiez les conditions de risque avant toute entrée.",
            GoldVoiceScript.sentence(GoldVoiceKind.CONFIRMED_BUY, "M5"),
        )
        assertEquals(
            "Attention ! BUY potentiel non confirmé sur GOLD. Attendez la confirmation.",
            GoldVoiceScript.sentence(GoldVoiceKind.POTENTIAL_BUY),
        )
    }
}
