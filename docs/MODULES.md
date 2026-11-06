# 模块地图

插件拆成两层半：**宿主（Node ESM）**、**浏览器（GC 模块 + 单文件产物）**、**共享引擎**。

## 目录

```
src/
  index.js                 宿主入口：注册 /api 路由、绑定 llm 服务（只有 40 行）
  server/                  宿主半，原生 ESM，一文件一职责
    constants.js             端口前缀、调参常量、assets/packs 路径
    dicts.js                 内置词库读取 + 社区包合并（60s 缓存）
    packs.js                 packs/*.json 加载与 mergePacks（纯函数，可单测）
    metrics.js               最近 50 条模型调用的流量环
    llm.js                   ctx.inject(['llm']) 惰性绑定
    route-picker.js          provider/model 发现 + 默认路由缓存
    prompts.js               预测 / 建议两套 system + user 提示词
    candidates.js            输出清洗：回显守卫、6 字重复守卫、动作句改写
    predict-lock.js          单飞锁（新请求取消在途、卡死自愈）
    predict-attempt.js       一次调用 + 硬预算
    predict-route.js         路由选择、坏路由记忆、回退策略
    predict-diagnostics.js   /health 与 ?debug=1 的诊断快照
    predict.js               /predict 编排
    suggest.js               /suggest 编排
    probe.js                 /probe 七形态探测
    http.js                  信任围栏 + 七个路由
  shared/engine.js         纯逻辑引擎：分词 / 建索引 / 匹配 / 排序 / 方向层
  client/                  浏览器半，GC.define 模块（每文件一个依赖声明）
    constants.js             localStorage 键、体积/时序常量、虚影配色
    runtime.js               日志、诊断槽、refs、索引脏标记
    text-model.js            Lexical 文本模型：原子序列 + 光标↔偏移↔Range
    context.js               从对话 DOM 取 transcript / sessionId / 运行态
    stores.js                个人学习库、接受统计、会话上下文、落盘节流
    dictionary.js            内置词库 + 导入词库 + 方向层 + 索引重建
    config.js                快捷键 / 模型 / 词条开关 / 回退 等 localStorage 配置
    bridge.js                window.__ghostCompletion 调试桥 + 词包导入导出
    settings-card.js         设置页卡片（React，纯渲染 + 配置读写）
    overlay.js               虚影状态机：挂载、重算、Tab/Esc、预测调度、回合建议
    entry.js                 插件入口：slots 座位注册
  client.js                **产物**（npm run build 生成，不要手改）
```

## 为什么客户端要构建

DSH 的浏览器启动图为**每个包只解析一个客户端入口**（`exports["./client"]`），注册进
`window.__ModuleLoader__` 后 `require` 是同步的、只认包名，不认相对路径。所以客户端源码
可以拆，但交付时必须是一个文件。

`scripts/build-client.mjs` 只做三件事：把 `src/shared/engine.js` 内联成 `engine` 模块、
按固定顺序拼接 `src/client/*.js`、套上 loader 的 factory 外壳。**没有任何代码转换** ——
每个模块本来就是普通的 `GC.define(id, factory)` 文件，构建只是把它们放进同一个闭包。

因此同一份引擎代码同时供 Node 测试、宿主半和浏览器使用，不再有三份会漂移的副本。

## 约定

- 跨模块**状态**通过访问器传递（`getBuiltinDicts()`、`currentKeyConfig()`），不要解构快照，
  否则模块内部的 `let` 被替换后引用会失效。
- 客户端模块之间不允许循环依赖（`GC.require` 在工厂返回后才缓存）。
- 改完 `src/client/**` 或 `src/shared/engine.js` 必须 `npm run build`；
  `tests/build.test.mjs` 会在产物过期时失败。
- 宿主半是原生 ESM，改完直接生效，不需要构建。

## 验证

```bash
npm test        # 71 条断言 + 客户端冒烟（二次加载 / 关键函数 / 产物新鲜度）
npm run build   # 重新生成 src/client.js
```

可选的静态检查（能抓到「函数体里引用了模块外变量」这类测试覆盖不到的错）：

```bash
oxlint -c .oxlintrc.json -A all -D no-undef src
```

`.oxlintrc.json` 需要 `env.browser`、`env.node` 与 `globals.GC`（构建器注入）。
