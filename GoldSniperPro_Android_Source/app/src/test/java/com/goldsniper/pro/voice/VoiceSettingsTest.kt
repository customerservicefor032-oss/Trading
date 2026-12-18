package com.goldsniper.pro.voice

import com.goldsniper.pro.notify.AnalysisEvent
import com.goldsniper.pro.notify.TradeEventKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 19.2 : cinq reglages, persistance, gating par categorie. */
class VoiceSettingsTest {

    @Test
    fun tout_est_actif_par_defaut() {
        val s = VoiceSettings()
        assertTrue(s.enabled)
        VoiceCategory.values().forEach { assertTrue(s.allows(it)) }
        assertEquals(1.0f, s.rate)
    }

    @Test
    fun desactiver_la_voix_coupe_toutes_les_categories() {
        val s = VoiceSettings(enabled = false)
        VoiceCategory.values().forEach { assertFalse(s.allows(it)) }
    }

    @Test
    fun chaque_categorie_se_desactive_independamment() {
        VoiceCategory.values().forEach { cat ->
            val s = when (cat) {
                VoiceCategory.POTENTIAL -> VoiceSettings(potential = false)
                VoiceCategory.CONFIRMED -> VoiceSettings(confirmed = false)
                VoiceCategory.RISK -> VoiceSettings(risk = false)
                VoiceCategory.TECHNICAL -> VoiceSettings(technical = false)
            }
            assertFalse(cat.toString(), s.allows(cat))
            VoiceCategory.values().filter { it != cat }.forEach {
                assertTrue(it.toString(), s.allows(it))
            }
        }
    }

    @Test
    fun la_vitesse_est_bornee() {
        assertEquals(0.5f, VoiceSettings().withRate(0.1f).rate)
        assertEquals(1.5f, VoiceSettings().withRate(3.0f).rate)
        assertEquals(1.2f, VoiceSettings().withRate(1.2f).rate)
    }

    @Test
    fun les_reglages_survivent_a_un_redemarrage() {
        val store = InMemoryVoiceSettingsStore()
        VoiceSettingsHolder.store = store
        VoiceSettingsHolder.update { it.copy(enabled = true, potential = false, rate = 1.3f) }

        val relu = store.load()
        assertTrue(relu.enabled)
        assertFalse(relu.potential)
        assertEquals(1.3f, relu.rate)
    }

    @Test
    fun les_evenements_sont_ranges_dans_la_bonne_categorie() {
        assertEquals(VoiceCategory.POTENTIAL, GoldVoiceBridge.categoryFor(AnalysisEvent.BUY_POTENTIEL))
        assertEquals(VoiceCategory.CONFIRMED, GoldVoiceBridge.categoryFor(AnalysisEvent.SELL_CONFIRME))
        assertEquals(VoiceCategory.RISK, GoldVoiceBridge.categoryFor(AnalysisEvent.RISQUE_REFUSE))
        assertEquals(VoiceCategory.RISK, GoldVoiceBridge.categoryFor(TradeEventKind.SL))
        assertEquals(VoiceCategory.TECHNICAL, GoldVoiceBridge.categoryFor(TradeEventKind.TP2))
        assertEquals(VoiceCategory.CONFIRMED, GoldVoiceBridge.categoryFor(TradeEventKind.NEW_SIGNAL))
    }

    @Test
    fun couper_une_categorie_ne_touche_pas_les_autres_evenements() {
        val sansRisque = VoiceSettings(risk = false)
        assertFalse(sansRisque.allows(GoldVoiceBridge.categoryFor(AnalysisEvent.RISQUE_REFUSE)))
        assertTrue(sansRisque.allows(GoldVoiceBridge.categoryFor(AnalysisEvent.BUY_CONFIRME)))
        assertTrue(sansRisque.allows(GoldVoiceBridge.categoryFor(AnalysisEvent.BUY_POTENTIEL)))
    }
}
