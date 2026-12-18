package com.goldsniper.pro.notify

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Décision de demande de permission : le défaut d'origine était de ne jamais la demander,
 * donc de bloquer toutes les alertes sur Android 13+.
 */
class NotificationPermissionTest {

    @Test
    fun android13WithoutPermissionAsksOnce() {
        assertTrue(NotificationPermission.shouldRequest(sdkInt = 33, granted = false, alreadyRequestedThisSession = false))
        assertTrue(NotificationPermission.shouldRequest(sdkInt = 34, granted = false, alreadyRequestedThisSession = false))
    }

    @Test
    fun anAlreadyGrantedPermissionIsNotRequestedAgain() {
        assertFalse(NotificationPermission.shouldRequest(sdkInt = 34, granted = true, alreadyRequestedThisSession = false))
    }

    @Test
    fun theUserIsNotAskedTwicePerLaunch() {
        assertFalse(NotificationPermission.shouldRequest(sdkInt = 34, granted = false, alreadyRequestedThisSession = true))
    }

    @Test
    fun beforeAndroid13ThereIsNothingToAsk() {
        assertFalse(NotificationPermission.shouldRequest(sdkInt = 32, granted = false, alreadyRequestedThisSession = false))
    }

    @Test
    fun theExplanationNamesTheConsequence() {
        val text = NotificationPermission.explainMissingPermission()
        assertTrue(text.contains("BUY/SELL"))
        assertTrue(text.contains("journal"))
    }
}
