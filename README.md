# dsh-ghost-completion

[![License: AGPL-3.0-or-later](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)

DSH Web GUI 插件：聊天输入框的「幽灵补全」——Copilot 式淡色虚影，TAB 接受/切换候选。

## 能力

| 层 | 说明 | 视觉 |
|---|---|---|
| 词库补全 | 内置(208 名词/389 约束/38 指令)·个人学习·外部导入·社区包，即时命中 | 灰/蓝 |
| 模型整句预测 | 走宿主账户模型，词库候选作为正向约束喂给模型；一整句 | 蓝 |
| 回合建议 | 一轮对话结束后，输入框出现 3 条用户视角的下一步（定位/验证/改法） | 暖色 |

另含：显示优先级(宿主弹层 > IME > 虚影 > placeholder)、快捷键冲突检测、路由动态发现与坏路由记忆、接受信号数据飞轮、流量监控(耗时/token)、设置页(快捷键/模型/词库/开关)。

## 结构

- `src/index.js`     宿主入口：注册 `/api` 路由、绑定 `llm` 服务
- `src/server/`      宿主半模块：词库/社区包/路由发现/提示词/候选清洗/预测/建议/探针/指标
- `src/client/`      浏览器半模块：虚影状态机/文本模型/预测/建议/设置卡片/存储/配置
- `src/client.js`    浏览器**产物**（`npm run build` 生成，勿手改）
- `src/shared/engine.js` 纯逻辑引擎（可单测；客户端构建时内联同一份代码）
- `adapters/`       其它宿主：`mcp/`（stdio MCP server）、`vscode/`（内联补全扩展）、`opencode/`（插件）
- `assets/`          内置词库与来源说明
- `packs/`           社区词包目录（放入即用；目录见 `packs/index.json`，格式见 [docs/PACKS.md](docs/PACKS.md)）
- `tests/`           93 项回归（引擎/文本模型/词包/视角改写/回退/回显/构建/架构守卫/MCP/适配器/词包工具/客户端冒烟）
- `docs/`            问题与改进汇总；`docs/MODULES.md` 是模块地图

模块边界、依赖约定与「为什么客户端要构建」见 [docs/MODULES.md](docs/MODULES.md)。

## 开发

```bash
npm run build   # 改完 src/client/** 或 src/shared/engine.js 后重建 src/client.js
npm test        # 93 条断言 + 客户端冒烟（含产物新鲜度与架构守卫）
```

宿主半是原生 ESM，改完不需要构建。

## 安装

```
dsh plugin --profile <name> add <本目录路径>
```

## 隐私：会把什么发出去

**词库补全完全在本机完成**，不联网、不产生模型调用。

**模型整句预测 / 回合建议**会调用宿主配置的模型服务，每次请求包含：

| 内容 | 来源 | 上限 |
|---|---|---|
| 你正在输入的前缀 | 输入框光标前的文本 | 400 字符（只取尾部） |
| 最近对话 | 对话区最近 12 条 user/assistant 消息 | 每条 400 字符 |
| 本会话最近 3 条输入 | 内存中保存的发送记录 | 每条 200 字符 |
| 词库命中候选 | 本地词库 | 前 3 条 |
| 会话标识 | 宿主 sessionId | — |

发送目标：宿主 `llm` 服务（通常是你已配置的 provider，与助手本身使用的是同一个账户/额度）。插件不做任何额外上报，个人词库与接受统计只写本机 `localStorage`。

**怎么关**：设置页「开关 → 启用模型预测(整句)」关掉即可只保留本机词库；整页「启用幽灵补全」可完全停用。

## 一键安装（AI 可直接执行）

**给自己：一条命令**（默认 dry-run，只打印计划，不改任何文件）

```bash
npx -y github:cyc-uxt/dsh-ghost-completion-modular -- --profile desktop --apply
```

把 `desktop` 换成你的 profile 名字（`~/.dsh/profiles` 下的目录名）。想看计划就先去掉 `--apply`，
或者加 `--json` 让输出可解析。执行前会备份 profile 的 `package.json`。

**丢给 AI 的指令块**（连代码块一起复制）

```text
请在本机安装 Ghost Completion（DSH 输入框幽灵补全插件）。

1. 先看计划，不要直接改文件：
   npx -y github:cyc-uxt/dsh-ghost-completion-modular -- --profile <profile> --json
   - 不知道 profile：看 ~/.dsh/profiles 下有哪些目录；只有一个就用它，多个就问我
2. 确认计划里的「源目录 / 目标目录 / 注册命令」合理后再执行：
   npx -y github:cyc-uxt/dsh-ghost-completion-modular -- --profile <profile> --apply
3. 重启 DSH，然后验证：
   curl -s http://127.0.0.1:<DSH端口>/dsh-ghost-completion/api/health
   期望 ok=true、nouns=208、constraints=389、commands=38
4. 失败就把命令输出和 health 返回贴给我，不要反复重试，也不要改我别的文件。

约束：
- 只允许改 ~/.dsh/profiles/<profile>/ 下的内容；package.json.bak-ghost-* 是备份，不要删
- 没有 dsh CLI 时安装器会回退到 pnpm link；pnpm 也没有就停下来报告
- 不要碰 ~/.dsh/profiles 下其它 profile
```

**只装某一端**

| 目标 | 命令 | 做什么 |
|---|---|---|
| DSH 插件 | `... -- --target dsh --profile <名字> --apply` | 复制文件 + 注册 + 提示验证 |
| MCP | `... -- --target mcp` | 打印 Claude Code / Codex / OpenCode 的配置片段 |
| VS Code | `... -- --target vscode` | 打印扩展开发宿主的启动命令 |
| OpenCode | `... -- --target opencode` | 打印 `plugins` 配置项 |
| 全部 | `... -- --target all` | 以上全部 |

```text
npx -y github:cyc-uxt/dsh-ghost-completion-modular -- --help
```

## 其它宿主

词库与匹配算法是平台中立的，`adapters/` 把它们接到别的编辑器/CLI 上：

| 宿主 | 目录 | 形态 | 状态 |
|---|---|---|---|
| Claude Code / Codex CLI / OpenCode | `adapters/mcp` | MCP server（stdio），4 个工具 | 可用，7 条集成测试 |
| VS Code | `adapters/vscode` | InlineCompletionItemProvider（原生 ghost text） | 源码完整，需 F5 调试 |
| OpenCode | `adapters/opencode` | 插件：自动挂载 MCP + `/ghost` 命令 | 按官方 V2 API 编写，未在真机实跑 |

终端 TUI 没有内联 ghost text 的位置，所以那里是「工具/命令式补全」；真正的光标处虚影只有 DSH Web 与 VS Code 这类宿主能画。

## 开源协议

[GNU Affero General Public License v3.0 or later](LICENSE)（`AGPL-3.0-or-later`）。

这是一个 copyleft 协议：你可以自由使用、修改、分发，但**分发修改版时必须同样以 AGPL 开源**；如果把它作为网络服务提供给他人使用，也需要向使用者提供对应源码（第 13 条）。商业使用是允许的，只是不能闭源分发。

词库中来自第三方语料的部分见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
