package practice

import (
	"reflect"
	"slices"
	"testing"

	"xueba.local/server/internal/content"
)

func Test08OpponentCurveIsSeededBySessionAndUsesConfiguredDurations(t *testing.T) {
	cfg := content.Opponent{Nickname: "同桌", AvatarNo: 2, Steps: 20, MinStepSeconds: 4, MaxStepSeconds: 8}
	a := newOpponent("a", cfg)
	if !reflect.DeepEqual(a, newOpponent("a", cfg)) || slices.Equal(a.StepSeconds, newOpponent("b", cfg).StepSeconds) {
		t.Fatal("opponent curve must be reproducible from the session ID")
	}
	cfg.MinStepSeconds, cfg.MaxStepSeconds = 7, 7
	b := newOpponent("a", cfg)
	if len(b.StepSeconds) != cfg.Steps || b.Nickname != cfg.Nickname || b.AvatarNo != cfg.AvatarNo {
		t.Fatalf("wrong opponent: %+v", b)
	}
	for _, seconds := range b.StepSeconds {
		if seconds != 7 {
			t.Fatalf("wrong configured duration: %d", seconds)
		}
	}
}
