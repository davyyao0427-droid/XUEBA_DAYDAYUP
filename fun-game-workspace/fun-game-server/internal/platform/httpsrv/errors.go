package httpsrv

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"

	"xueba.local/server/internal/platform/log"
)

// ErrorCode identifies an error in the daily practice API (K04).
type ErrorCode string

func (code ErrorCode) Error() string { return string(code) }

const (
	CodeInternal              ErrorCode = "INTERNAL"
	CodeBadRequest            ErrorCode = "BAD_REQUEST"
	CodeSessionInvalid        ErrorCode = "SESSION_INVALID"
	CodeBanned                ErrorCode = "BANNED"
	CodePlazaUnavailable      ErrorCode = "PLAZA_UNAVAILABLE"
	CodeDependencyUnavailable ErrorCode = "DEPENDENCY_UNAVAILABLE"
	CodeAccountNotConfigured  ErrorCode = "ACCOUNT_NOT_CONFIGURED"
	CodeFeatureNotAvailable   ErrorCode = "FEATURE_NOT_AVAILABLE"
	CodePlanNotDone           ErrorCode = "PLAN_NOT_DONE"
	CodeStrictDay             ErrorCode = "STRICT_DAY"
	CodeOutOfWindow           ErrorCode = "OUT_OF_WINDOW"
	CodeFunTimeUsedUp         ErrorCode = "FUN_TIME_USED_UP"
	CodeStudyFirst            ErrorCode = "STUDY_FIRST"
	CodeMaterialNotOwned      ErrorCode = "MATERIAL_NOT_OWNED"
	CodeMaterialConsumed      ErrorCode = "MATERIAL_CONSUMED"
	CodeMaterialLevel         ErrorCode = "MATERIAL_LEVEL"
	CodeMaterialXP            ErrorCode = "MATERIAL_XP"
	CodeMaterialActive        ErrorCode = "MATERIAL_ACTIVE"
	CodeMaterialRarity        ErrorCode = "MATERIAL_RARITY"
	CodeMaterialCount         ErrorCode = "MATERIAL_COUNT"
	CodeMaterialLastCopy      ErrorCode = "MATERIAL_LAST_COPY"
	CodeTargetRarity          ErrorCode = "TARGET_RARITY"
	CodeTargetUnseen          ErrorCode = "TARGET_UNSEEN"
	CodeTargetOwned           ErrorCode = "TARGET_OWNED"
	CodeIdempotencyConflict   ErrorCode = "IDEMPOTENCY_CONFLICT"
)

var errorResponses = map[ErrorCode]struct {
	status  int
	message string
}{
	CodeInternal:              {http.StatusInternalServerError, "服务端处理请求时发生错误"},
	CodeBadRequest:            {http.StatusBadRequest, "请求参数无效"},
	CodeSessionInvalid:        {http.StatusUnauthorized, "会话缺失或无效"},
	CodeBanned:                {http.StatusForbidden, "账号已被禁用"},
	CodePlazaUnavailable:      {http.StatusServiceUnavailable, "广场暂时进不去"},
	CodeDependencyUnavailable: {http.StatusServiceUnavailable, "服务依赖暂不可用"},
	CodeAccountNotConfigured:  {http.StatusServiceUnavailable, "未配置账号校验地址"},
	CodeFeatureNotAvailable:   {http.StatusForbidden, "当前用户分组无权使用此功能"},
	CodePlanNotDone:           {http.StatusConflict, "当天学习计划尚未完成"},
	CodeStrictDay:             {http.StatusForbidden, "今天是严肃学日"},
	CodeOutOfWindow:           {http.StatusForbidden, "当前不在允许趣味练的时段"},
	CodeFunTimeUsedUp:         {http.StatusForbidden, "当天趣味练时长已用完"},
	CodeStudyFirst:            {http.StatusForbidden, "趣味练前需完成当天学习计划"},
	CodeMaterialNotOwned:      {http.StatusBadRequest, "找不到属于当前用户的材料精灵"},
	CodeMaterialConsumed:      {http.StatusBadRequest, "材料精灵已消耗"},
	CodeMaterialLevel:         {http.StatusBadRequest, "材料精灵必须为一级"},
	CodeMaterialXP:            {http.StatusBadRequest, "材料精灵的经验必须为零"},
	CodeMaterialActive:        {http.StatusBadRequest, "出战精灵不能用作材料"},
	CodeMaterialRarity:        {http.StatusBadRequest, "所有材料必须为同一稀有度"},
	CodeMaterialCount:         {http.StatusBadRequest, "兑换材料必须互不重复且数量符合兑换比例"},
	CodeMaterialLastCopy:      {http.StatusBadRequest, "每种材料精灵至少要保留一只"},
	CodeTargetRarity:          {http.StatusBadRequest, "目标卡种与材料的稀有度不同"},
	CodeTargetUnseen:          {http.StatusBadRequest, "当前用户尚未见过目标卡种"},
	CodeTargetOwned:           {http.StatusBadRequest, "当前用户已拥有目标卡种"},
	CodeIdempotencyConflict:   {http.StatusConflict, "幂等键已用于其他兑换"},
}

// WriteError writes the HTTP status and the K04 envelope for a daily practice request.
func WriteError(w http.ResponseWriter, r *http.Request, code ErrorCode) {
	spec, ok := errorResponses[code]
	if !ok {
		code = CodeInternal
		spec = errorResponses[code]
	}
	if TraceID(r.Context()) == "" {
		r = withTrace(w, r)
	}
	requestID := TraceID(r.Context())
	logError(r.Context(), code, spec.status)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(spec.status)
	_ = json.NewEncoder(w).Encode(struct {
		Error     ErrorCode `json:"error"`
		Message   string    `json:"message"`
		RequestID string    `json:"requestId"`
	}{code, spec.message, requestID})
}

func logError(ctx context.Context, code ErrorCode, status int) {
	level := slog.LevelWarn
	if status >= http.StatusInternalServerError {
		level = slog.LevelError
	}
	log.WithTrace(ctx, TraceID(ctx)).Log(ctx, level, "请求失败", "error_code", string(code))
}
