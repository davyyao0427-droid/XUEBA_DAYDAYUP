// Command local-account serves two sample learners and one banned account on loopback.
package main

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"time"
)

func main() {
	key := os.Getenv("FUN_MAIN_INTERNAL_TOKEN")
	if os.Getenv("FUN_ENV") != "local" || key == "" {
		log.Fatal("set FUN_ENV=local and FUN_MAIN_INTERNAL_TOKEN")
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /internal/game/session", func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Internal-Token")), []byte(key)) != 1 {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var uid int
		banned := false
		switch r.Header.Get("Authorization") {
		case "Bearer local-student-a":
			uid = 10001
		case "Bearer local-student-b":
			uid = 10002
		case "Bearer local-banned":
			uid, banned = 10003, true
		default:
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"user_id": uid, "banned": banned})
	})
	fmt.Println("http://" + ln.Addr().String())
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 3 * time.Second}
	log.Fatal(srv.Serve(ln))
}
