package cn.xueba.client.feature.practice

import cn.xueba.client.core.network.Settlement
import org.junit.Assert.*
import org.junit.Test

class F10ControlSettlementTest {
    @Test fun f10ControlResultsSuppressRewardPanelsAmountsAndSpriteActionsEvenForFullReceipts() {
        val paid = Settlement(true, 1.0, 4000, 100, 2, "companion", 1, 2, 0, 5,
            false, false, false, true, emptyList(), true)
        for (receipt in listOf(paid, paid.copy(maxLevel = true), paid.copy(spriteUnavailable = true),
            paid.copy(dailyCapReached = true), paid.copy(valid = false))) {
            for (type in listOf("dailyPk", "replayPk", "vocab", "onboarding")) {
                val display = resultDisplay(receipt, false, isVocab = type == "vocab", isOnboarding = type == "onboarding")
                assertFalse(display.showXp)
                assertFalse(display.showRewardPanel)
                assertNull(display.changeSprite)
                assertNull(display.message)
            }
        }
        assertTrue(resultDisplay(paid, true).showRewardPanel)
    }
}
