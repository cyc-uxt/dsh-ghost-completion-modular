GC.define("settings-card", function (require) {
  'use strict'
  const React = require('react')
  const E = React.createElement
  const { NS, API_BASE, LS_ENABLED, SETTINGS_KEY } = require('constants')
  const { normalizeText } = require('engine')
  const runtime = require('runtime')
  const config = require('config')
  const dictionary = require('dictionary')
  const stores = require('stores')
  const { currentSessionId } = require('context')
  const {
    readEnabled, readModelEnabled, writeModelEnabled, readFallbackEnabled, writeFallbackEnabled,
    layerOn, saveLayerConfig, describeKeys, loadRouteConfig, saveRouteConfig,
    LAYER_DEFS, KEY_CHOICES, DISMISS_CHOICES, saveKeyConfig,
  } = config
  const { saveCustomEntries, parseImportText } = dictionary
function GhostSettingsCard(props) {
  const React2 = React
  const [tick, setTick] = React2.useState(0)
  const [query, setQuery] = React2.useState('')
  const [layer, setLayer] = React2.useState('all')
  const [routeSel, setRouteSel] = React2.useState(loadRouteConfig())
  const [catalog, setCatalog] = React2.useState({ providers: [], models: {} })
  const [testState, setTestState] = React2.useState('')
  const [metrics, setMetrics] = React2.useState({ events: [], totals: null })
  const fileRef = React2.useRef(null)
  const [, force] = React2.useState(0)

  React2.useEffect(() => {
    const bump = () => setTick((value) => value + 1)
    window.addEventListener(NS + ':dicts', bump)
    window.addEventListener('storage', bump)
    const timer = setInterval(bump, 2000)
    return () => {
      window.removeEventListener(NS + ':dicts', bump)
      window.removeEventListener('storage', bump)
      clearInterval(timer)
    }
  }, [])

  /* 拉取宿主可用的 provider/model 目录(设置页的模型选择用) */
  React2.useEffect(() => {
    let alive = true
    fetch(API_BASE + '/providers').then((resp) => resp.json()).then((body) => {
      if (alive !== true) return
      if (body === null || typeof body !== 'object' || body.ok !== true) return
      const data = body.data !== null && typeof body.data === 'object' ? body.data : {}
      setCatalog({
        providers: Array.isArray(data.providers) ? data.providers : [],
        models: data.models !== null && typeof data.models === 'object' ? data.models : {},
      })
    }).catch((error) => { void error })
    return () => { alive = false }
  }, [])

  /* 流量监控: 设置页打开期间每 2 秒拉一次(很轻, 一个 GET) */
  React2.useEffect(() => {
    let alive = true
    const pull = () => {
      fetch(API_BASE + '/metrics').then((resp) => resp.json()).then((body) => {
        if (alive !== true) return
        if (body === null || typeof body !== 'object' || body.ok !== true) return
        const data = body.data !== null && typeof body.data === 'object' ? body.data : {}
        setMetrics({
          events: Array.isArray(data.events) ? data.events : [],
          totals: data.totals !== null && typeof data.totals === 'object' ? data.totals : null,
        })
      }).catch((error) => { void error })
    }
    pull()
    const timer = setInterval(pull, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  const rowStyle = { display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0', borderBottom: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.18))' }
  const muted = { color: 'var(--dsw-alias-fg-muted, #8a8a8a)', fontSize: '12px' }
  const badge = { display: 'inline-block', padding: '1px 6px', borderRadius: '4px', fontSize: '11px', background: 'var(--dsw-alias-bg-raised, rgba(128,128,128,.14))' }
  const sectionTitle = { margin: '14px 0 6px', fontWeight: 600, fontSize: '13px' }
  const selectStyle = { padding: '2px 6px', borderRadius: '4px', background: 'var(--dsw-alias-bg-raised, rgba(128,128,128,.12))', color: 'inherit', border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.3))' }

  const enabled = readEnabled()
  const modelOn = readModelEnabled()
  const shortcuts = config.getShortcutsRef()
  const acceptInfo = describeKeys(shortcuts, config.currentKeyConfig().accept)
  const dismissInfo = describeKeys(shortcuts, config.currentKeyConfig().dismiss)

  const dicts = dictionary.getBuiltinDicts()
  const nouns = Array.isArray(dicts.nouns) ? dicts.nouns : []
  const constraints = Array.isArray(dicts.constraints) ? dicts.constraints : []
  const commands = Array.isArray(dicts.commands) ? dicts.commands : []
  const domains = dicts.directions !== undefined && dicts.directions !== null && Array.isArray(dicts.directions.domains) ? dicts.directions.domains : []
  const learnedKeys = Object.keys(stores.learnedStore)
  const acceptedKeys = Object.keys(stores.acceptedStore)
  /* 每层实测数据: 展示 / 接受 / 接受率(用于开关旁的决策依据) */
  const layerStats = {}
  for (const stat of Object.values(stores.acceptedStore)) {
    if (stat === null || typeof stat !== 'object') continue
    const key = typeof stat.layer === 'string' ? stat.layer : 'unknown'
    const row = layerStats[key] || (layerStats[key] = { shown: 0, accepted: 0 })
    row.shown += Number(stat.shown) || 0
    row.accepted += Number(stat.accepted) || 0
  }

  const textOf = (entry) => (typeof entry === 'string' ? entry : (entry !== null && typeof entry === 'object' && typeof entry.text === 'string' ? entry.text : ''))
  const rows = []
  const pushRows = (list, source) => {
    for (const entry of list) {
      const text = textOf(entry)
      if (text === '') continue
      rows.push({ text, source })
    }
  }
  pushRows(nouns, '内置·名词')
  pushRows(constraints, '内置·约束')
  pushRows(commands, '内置·指令')
  for (const entry of dictionary.getCustomEntries()) rows.push({ text: entry.text, source: '外部导入' })
  for (const key of learnedKeys) rows.push({ text: key, source: '个人学习' })
  const statsOf = (text) => stores.acceptedStore[normalizeText(text)] || null
  const filter = layer === 'all' ? null : layer
  const q = query.trim().toLowerCase()
  const filtered = rows.filter((row) => {
    if (filter !== null && row.source.indexOf(filter) === -1) return false
    if (q === '') return true
    return row.text.toLowerCase().indexOf(q) !== -1
  }).slice(0, 300)

  return E('div', { 'data-ghost-settings': '', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
    E('div', { style: sectionTitle }, '快捷键'),
    E('div', { style: rowStyle },
      E('span', { style: { minWidth: '96px' } }, '接受补全'),
      E('select', {
        style: selectStyle,
        value: config.currentKeyConfig().accept,
        onChange: (ev) => { saveKeyConfig(Object.assign({}, config.currentKeyConfig(), { accept: ev.target.value })); force((n) => n + 1) },
      }, KEY_CHOICES.map((choice) => E('option', { key: choice.value, value: choice.value }, choice.label))),
      acceptInfo === null
        ? E('span', { style: muted }, '宿主快捷键服务不可用, 无法检测冲突')
        : (acceptInfo.conflicts.length > 0
          ? E('span', { style: { ...muted, color: 'var(--dsw-alias-fg-warning, #d9822b)' } }, '被占用: ' + acceptInfo.conflicts.join(', '))
          : E('span', { style: muted }, '未发现冲突')),
    ),
    E('div', { style: rowStyle },
      E('span', { style: { minWidth: '96px' } }, '取消/换候选'),
      E('select', {
        style: selectStyle,
        value: config.currentKeyConfig().dismiss,
        onChange: (ev) => { saveKeyConfig(Object.assign({}, config.currentKeyConfig(), { dismiss: ev.target.value })); force((n) => n + 1) },
      }, DISMISS_CHOICES.map((choice) => E('option', { key: choice.value, value: choice.value }, choice.label))),
      dismissInfo === null
        ? E('span', { style: muted }, '—')
        : (dismissInfo.conflicts.length > 0
          ? E('span', { style: { ...muted, color: 'var(--dsw-alias-fg-warning, #d9822b)' } }, '被占用: ' + dismissInfo.conflicts.join(', '))
          : E('span', { style: muted }, '未发现冲突')),
    ),
    E('div', { style: { ...muted, marginTop: '4px' } }, '说明: 输入框内的 Tab / Esc 由插件接管; 若与宿主命令冲突会在此提示, 换一个键即可。'),

    E('div', { style: sectionTitle }, '模型'),
    E('div', { style: rowStyle },
      E('span', { style: { minWidth: '96px' } }, '预测模型'),
      E('select', {
        style: selectStyle,
        value: routeSel.provider,
        onChange: (ev) => {
          const provider = ev.target.value
          const next = { provider, model: '' }
          saveRouteConfig(next)
          setRouteSel(next)
        },
      },
        E('option', { value: '' }, '自动(默认路由)'),
        catalog.providers.map((provider) => E('option', { key: provider, value: provider }, provider)),
      ),
      E('select', {
        style: selectStyle,
        value: routeSel.model,
        disabled: routeSel.provider === '',
        onChange: (ev) => {
          const next = { provider: routeSel.provider, model: ev.target.value }
          saveRouteConfig(next)
          setRouteSel(next)
        },
      },
        E('option', { value: '' }, routeSel.provider === '' ? '—' : '自动'),
        (catalog.models[routeSel.provider] || []).map((model) => E('option', { key: model, value: model }, model)),
      ),
      E('button', {
        type: 'button',
        style: { ...selectStyle, cursor: 'pointer' },
        onClick: () => {
          if (routeSel.provider === '' || routeSel.model === '') { setTestState('请先选 provider 与模型'); return }
          setTestState('测试中…')
          fetch(API_BASE + '/probe', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ variant: 'prepare-session', prompt: '用一句中文打个招呼', route: routeSel, sessionId: currentSessionId() }),
          }).then((resp) => resp.json()).then((body) => {
            const first = body !== null && typeof body === 'object' && body.data !== null && typeof body.data === 'object' && Array.isArray(body.data.results) ? body.data.results[0] : null
            if (first === null) { setTestState('测试失败: 无结果'); return }
            if (typeof first.error === 'string' && first.error !== '') { setTestState('失败: ' + first.error.slice(0, 80)); return }
            const text = typeof first.text === 'string' && first.text !== '' ? first.text : '(空响应)'
            setTestState('OK: ' + text.slice(0, 60))
          }).catch((error) => { setTestState('失败: ' + (error && error.message ? error.message : String(error))) })
        },
      }, '测试'),
    ),
    E('div', { style: { ...muted, marginTop: '2px' } }, routeSel.provider === '' ? '当前: 自动(优先 opencode-go 套餐, 默认 deepseek-v4.1-flash; 不可用会自动回落)' : ('当前: ' + routeSel.provider + ' / ' + (routeSel.model === '' ? '自动' : routeSel.model))),
    E('div', { style: { ...muted, minHeight: '16px' } }, testState),

    E('div', { style: sectionTitle }, '词条类型（每种一个开关）'),
    LAYER_DEFS.map((def) => {
      const stat = layerStats[def.key]
      const rate = stat !== undefined && stat.shown > 0 ? Math.round((stat.accepted / stat.shown) * 100) : null
      return E('div', { key: def.key, style: rowStyle },
        E('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', minWidth: '200px' } },
          E('input', {
            type: 'checkbox',
            checked: layerOn(def.key),
            onChange: (ev) => {
              const next = Object.assign({}, config.getLayerConfig())
              next[def.key] = ev.target.checked
              saveLayerConfig(next)
              force((n) => n + 1)
            },
          }),
          def.label,
        ),
        E('span', { style: { ...muted, flex: 1 } }, def.hint),
        E('span', { style: { ...muted, minWidth: '150px', textAlign: 'right' } },
          stat === undefined || stat.shown === 0
            ? '暂无数据'
            : ('展示 ' + stat.shown + ' / 接受 ' + stat.accepted + (rate === null ? '' : ' · ' + rate + '%')),
        ),
      )
    }),
    E('div', { style: { ...muted, marginTop: '4px', lineHeight: '1.6' } },
      '默认值按实测接受率设定：个人词库(36%)、约束短语(27%)、模型整句(19%) 开启；',
      E('br'),
      '回合建议(0.8%)、方向轨迹(0%)、斜杠指令(0%) 默认关闭——它们的模型调用很贵，但几乎没人接受。',
    ),

    E('div', { style: sectionTitle }, '显示优先级'),
    E('div', { style: { ...muted, lineHeight: '1.8' } },
      '1. 宿主菜单 / 弹窗（斜杠菜单、命令弹窗、审批框）—— 最高，虚影自动让位',
      E('br'),
      '2. 输入法组合态 —— 虚影隐藏，Tab 不被拦截',
      E('br'),
      '3. 输入框为空 → 回合建议（暖色）；输入框有内容 → 只有模型预测（蓝色）',
      E('br'),
      '   词库命中的候选不再单独显示，而是作为「参考约束」喂给模型，由模型统一输出',
      E('br'),
      '4. Placeholder —— 虚影出现时自动隐藏，虚影消失后恢复',
    ),

    /* 回退开关: 默认关闭。跨 provider 回退在服务端永久禁止。 */
    E('div', { style: rowStyle },
      E('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        E('input', {
          type: 'checkbox',
          checked: readFallbackEnabled(),
          onChange: (ev) => { writeFallbackEnabled(ev.target.checked); force((n) => n + 1) },
        }),
        '允许失败时自动换用同一 provider 内的其它模型',
      ),
    ),
    E('div', { style: { ...muted, marginTop: '2px', lineHeight: '1.6' } },
      '默认关闭：只调用你选定的那一个模型，失败就不显示预测，绝不会动别的官方通道。',
      E('br'),
      '跨 provider 回退已永久禁止（不会自动切到原厂账号/API 计费）。',
    ),

    E('div', { style: sectionTitle }, '开关'),
    E('div', { style: rowStyle },
      E('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        E('input', {
          type: 'checkbox',
          checked: enabled,
          onChange: (ev) => { try { localStorage.setItem(LS_ENABLED, ev.target.checked ? '1' : '0') } catch (error) { void error } window.dispatchEvent(new Event(NS + ':dicts')); force((n) => n + 1) },
        }),
        '启用幽灵补全',
      ),
    ),
    E('div', { style: rowStyle },
      E('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        E('input', {
          type: 'checkbox',
          checked: modelOn,
          onChange: (ev) => { writeModelEnabled(ev.target.checked); force((n) => n + 1) },
        }),
        '启用模型预测(整句)',
      ),
    ),

    E('div', { style: sectionTitle }, '流量监控'),
    E('div', { style: { ...muted, display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      E('span', { style: badge }, '请求 ' + (metrics.totals === null ? 0 : (metrics.totals.count || 0))),
      E('span', { style: badge }, '输入 ' + (metrics.totals === null ? 0 : (metrics.totals.inputTokens || 0)) + ' tok'),
      E('span', { style: badge }, '输出 ' + (metrics.totals === null ? 0 : (metrics.totals.outputTokens || 0)) + ' tok'),
      E('span', { style: badge }, '平均 ' + (metrics.totals === null ? 0 : (metrics.totals.avgMs || 0)) + ' ms'),
    ),
    E('div', { style: { maxHeight: '190px', overflowY: 'auto', marginTop: '6px', fontSize: '12px' } },
      metrics.events.length === 0
        ? E('div', { style: muted }, '还没有请求记录 —— 在输入框里打几个字、或等一轮对话，就会出现在这里')
        : metrics.events.slice().reverse().slice(0, 14).map((event, index) => E('div', {
          key: String(event.seq === undefined ? index : event.seq),
          style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '2px 0' },
        },
          E('span', { style: { ...badge, minWidth: '46px', textAlign: 'center' } }, event.kind === 'suggest' ? '建议' : '预测'),
          E('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            String(event.provider || '') + '/' + String(event.model || '')),
          E('span', { style: { width: '62px', textAlign: 'right' } }, String(event.ms || 0) + ' ms'),
          E('span', { style: { width: '92px', textAlign: 'right' } },
            String(event.inputTokens || 0) + ' / ' + String(event.outputTokens || 0) + ' tok'),
          E('span', {
            style: { width: '18px', textAlign: 'center', color: event.ok === true ? 'inherit' : 'var(--dsw-alias-fg-warning, #d9822b)' },
          }, event.ok === true ? '✓' : '✗'),
        )),
    ),
    E('div', { style: { ...muted, marginTop: '2px' } },
      '只统计本插件发起的模型调用（预测 / 回合建议），保留最近 50 条；输入/输出为 token 数，耗时为服务端到完成的时间。'),
    '',
    E('div', { style: sectionTitle }, '词库概览'),
    E('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', ...muted } },
      E('span', { style: badge }, '名词 ' + nouns.length),
      E('span', { style: badge }, '约束 ' + constraints.length),
      E('span', { style: badge }, '指令 ' + commands.length),
      E('span', { style: badge }, '方向轨迹 ' + domains.length + ' 个领域'),
      E('span', { style: badge }, '个人学习 ' + learnedKeys.length),
      E('span', { style: badge }, '接受统计 ' + acceptedKeys.length),
      E('span', { style: badge }, '外部导入 ' + dictionary.getCustomEntries().length),
    ),
    E('div', { style: { ...muted, marginTop: '6px' } },
      '来源: 内置词库(assets/builtin-dicts.json) · 个人学习(你发送过的消息自动沉淀) · 社区包(package/packs/*.json) · 方向层(内置轨迹的下一站建议)',
    ),

    E('div', { style: sectionTitle }, '外部词库'),
    E('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      E('input', {
        type: 'file',
        accept: '.json,.txt,.md,.csv,application/json,text/plain',
        ref: fileRef,
        style: { display: 'none' },
        onChange: (ev) => {
          const input = ev.target
          const file = input.files && input.files[0]
          if (!file) return
          file.text().then((raw) => {
            const parsed = parseImportText(raw, file.name)
            if (parsed.length === 0) { setTestState('导入失败: 文件里没有可用词条'); return }
            const merged = dictionary.getCustomEntries().slice()
            const seen = new Set(merged.map((entry) => normalizeText(entry.text)))
            for (const item of parsed) {
              const key = normalizeText(item.text)
              if (seen.has(key)) continue
              seen.add(key)
              merged.push(item)
            }
            saveCustomEntries(merged.slice(0, 2000))
            window.dispatchEvent(new Event(NS + ':dicts'))
            setTestState('已导入 ' + parsed.length + ' 条, 当前外部词库共 ' + merged.length + ' 条')
            input.value = ''
          }).catch((error) => {
            setTestState('读取文件失败: ' + (error && error.message ? error.message : String(error)))
            input.value = ''
          })
        },
      }),
      E('button', {
        type: 'button',
        style: { ...selectStyle, cursor: 'pointer' },
        onClick: () => { if (fileRef.current) fileRef.current.click() },
      }, '导入词库文件'),
      E('button', {
        type: 'button',
        style: { ...selectStyle, cursor: 'pointer' },
        onClick: () => {
          saveCustomEntries([])
          window.dispatchEvent(new Event(NS + ':dicts'))
          setTestState('已清空外部词库')
        },
      }, '清空'),
      E('span', { style: muted }, '当前 ' + dictionary.getCustomEntries().length + ' 条'),
    ),
    E('div', { style: { ...muted, marginTop: '4px' } }, '支持 .txt / .md（每行一条，可用 # 注释）、.csv（取第一列）、.json（字符串数组 / {nouns,constraints,commands} / ghost-pack）。导入的词条与内置词库同级参与补全，可用上方搜索框查看与来源筛选。'),

    E('div', { style: sectionTitle }, '词库与预测词来源'),
    E('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      E('input', {
        placeholder: '搜索词条…',
        value: query,
        onChange: (ev) => setQuery(ev.target.value),
        style: { ...selectStyle, minWidth: '200px', padding: '4px 8px' },
      }),
      E('select', { style: selectStyle, value: layer, onChange: (ev) => setLayer(ev.target.value) },
        E('option', { value: 'all' }, '全部来源'),
        E('option', { value: '内置·名词' }, '内置·名词'),
        E('option', { value: '内置·约束' }, '内置·约束'),
        E('option', { value: '内置·指令' }, '内置·指令'),
        E('option', { value: '个人学习' }, '个人学习'),
        E('option', { value: '外部导入' }, '外部导入'),
      ),
      E('span', { style: muted }, '匹配 ' + filtered.length + ' 条'),
    ),
    E('div', { style: { maxHeight: '260px', overflowY: 'auto', marginTop: '6px' } },
      filtered.length === 0
        ? E('div', { style: muted }, '没有匹配的词条')
        : filtered.map((row, index) => {
          const stat = statsOf(row.text)
          return E('div', { key: row.text + ':' + index, style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '3px 0', fontSize: '12px' } },
            E('span', { style: { ...badge, minWidth: '74px', textAlign: 'center' } }, row.source),
            E('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.text),
            stat === null
              ? E('span', { style: muted }, '—')
              : E('span', { style: muted }, '见' + stat.shown + ' / 收' + stat.accepted),
          )
        }),
    ),
  )
}

  return { GhostSettingsCard }
})
