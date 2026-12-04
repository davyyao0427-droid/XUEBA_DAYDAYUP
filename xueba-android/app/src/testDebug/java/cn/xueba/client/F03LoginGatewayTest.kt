package cn.xueba.client

import cn.xueba.client.core.auth.CompanyLoginGateway
import cn.xueba.client.core.auth.LocalLoginGateway
import cn.xueba.client.core.network.Identity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class F03LoginGatewayTest {
    @Test fun F03_local_login_keeps_the_selected_group_and_returns_a_header_safe_user_number() = runBlocking {
        for (group in listOf("full", "control")) {
            val session = LocalLoginGateway("０２０３０１", group).signIn()
            val identity = session.current() as Identity.Local
            assertEquals("20301", identity.userId)
            assertEquals(group, identity.experimentGroup)
            assertNull(session.refresh())
        }
    }

    @Test fun F03_unconfigured_company_sdk_does_not_create_a_test_identity() = runBlocking {
        assertNull(CompanyLoginGateway().signIn())
    }
}
