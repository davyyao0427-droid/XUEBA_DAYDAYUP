package cn.xueba.client.feature.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

enum class WelcomeStage { None, Onboarding, Offer, Preparing, Forest, Parent, Plan }

/** Only the two local hints and their handoff live here. The API owns all six onboarding steps. */
class FirstHomeGuide(saved: String?, private val persist: (String?) -> Unit) {
    var stage by mutableStateOf(WelcomeStage.entries.firstOrNull { it.name == saved } ?: WelcomeStage.None)
        private set

    private fun move(next: WelcomeStage) {
        if (stage != next) {
            persist(next.name.takeUnless { next == WelcomeStage.None })
            stage = next
        }
    }

    fun begin() = move(WelcomeStage.Onboarding)

    fun arrive(full: Boolean, parent: Boolean) {
        when (stage) {
            WelcomeStage.Onboarding -> move(if (full) WelcomeStage.Offer else homeHint(parent))
            WelcomeStage.Offer, WelcomeStage.Preparing -> if (!full) move(homeHint(parent))
            WelcomeStage.Forest -> move(homeHint(parent))
            else -> Unit
        }
    }

    fun openPreparation() {
        if (stage == WelcomeStage.Offer) move(WelcomeStage.Preparing)
    }

    fun enterForest() {
        if (stage == WelcomeStage.Preparing) move(WelcomeStage.Forest)
    }

    fun leavePreparation(parent: Boolean) {
        if (stage == WelcomeStage.Preparing || stage == WelcomeStage.Forest) move(homeHint(parent))
    }

    private fun homeHint(parent: Boolean) = if (parent) WelcomeStage.Parent else WelcomeStage.Plan

    fun dismissParent() {
        if (stage == WelcomeStage.Parent) move(WelcomeStage.Plan)
    }

    fun dismissPlan() {
        if (stage == WelcomeStage.Plan) move(WelcomeStage.None)
    }
}
