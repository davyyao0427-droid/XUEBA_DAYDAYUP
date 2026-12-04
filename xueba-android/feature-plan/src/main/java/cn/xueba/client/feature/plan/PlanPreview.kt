package cn.xueba.client.feature.plan

import cn.xueba.client.core.network.PlanDay
import cn.xueba.client.core.network.TodayPlan

internal enum class PlanAction { DailyPk, ReplayPk, SwitchBook, Preview }

internal data class PlanPreview(val days: List<PlanDay>, val selected: PlanDay?, val action: PlanAction)

internal fun TodayPlan.preview(day: Int): PlanPreview {
    if (bookCompleted) return PlanPreview(emptyList(), null, PlanAction.SwitchBook)
    val days = unit?.days.orEmpty().sortedBy { it.dayNo }
    val selected = days.firstOrNull { it.dayNo == day }
    val action = when {
        selected == null || selected.dayNo != dayNo -> PlanAction.Preview
        completedToday -> PlanAction.ReplayPk
        else -> PlanAction.DailyPk
    }
    return PlanPreview(days, selected, action)
}
