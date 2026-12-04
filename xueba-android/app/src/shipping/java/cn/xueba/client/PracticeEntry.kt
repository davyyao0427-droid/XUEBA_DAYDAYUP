package cn.xueba.client

import androidx.compose.runtime.Composable
import cn.xueba.client.core.network.Profile

@Composable
internal fun VariantPracticePreview(@Suppress("UNUSED_PARAMETER") profile: Profile, onBack: () -> Unit) {
    androidx.compose.runtime.LaunchedEffect(Unit) { onBack() }
}
