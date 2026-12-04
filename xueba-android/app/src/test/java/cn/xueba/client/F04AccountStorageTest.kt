package cn.xueba.client

import cn.xueba.client.core.network.Identity
import org.junit.Assert.*
import org.junit.Test

class F04AccountStorageTest {
    @Test fun F04_offline_journals_isolate_users_sources_and_debug_groups() {
        val user = Identity.Local("40401", "full")
        val key = accountScope("fake-RETURNING", user)
        assertEquals(key, accountScope("fake-RETURNING", user))
        assertNotEquals(key, accountScope("fake-RETURNING", Identity.Local("40402", "full")))
        assertNotEquals(key, accountScope("fake-RETURNING", Identity.Local("40401", "control")))
        assertNotEquals(key, accountScope("http://127.0.0.1", user))
    }

    @Test fun F04_session_refresh_keeps_the_same_account_journal() {
        assertEquals(accountScope("live", Identity.Bearer("first-session", "a")),
            accountScope("live", Identity.Bearer("next-session", "a")))
        assertNotEquals(accountScope("live", Identity.Bearer("first-session", "a")),
            accountScope("live", Identity.Bearer("first-session", "b")))
    }
}
