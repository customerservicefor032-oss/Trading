package com.goldsniper.pro.notify

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le défaut livré compte autant que le code : les alertes « potentiel » étaient coupées par
 * défaut en v2.0.1, ce qui expliquait l'absence de notification pour un BUY POTENTIEL affiché.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertPreferencesTest {

    private lateinit var context: Application

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
    }

    @Test
    fun a_fresh_install_has_every_category_enabled() {
        val policy = AlertPreferences(context).policy()

        assertTrue("interrupteur général", policy.analysisEnabled)
        assertTrue("BUY potentiel", policy.buyPotential)
        assertTrue("SELL potentiel", policy.sellPotential)
        assertTrue("BUY confirmé", policy.buyConfirmed)
        assertTrue("SELL confirmé", policy.sellConfirmed)
        assertTrue("risque refusé", policy.riskRefused)
    }

    @Test
    fun every_switch_is_persisted_independently() {
        AlertPreferences(context).apply {
            buyPotential = false
            sellConfirmed = false
            riskRefused = false
        }

        val reloaded = AlertPreferences(context)
        assertFalse(reloaded.buyPotential)
        assertFalse(reloaded.sellConfirmed)
        assertFalse(reloaded.riskRefused)
        assertTrue(reloaded.sellPotential)
        assertTrue(reloaded.buyConfirmed)
    }

    @Test
    fun the_quick_potential_switch_drives_both_directions() {
        val preferences = AlertPreferences(context)

        preferences.potentialAlertsEnabled = false
        assertFalse(preferences.buyPotential)
        assertFalse(preferences.sellPotential)

        preferences.potentialAlertsEnabled = true
        assertTrue(preferences.buyPotential)
        assertTrue(preferences.sellPotential)
    }

    @Test
    fun the_old_v2_0_1_setting_no_longer_silences_potentials() {
        // v2.0.1 écrivait ce booléen à false par défaut : il ne doit plus couper les potentiels.
        context.getSharedPreferences("alertes_analyse", android.content.Context.MODE_PRIVATE)
            .edit()
            .putBoolean("alertes_potentiel_actives", false)
            .commit()

        val policy = AlertPreferences(context).policy()

        assertTrue(policy.buyPotential)
        assertTrue(policy.sellPotential)
    }
}
