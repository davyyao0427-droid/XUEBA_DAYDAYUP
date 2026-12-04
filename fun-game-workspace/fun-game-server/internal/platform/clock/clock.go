// Package clock supplies server time and the calendar date used by daily rules.
package clock

import (
	"time"
	_ "time/tzdata" // Keep Asia/Shanghai available on minimal server images.
)

var shanghai = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		panic(err)
	}
	return loc
}()

// Clock reads the server clock by default. Its zero value is ready to use.
type Clock struct {
	now func() time.Time
}

// New uses the given time source, which tests can advance between requests.
func New(now func() time.Time) Clock {
	return Clock{now: now}
}

// Now returns the current instant in Asia/Shanghai.
func (c Clock) Now() time.Time {
	source := c.now
	if source == nil {
		source = time.Now
	}
	return source().In(shanghai)
}

// Day returns the Shanghai calendar date of an instant, e.g. a settlement time.
func Day(t time.Time) string {
	return t.In(shanghai).Format(time.DateOnly)
}
