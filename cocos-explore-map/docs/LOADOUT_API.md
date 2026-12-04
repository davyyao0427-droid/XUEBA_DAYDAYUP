# 森林探索搭档选择接口

实际版在每次进入 Explore 场景时读取一次选择。App 将页面与接口放在同一源（协议、主机、端口相同）。角色图集、头像、动画和技能随 Web 构建分发。

这里的“实际版”指启用账号出战选择的单人 Web 构建。选定的精灵编号用于加载一个角色外观和技能。六人首发的卡册归属、卡牌等级、正式开局与捕获入账使用主项目及战服的账号记录。Web 关卡回退为默认搭档时，探索所得只在本局生效。

## 请求

`GET /api/explore/loadout`。浏览器以 `credentials: 'same-origin'` 发送同域 `ps_session` Cookie。宿主负责设置会话 Cookie，Path 需覆盖接口。客户端使用 `cache: 'no-store'`。建议响应也发送 `Cache-Control: no-store`。

## 成功响应

HTTP 200，`Content-Type: application/json`。

```json
{
  "version": 1,
  "trainer": {
    "id": "purple",
    "ownedSkins": ["classic", "knight"],
    "equippedSkin": "knight"
  },
  "companion": { "no": 187 }
}
```

| 字段 | 约定 |
| --- | --- |
| `version` | 整数 `1`。客户端忽略未使用的附加字段。 |
| `trainer.id` | `blue` 蓝色男孩、`orange` 橙色女孩、`green` 绿色男孩、`purple` 紫色女孩。 |
| `trainer.ownedSkins` | 必填数组。成员取 `classic` 或 `knight`，允许空数组。 |
| `trainer.equippedSkin` | 可选。明确给出有效时装时优先使用。省略或为 `null` 时，有骑士装就穿骑士装，其余穿经典装。 |
| `companion.no` | JSON 整数，以随包目录中实际存在的 96 个编号为准。129～252 之间有空号。[精灵目录](../assets/bundles/companions/catalog.json) |

## 回退

HTTP 401 表示会话缺失或失效，500 表示接口异常。其他非成功 HTTP 状态、无法解析的 JSON、字段无效、未知版本、精灵编号缺失于目录、网络失败或请求超过 8 秒，也使用同一个默认组合。训练家恢复为蓝色男孩经典装，伙伴恢复为 174 号电纹猫。玩家可以继续探索，HUD 短提示和控制台 `warn` 会显示原因。重开场景会重新请求接口。

## App 确认出战与 PostgreSQL 同步

宿主确认选择后向同一路径发 `PUT`，由 Go 依据已验证的会话写入账号自己的选择。训练家的 `ownedSkins` 由后端决定。App 浏览器可以直接使用实际版附带的模块，等待保存成功后再进场。

```js
import { saveForestSelection } from '/explore/save-forest-selection.mjs';

await saveForestSelection({ trainerId: 'green', equippedSkin: 'classic', companionNo: 129 });
window.location.assign('/explore/');
```

请求体为 `{"version":1,"trainer":{"id":"green","equippedSkin":"classic"},"companion":{"no":129}}`。成功返回 204；登录失效返回 401，骑士装未解锁返回 403，数据无效返回 400，身份或数据库依赖不可用返回 503。新账号默认使用蓝色训练家和 174 号搭档，已有绿色经典形象的玩家在第一次保存森林选择前沿用原形象。App 私有奖励服务通过内网同步皮肤归属。网关、会话与奖励服务接线见 Go 仓库 `docs/森林关卡部署.md`，随完整发布包提供。

## 本地联调

运行 `node tools/codex/build-web.mjs server` 和 `node tools/mock-server/server.mjs`。服务仅监听本机 8790，`/__mock/login` 写入本地假 Cookie 并跳转到游戏。可直接打开下表链接，每个带会话的示例均会先设置假 Cookie。

| 情形 | 本地入口 | 预期结果 |
| --- | --- | --- |
| 新浏览器会话 | [直接进入游戏](http://localhost:8790/) | 接口 401，显示默认搭档。 |
| 正常选择 | [领取测试会话](http://localhost:8790/__mock/login) | 骑士装紫色女孩与 187 号浪纹獭。 |
| 401 | [测试 401](http://localhost:8790/__mock/login?scenario=401) | HUD 与控制台提示 HTTP 401。 |
| 500 | [测试 500](http://localhost:8790/__mock/login?scenario=500) | HUD 与控制台提示 HTTP 500。 |
| 坏数据 | [测试坏数据](http://localhost:8790/__mock/login?scenario=bad) | HTTP 200，数据缺少有效训练家和精灵，触发格式提示。 |
| 未知编号 | [测试未知编号](http://localhost:8790/__mock/login?scenario=unknown) | HTTP 200，精灵编号为 9999，触发目录提示。 |

场景参数由模拟服务端从同源页面的 Referer 读取，各标签页可以独立测试。直接调试接口时也可在接口 URL 上指定 `scenario`。实际版始终请求上文的固定路径。模拟版的 URL 选择参数和 Tab 面板见 [启动与操作](../README.md#场景启动与操作)。
