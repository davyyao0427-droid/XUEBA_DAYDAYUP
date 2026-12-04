package cn.xueba.client.core.network

import kotlinx.serialization.encodeToString

internal class LiveProfileApi(private val http: HttpClient) : ProfileApi {
    private suspend inline fun <reified T> read(method: String, path: String, body: String? = null, key: String? = null): T =
        wireJson.decodeFromString(http.execute(method, "/api/" + path, body, key))

    private fun segment(value: String): String {
        require(value.matches(Regex("[a-zA-Z0-9_-]+"))) { "Invalid resource ID" }
        return value
    }

    override suspend fun profile() = read<ProfileResult>("GET", "profile")
    override suspend fun updateProfile(input: ProfileUpdate) = read<ProfileResult>("PUT", "profile", wireJson.encodeToString(input))
    override suspend fun onboard(step: Int, input: OnboardingInput) =
        read<ProfileResult>("POST", "onboarding/$step", wireJson.encodeToString(input))
    override suspend fun config() = read<AppConfig>("GET", "config")
    override suspend fun textbooks() = read<Textbooks>("GET", "textbooks")
    override suspend fun today() = read<TodayPlan>("GET", "plan/today")
    override suspend fun startPractice(input: PracticeStart) = read<PracticeSession>("POST", "practice/sessions", wireJson.encodeToString(input))
    override suspend fun progress(id: String, input: ProgressInput) =
        read<ProgressCursor>("PUT", "practice/sessions/${segment(id)}/progress", wireJson.encodeToString(input))
    override suspend fun settle(id: String) = read<Settlement>("POST", "practice/sessions/${segment(id)}/settle", "{}")
    override suspend fun vocabulary(unitId: String) = read<Vocabulary>("GET", "vocab/${segment(unitId)}")
    override suspend fun streak() = read<Streak>("GET", "streak")
    override suspend fun sprites() = read<SpriteList>("GET", "sprites")
    override suspend fun selectSprite(input: SpriteSelection) = read<SpriteSelection>("PUT", "sprites/active", wireJson.encodeToString(input))
    override suspend fun dex() = read<Dex>("GET", "sprites/dex")
    override suspend fun exchange(order: ExchangeOrder) =
        read<AwardedSprite>("POST", "sprites/exchange", wireJson.encodeToString(order.input), order.key)
    override suspend fun balls() = read<Balls>("GET", "balls")
    override suspend fun permission() = read<FunPermission>("GET", "fun/permission")
    override suspend fun startRun() = read<FunRun>("POST", "fun/runs", "{}")
    override suspend fun capture(id: String, input: CaptureInput) =
        read<CaptureResult>("POST", "fun/runs/${segment(id)}/captures", wireJson.encodeToString(input))
    override suspend fun finish(id: String, input: FinishInput) =
        read<FinishResult>("POST", "fun/runs/${segment(id)}/finish", wireJson.encodeToString(input))
    override suspend fun parentControl() = read<ParentControl>("GET", "parent/control")
    override suspend fun updateParentControl(input: ParentControl) = read<ParentControl>("PUT", "parent/control", wireJson.encodeToString(input))
    override suspend fun heartbeat() = read<UsageStatus>("POST", "heartbeat", "{}")
    override suspend fun extend(input: ExtendInput) = read<UsageStatus>("POST", "parent/extend", wireJson.encodeToString(input))
    override suspend fun report() = read<ParentReport>("GET", "parent/report?range=7d")
    override suspend fun feedback(input: FeedbackInput) {
        http.execute("POST", "/api/feedback", wireJson.encodeToString(input), null)
    }
}
