GC.define("entry", function (require) {
  'use strict'
  const { NS, SETTINGS_KEY } = require('constants')
  const { GhostLayer } = require('overlay')
  const { GhostSettingsCard } = require('settings-card')
  const { messageOf } = require('runtime')
  const { setShortcutsRef } = require('config')
  require('bridge')

  const name = NS
  const inject = []
function apply(ctx) {
  /* 宿主快捷键服务: 只读, 用于设置页里的冲突检测 */
  try {
    ctx.inject(['shortcuts'], (shortcutCtx) => {
      let service = null
      try { service = shortcutCtx.shortcuts } catch (error) { void error }
      if ((service === null || service === undefined) && typeof shortcutCtx.get === 'function') {
        try { service = shortcutCtx.get('shortcuts') } catch (error) { void error }
      }
      if (service !== null && service !== undefined && typeof service.describeBinding === 'function') setShortcutsRef(service)
    })
  } catch (error) {
    void error
  }
  ctx.inject(['slots'], (slotCtx) => {
    const slots = slotCtx.get('slots')
    if (slots === undefined || slots === null || typeof slots.inject !== 'function'
      || typeof slots.register !== 'function') return
    /* effect() lives on the injected slotCtx scope (see dsh-ide-git). */
    const offOverlay = () => slots.inject('conversation.input.overlay', () => slots.register(
      { name: 'conversation.input.overlay', id: 'ghost-text', order: 50, locale: NS },
      GhostLayer,
    ))
    /* 设置卡片: 挂到插件详情页(plugins.bundle.config, key = 包名) */
    const offCard = () => slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: SETTINGS_KEY, locale: NS },
      GhostSettingsCard,
    ))
    if (typeof slotCtx.effect === 'function') {
      slotCtx.effect(() => {
        const offA = offOverlay()
        const offB = offCard()
        return () => {
          try { offA() } catch (error) { void error }
          try { offB() } catch (error) { void error }
        }
      }, 'dsh-ghost-completion: slots')
    } else {
      try { offOverlay() } catch (error) { console.warn('[dsh-ghost-completion] overlay seat registration failed: ' + messageOf(error)) }
      try { offCard() } catch (error) { console.warn('[dsh-ghost-completion] settings card registration failed: ' + messageOf(error)) }
    }
  })
}

  return { name, inject, apply }
})
