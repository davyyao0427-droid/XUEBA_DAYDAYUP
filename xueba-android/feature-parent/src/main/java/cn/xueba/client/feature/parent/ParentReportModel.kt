package cn.xueba.client.feature.parent

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import cn.xueba.client.core.network.ParentReport
import cn.xueba.client.core.network.Analytics
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.network.Sprite
import cn.xueba.client.core.network.studyOnly
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException

internal enum class ReportPeriod { Today, Week }

internal data class ReportTime(val hours: Long, val minutes: Int, val seconds: Int) {
    companion object {
        fun fromMs(ms: Long): ReportTime {
            val seconds = ms.coerceAtLeast(0) / 1000
            return ReportTime(seconds / 3600, ((seconds / 60) % 60).toInt(), (seconds % 60).toInt())
        }
    }
}

internal class ReportPage(val report: ParentReport, val period: ReportPeriod) {
    val selected = if (period == ReportPeriod.Today) report.today else report.last7Days
    val percent = (selected.accuracy.coerceIn(0.0, 1.0) * 100).roundToInt()
    val companions = selected.topCompanions.take(5)
    val mistakes = report.topMistakes.take(10)
    val empty = selected.studyMs == 0L && selected.funMs == 0L && selected.completedPlanDays == 0 &&
        selected.questionCount == 0L && selected.newSprites.isEmpty() && companions.isEmpty()
    private val maxMs = maxOf(report.today.studyMs, report.today.funMs, report.last7Days.studyMs, report.last7Days.funMs)

    fun fraction(ms: Long) = if (maxMs <= 0) 0f else (ms.toDouble() / maxMs).toFloat().coerceIn(0f, 1f)
}

internal class ParentReportModel(private val api: ProfileApi, val companionsEnabled: Boolean = true) : ViewModel() {
    private var report by mutableStateOf<ParentReport?>(null)
    var period by mutableStateOf(ReportPeriod.Week)
        private set
    val page get() = report?.let { ReportPage(it, period) }
    var sprites by mutableStateOf<Map<String, Sprite>>(emptyMap())
        private set
    var error by mutableStateOf<Exception?>(null)
        private set

    fun select(period: ReportPeriod) {
        if (period == this.period) return
        this.period = period
        if (report != null) Analytics.reportViewed(period.name)
    }

    suspend fun load() {
        error = null
        report = null
        sprites = emptyMap()
        try {
            val result = api.report().let { if (companionsEnabled) it else it.studyOnly() }
            report = result
            Analytics.reportViewed(period.name)
            // Names and levels belong to individual sprites, not the aggregate report.
            if (listOf(result.today, result.last7Days).any { it.topCompanions.isNotEmpty() || it.newSprites.isNotEmpty() }) {
                try {
                    sprites = api.sprites().sprites.associateBy { it.spriteId }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Already exchanged individuals or unavailable inventory still have their reported card number.
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        }
    }
}
