# Super Vibe Bot

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-4d6bfe"></a>
  <img alt="version 0.10.1" src="https://img.shields.io/badge/version-0.10.1-2ea44f">
  <img alt="DSH Web GUI plugin" src="https://img.shields.io/badge/DSH-Web%20GUI%20plugin-8a63d2">
</p>

<p align="center">
  <a href="README.md">中文</a> · <b>English</b>
</p>

<p align="center">
  <b>Press Tab. Let the next sentence write itself.</b><br>
  Ghost-text completion for the DSH Web GUI composer: instant local dictionary completion,
  optional whole-sentence model prediction, and turn suggestions — one implementation, many hosts.
</p>

<p align="center">
  <img src="docs/demo/tab-complete-demo.gif" alt="Keep pressing Tab and the sentence completes itself (GIF demo)" width="840">
</p>

> A 24-second looping demo: type half a sentence → a pale blue ghost continues it → **Tab** accepts /
> **Tab** again cycles to the next candidate / **Esc** dismisses it.

> The repository is now named `super-vibe-bot`; the in-package `dsh-ghost-completion` identifiers
> (package name / plugin id / API route / localStorage prefix) will be unified in the next release —
> behaviour is unaffected today. This repository is the **modular version** (server / client / shared
> engine split, browser half shipped as a build artifact); the legacy single-file implementation lives at
> [cyc-uxt/super-vibe-bot-legacy](https://github.com/cyc-uxt/super-vibe-bot-legacy).

## Features

### 1. Short-word completion — local dictionary, zero latency

Type a character; the dictionary completes the word. No network, no model call, no tokens.

<p align="center"><img src="docs/demo/short-word.png" alt="Short-word completion: typing one character completes the word" width="820"></p>

- Built-in dictionary: **208 nouns / 389 prompt constraints / 38 plugin commands**
- Personal learning: tokens are harvested from the messages you send (cap: 500)
- External import: `.txt` / `.md` (one entry per line) / `.csv` (first column) / `.json` (array or ghost-pack)
- Community packs: drop a `packs/*.json` file in and it loads; `packs/index.json` is the catalog,
  `GET /api/packs` serves it, and `scripts/pack.mjs` validates/builds the catalog (see
  [docs/PACKS.md](docs/PACKS.md))

### 2. Whole-sentence prediction — using the model you already run

When the local dictionary misses, the plugin predicts a full sentence through the host's account model.
Dictionary hits are fed to the model as **positive constraints**, so it continues in your terminology
instead of starting a different sentence.

<p align="center"><img src="docs/demo/long-sentence.png" alt="Predicting the next sentence from the conversation" width="820"></p>

- While the model is thinking, the ghost shows a pulsing "···" indicator, then turns into text
  <img src="docs/demo/thinking.png" alt="Pulsing dots while the prediction model thinks" width="820">
- **Hard anti-echo gate**: after normalizing (stripping whitespace/punctuation) the candidate is compared
  both ways against your draft, so the plugin never "predicts" what you already typed with a different
  comma or space
- Requests only fire when the host is idle and the caret has stopped moving; no duplicate request while
  one is in flight

### 3. Caret, wrapping, and display priority

The ghost always sits right behind the **real caret** and never covers existing text; when a line is
full it wraps onto the next one.

<p align="center"><img src="docs/demo/caret-accurate.png" alt="The ghost follows the real caret instead of landing after an existing colon" width="820"></p>
<p align="center"><img src="docs/demo/wrap-next-line.png" alt="Long completions wrap onto the next line" width="820"></p>

Display priority: **host menus/popups > IME composition > ghost text > placeholder**.
Slash menus, command popups and approval dialogs push the ghost aside; Tab is not intercepted while an
IME is composing.

### 4. Turn suggestions — after a reply, what to do next

When the composer is empty right after a turn ends, the plugin offers three **user-voice** next steps
(localize / verify / fix). Tab accepts, Esc cycles. Off by default — it is the most expensive tier and
not everyone needs it.

<p align="center"><img src="docs/demo/opinion.png" alt="Turn suggestions: actionable next steps mid-conversation" width="820"></p>

### 5. Settings page — every layer is exposed

<p align="center"><img src="docs/demo/settings-layers.png" alt="Eight entry types, each with its own switch and measured acceptance rate" width="820"></p>
<p align="center"><img src="docs/demo/settings-traffic.png" alt="Traffic monitor and dictionary overview" width="820"></p>

- Key bindings with **conflict detection** (if the host already owns a shortcut, you are told)
- Prediction model selection (provider / model) plus a one-click test button
- **Eight entry layers, one switch each**: personal dictionary, constraints, nouns, external import,
  direction track, slash commands, whole-sentence prediction, turn suggestions. Each row shows its
  measured *shown / accepted / acceptance rate*, and the defaults are derived from that data
- Traffic monitor: the last 50 model calls with latency and tokens (memory only)
- Dictionary overview with source filtering, external word-list import/clear
- Failure-fallback switch (off by default, see "Billing guard" below)

### 6. One implementation, many hosts

The DSH overlay is only one front end; the local dictionary pipeline is standalone and reused elsewhere:

- **MCP server** (`adapters/mcp/`): stdio + JSON-RPC with four deterministic tools
  `ghost_complete` / `ghost_dicts` / `ghost_direction` / `ghost_stats` — works with Claude Code,
  Codex CLI, OpenCode and any MCP client; no network, no model calls
- **VS Code extension** (`adapters/vscode/`): an `InlineCompletionItemProvider` with native ghost text
- **OpenCode plugin** (`adapters/opencode/`): mounts the MCP server and registers a `/ghost` command
- **One-shot installer** (`scripts/install.mjs`): dry-run by default; `--apply` copies the runtime and
  registers the profile, with `--target dsh|mcp|vscode|opencode|all`

## Privacy and security

**One line: the dictionary tier and every adapter are fully local; the model tier goes through the host
service you already pay for; the plugin stores no keys and has no telemetry.**

### Three data boundaries

| Capability | Network | When it happens |
|---|---|---|
| Dictionary completion / personal learning / external word lists / adapters | **No network** | Every keystroke or tool call, computed locally |
| Whole-sentence prediction | Host's `llm` service → your configured model provider | Dictionary miss + ≥400 ms idle; can be disabled |
| Turn suggestions | Same as above | Turn ended, composer empty; **off by default** |

### What every model request carries (with hard limits)

| Field | Content | Limit |
|---|---|---|
| Draft prefix | Text before the caret, tail only | 400 chars |
| Conversation | Recent user/assistant messages from the page (16 scanned, 8 used) | 240 chars each |
| Recently sent messages | Fallback when the conversation DOM is unavailable | last 3 × 200 chars |
| Dictionary hits | Fed to the model as "reference constraints" | max 4 × 80 chars |
| Work direction | Technical direction inferred from the conversation (may include a one-line "next stop") | one short label |
| sessionId | Host session id (required by some providers such as `opencode-go`) | as-is |

**Never sent**: file contents, workspace paths, clipboard, screenshots, other sessions, any API key.

### Adapters and installer

- The MCP server / VS Code extension / OpenCode plugin only use the **local dictionary pipeline**:
  no network, no model calls, no credential access. The MCP server is a stdio process spawned on demand
  by the client (Claude Code / Codex / OpenCode).
- The installer is dry-run by default and only prints steps; `--apply` copies runtime files and registers
  the profile, backing up `package.json` before writing. It never reads or writes secrets.

### Keys and accounts

- The plugin **does not read, store, or forward** any API key or token. There is no `process.env`,
  no credential access path anywhere in the code.
- Model calls are issued by the DSH host's `llm` service with the account and credentials you configured
  in DSH; the credentials live in the host's own storage.
- No third-party analytics, no stats SDK, no remote configuration.
- The repository contains **no keys**; `.gitignore` blocks `.env` / `*.pem` / `*.key` / `id_*` /
  `credentials*.json`, and GitHub secret scanning plus push protection are enabled.

### Local data (all in browser localStorage)

| Key (current prefix `dsh-ghost-completion.`) | Content | Cap |
|---|---|---|
| `learned.v1` | Personal learned dictionary | 500 entries |
| `accepted.v1` | Shown/accepted statistics (the data flywheel) | 2000 entries |
| `custom.v1` | Imported word lists | 2000 entries |
| `enabled` / `model.v1` | Master switch / model-tier switch | — |
| `keys.v1` | Key bindings | — |
| `route.v1` | Selected provider / model | — |
| `fallback.v1` | Allow same-provider model retry | — |
| `layers.v1` | The eight layer switches | — |

The traffic monitor lives in **memory** only (last 50 events) and clears on reload. Removing the plugin
directory or clearing site data removes everything.

### Network and interface surface

- The browser half has exactly 6 `fetch` calls, all same-origin `<mount>/dsh-ghost-completion/api/*` —
  **no external domains at all**.
- The server half exposes 8 local routes (`dicts` / `providers` / `packs` / `predict` / `suggest` /
  `probe` / `metrics` / `health`) and only trusts **loopback Host** or **same-origin requests**
  (`Sec-Fetch-Site`).
- No `eval` / `new Function` / listening sockets; dictionaries are read from the plugin directory only.
- Verify it yourself:

  ```bash
  grep -rn "fetch("   src/client/ src/client.js    # all same-origin API_BASE
  grep -n "isTrusted" src/server/http.js            # route trust fence: loopback / same origin
  grep -rn "process\.env\|apiKey\|credential" src/  # no output
  grep -rn "child_process\|node:net\|node:http" src/ # no output
  ```

### Billing guard

- **Zero fallback by default**: only the model you selected is called. If it fails, no ghost is shown —
  the plugin never silently switches to another model.
- **Cross-provider fallback is permanently forbidden**: it will never move your request onto a
  different billing channel behind your back.
- Same-provider model retry still requires you to opt in manually.
- Turn suggestions are off by default, and the traffic monitor makes latency/tokens visible per call.

### Known limits

- Text sent by the model tier reaches the model provider you selected and is governed by their privacy
  policy. **Disable "whole-sentence prediction" if you do not want that** — dictionary completion and
  adapters keep working.
- While an IME is composing, the ghost hides and Tab is not intercepted; this is intentional.
- The personal learned dictionary comes from messages you sent — it stays on this machine, and exporting
  it requires a manual action.

## Install

Requires the [DSH (DeepSeek Harness)](https://github.com/deepseek-ai) Web GUI:

```bash
dsh plugin --profile <profile-name> add <path-to-this-directory>
```

Or use the one-shot installer (dry-run by default; review, then `--apply`):

```bash
npx -y github:cyc-uxt/super-vibe-bot -- --target dsh --profile <profile-name> --apply
```

`--target` accepts `dsh | mcp | vscode | opencode | all`; restart DSH afterwards.

## Usage

| Action | Default key | Notes |
|---|---|---|
| Accept completion | `Tab` | Accepts the current ghost; press again to cycle candidates |
| Dismiss / next candidate | `Esc` | Hides the ghost first; cycles to the next candidate when several exist |
| Trigger prediction | 400 ms idle | Only fires when the dictionary misses |

You can rebind the accept key to `Ctrl+Space` / `→` / `Ctrl+Enter`, and the dismiss key to `Shift+Esc`,
in the settings page.

## Structure

```
src/index.js         host entry: wiring only (registers /api routes, binds the llm service)
src/server/          host half: 18 modules (dictionary/packs/route discovery/prompts/candidate cleanup/predict/suggest/probe/metrics)
src/client/          browser half: 11 modules (ghost state machine/text model/stores/config/settings card/debug bridge)
src/client.js        browser **artifact** (generated by `npm run build`, do not edit)
src/shared/engine.js pure completion engine (shared by Node tests and the browser build)
adapters/            other hosts: mcp/ (stdio MCP server), vscode/, opencode/
scripts/             build-client.mjs / install.mjs / pack.mjs
assets/              built-in dictionary and source notes
packs/               community word packs (catalog in packs/index.json, format in docs/PACKS.md)
tests/               99 regression tests + client smoke (engine/text model/packs/echo/build/architecture guard/MCP/adapters/installer)
docs/                module map (MODULES.md), pack format (PACKS.md), issues and improvements
```

Module boundaries and "why the browser half is built" are documented in
[docs/MODULES.md](docs/MODULES.md).

## Development and tests

```bash
npm run build   # rebuild src/client.js after editing src/client/** or src/shared/engine.js
npm test        # 99 assertions + client smoke (includes artifact freshness and architecture guards)
```

The host half is plain ESM and needs no build.

## License

[AGPL-3.0-or-later](LICENSE). Commercial use and modification are allowed; distributed derivative works
must stay open source, and network-service deployments must offer the source to their users (§13).
