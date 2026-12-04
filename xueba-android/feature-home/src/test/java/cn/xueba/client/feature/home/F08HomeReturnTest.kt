package cn.xueba.client.feature.home

import cn.xueba.client.core.network.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class F08HomeReturnTest {
    @Test fun F08_return_reads_authoritative_sprites_dex_balls_and_permission_into_the_home_snapshot() = runBlocking {
        val source = ProfileApi.fake(FakeScenario.RETURNING)
        val seen = mutableListOf<String>()
        val api = object : ProfileApi by source {
            override suspend fun balls() = Balls(13, 2).also { seen += "balls" }
            override suspend fun sprites() = source.sprites().also { seen += "sprites" }
            override suspend fun dex() = source.dex().also { seen += "dex" }
            override suspend fun permission() = FunPermission(false, "STUDY_FIRST").also { seen += "permission" }
        }
        val home = HomeModel(api)
        home.refresh()
        seen.clear()
        val updated = home.refresh(afterForest = true)!!
        assertEquals(setOf("balls", "sprites", "dex", "permission"), seen.toSet())
        assertEquals(4, seen.size)
        assertEquals(Balls(13, 2), updated.balls)
        assertEquals(source.dex(), updated.dex)
        assertEquals(source.sprites().sprites, updated.sprites)
        assertEquals("STUDY_FIRST", updated.permission?.reason)
    }
}
