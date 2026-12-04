# 教材内容导入

一份 UTF-8 JSON 文件对应一册教材。K50 示例收录「沿着公园小路」和「厨房里的水果午餐」两个单元，共 20 个词、10 个句子、10 个计划日和 10 个背单词关卡。封面、单词配图和词句音频均使用路径占位，实际素材需按路径另行提供。[完整示例](example-textbook.json)

## 导入与启用

在 Go 仓库根目录执行以下命令。先把环境变量 `FUN_PG_DSN` 显式设为目标本机 PostgreSQL 测试库的连接串。

```sh
export GOTOOLCHAIN=local GOFLAGS=-mod=readonly
go run ./cmd/migrate up
go run ./cmd/import-content config/content/example-textbook.json
```

成功时命令输出 `content version N`。导入器校验整册教材，再对解析后的模型重新编码并计算 SHA-256。JSON 的排版和对象字段顺序可以变化，数组顺序参与摘要。重导任一历史版本均返回该版本号，七张表的行数保持原值。

新内容在一个事务中写入独立快照，版本号从 1 递增，发布时间取数据库时钟。更新教材后仍可按旧版本号读取当时的内容。要让客户端看到选定版本，将 `profile-api` 的玩法配置中 `contentVersion` 设为导入输出的数字，再向该进程发送 `SIGHUP`。默认配置为 [practice.v1.json](../gameplay/practice.v1.json)。

## 文件字段

以下表格中 `phrase`、`phraseChinese`、`onboardingWords` 可省略。字段名区分大小写，必填文本须有实际内容。导入器会拒绝未知字段、重复键和 `null`。

| 对象 | 字段与约束 |
|---|---|
| 教材（根对象） | `bookId`、`name`（教材版本名）、`semester`、`coverPath` 为字符串，`grade` 为正整数，`open` 为布尔值，`units` 为至少含两个单元的对象数组。词汇量由所有单元的词条数相加得出。 |
| 单元 | `unitId`、`name` 为字符串。`onboardingWords` 按年级给出首登三题，键为正整数的十进制字符串，值为顺序固定的三个不同词 ID，均须属于本单元。每个年级在一册中只配一组。`words`、`sentences` 为非空对象数组。`planDays`、`vocabLevels` 各有 5 个对象。单元、计划日和关卡的序号均取各自数组中的位置，从 1 开始。 |
| 单词 | `wordId`、`english`、`chinese`、`phonetic`、`imagePath`、`audioPath` 为字符串，可选字符串 `phrase` 表示词组，`phraseChinese` 给出该词组的完整中文译文。 |
| 句子 | `sentenceId`、`english`、`chinese`、`audioPath` 为字符串。`chunks` 是按英文原句顺序切分的非空字符串数组。每个词须保留原拼写，含词内撇号和连字符。句末标点可以省略或单独成块。 |
| 计划日 | `coreWordIds`、`coreSentenceIds` 各为非空字符串数组，只引用本单元的词、句，每组内 ID 唯一。`template` 为恰好 20 个题型编号组成的字符串数组，按练习顺序排列。 |
| 背单词关卡 | `mix` 为对象，必须包含 `PK-T2`、`PK-T4`、`PK-T5` 三种题型，值为该题型的正整数题数，总和为 30。例如 `{"mix":{"PK-T2":14,"PK-T4":10,"PK-T5":6}}`。 |

每册内，单元 ID、单词 ID、句子 ID 各自在同类条目中唯一。修改词句文案时沿用原 ID。

| 学习 PK 题型编号 | 题型 |
|---|---|
| `PK-T1` | 翻卡学词 |
| `PK-T2` | 听音选图 |
| `PK-T3` | 图词配对 |
| `PK-T4` | 看图选词 |
| `PK-T5` | 英中匹配 |
| `PK-T6` | 句子选中译 |
| `PK-T7` | 词块排序 |
