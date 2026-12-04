package cn.xueba.client

import cn.xueba.client.core.network.*
import cn.xueba.client.game.Preparation
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class F08ForestLaunchTest {
    @Test fun F08_payload_uses_signed_in_identity_selected_sprite_trainer_balance_and_actual_source() = runBlocking {
        val api = ProfileApi.fake(FakeScenario.RETURNING)
        val sprite = api.sprites().sprites.first { !it.active }
        api.selectSprite(SpriteSelection(sprite.spriteId))
        val profile = api.profile().profile.copy(trainerId = "orange", skinId = "knight")
        val team = Preparation(profile, api.sprites().sprites, Balls(2, 3))
        val local = Identity.Local("948")
        val endpoint = "http://10.0.2.2:8081"
        val device = buildJsonObject { put("deviceTier", "medium") }
        val launch = forestPayload(team, local, endpoint, null, device)
        assertEquals(endpoint, launch.getValue("apiBase").jsonPrimitive.content)
        assertEquals("948", launch.getValue("userId").jsonPrimitive.content)
        assertEquals("948", launch.getValue("session").jsonPrimitive.content)
        assertEquals("local", launch.getValue("authMode").jsonPrimitive.content)
        assertEquals("orange", launch.getValue("trainerId").jsonPrimitive.content)
        assertEquals("knight", launch.getValue("skinId").jsonPrimitive.content)
        assertEquals(sprite.cardNo, launch.getValue("activeSprite").jsonObject.getValue("cardNo").jsonPrimitive.int)
        assertEquals(sprite.level, launch.getValue("activeSprite").jsonObject.getValue("level").jsonPrimitive.int)
        assertEquals(3, launch.getValue("balls").jsonObject.getValue("master").jsonPrimitive.int)
        assertFalse("tutorial" in launch)
        val fake = forestPayload(team, local, "http://127.0.0.1:40201", "test-only", device)
        assertEquals("bearer", fake.getValue("authMode").jsonPrimitive.content)
        assertEquals("test-only", fake.getValue("session").jsonPrimitive.content)
        val live = forestPayload(team, Identity.Bearer("test-only-sdk", "student"), "https://example.invalid", null, device)
        assertEquals("student", live.getValue("userId").jsonPrimitive.content)
        assertEquals("test-only-sdk", live.getValue("session").jsonPrimitive.content)
        assertEquals("bearer", live.getValue("authMode").jsonPrimitive.content)
    }
}
