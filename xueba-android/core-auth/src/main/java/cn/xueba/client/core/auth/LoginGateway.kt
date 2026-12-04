package cn.xueba.client.core.auth

import cn.xueba.client.core.network.IdentityProvider

/** The real SDK handles privacy consent, sign-in and refresh through this boundary. */
fun interface LoginGateway {
    suspend fun signIn(): IdentityProvider?
    fun openAccountSecurity(activity: android.app.Activity): Boolean = false
    fun signOut() {}
}

/** No production session can be obtained until the company SDK is configured. */
class CompanyLoginGateway : LoginGateway {
    override suspend fun signIn(): IdentityProvider? = null
}
