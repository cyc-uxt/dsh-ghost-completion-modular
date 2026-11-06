/**
 * Harness `llm` service binding.
 *
 * cordis services must be declared through ctx.inject(['llm'], cb) before they
 * are readable from the callback scope: reading ctx.llm directly is always
 * undefined — that was the root cause of the model tier failing wholesale.
 * The injection callback fires when the service is ready, so a plugin that
 * loads before llm still binds.
 */

let llmService = null
let llmWarned = false

/* cordis 的服务必须通过 ctx.inject(['llm'], cb) 声明后才能在 cb 作用域里访问。
   直接读 ctx.llm 永远是 undefined —— 这是模型层曾经整体失效(BUG)的根因。
   注入回调在服务就绪时触发，因此插件先于 llm 加载也能绑定成功。 */
export function bindLlm(ctx) {
  try {
    ctx.inject(['llm'], (llmCtx) => {
      let candidate = null
      try { candidate = llmCtx.llm } catch (error) { void error }
      if ((candidate === null || candidate === undefined) && typeof llmCtx.get === 'function') {
        try { candidate = llmCtx.get('llm') } catch (error) { void error }
      }
      if (candidate !== undefined && candidate !== null && typeof candidate.stream === 'function') {
        llmService = candidate
        console.info('[dsh-ghost-completion] harness llm service bound; model prediction enabled')
      }
    })
  } catch (error) {
    console.warn('[dsh-ghost-completion] llm injection unavailable: ' + (error instanceof Error ? error.message : String(error)))
  }
}

export function resolveLlm() {
  if (llmService !== null) return llmService
  if (!llmWarned) {
    llmWarned = true
    console.warn('[dsh-ghost-completion] harness llm service not resolvable; model prediction stays off (dictionary tier unaffected)')
  }
  return null
}

/** Whether the harness llm service is bound (health surface). */
export function isLlmBound() {
  return llmService !== null
}
