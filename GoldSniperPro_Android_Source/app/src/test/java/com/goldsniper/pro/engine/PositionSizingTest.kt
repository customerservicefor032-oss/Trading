package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PositionSizingTest {

    @Test
    fun minimumLotWouldExceedRiskBudget() {
        // Capital 50 USD, risque 0,5 % = 0,25 USD, stop à 1,16 USD/once.
        val plan = PositionSizing.plan(capitalUsd = 50.0, riskPercent = 0.5, riskPerUnit = 1.1591)
        assertEquals(0.25, plan.riskBudgetUsd, 1e-9)
        assertEquals(115.91, plan.riskPerLotUsd, 1e-6)
        assertNull("Le volume minimum ne doit jamais être forcé", plan.lots)
        assertFalse(plan.isTradeable)
        assertTrue(plan.message.contains("Volume minimum"))
        assertTrue(plan.minVolumeRiskUsd > plan.riskBudgetUsd)
    }

    @Test
    fun volumeComputedWhenBudgetAllowsIt() {
        val plan = PositionSizing.plan(capitalUsd = 100_000.0, riskPercent = 1.0, riskPerUnit = 1.0)
        assertEquals(1000.0, plan.riskBudgetUsd, 1e-9)
        assertEquals(100.0, plan.riskPerLotUsd, 1e-9)
        assertEquals(10.0, plan.lots!!, 1e-9)
        assertTrue(plan.isTradeable)
    }

    @Test
    fun volumeIsRoundedDownToStep() {
        val plan = PositionSizing.plan(capitalUsd = 1_000.0, riskPercent = 1.0, riskPerUnit = 2.7)
        assertEquals(10.0, plan.riskBudgetUsd, 1e-9)
        assertEquals(0.037, plan.rawLots, 1e-3)
        assertEquals("Arrondi vers le bas au pas de 0,01", 0.03, plan.lots!!, 1e-9)
        assertTrue(plan.lots!! * plan.riskPerLotUsd <= plan.riskBudgetUsd)
    }

    @Test
    fun invalidInputsProduceNoVolume() {
        assertNull(PositionSizing.plan(0.0, 0.5, 1.0).lots)
        assertNull(PositionSizing.plan(50.0, 0.5, 0.0).lots)
        assertNull(PositionSizing.plan(50.0, 0.0, 1.0).lots)
    }

    @Test
    fun contractSizeMatchesGoldConvention() {
        // 1 lot XAUUSD = 100 onces : un stop de 2 USD/once risque 200 USD par lot.
        val plan = PositionSizing.plan(capitalUsd = 10_000.0, riskPercent = 2.0, riskPerUnit = 2.0)
        assertEquals(200.0, plan.riskPerLotUsd, 1e-9)
        assertEquals(1.0, plan.lots!!, 1e-9)
    }
}
