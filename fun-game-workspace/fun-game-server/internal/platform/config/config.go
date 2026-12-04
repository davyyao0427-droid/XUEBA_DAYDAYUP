// Package config 从环境变量加载配置。12-factor，本地与容器用同一套。
package config

import (
	"fmt"
	"os"
	"strconv"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	DefaultPGDSN     = "postgres://xueba@127.0.0.1:5432/xueba?sslmode=disable"
	DefaultRedisAddr = "127.0.0.1:6379"
)

type Config struct {
	Service   string
	Env       string
	Port      int
	PGDSN     string
	RedisAddr string
	RedisDB   int
	LogLevel  string
}

func Load(service string) (*Config, error) {
	c := &Config{
		Service:   service,
		Env:       getenv("FUN_ENV", "dev"),
		Port:      getenvInt("FUN_PORT", 8081),
		PGDSN:     getenv("FUN_PG_DSN", DefaultPGDSN),
		RedisAddr: getenv("FUN_REDIS_ADDR", DefaultRedisAddr),
		RedisDB:   getenvInt("FUN_REDIS_DB", 0),
		LogLevel:  getenv("FUN_LOG_LEVEL", "info"),
	}
	if c.Port <= 0 || c.Port > 65535 {
		return nil, fmt.Errorf("FUN_PORT 非法: %d", c.Port)
	}
	if _, err := pgxpool.ParseConfig(c.PGDSN); err != nil {
		return nil, fmt.Errorf("FUN_PG_DSN 非法: %w", err)
	}
	return c, nil
}

func getenv(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func getenvInt(k string, def int) int {
	if v := os.Getenv(k); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}
