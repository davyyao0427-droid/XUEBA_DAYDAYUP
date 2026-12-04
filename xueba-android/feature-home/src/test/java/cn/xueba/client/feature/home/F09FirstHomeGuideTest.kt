package cn.xueba.client.feature.home

import org.junit.Assert.*
import org.junit.Test

class F09FirstHomeGuideTest {
    private var persisted: String? = null
    private fun restart() = FirstHomeGuide(persisted) { persisted = it }

    @Test fun F09_kill_after_receiving_balls_and_during_forest_preserves_parent_and_plan_tips() {
        restart().begin()
        val complete = restart()
        complete.arrive(full = true, parent = true)
        assertEquals(WelcomeStage.Offer, complete.stage)
        complete.openPreparation()
        assertEquals(WelcomeStage.Preparing, restart().stage)
        restart().enterForest()
        val returned = restart()
        returned.arrive(full = true, parent = true)
        assertEquals(WelcomeStage.Parent, returned.stage)
        returned.dismissParent()
        assertEquals(WelcomeStage.Plan, restart().stage)
        restart().dismissPlan()
        val later = restart()
        later.arrive(full = true, parent = true)
        assertEquals(WelcomeStage.None, later.stage)
    }

    @Test fun F09_control_skips_forest_and_existing_users_do_not_receive_grants_or_parent_onboarding() {
        val existing = restart()
        existing.arrive(full = true, parent = true)
        assertEquals(WelcomeStage.None, existing.stage)
        existing.begin()
        existing.arrive(full = false, parent = false)
        assertEquals(WelcomeStage.Plan, existing.stage)
    }
}
