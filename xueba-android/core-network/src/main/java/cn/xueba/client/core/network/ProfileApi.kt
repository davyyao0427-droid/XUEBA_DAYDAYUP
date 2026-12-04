package cn.xueba.client.core.network

import java.util.UUID

/** Create once when the user confirms. Keep this object for a timeout retry. */
class ExchangeOrder private constructor(val input: ExchangeInput, val key: String) {
    companion object {
        fun confirmed(materialSpriteIds: List<String>, targetCardNo: Int) =
            restore(materialSpriteIds, targetCardNo, UUID.randomUUID().toString())

        fun restore(materialSpriteIds: List<String>, targetCardNo: Int, key: String): ExchangeOrder {
            require(key.isNotBlank())
            return ExchangeOrder(ExchangeInput(materialSpriteIds.toList(), targetCardNo), key)
        }
    }
}

interface ProfileApi {
    suspend fun profile(): ProfileResult
    suspend fun updateProfile(input: ProfileUpdate): ProfileResult
    suspend fun onboard(step: Int, input: OnboardingInput): ProfileResult
    suspend fun config(): AppConfig
    suspend fun textbooks(): Textbooks
    suspend fun today(): TodayPlan
    suspend fun startPractice(input: PracticeStart): PracticeSession
    suspend fun progress(id: String, input: ProgressInput): ProgressCursor
    suspend fun settle(id: String): Settlement
    suspend fun vocabulary(unitId: String): Vocabulary
    suspend fun streak(): Streak
    suspend fun sprites(): SpriteList
    suspend fun selectSprite(input: SpriteSelection): SpriteSelection
    suspend fun dex(): Dex
    suspend fun exchange(order: ExchangeOrder): AwardedSprite
    suspend fun balls(): Balls
    suspend fun permission(): FunPermission
    suspend fun startRun(): FunRun
    suspend fun capture(id: String, input: CaptureInput): CaptureResult
    suspend fun finish(id: String, input: FinishInput): FinishResult
    suspend fun parentControl(): ParentControl
    suspend fun updateParentControl(input: ParentControl): ParentControl
    suspend fun heartbeat(): UsageStatus
    suspend fun extend(input: ExtendInput): UsageStatus
    suspend fun report(): ParentReport
    suspend fun feedback(input: FeedbackInput)

    companion object {
        fun live(baseUrl: String, identity: IdentityProvider, sessionExpired: () -> Unit = {}): ProfileApi =
            LiveProfileApi(HttpClient(baseUrl, identity, sessionExpired))
        fun fake(scenario: FakeScenario, experimentGroup: String = "full", studyFile: java.io.File? = null): ProfileApi =
            FakeProfileApi(scenario, experimentGroup, studyFile)
    }
}
