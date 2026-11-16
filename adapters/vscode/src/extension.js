/**
 * Ghost Completion for VS Code.
 *
 * VS Code has a first-class ghost-text surface: InlineCompletionItemProvider.
 * Unlike the DSH overlay (which has to park a fixed span at a caret rect), the
 * editor renders the item natively and owns TAB handling — so this adapter is
 * thin: read the text before the caret, ask the shared pipeline for candidates,
 * hand them back.
 *
 * Dictionary access lives in ../common.mjs (ESM), loaded lazily so the extension
 * host can stay CommonJS.
 */
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const vscode = require('vscode')

const MAX_PREFIX = 400
let pipeline = null

async function loadPipeline(context) {
  if (pipeline !== null) return pipeline
  /* The extension is loaded from adapters/vscode; the shared pipeline sits one
     level up. Packaging this folder standalone would need that file copied in. */
  const url = pathToFileURL(path.join(context.extensionPath, '..', 'common.mjs')).href
  pipeline = await import(url)
  return pipeline
}

function activate(context) {
  const provider = {
    async provideInlineCompletionItems(document, position, inlineContext, token) {
      if (token !== undefined && token.isCancellationRequested) return { items: [] }
      const config = vscode.workspace.getConfiguration('ghostCompletion')
      if (config.get('enabled') !== true) return { items: [] }

      const api = await loadPipeline(context)
      const endOffset = document.offsetAt(position)
      const start = document.positionAt(Math.max(0, endOffset - MAX_PREFIX))
      const prefix = document.getText(new vscode.Range(start, position))
      if (prefix.trim() === '') return { items: [] }

      const limit = Math.max(1, Math.min(Number(config.get('maxItems')) || 5, 10))
      const items = api.completeFor(prefix, limit).map((candidate) => {
        const item = new vscode.InlineCompletionItem(candidate.insert)
        /* Insert at the caret: the typed token stays, only the remainder is added. */
        item.range = new vscode.Range(position, position)
        return item
      })
      return { items }
    },
  }

  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider),
  )

  context.subscriptions.push(
    vscode.commands.registerCommand('ghostCompletion.stats', async () => {
      const api = await loadPipeline(context)
      const s = api.stats()
      vscode.window.showInformationMessage(
        `Ghost Completion：名词 ${s.nouns} / 约束 ${s.constraints} / 指令 ${s.commands}；社区包新增 ${s.packs} 条；领域 ${s.domains} 个`,
      )
    }),
  )
}

function deactivate() {
  pipeline = null
}

module.exports = { activate, deactivate }
