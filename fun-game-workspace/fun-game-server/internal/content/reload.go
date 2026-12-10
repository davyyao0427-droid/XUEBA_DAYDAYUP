package content

import (
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"xueba.local/server/internal/platform/log"
)

const DefaultPracticeConfig = "config/gameplay/practice.v1.json"

// OpenPracticeConfig selects the same rules file for profile-api and plaza-server.
func OpenPracticeConfig(defaultPath string) (*Store, error) {
	path := os.Getenv("FUN_PRACTICE_CONFIG")
	if path == "" {
		path = defaultPath
	}
	return OpenConfig(path)
}

// WatchSIGHUP reloads one complete release at a time. Call the returned
// function before shutdown to unregister the signal and finish any reload.
func (s *Store) WatchSIGHUP() func() {
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range hup {
			if err := s.Reload(); err != nil {
				log.Error("学霸配置重载失败", "rules_version", fmt.Sprint(s.Snapshot().Version), "config_error", err.Error())
			} else {
				log.Info("学霸配置已重载", "rules_version", fmt.Sprint(s.Snapshot().Version))
			}
		}
	}()
	return func() {
		signal.Stop(hup)
		close(hup)
		<-done
	}
}
