GC.define("bridge", function (require) {
  'use strict'
  const { NS } = require('constants')
  const runtime = require('runtime')
  const dictionary = require('dictionary')
  const stores = require('stores')
  const { harvestTranscriptFrom } = require('context')
  const { diagState, suggestDiag, refs } = runtime
/* ---- 个人词包导出/导入 (数据飞轮的个人层/社区层最小通道) ----
   控制台入口: window.__ghostCompletion.exportPack() 下载 ghost-pack.json;
   importPack(fileOrJson) 合并 popularity/learned(计数取 max, 去重)。
   共享完整词库请把 pack 文件放进插件包的 packs/ 目录(服务端自动加载)。 */

function exportPack() {
  try {
    const pack = {
      schemaVersion: 1,
      generator: NS,
      exportedAt: new Date().toISOString(),
      dicts: dictionary.getBuiltinDicts(),
      popularity: stores.acceptedMap(),
      learned: stores.learnedMap(),
    }
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'ghost-pack.json'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => { try { URL.revokeObjectURL(url) } catch (error) { void error } }, 2000)
    return true
  } catch (error) {
    void error
    return false
  }
}

async function importPack(source) {
  try {
    const text = typeof source === 'string' ? source : (source !== undefined && source !== null && typeof source.text === 'function' ? await source.text() : '')
    const pack = JSON.parse(text)
    if (pack === null || typeof pack !== 'object' || Array.isArray(pack)) return false
    stores.mergePopularity(pack.popularity)
    stores.mergeLearned(pack.learned)
    window.dispatchEvent(new Event(NS + ':dicts'))
    return true
  } catch (error) {
    void error
    return false
  }
}

/* 热更新会让本模块被再次执行: 必须允许重复定义,
   否则 configurable:false 的第二次 defineProperty 会抛 TypeError,
   整个 factory 失败、插件不挂载(表现: 什么都不显示, 服务端零请求)。 */
const bridgeDescriptor = {
  configurable: true,
  get: () => ({
    exportPack,
    importPack,
    version: NS,
    diag: () => Object.assign({}, diagState, { harvest: harvestTranscriptFrom(typeof document === 'undefined' ? null : document) }),
    /* 手动触发一次建议(排查用): 会打印请求/返回日志 */
    suggestNow: () => {
      if (typeof refs.suggestManual !== 'function') return 'not-mounted'
      try { refs.suggestManual(); return true } catch (error) { return String(error) }
    },
    suggestDiag: () => Object.assign({}, suggestDiag),
    /* 运行时快照: 复现问题后调用它, 把结果发出来即可定位 */
    dump: () => (typeof refs.dumpState === 'function' ? refs.dumpState() : 'not-mounted'),
  }),
}
try {
  Object.defineProperty(window, '__ghostCompletion', bridgeDescriptor)
} catch (error) {
  void error
}

  return { exportPack, importPack }
})
