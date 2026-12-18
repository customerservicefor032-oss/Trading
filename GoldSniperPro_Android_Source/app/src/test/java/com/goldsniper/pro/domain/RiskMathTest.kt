package com.goldsniper.pro.domain

import org.junit.Assert.assertEquals
import org.junit.Test

class RiskMathTest {

    @Test
    fun defaultSettingsRiskIsQuarterDollar() {
        assertEquals(0.25, RiskMath.riskAmountUsd("50", "0.5"), 1e-9)
    }

    @Test
    fun riskScalesWithCapital() {
        assertEquals(1.0, RiskMath.riskAmountUsd("200", "0.5"), 1e-9)
    }

    @Test
    fun invalidInputFallsBackToZero() {
        assertEquals(0.0, RiskMath.riskAmountUsd("abc", "0.5"), 1e-9)
        assertEquals(0.0, RiskMath.riskAmountUsd("50", ""), 1e-9)
    }

    @Test
    fun emptyCapitalGivesZero() {
        assertEquals(0.0, RiskMath.riskAmountUsd("", "1"), 1e-9)
    }
}
