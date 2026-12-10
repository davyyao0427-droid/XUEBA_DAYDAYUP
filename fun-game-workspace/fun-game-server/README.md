# 学霸天天练 Go 服务端

这里提供学霸练习、背单词、打卡、精灵资产、趣味练、多人广场、家长控制和报告、反馈，以及森林关卡出战配置的 HTTP 与 WebSocket 服务。示例教材含两个单元、20 个词和 10 个句子，重新启动可继续上一次的进度。[客户端接口与请求示例](docs/practice-api.md)

## 在本机运行

需要 Go 1.23 或以上版本和带 Compose v2 的 Docker。下列命令在此目录中执行，支持 macOS 和 Linux。首次运行会下载 PostgreSQL、Redis 镜像和 go.sum 锁定的公开依赖。

```sh
./tools/local-service.sh start
```

启动器在回环地址上同时运行 `profile-api`（默认 8081）和 `plaza-server`（对外 WebSocket 8090、管理端 8091），选择独立的 PostgreSQL 和 Redis 端口，执行迁移并导入示例教材。若 Android 客户端使用 18091，可用 `FUN_PORT=18091 ./tools/local-service.sh start`。另开终端验证以下接口。

```sh
curl -fsS http://127.0.0.1:8081/readyz
curl -fsS -H 'X-User-Id: 10001' http://127.0.0.1:8081/api/profile
curl -fsS -H 'X-User-Id: 10001' http://127.0.0.1:8081/api/textbooks
curl -fsS -H 'Authorization: Bearer local-student-a' http://127.0.0.1:8081/api/explore/loadout
```

就绪接口返回 `{"ok":true}`。首次读档返回 `newUser: true`。学霸接口识别测试请求头中的正整数账号。森林接口通过仅监听回环地址的账号替身验证会话，两个独立账号的演示会话为 `local-student-a` 与 `local-student-b`。这两个森林会话分别对应学霸账号 10001 和 10002。Ctrl-C 停止服务进程。运行下列命令关闭数据库和缓存，数据保存在 Compose 命名卷中。再次启动时需要保留本目录的 `.local/pg-password`。

```sh
./tools/local-service.sh stop
```

## 多人广场

### 单独启动与就绪检查

在已有本机 PostgreSQL（已迁移并导入开放教材）和 Redis 环境时，也可以分别启动 `profile-api` 与 `plaza-server`。两个服务共用 Redis、玩法配置和内部令牌：

```sh
go run -mod=readonly ./cmd/migrate up
go run -mod=readonly ./cmd/import-content config/content/example-textbook.json
export PLAZA_INTERNAL_TOKEN="$(openssl rand -hex 32)"
./tools/local-service.sh profile-api & profile_pid=$!
./tools/local-service.sh plaza-server & plaza_pid=$!

curl -fsS http://127.0.0.1:8081/readyz
curl -fsS -H "X-Internal-Token: $PLAZA_INTERNAL_TOKEN" http://127.0.0.1:8091/readyz
```

### 机器人与验收

```sh
# 默认容量为 20。让一个房间保留最后一席，供预览或模拟器加入。
go run -mod=readonly ./cmd/plaza-bots -url http://127.0.0.1:8081 -leave-free 1 -duration 5m

# 在独占的本机测试库上测一个满员房间，或一个满载节点。
go run -mod=readonly ./cmd/plaza-bots -url http://127.0.0.1:8081 -count 20 -duration 60s
go run -mod=readonly ./cmd/plaza-bots -url http://127.0.0.1:8081 -count 4000 -duration 60s
```

`-url` 是本机 `profile-api` 的地址。工具通过首登和广场进入接口准备账号，再使用接口签发的地址和一次性口令建立 WebSocket。所有机器人就位后，标准输出写出一行 `ready` JSON，再开始计算 `-duration`。本机安卓模拟器和机器人同时进房时，可运行 `adb reverse tcp:8081 tcp:8081` 和 `adb reverse tcp:8090 tcp:8090`，让两端均可访问默认的回环地址；仅使用安卓模拟器时也可将节点的 `PLAZA_PUBLIC_WS_URL` 设为 `ws://10.0.2.2:8090/plaza/ws`。

```sh
# 从空库运行广场端到端验收；脚本自建并回收依赖和服务。
./tools/plaza-e2e.sh

# 在两个各自独立的 PostgreSQL / Redis 环境跑全仓及竞态测试。
./tools/local-service.sh test -count=1 -json > /tmp/plaza-tests.json
./tools/local-service.sh test -race -count=1 -json > /tmp/plaza-race.json
```

### 广场环境变量

| 变量 | 读取方 | 用途和默认值 |
|---|---|---|
| `PLAZA_INTERNAL_TOKEN` | 两个服务 | 共享的内部鉴权令牌。由环境注入，本地启动脚本在未设置时提供测试值。直接启动且缺少令牌时，节点启动失败，`profile-api` 关闭广场入口。 |
| `FUN_PG_DSN` | `profile-api`、迁移和教材导入工具 | 账号、家长限制和时长的 PostgreSQL 库。导入教材时须显式设置。 |
| `FUN_REDIS_ADDR`、`FUN_REDIS_DB` | 两个服务 | 登记与查找节点，两端指向同一实例和库。默认 `127.0.0.1:6379`、库 0。 |
| `FUN_ENV`、`FUN_AUTH_MODE` | `profile-api` | 本机启动脚本使用 `local`、`dev-header`。机器人通过本机测试身份进入。 |
| `FUN_PORT` | `profile-api` | 默认 8081。改端口时同步修改机器人参数和节点的上报地址。 |
| `PLAZA_WS_ADDR` | 节点 | WebSocket 监听地址，默认 `127.0.0.1:8090`。 |
| `PLAZA_ADMIN_ADDR` | 节点 | 管理监听地址，默认 `127.0.0.1:8091`。 |
| `PLAZA_PUBLIC_WS_URL` | 节点 | 登记给客户端的完整地址。默认取实际 WebSocket 监听地址加 `/plaza/ws`。 |
| `PLAZA_ADMIN_URL` | 节点 | 登记给 `profile-api` 的管理地址，默认取管理监听地址。 |
| `PLAZA_PROFILE_API_URL` | 节点 | 上报时长的 `profile-api` 根地址，默认 `http://127.0.0.1:8081`。 |
| `FUN_PRACTICE_CONFIG` | 两个服务 | 默认 `config/gameplay/practice.v1.json`。修改广场配置后给两进程发送 SIGHUP 重载。 |

### 上线与回滚

1. 准备数据库迁移、共享 Redis、内部令牌和两个广场节点。每个节点登记客户端能直达该节点的 WebSocket 地址，以及 `profile-api` 可达的内网管理地址。配置节点回调 `profile-api` 的内网地址。
2. 网关将各节点的 `/plaza/ws` 转到对应节点对外端口，支持 WebSocket Upgrade，长连接空闲超时至少 60 秒。阻止公网访问 `/internal/` 及管理端口。
3. 先发布 `profile-api`，再发布并确认广场节点就绪，最后发布客户端。回滚时停止广场节点，客户端可选「直接开始游戏」进入森林。

## 运行完整服务端测试

```sh
./tools/local-service.sh test
```

测试命令使用独立、随机命名的 Compose 项目和回环端口。它从空库实际执行迁移、导入教材，构建所有命令，运行本地启动冒烟及 `go test -count=1 ./...`（不跳过任何依赖数据库的用例），最后移除该测试项目的容器与数据库卷。

## 接入自己的服务环境

准备新的 PostgreSQL 16 数据库、带有 Asia/Shanghai 时区数据库的主机、Redis 7，以及可以提供 HTTPS / WSS 的网关。Go 服务以 `config/gameplay/practice.v1.json` 为默认规则文件。单独部署二进制时，将整个 `config/` 放在启动工作目录中，并在运行命令的环境中提供以下变量。

| 变量 | 用途 |
| --- | --- |
| `FUN_PG_DSN`、`FUN_REDIS_ADDR` | 指定部署环境中 PostgreSQL 与 Redis 的连接信息 |
| `FUN_ENV` | 部署使用 `production`。本机构建脚本的 `local` 接受开发用用户 ID |
| `FUN_LISTEN_HOST`、`FUN_PORT` | HTTP 监听地址与端口。生产网关同机时可指定 `127.0.0.1` 和 `8081` |
| `ACCOUNT_VERIFY_URL` | 学霸接口的账号校验服务完整 URL。API 用 POST 转发 Bearer 会话，响应示例为 `{"user_id":42,"banned":false}` |
| `FUN_MAIN_BASE_URL`、`FUN_MAIN_INTERNAL_TOKEN` | 森林旧接口的账号验证基础 URL 和服务间凭据，验证路径为 `/internal/game/session` |
| `FUN_EXPLORE_SYNC_TOKEN` | 奖励后端同步森林皮肤时使用的内部凭据 |
| `PLAZA_INTERNAL_TOKEN` | `profile-api` 与 `plaza-server` 共享的内部鉴权令牌 |

```sh
go run ./cmd/migrate up
go run ./cmd/import-content config/content/example-textbook.json
go build -o profile-api ./cmd/profile-api
go build -o plaza-server ./cmd/plaza-server
```

迁移器执行森林所需的 001、002 和学霸/广场的 005–018，共 16 项。这份部署使用独立数据库。样例配图、音频的 URL 字段是素材路径，需由客户端资源包或静态服务提供。[内容导入格式](config/content/README.md) · [森林关卡部署](docs/森林关卡部署.md)
