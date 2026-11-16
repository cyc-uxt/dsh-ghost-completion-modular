/**
 * MCP adapter: speak the protocol to a real child process.
 *
 * These are integration tests — the server is spawned exactly as an MCP client
 * would spawn it (node, stdio transport), so a protocol regression or a broken
 * tool handler fails here rather than inside someone's editor.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('../adapters/mcp/server.mjs', import.meta.url))

function session() {
  const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] })
  let buffer = ''
  const pending = new Map()
  let nextId = 0
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line !== '') {
        const message = JSON.parse(line)
        const resolve = pending.get(message.id)
        if (resolve !== undefined) { pending.delete(message.id); resolve(message) }
      }
      newline = buffer.indexOf('\n')
    }
  })
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout: ${method}`)) }, 8000)
    pending.set(id, (message) => { clearTimeout(timer); resolve(message) })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return { child, request, stop: () => child.kill() }
}

test('MCP: initialize negotiates a protocol and reports the server', async () => {
  const s = session()
  try {
    const response = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    assert.equal(response.result.protocolVersion, '2025-06-18')
    assert.equal(response.result.serverInfo.name, 'ghost-completion')
    assert.ok(response.result.capabilities.tools !== undefined)
  } finally { s.stop() }
})

test('MCP: tools/list exposes the four deterministic tools', async () => {
  const s = session()
  try {
    const response = await s.request('tools/list', {})
    const names = response.result.tools.map((tool) => tool.name).sort()
    assert.deepEqual(names, ['ghost_complete', 'ghost_dicts', 'ghost_direction', 'ghost_stats'])
    for (const tool of response.result.tools) {
      assert.equal(typeof tool.description, 'string')
      assert.equal(tool.inputSchema.type, 'object')
    }
  } finally { s.stop() }
})

test('MCP: ghost_complete answers from the local dictionary', async () => {
  const s = session()
  try {
    const response = await s.request('tools/call', { name: 'ghost_complete', arguments: { prefix: '串口调' } })
    const text = response.result.content[0].text
    assert.match(text, /串口调试/)
  } finally { s.stop() }
})

test('MCP: ghost_dicts searches a layer and reports the source', async () => {
  const s = session()
  try {
    const response = await s.request('tools/call', { name: 'ghost_dicts', arguments: { query: '用中文', layer: 'constraints', limit: 5 } })
    const text = response.result.content[0].text
    assert.match(text, /用中文回答/)
    assert.match(text, /constraints/)
  } finally { s.stop() }
})

test('MCP: ghost_direction picks the MCU domain and its next stage', async () => {
  const s = session()
  try {
    const response = await s.request('tools/call', { name: 'ghost_direction', arguments: { tokens: ['串口', '烧录', '屏幕'] } })
    const text = response.result.content[0].text
    assert.match(text, /嵌入式/)
    assert.match(text, /下一站建议/)
  } finally { s.stop() }
})

test('MCP: ghost_stats matches the shipped dictionary', async () => {
  const s = session()
  try {
    const response = await s.request('tools/call', { name: 'ghost_stats', arguments: {} })
    const text = response.result.content[0].text
    assert.match(text, /名词 208/)
    assert.match(text, /约束 389/)
    assert.match(text, /指令 38/)
  } finally { s.stop() }
})

test('MCP: an unknown method is a protocol error, not a crash', async () => {
  const s = session()
  try {
    const response = await s.request('does/not/exist', {})
    assert.equal(response.error.code, -32601)
  } finally { s.stop() }
})
