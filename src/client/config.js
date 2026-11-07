GC.define("config", function (require) {
  'use strict'
  const {
    NS, LS_KEYS, LS_MODEL, LS_ROUTE, LS_FALLBACK, LS_LAYERS, LS_ENABLED,
  } = require('constants')
const KEY_CHOICES = [
  { value: 'Tab', label: 'Tab' },
  { value: 'Ctrl+Space', label: 'Ctrl + 空格' },
  { value: 'ArrowRight', label: '→ (行尾)' },
  { value: 'Ctrl+Enter', label: 'Ctrl + Enter' },
]
const DISMISS_CHOICES = [
  { value: 'Escape', label: 'Esc' },
  { value: 'Shift+Escape', label: 'Shift + Esc' },
]

function loadKeyConfig() {
  const fallback = { accept: 'Tab', dismiss: 'Escape' }
  try {
    const raw = localStorage.getItem(LS_KEYS)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return fallback
    const out = { accept: fallback.accept, dismiss: fallback.dismiss }
    if (KEY_CHOICES.some((item) => item.value === parsed.accept)) out.accept = parsed.accept
    if (DISMISS_CHOICES.some((item) => item.value === parsed.dismiss)) out.dismiss = parsed.dismiss
    return out
  } catch (error) {
    void error
    return fallback
  }
}

let keyConfig = loadKeyConfig()
/* 宿主快捷键服务(可选): 用于冲突检测; 由 apply() 注入 */
let shortcutsRef = null

function saveKeyConfig(next) {
  keyConfig = next
  try { localStorage.setItem(LS_KEYS, JSON.stringify(next)) } catch (error) { void error }
}

/* 每种词条一个开关。默认值按实测接受率决定: 个人词库/约束/模型开,
   暖色回合建议(0.8%)、方向轨迹(0%)、斜杠指令(0%) 默认关。 */
const LAYER_DEFS = [
  { key: 'learned', label: '个人词库', hint: '你自己说过、被沉淀下来的词' },
  { key: 'constraints', label: '约束短语', hint: '提示词条款（如“先给方案再动手”）' },
  { key: 'nouns', label: '名词术语', hint: '串口调试、LVGL 这类专业名词' },
  { key: 'custom', label: '外部导入', hint: '设置页导入的词库文件' },
  { key: 'direction', label: '方向轨迹', hint: '技术栈的“下一站”建议' },
  { key: 'commands', label: '斜杠指令', hint: '/plan、/gcc 这类命令' },
  { key: 'llm', label: '模型整句预测', hint: '蓝色整句（消耗 token）' },
  { key: 'suggest', label: '回合建议', hint: '暖色下一步（消耗 token）' },
]
const LAYER_DEFAULTS = { learned: true, constraints: true, nouns: true, custom: true, direction: false, commands: false, llm: true, suggest: false }

/* 设置页选定的 provider/model; 未选则留空走服务端默认路由 */
function loadRouteConfig() {
  try {
    const raw = localStorage.getItem(LS_ROUTE)
    if (!raw) return { provider: '', model: '' }
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return { provider: '', model: '' }
    return {
      provider: typeof parsed.provider === 'string' ? parsed.provider : '',
      model: typeof parsed.model === 'string' ? parsed.model : '',
    }
  } catch (error) {
    void error
    return { provider: '', model: '' }
  }
}

function saveRouteConfig(next) {
  try { localStorage.setItem(LS_ROUTE, JSON.stringify(next)) } catch (error) { void error }
}

/* 是否允许"同 provider 内换模型重试"。默认关闭: 用户不点头, 绝不多花一分钱。
   跨 provider 回退在服务端已被永久禁止, 这里只是同 provider 内的模型替换。 */
function readFallbackEnabled() {
  try { return localStorage.getItem(LS_FALLBACK) === '1' } catch (error) { void error; return false }
}

function writeFallbackEnabled(on) {
  try { localStorage.setItem(LS_FALLBACK, on ? '1' : '0') } catch (error) { void error }
}

function loadLayerConfig() {
  const out = Object.assign({}, LAYER_DEFAULTS)
  try {
    const raw = localStorage.getItem(LS_LAYERS)
    if (raw !== null && raw !== '') {
      const parsed = JSON.parse(raw)
      if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed) === false) {
        for (const def of LAYER_DEFS) {
          if (typeof parsed[def.key] === 'boolean') out[def.key] = parsed[def.key]
        }
      }
    }
  } catch (error) {
    void error
  }
  return out
}

let layerConfig = loadLayerConfig()

function layerOn(key) {
  return layerConfig[key] !== false
}

function saveLayerConfig(next) {
  layerConfig = Object.assign({}, LAYER_DEFAULTS, next)
  try { localStorage.setItem(LS_LAYERS, JSON.stringify(layerConfig)) } catch (error) { void error }
  window.dispatchEvent(new Event(NS + ':dicts'))
}

function readModelEnabled() {
  try { return localStorage.getItem(LS_MODEL) !== '0' } catch (error) { void error; return true }
}

function writeModelEnabled(on) {
  try { localStorage.setItem(LS_MODEL, on ? '1' : '0') } catch (error) { void error }
}

/* 键位字符串 -> 事件匹配 */
function keyMatches(ev, spec) {
  if (typeof spec !== 'string' || typeof ev.key !== 'string') return false
  const parts = spec.split('+')
  const key = parts[parts.length - 1]
  const needCtrl = parts.includes('Ctrl')
  const needShift = parts.includes('Shift')
  const needAlt = parts.includes('Alt')
  if (needCtrl !== (ev.ctrlKey === true)) return false
  if (needShift !== (ev.shiftKey === true)) return false
  if (needAlt !== (ev.altKey === true)) return false
  if (key === 'Space') return ev.key === ' ' || ev.key === 'Spacebar'
  return ev.key === key
}

/* 宿主的 binding 形状是 { code: 'Tab', modifiers: ['primary'|'shift'|'alt'] },
   'primary' 在 Windows 上即 Ctrl。把我们的键位字符串翻译成它。 */
function specToBinding(spec) {
  const parts = String(spec).split('+')
  const key = parts[parts.length - 1]
  const modifiers = []
  if (parts.includes('Ctrl')) modifiers.push('primary')
  if (parts.includes('Shift')) modifiers.push('shift')
  if (parts.includes('Alt')) modifiers.push('alt')
  return { code: key === 'Ctrl' ? 'Tab' : key, modifiers }
}

/* 把内部的 inspect 方式收敛成"我用了哪些键"的可读描述 */
function describeKeys(shortcuts, spec) {
  if (shortcuts === null || shortcuts === undefined || typeof shortcuts.describeBinding !== 'function') return null
  try {
    const result = shortcuts.describeBinding(specToBinding(spec))
    if (result === null || typeof result !== 'object') return null
    return {
      keys: Array.isArray(result.keys) ? result.keys : [],
      issue: typeof result.issue === 'string' ? result.issue : null,
      conflicts: Array.isArray(result.conflicts) ? result.conflicts : [],
    }
  } catch (error) {
    void error
    return null
  }
}

  function currentKeyConfig() { return keyConfig }
  function getLayerConfig() { return layerConfig }
  function getShortcutsRef() { return shortcutsRef }
  function setShortcutsRef(service) { shortcutsRef = service }

  /** Master switch: localStorage '0' disables the whole overlay. */
/** Master switch: persist the overlay on/off state. */
  function writeEnabled(on) {
    try { localStorage.setItem(LS_ENABLED, on ? '1' : '0') } catch (error) { void error }
  }

  function readEnabled() {
    try {
      return localStorage.getItem(LS_ENABLED) !== '0'
    } catch (error) {
      void error
      return true
    }
  }

  return {
    KEY_CHOICES, DISMISS_CHOICES, LAYER_DEFS, currentKeyConfig, getLayerConfig,
    getShortcutsRef, setShortcutsRef, saveKeyConfig, layerOn, saveLayerConfig,
    readEnabled, writeEnabled, readModelEnabled, writeModelEnabled, readFallbackEnabled, writeFallbackEnabled,
    loadRouteConfig, saveRouteConfig, keyMatches, specToBinding, describeKeys,
  }
})
