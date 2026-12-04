package cn.xueba.client.core.ui

import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.LocalEventReporter
import org.junit.Assert.*
import org.junit.Test

class F02ParentGateTest {
    private var time = 100L
    private var saved = Attempts()
    private fun open() = ParentGate(saved, now = { time }, persist = { saved = it })

    @Test fun f02InstructionUsesThreeDistinctRandomDigits() {
        val instructions = (1..40).map { open().instruction }
        assertTrue(instructions.all { it.size == 3 && it.distinct() == it && it.all { n -> n in 1..9 } })
        assertTrue(instructions.distinct().size > 1)
    }

    @Test fun f02OnlyWholeCorrectSequenceVerifiesOnce() {
        val gate = open()
        val (a, b, c) = gate.instruction
        assertEquals(PressResult.Next, gate.press(a))
        assertEquals(1, gate.matched)
        assertEquals(PressResult.Next, gate.press(b))
        assertEquals(PressResult.Verified, gate.press(c))
        assertEquals(PressResult.Ignored, gate.press(a))
        assertEquals(Attempts(), saved)
    }

    @Test fun f02MistakeResetsProgressAndSurvivesDismiss() {
        val gate = open()
        gate.press(gate.instruction[0])
        assertEquals(PressResult.Wrong, gate.press(gate.instruction[0]))
        assertEquals(0, gate.matched)
        assertEquals(1, saved.failures)
        val reopened = open()
        val wrong = (1..9).first { it != reopened.instruction[0] }
        assertEquals(PressResult.Wrong, reopened.press(wrong))
        assertEquals(2, saved.failures)
        // A complete correct sequence clears failures from previous openings.
        val fresh = open()
        fresh.instruction.forEach { fresh.press(it) }
        assertEquals(Attempts(), saved)
    }

    @Test fun f02ThirdMistakeLocksAcrossDismissForThirtySeconds() {
        repeat(3) {
            val gate = open()
            val wrong = (1..9).first { it != gate.instruction[0] }
            gate.press(wrong)
        }
        val gate = open()
        assertEquals(30, gate.remainingSeconds())
        gate.instruction.forEach { assertEquals(PressResult.Ignored, gate.press(it)) }
        time += 29_999
        assertEquals(1, gate.remainingSeconds())
        time++
        assertEquals(0, gate.remainingSeconds())
        assertEquals(PressResult.Next, gate.press(gate.instruction.first()))
        assertEquals(Attempts(), saved)
    }

    @Test fun f02ExpiredLockIsClearedEvenWhenTimerFinishesWithoutAnotherTap() {
        val gate = open()
        val wrong = (1..9).first { it != gate.instruction.first() }
        repeat(3) { gate.press(wrong) }
        time += 30_000
        assertEquals(0, gate.remainingSeconds())
        assertEquals(Attempts(), saved)
        val reopened = open()
        val nextWrong = (1..9).first { it != reopened.instruction.first() }
        assertEquals(PressResult.Wrong, reopened.press(nextWrong))
        assertEquals(1, saved.failures)
    }

    @Test fun f02LayoutChangesAtExactDesignBoundary() {
        assertTrue(isCompactHeight(479, 480))
        assertFalse(isCompactHeight(480, 480))
    }

    @Test fun F10_gateOpeningWrongAttemptAndCompletedSequenceReportWithoutDigits() {
        val previous = Analytics.reporter
        val events = mutableListOf<String>()
        Analytics.reporter = LocalEventReporter(events::add)
        try {
            val gate = open()
            gate.press((1..9).first { it != gate.instruction.first() })
            gate.instruction.forEach { gate.press(it) }
            gate.press(gate.instruction.last())
            assertEquals(listOf("parent_verification_start", "parent_verification_fail", "parent_verification_pass"), events)
        } finally { Analytics.reporter = previous }
    }
}
