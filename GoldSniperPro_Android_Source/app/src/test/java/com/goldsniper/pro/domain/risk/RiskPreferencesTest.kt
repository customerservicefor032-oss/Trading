package com.goldsniper.pro.domain.risk

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RiskPreferencesTest {

    private val app: Application = ApplicationProvider.getApplicationContext()

    @Test
    fun les_valeurs_par_defaut_sont_50_usd_et_equilibre() {
        val prefs = RiskPreferences(app)
        assertEquals(50.0, prefs.capitalUsd, 1e-9)
        assertEquals(RiskProfile.EQUILIBRE, prefs.profile)
        assertEquals(0.50, prefs.budgetUsd(), 1e-9)
    }

    @Test
    fun le_capital_et_le_profil_sont_persistes() {
        RiskPreferences(app).apply {
            capitalUsd = 100.0
            profile = RiskProfile.DYNAMIQUE
        }
        val relu = RiskPreferences(app)
        assertEquals(100.0, relu.capitalUsd, 1e-9)
        assertEquals(RiskProfile.DYNAMIQUE, relu.profile)
        assertEquals(2.00, relu.budgetUsd(), 1e-9)
    }

    @Test
    fun un_capital_invalide_est_ignore() {
        val prefs = RiskPreferences(app)
        prefs.capitalUsd = 50.0
        prefs.capitalUsd = 0.0
        prefs.capitalUsd = -10.0
        assertEquals(50.0, prefs.capitalUsd, 1e-9)
    }

    @Test
    fun un_profil_inconnu_retombe_sur_equilibre() {
        assertEquals(RiskProfile.EQUILIBRE, RiskProfile.of(null))
        assertEquals(RiskProfile.EQUILIBRE, RiskProfile.of("INCONNU"))
        assertEquals(RiskProfile.CONSERVATEUR, RiskProfile.of("CONSERVATEUR"))
    }
}
