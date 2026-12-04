// Package app 服务启动骨架：加载配置 → 连依赖 → 注册路由 → 优雅退出。
package app

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"

	"xueba.local/server/internal/platform/config"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/platform/log"
	"xueba.local/server/internal/platform/pg"
	fpredis "xueba.local/server/internal/platform/redis"
)

// Setup 注册业务路由。依赖可能为 nil（例如无 DB 的服务）。
type Setup func(s *httpsrv.Server, db *pgxpool.Pool, rdb *goredis.Client) error

func Run(service string, setup Setup) error {
	cfg, err := config.Load(service)
	if err != nil {
		return err
	}
	log.Init(service, cfg.LogLevel)
	log.Info("启动中", "service", service, "env", cfg.Env, "port", cfg.Port)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := pg.Connect(ctx, cfg.PGDSN)
	if err != nil {
		return fmt.Errorf("连数据库失败: %w", err)
	}
	defer db.Close()

	rdb, err := fpredis.Connect(ctx, cfg.RedisAddr, cfg.RedisDB)
	if err != nil {
		return fmt.Errorf("连 redis 失败: %w", err)
	}
	defer rdb.Close()

	s := httpsrv.New(service).WithDeps(db, rdb)
	if setup != nil {
		if err := setup(s, db, rdb); err != nil {
			return fmt.Errorf("注册路由失败: %w", err)
		}
	}

	host := os.Getenv("FUN_LISTEN_HOST")
	if host == "" && cfg.Env == "local" {
		host = "127.0.0.1"
	}
	httpSrv := &http.Server{
		Addr:              net.JoinHostPort(host, strconv.Itoa(cfg.Port)),
		Handler:           s.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() {
		log.Info("监听", "addr", httpSrv.Addr)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case <-ctx.Done():
		log.Info("收到退出信号，开始优雅关闭")
	case err := <-errCh:
		return err
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return httpSrv.Shutdown(shutdownCtx)
}
