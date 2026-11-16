/**
 * Ghost Completion — OpenCode plugin (server part).
 *
 * OpenCode plugins can register MCP servers through `ctx.mcp.transform`, so the
 * plugin does not re-implement the pipeline: it wires the repo's MCP server into
 * OpenCode automatically. That gives OpenCode the same three tools Claude Code
 * and Codex get from `adapters/mcp/server.mjs`.
 *
 * It also adds a `/ghost` command that expands the current input into dictionary
 * candidates, because the TUI has no inline ghost-text surface.
 *
 * Written against the documented V2 plugin API (`Plugin.define` + `setup(ctx)`).
 * Requires the @opencode/plugin package; see README for wiring.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Plugin } from '@opencode/plugin'
import { completeFor } from '../common.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVER = path.join(HERE, '..', 'mcp', 'server.mjs')

export default Plugin.define({
  id: 'ghost-completion',
  async setup(ctx) {
    /* 1) Auto-register the MCP server: three tools show up without editing
          opencode.json by hand. `disabled` (not `enabled`) is the v2 field. */
    await ctx.mcp.transform((editor) => {
      editor.set('ghost-completion', {
        type: 'local',
        command: [process.execPath, SERVER],
        disabled: false,
      })
    })

    /* 2) `/ghost` command: expand the trailing token into candidates. */
    await ctx.command.transform((editor) => {
      editor.add({
        name: 'ghost',
        description: '用本地词库补全当前输入（返回候选列表）',
        async execute({ sessionID, prompt, delivery }) {
          const text = typeof prompt.text === 'string' ? prompt.text : ''
          const items = completeFor(text, 5)
          if (items.length === 0) return
          const block = items.map((item, index) => `${index + 1}. ${item.text}`).join('\n')
          await ctx.session.prompt({
            ...prompt,
            sessionID,
            delivery,
            text: `${text}\n\n（本地词库候选，可直接采用或忽略）\n${block}`,
          })
        },
      })
    })

    return () => {
      /* Registrations are owned by the transform API; nothing to clean up here. */
    }
  },
})
