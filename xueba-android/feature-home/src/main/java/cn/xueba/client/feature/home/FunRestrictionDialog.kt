package cn.xueba.client.feature.home

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.ui.*

@Composable
fun FunRestrictionDialog(reason: String, onDismiss: () -> Unit, onModify: () -> Unit, onStudy: () -> Unit) {
    XuebaDialog(stringResource(R.string.home_fun_locked), onDismiss) {
        Text(stringResource(R.string.home_lock), fontSize = xuebaLayout().titleSize)
        Text(stringResource(ApiFailure(403, reason, "").messageRes))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(xuebaLayout().panelGap)) {
            if (reason == "STUDY_FIRST") {
                XuebaPrimaryButton(stringResource(R.string.home_go_study), onStudy, Modifier.weight(1f))
                XuebaSecondaryButton(stringResource(R.string.home_understand), onDismiss, Modifier.weight(1f))
            } else {
                XuebaPrimaryButton(stringResource(R.string.home_understand), onDismiss, Modifier.weight(.40f))
                XuebaSecondaryButton(stringResource(R.string.home_modify_mode), onModify, Modifier.weight(.60f))
            }
        }
        if (reason == "STUDY_FIRST") {
            XuebaSecondaryButton(stringResource(R.string.home_modify_mode), onModify, Modifier.fillMaxWidth())
        }
    }
}
