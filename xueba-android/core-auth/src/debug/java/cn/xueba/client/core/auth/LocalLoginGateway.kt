package cn.xueba.client.core.auth

import cn.xueba.client.core.network.Identity
import cn.xueba.client.core.network.IdentityProvider

class LocalLoginGateway(userId: String, group: String) : LoginGateway {
    private val identity = Identity.Local(userId.toLong().toString(), group)

    override suspend fun signIn() = object : IdentityProvider {
        override fun current() = identity
        override fun refresh(): Identity? = null
    }
}
