# Ghost Completion for VS Code

编辑器原生内联补全：借用 `InlineCompletionItemProvider`，把本地词库（名词 / 提示词约束 / 斜杠指令）作为淡色 ghost text 显示在光标后。**沿用编辑器的 TAB 行为**，不接管键盘。

## 为什么这个宿主最像 DSH

DSH 那半边要自己在 `contenteditable` 上画一个 `position:fixed` 的 span、自己处理光标矩形与 TAB；VS Code 把「画」和「接受」都标准化了，所以这里的适配层只有 60 行。

## 运行（开发态）

1. 用 VS Code 打开本目录 `adapters/vscode`
2. 按 **F5**（Run Extension），会开一个扩展开发宿主窗口
3. 在任意文件里输入 `串口调`、`/plan`、`先给方案` 等前缀，等约 100ms 看虚影

也可以命令行：

```bash
code --extensionDevelopmentPath="<repo>/adapters/vscode"
```

## 配置

| 设置项 | 默认 | 说明 |
|---|---|---|
| `ghostCompletion.enabled` | `true` | 总开关 |
| `ghostCompletion.maxItems` | `5` | 每次最多几条候选（1–10） |

命令面板里还有 `Ghost Completion: 显示词库规模`，用来确认词库加载成功（应显示 208 / 389 / 38）。

## 目录约定

扩展通过 `context.extensionPath/../common.mjs` 引用仓库里的共享管线（`adapters/common.mjs`），所以**要在这个仓库里运行**。如果要单独打包发布，需要把 `common.mjs` 与 `assets/`、`packs/` 一起复制进扩展目录，或改成打包器内联。

## 已知限制

- 只覆盖词库层，不含模型整句预测（那需要 API key 与网络，属于另一条产品线）。
- 个人学习库在浏览器 `localStorage`，这里读不到；跨端同步待后续。
- 词库索引在进程内常驻，改 `assets/builtin-dicts.json` 后需要重载窗口。
