// Package pg PostgreSQL 连接池。启动时重试，避免容器启动顺序问题。
package pg

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func Connect(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 10
	cfg.MaxConnIdleTime = 5 * time.Minute

	var pool *pgxpool.Pool
	var last error
	for i := 0; i < 30; i++ {
		pool, last = pgxpool.NewWithConfig(ctx, cfg)
		if last == nil {
			pctx, cancel := context.WithTimeout(ctx, 2*time.Second)
			last = pool.Ping(pctx)
			cancel()
			if last == nil {
				return pool, nil
			}
			pool.Close()
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Second):
		}
	}
	return nil, fmt.Errorf("postgres 连接失败: %w", last)
}
