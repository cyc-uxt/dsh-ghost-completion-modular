# 社区词包与词库市场（Ghost-Pack v1）

词包是**一个 JSON 文件**，放进 `packs/` 就会被服务端在启动时加载（60 秒缓存），条目追加进补全候选；与内置词条重复的会被丢弃（内置优先）。

## 格式

```jsonc
{
  "schemaVersion": 1,
  "name": "my-domain-pack",          // 必填，展示用
  "description": "一句话说明补什么",   // 可选
  "license": "CC0-1.0",              // 可选，SPDX
  "author": "",                       // 可选
  "homepage": "",                     // 可选
  "dicts": {
    "nouns":       ["逻辑分析仪", { "text": "环形缓冲区", "hint": "ring buffer" }],
    "constraints": [{ "text": "先给方案再动手改", "cat": "engineering" }],
    "commands":    ["/plan"]
  },
  "directions": { /* 可选：领域轨迹，结构同内置 directions */ },
  "popularity": { "逻辑分析仪": { "shown": 30, "accepted": 8 } }   // 可选：别人的接受率
}
```

规则：

- `schemaVersion` 必须是 `1`；`name` 必填；`dicts` 至少有一条。
- 条目可以是字符串，或 `{ text, hint?, cat?, layer? }`。
- 单条建议 ≤ 120 字符（超了会告警，不至于失败）。
- `popularity` 只用于**本地没有记录**的条目；你自己的接受统计永远优先（见 `src/client/stores.js`）。

## 工具

```bash
node scripts/pack.mjs validate                 # 校验 packs/ 下所有包
node scripts/pack.mjs validate packs/x.json    # 校验指定文件
node scripts/pack.mjs index                    # 重新生成 packs/index.json（分发目录）
node scripts/pack.mjs new packs/foo.json --name foo   # 生成模板
```

`index` 会跳过并列出被拒绝的包，有拒绝时退出码为 1，适合放进 CI。

## 分发

`packs/index.json` 就是**目录**：包名、描述、许可证、主页、条目数、各层计数。宿主侧可以通过 `GET /api/packs` 读到它：

```json
{ "ok": true, "data": { "catalog": [...], "generatedAt": "2026-11-16", "rejected": [], "loaded": ["engineering-zh.json"] } }
```

分发方式按成本从低到高：

1. **仓库内**：把包放进本项目 `packs/`，随插件发布。
2. **fork + PR**：别人把自己的包提 PR 到 `packs/`，你跑一次 `validate` + `index`。
3. **独立仓库**：对方维护自己的 pack 仓库，用户在设置页「外部词库 → 导入」载入（当前支持 `.json` ghost-pack 形态）。
4. **远端目录**（未实现）：把 `index.json` 放到一个 URL，客户端定期拉取并提示「有新包」。这是「词库市场」真正落地前缺的最后一块。

## 当前自带的示例包

`packs/engineering-zh.json`（46 条约束）**与内置 `engineering` 类 100% 重复**，合并后新增 0 条——它现在的作用是格式示例，不是有效内容。真正要分发时，请换成内置没有的条目，并用 `node scripts/pack.mjs validate` 确认。
