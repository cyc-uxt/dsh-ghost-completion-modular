# Ghost Completion for OpenCode

OpenCode 插件（server part），做两件事：

1. **自动挂载 MCP server** —— 不用手改 `opencode.json`，插件通过 `ctx.mcp.transform` 把仓库里的 `adapters/mcp/server.mjs` 注册进去，于是 `ghost_complete` / `ghost_dicts` / `ghost_direction` / `ghost_stats` 四个工具直接可用。
2. **注册 `/ghost` 命令** —— TUI 没有内联 ghost text 的位置，所以用命令式补全：把当前输入尾部的 token 展开成候选列表。

## 安装

在 `opencode.json(c)` 的 `plugins` 数组里指向本目录：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./dsh-ghost-completion/adapters/opencode"]
}
```

相对路径以配置文件所在目录为基准（OpenCode 的规则），也可以写绝对路径或用 `file:///`。

依赖 `@opencode/plugin`（OpenCode 的插件 SDK）。如果本地解析不到，在插件目录执行：

```bash
npm install   # 只装 @opencode/plugin
```

## 用法

```
/ghost 串口调
```

命令会把候选追加在输入后面发出去，例如：

```
串口调

（本地词库候选，可直接采用或忽略）
1. 串口调试
```

也可以直接让模型调用 MCP 工具：

```
> 帮我在词库里找“先给方案再动手”这类约束
> 根据我最近在弄的串口和屏幕，判断下一步该做什么
```

## 实现说明

```js
export default Plugin.define({
  id: 'ghost-completion',
  async setup(ctx) {
    await ctx.mcp.transform((editor) => {
      editor.set('ghost-completion', {
        type: 'local',
        command: [process.execPath, SERVER],
        disabled: false,      // v2 用 disabled，不是 enabled
      })
    })
    await ctx.command.transform((editor) => editor.add({ name: 'ghost', ... }))
  },
})
```

## 已知限制

- **未在真机 OpenCode 上实跑**：本机没有安装 OpenCode，代码按官方 V2 插件文档（`Plugin.define` + `setup(ctx)`、`ctx.mcp.transform`、`ctx.command.transform`）编写，字段名以你本地版本为准。
- 仅词库层；模型整句预测仍属于 DSH 侧能力。
- Desktop 的 `./gui-experimental` 面板未实现——Desktop 端目前也走 MCP 工具。
