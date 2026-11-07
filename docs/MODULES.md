# 模块地图与改动隔离

插件拆成两层半：**宿主（Node ESM）**、**浏览器（GC 模块 + 单文件产物）**、**共享引擎**。

目标不是「文件多」，而是**改一处只动一处**：每个模块有唯一归属，边界有测试守着。

## 目录

```
src/
  index.js                 宿主入口：注册 /api 路由、绑定 llm 服务（49 行）
  server/                  宿主半，原生 ESM，一文件一职责
    constants.js             路由前缀、调参常量、assets/packs 路径
    dicts.js                 内置词库读取 + 社区包合并（60s 缓存）
    packs.js                 packs/*.json 加载与 mergePacks（纯函数）
    metrics.js               最近 50 条模型调用的流量环
    llm.js                   ctx.inject(['llm']) 惰性绑定
    route-picker.js          provider/model 发现 + 默认路由缓存
    prompts.js               预测 / 建议两套 system + user 提示词
    candidates.js            输出清洗：回显守卫、6 字重复、动作句改写
    predict-lock.js          单飞锁（新请求取消在途、卡死自愈）
    predict-attempt.js       一次调用 + 6s 硬预算
    predict-route.js         路由选择、坏路由记忆、回退策略
    predict-diagnostics.js   /health 与 ?debug=1 的诊断快照
    predict.js               /predict 编排
    suggest.js               /suggest 编排
    probe.js                 /probe 七形态探测
    http.js                  信任围栏 + 七个路由
  shared/engine.js         纯逻辑引擎（服务端 import，浏览器构建时内联）
  client/                  浏览器半，GC.define 模块
    constants.js             localStorage 键、体积/时序常量、虚影配色
    runtime.js               日志、诊断槽、refs、索引脏标记
    text-model.js            Lexical 文本模型：原子序列 + 光标↔偏移↔Range
    context.js               从对话 DOM 取 transcript / sessionId / 运行态
    stores.js                个人学习库、接受统计、会话上下文（**唯一**碰这些 entry 的地方）
    dictionary.js            内置词库 + 导入词库 + 方向层 + 索引重建
    config.js                快捷键 / 模型 / 词条开关 / 回退（唯一写这些 localStorage 键的地方）
    bridge.js                window.__ghostCompletion 调试桥 + 词包导入导出
    settings-card.js         设置页卡片（只读 stores/dictionary 的对外视图）
    overlay.js               虚影状态机：挂载、重算、Tab/Esc、预测调度、回合建议
    entry.js                 插件入口：slots 座位注册
  client.js                **产物**（npm run build 生成，不要手改）
```

## 改一处会动到哪些文件

| 你想改 | 只需要动 | 不需要碰 |
|---|---|---|
| 内置词条 / 中文措辞 | `assets/builtin-dicts.json` | 任何代码 |
| 社区包内容 | `packs/*.json` | 任何代码 |
| 提示词（语气、句式约束） | `server/prompts.js` | 客户端、路由、存储 |
| 候选清洗规则（去回显、动作句） | `server/candidates.js` | 其他 |
| 超时 / 输出长度 / 前缀截断 | `server/constants.js` | 其他 |
| 模型调用方式（prepareCall 参数） | `server/predict-attempt.js` | 客户端 |
| 选哪个 provider / 模型 | `server/route-picker.js` | 其他 |
| 加一条 API 路由 | `server/http.js` + 对应 tier 模块 | 客户端（除非要消费） |
| 虚影渲染 / Tab·Esc 行为 | `client/overlay.js` | 数据层、服务端 |
| 词库匹配/排序算法 | `shared/engine.js` → `npm run build` | 其他（41 条测试兜底） |
| 设置页 UI | `client/settings-card.js` | 存储实现 |
| 学习库/接受统计的字段与上限 | `client/stores.js` | UI、词库、调试桥（都走对外视图） |
| 词库加载 / 导入解析 | `client/dictionary.js` | UI |
| 调试桥输出 | `client/bridge.js` | 其他 |

判据来自依赖图：`overlay`、`settings-card`、`bridge`、`http`、`entry` 是**叶子**
（没有别的模块 import 它们），所以改它们的影响半径是 1。

## 数据形状的归属

`stores.js` 里的 `learnedStore` / `acceptedStore` **不再导出**。外部只能用：

```js
stores.learnedMap()          // 只读视图（buildIndex 用）
stores.acceptedMap()         // 只读视图（排序用）
stores.learnedTexts()        // 词条列表（设置页）
stores.acceptedTexts()       // 统计键列表（设置页）
stores.acceptedStatOf(text)  // 单条统计（设置页）
stores.acceptedLayerTotals() // 分层展示/接受汇总（设置页）
stores.adoptPopularity(map)  // 社区包热度：本地没记录才采用
stores.mergePopularity(map)  // 导出包合并（取 max）
stores.mergeLearned(map)     // 导出包合并（取 max）
stores.sessionSnapshot()     // { texts, tokens, sendCount }
stores.markShown / markAccepted / learnFromText / flushStores
```

改 entry 字段、换存储介质、加一个统计维度，都只动 `stores.js`。

## 守卫（改动越界会直接失败）

`npm test` 会跑这些静态检查，它们不测行为，只锁结构：

| 守卫 | 防的是 |
|---|---|
| `tests/architecture.test.mjs` 无环 | 客户端 / 服务端模块图出现循环依赖 |
| 同上 · 叶子不被依赖 | 有人从 `overlay` / `settings-card` / `bridge` 里 import 东西 |
| 同上 · 存储键归属 | UI 或词库模块直接读 `LS_LEARNED` 这类键 |
| 同上 · localStorage 只许三处 | 绕过 owner 直接写盘 |
| 同上 · 行长预算 | `overlay` / `settings-card` / `http` 重新长成巨石 |
| `tests/build.test.mjs` 产物新鲜度 | 改了源码没 `npm run build` |
| 同上 · 模块唯一注册 / 引擎单一来源 | 引擎又出现第二份副本 |
| 同上 · **函数不重复定义** | 同一个函数在两个模块里各有一份（这个坑真踩过） |

再配一条命令级的静态检查（可选，能抓到「函数体引用了模块外变量」）：

```bash
oxlint -c .oxlintrc.json -A all -D no-undef src
```

## 为什么客户端要构建

DSH 的浏览器启动图为**每个包只解析一个客户端入口**（`exports["./client"]`），注册进
`window.__ModuleLoader__` 后 `require` 是同步的、只认包名，不认相对路径。所以客户端源码
可以拆，但交付时必须是一个文件。

`scripts/build-client.mjs` 做三件事：内联 `src/shared/engine.js`、按序拼接
`src/client/*.js`、套上 loader 外壳。**没有代码转换**，每个模块本来就是
`GC.define(id, factory)`。

发布到 npm 时 `files` 只带 `src/client.js`（产物）与服务端/引擎源码，**不带
`src/client/**` 的开发源码**——模块化是开发期的，运行时体积不受影响。

## 验证

```bash
npm run build   # 改完 src/client/** 或 src/shared/engine.js 后重建
npm test        # 77 条断言 + 客户端冒烟（含上面所有守卫）
```
