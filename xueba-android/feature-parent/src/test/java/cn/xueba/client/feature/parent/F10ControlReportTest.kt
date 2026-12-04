package cn.xueba.client.feature.parent

import cn.xueba.client.core.network.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F10ControlReportTest {
    @Test fun f10BothReportPeriodsRetainStudyMetricsWithoutDisclosingOrFetchingCompanions() = runBlocking {
        val full = ProfileApi.fake(FakeScenario.RETURNING)
        val original = full.report()
        assertTrue(original.last7Days.topCompanions.isNotEmpty())
        var inventoryReads = 0
        val source = object : ProfileApi by full {
            override suspend fun sprites(): SpriteList {
                inventoryReads++
                return full.sprites()
            }
        }
        val model = ParentReportModel(source, companionsEnabled = false)
        model.load()
        assertNull(model.error)
        for (period in ReportPeriod.entries) {
            model.select(period)
            val page = requireNotNull(model.page)
            val expected = if (period == ReportPeriod.Today) original.today else original.last7Days
            assertEquals(expected.studyMs, page.selected.studyMs)
            assertEquals(expected.questionCount, page.selected.questionCount)
            assertEquals(original.topMistakes, page.mistakes)
            assertTrue(page.selected.newSprites.isEmpty())
            assertTrue(page.companions.isEmpty())
        }
        assertEquals(0, inventoryReads)
    }
}
