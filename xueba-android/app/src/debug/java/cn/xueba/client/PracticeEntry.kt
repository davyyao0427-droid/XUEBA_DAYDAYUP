package cn.xueba.client

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import cn.xueba.client.core.network.Profile
import cn.xueba.client.feature.practice.PracticeScreen

@Composable
internal fun VariantPracticePreview(profile: Profile, onBack: () -> Unit) {
    val session = remember { previewSession() }
    PracticeScreen(
        session = session, onExit = onBack, onFinished = { onBack() },
        cardNo = profile.activeSprite?.cardNo?.takeUnless { profile.experimentGroup == "control" },
        trainerId = profile.trainerId ?: "blue", skinId = profile.skinId ?: "classic"
    )
}
