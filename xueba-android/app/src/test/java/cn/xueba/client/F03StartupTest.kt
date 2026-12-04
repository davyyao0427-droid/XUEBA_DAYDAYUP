package cn.xueba.client

import cn.xueba.client.core.network.ApiFailure
import cn.xueba.client.core.network.FakeScenario
import cn.xueba.client.core.network.ProfileApi
import cn.xueba.client.core.network.PracticeStart
import cn.xueba.client.core.network.ProgressInput
import cn.xueba.client.core.network.Step
import cn.xueba.client.core.network.OnboardingInput
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F03StartupTest {
    @Test fun F03_new_user_loads_config_then_reads_profile_and_opens_onboarding() = runBlocking {
        val calls = mutableListOf<String>()
        val api = ProfileApi.fake(FakeScenario.NEW_USER, "control")
        val result = loadStartup({ calls += "config"; api.config() }, { calls += "profile"; api.profile() })
        assertEquals(listOf("config", "profile"), calls)
        val profile = (result as StartupState.Onboarding).profile
        assertEquals(0, profile.onboardingStep)
        assertEquals("control", profile.experimentGroup)
    }

    @Test fun F03_returning_and_partially_onboarded_route_by_server_step() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val account = api.profile()
        val home = loadStartup({ api.config() }, api::profile)
        assertEquals(account.profile, (home as StartupState.Home).profile)
        val partial = account.copy(profile = account.profile.copy(onboardingStep = 4))
        val resumed = loadStartup({}, { partial })
        assertEquals(partial.profile, (resumed as StartupState.Onboarding).profile)
    }

    @Test fun F03_control_group_follows_server_receipts_and_has_no_active_sprite() = runBlocking {
        val control = ProfileApi.fake(FakeScenario.NEW_USER, "control")
        control.onboard(1, OnboardingInput(grade = 4))
        control.onboard(2, OnboardingInput(bookId = "example-walk-and-lunch"))
        val trainer = control.onboard(3, OnboardingInput(nickname = "小禾", trainerId = "blue", skinId = "classic"))
        assertEquals(4, trainer.profile.onboardingStep)
        assertTrue(loadStartup({}, control::profile) is StartupState.Onboarding)
        val exercise = control.startPractice(PracticeStart("onboarding"))
        val steps = exercise.questions.mapIndexed { index, q ->
            Step(index + 1L, q.questionId, q.type, q.itemId, true, 3000L, false)
        }
        control.progress(exercise.sessionId, ProgressInput(steps))
        control.settle(exercise.sessionId)
        assertEquals(6, control.onboard(5, OnboardingInput()).profile.onboardingStep)
        assertNull((loadStartup({}, control::profile) as StartupState.Home).profile.activeSprite)
        assertNull(ProfileApi.fake(FakeScenario.RETURNING, "control").profile().profile.activeSprite)
        for (skipped in listOf(4, 6)) {
            val error = runCatching { control.onboard(skipped, OnboardingInput()) }.exceptionOrNull() as ApiFailure
            assertEquals("FEATURE_NOT_AVAILABLE", error.code)
        }
    }

    @Test fun F03_profile_failure_displays_retry_and_only_retry_reads_again() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        var reads = 0
        suspend fun read() = if (++reads == 1) throw IOException("offline") else api.profile()
        assertEquals(StartupState.Error(R.string.start_offline), loadStartup({}, { read() }))
        assertEquals(1, reads)
        assertTrue(loadStartup({}, { read() }) is StartupState.Home)
        assertEquals(2, reads)
    }

    @Test fun F03_terminal_401_returns_to_login_and_config_failure_skips_profile() = runBlocking {
        val unauthorized = ApiFailure(401, "SESSION_INVALID", "test")
        assertEquals(StartupState.Login(), loadStartup({}, { throw unauthorized }))
        assertEquals(StartupState.Login(), loadStartup({ throw unauthorized }, { error("profile must not run") }))
        val banned = ApiFailure(403, "BANNED", "test")
        assertEquals(StartupState.Error(banned.messageRes, banned.requestId), loadStartup({}, { throw banned }))
    }
}
