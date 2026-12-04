# 学霸天天练 Go 服务端

这里提供学霸练习、背单词、打卡、精灵资产、趣味练、家长控制和报告、反馈，以及森林关卡出战配置的 HTTP 服务。示例教材含两个单元、20 个词和 10 个句子，重新启动可继续上一次的进度。[客户端接口与请求示例](docs/practice-api.md)

## 在本机运行

需要 Go 1.23 或以上版本和带 Compose v2 的 Docker。下列命令在此目录中执行，支持 macOS 和 Linux。首次运行会下载 PostgreSQL、Redis 镜像和 go.sum 锁定的公开依赖。

```sh
./tools/local-service.sh start
```

启动器在回环地址上运行 API，选择独立的 PostgreSQL 和 Redis 端口，执行迁移并导入示例教材。默认 API 端口为 8081，若 Android 客户端使用 18091，可用 `FUN_PORT=18091 ./tools/local-service.sh start`。另开终端验证以下接口。

```sh
curl -fsS http://127.0.0.1:8081/readyz
curl -fsS -H 'X-User-Id: 10001' http://127.0.0.1:8081/api/profile
curl -fsS -H 'X-User-Id: 10001' http://127.0.0.1:8081/api/textbooks
curl -fsS -H 'Authorization: Bearer local-student-a' http://127.0.0.1:8081/api/explore/loadout
```

就绪接口返回 `{"ok":true}`。首次读档返回 `newUser: true`。学霸接口识别测试请求头中的正整数账号。森林接口通过仅监听回环地址的账号替身验证会话，两个独立账号的演示会话为 `local-student-a` 与 `local-student-b`。这两个森林会话分别对应学霸账号 10001 和 10002。Ctrl-C 停止 API 和账号替身。运行下列命令关闭数据库和缓存，数据保存在 Compose 命名卷中。再次启动时需要保留本目录的 `.local/pg-password`。

```sh
./tools/local-service.sh stop
```

## 运行完整服务端测试

```sh
./tools/local-service.sh test
```

测试命令使用独立、随机命名的 Compose 项目和回环端口。它从空库实际执行迁移、导入教材，构建所有命令，运行 `go test -count=1 ./...`，最后移除该测试项目的容器与数据库卷。测试包含 PostgreSQL 并发和回滚、Redis 鉴权缓存、森林旧接口兼容，以及 `Test21FreshDatabaseJourney` 的首登、学习结算、捕获、兑换和家长报告流程。

## 接入自己的服务环境

准备新的 PostgreSQL 16 数据库、带有 Asia/Shanghai 时区数据库的主机、Redis 7，以及可以提供 HTTPS 的网关。Go 服务以 `config/gameplay/practice.v1.json` 为默认规则文件。单独部署二进制时，将整个 `config/` 放在启动工作目录中，并在运行命令的环境中提供以下变量。

| 变量 | 用途 |
| --- | --- |
| `FUN_PG_DSN`、`FUN_REDIS_ADDR` | 指定部署环境中 PostgreSQL 与 Redis 的连接信息 |
| `FUN_ENV` | 部署使用 `production`。本机构建脚本的 `local` 接受开发用用户 ID |
| `FUN_LISTEN_HOST`、`FUN_PORT` | HTTP 监听地址与端口。生产网关同机时可指定 `127.0.0.1` 和 `8081` |
| `ACCOUNT_VERIFY_URL` | 学霸接口的账号校验服务完整 URL。API 用 POST 转发 Bearer 会话，响应示例为 `{"user_id":42,"banned":false}` |
| `FUN_MAIN_BASE_URL`、`FUN_MAIN_INTERNAL_TOKEN` | 森林旧接口的账号验证基础 URL 和服务间凭据，验证路径为 `/internal/game/session` |
| `FUN_EXPLORE_SYNC_TOKEN` | 奖励后端同步森林皮肤时使用的内部凭据 |

```sh
go run ./cmd/migrate up
go run ./cmd/import-content config/content/example-textbook.json
go build -o profile-api ./cmd/profile-api
./profile-api
```

迁移器执行森林所需的 001、002 和学霸的 005–017，共 15 项。这份部署使用独立数据库。样例配图、音频的 URL 字段是素材路径，需由客户端资源包或静态服务提供。[内容导入格式](config/content/README.md)

网关只向客户端提供 `/api/` 所需路由，将 `/internal/explore/skins` 和运行指标留给内部服务。森林 Web 和其 API 使用同源路径，网关需透传 Host、Cookie、Authorization。正式 App 接入时需要自己的账号服务和有效会话。定时清理超时趣味练会话可在同一运行环境执行 `go run ./cmd/cleanup-fun-runs`。

森林单独部署的资源路径、网关设置与出战配置示例见[森林关卡部署](docs/森林关卡部署.md)。
