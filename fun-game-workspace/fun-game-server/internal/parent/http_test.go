package parent

import (
	"strings"
	"testing"

	"xueba.local/server/internal/content"
)

func Test17ParentControlOmittedAndNullFields(t *testing.T) {
	options := content.ParentOptions{
		LearningModes:   []string{"free", "custom"},
		FunDailyMinutes: []int{0, 15},
		AppDailyMinutes: []int{0, 30},
		SeparateWeekend: []bool{false, true},
		StudyBeforePlay: []bool{false, true},
	}
	for _, body := range []string{
		"null", `{"learningMode":null}`, `{"funDailyMinutes":null}`, `{"studyBeforePlay":null}`,
		`{"separateWeekend":null}`, `{"weekend":null}`, `{"appDailyMinutes":null}`,
		`{"weekend":{"funDailyMinutes":null}}`, `{"weekend":{"studyBeforePlay":null}}`,
		`{"allowedWindow":{"start":null,"end":"18:00"}}`, `{}{}`,
	} {
		if got, ok := decodeControl(strings.NewReader(body), options); ok {
			t.Errorf("accepted %s as %+v", body, got)
		}
	}
	for _, body := range []string{`{}`, `{"allowedWindow":null,"weekend":{"allowedWindow":null}}`} {
		if got, ok := decodeControl(strings.NewReader(body), options); !ok || got != DefaultControl() {
			t.Errorf("decode %s = %+v, ok=%v; want unrestricted default", body, got, ok)
		}
	}
}
