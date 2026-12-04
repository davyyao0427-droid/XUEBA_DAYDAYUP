package cn.xueba.client

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import cn.xueba.client.core.ui.R as ThemeR

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val scheme = lightColorScheme(
                primary = colorResource(ThemeR.color.design_primary),
                secondary = colorResource(ThemeR.color.design_secondary),
                tertiary = colorResource(ThemeR.color.design_accent),
                background = colorResource(ThemeR.color.design_background),
                surface = colorResource(ThemeR.color.design_surface),
                onSurface = colorResource(ThemeR.color.design_text),
                onBackground = colorResource(ThemeR.color.design_text),
                error = colorResource(ThemeR.color.design_error)
            )
            MaterialTheme(colorScheme = scheme) {
                Surface(modifier = Modifier.fillMaxSize(), color = scheme.background) {
                    NavHost(rememberNavController(), startDestination = "start") {
                        composable("start") { StartupRoute() }
                    }
                }
            }
        }
    }
}
