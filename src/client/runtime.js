GC.define('runtime', function (require) {
  'use strict'
  const { NS } = require('constants')

  /** Render any thrown value as a message string. */
  function messageOf(error) {
    return error instanceof Error ? error.message : String(error)
  }

  /** Self-check snapshot for window.__ghostCompletion.diag(). */
  const diagState = { lastPredictAt: 0, lastPrefixLen: 0, lastTranscriptCount: 0, lastTranscriptChars: 0, lastCandidates: 0, lastError: '' }
  /** Turn-suggestion pipeline diagnostics (module scope: bridge and console read it). */
  const suggestDiag = { lastTrigger: '', lastRequestAt: 0, lastOk: false, lastCount: 0, lastError: '' }
  /** Hooks the mounted overlay publishes for the debug bridge. */
  const refs = { suggestManual: null, dumpState: null }
  /** The builtin index must be rebuilt after learned/accepted/dictionary changes. */
  let indexDirty = true

  function markIndexDirty() { indexDirty = true }
  function takeIndexDirty() {
    if (indexDirty === false) return false
    indexDirty = false
    return true
  }
  function dispatchDictsChanged() {
    window.dispatchEvent(new Event(NS + ':dicts'))
  }

  return { messageOf, diagState, suggestDiag, refs, markIndexDirty, takeIndexDirty, dispatchDictsChanged }
})
