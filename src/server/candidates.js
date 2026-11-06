/**
 * Model-output cleaning: one candidate per line, then two independent guards —
 *  1. echo guard: normalized (whitespace/punctuation/symbol stripped) either-way
 *     prefix test, which catches "model restated the draft with new punctuation";
 *  2. shingle guard: any continuous 6-character overlap with the draft.
 * Plus questionizeToAction(): the model keeps writing questions even when told
 * to write actions, so the rewrite is mechanical rather than a prompt wish.
 */
import { PREDICT_MAX_CHARS } from './constants.js'

/* 复述检测: 模型最常见的失败是"把草稿换个说法重说一遍"。用户要的是下一句,
   所以候选里只要出现与草稿重合的连续 6 字片段, 就判定为复述并丢弃。 */
function hasCopiedShingle(candidate, draft, size) {
  const clean = (value) => String(value === undefined || value === null ? '' : value).replace(/[\s\p{P}\p{S}]/gu, '')
  const a = clean(candidate)
  const b = clean(draft)
  const n = typeof size === 'number' && size > 2 ? size : 6
  if (a.length < n || b.length < n) return false
  for (let i = 0; i + n <= a.length; i++) {
    if (b.indexOf(a.slice(i, i + n)) !== -1) return true
  }
  return false
}

/* 候选必须"动作句开头"。模型经常仍写成问句(尤其草稿本身是"先确认一下"),
   这里做机械改写:
     - "是A还是B，把C做一遍"  -> 取逗号后的动作句 "把C做一遍"
     - "是不是卡在delay里"    -> "先确认是不是卡在delay里"
     - 改不出来(既非动作开头也无法拆分) -> 丢弃 */
const QUESTION_LEAD = /^(?:是不是|是否|是|有没有|会不会|能不能|可不可以|为什么|为何|要不要|应不应该|难道|怎么|如何|哪里|哪个)/u
const QUESTION_IN_HEAD = /(到底|有没有|是不是|是否|成没成|行不行|对不对|还是|为什么|怎么|没有)/u
const ACTION_LEAD = /^(?:先|把|用|换|加|跑|量|打印|注释|看|试|测|改|拆|移|删|写|检查|确认|对比|打开|关闭|记录|重跑|重新|挂|烧录|连|断|清|保留|定位|分开|隔离|抓|录|画)/u

export function questionizeToAction(text) {
  const value = String(text).replace(/[？?]+$/u, '').trim()
  if (value === '') return ''
  /* 形态一: "疑问从句，动作句" -> 取动作句 */
  const comma = /^(.{2,60}?)[，,；;]\s*(.+)$/u.exec(value)
  if (comma !== null) {
    const head = comma[1]
    const tail = comma[2].trim()
    if (ACTION_LEAD.test(tail) === true && QUESTION_IN_HEAD.test(head) === true) return tail
  }
  /* 形态二: 本身就是动作句 */
  if (ACTION_LEAD.test(value) === true) return value
  /* 形态三: 纯问句 -> 前面加动作词, 保留原问法(不要改写语义) */
  const firstClause = value.split(/[，,]/u)[0]
  if (QUESTION_LEAD.test(value) === true || QUESTION_IN_HEAD.test(firstClause) === true) {
    return '先确认一下' + value
  }
  return value
}

/* 把模型输出的多行候选清洗成字符串数组 */
/* 归一化: 去空白/标点/符号后比较。模型回显草稿时常常改个标点或加个空格,
   直接字符串比较会漏掉 —— 这正是「蓝色重复我已打完的内容」的来源。 */
export function normalizeForCompare(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase()
}

export function parseCandidates(raw, prefix) {
  const out = []
  const seen = new Set()
  for (const line of String(raw).split(/\r?\n/)) {
    let text = line.trim()
    if (text === '') continue
    text = text.replace(/^\s*(?:[-*•]|\d+[.)、]|[（(]\d+[)）])\s*/, '')
    text = text.replace(/^(?:候选|Candidate|选项)\s*\d*\s*[:：]\s*/i, '')
    text = text.replace(/^[\s"'`«»]+/, '').replace(/[\s"'`]+$/, '')
    text = text.replace(/^(?:用户|User)\s*[:：]\s*/i, '')
    if (typeof prefix === 'string' && prefix.length >= 2) {
      for (let k = Math.min(prefix.length, text.length); k >= 2; k--) {
        if (text.startsWith(prefix.slice(prefix.length - k))) { text = text.slice(k); break }
      }
    }
    text = text.replace(/\s+$/, '')
    if (text === '') continue
    /* 动作句改写: 句首为疑问词的候选转成动作句, 转不了就丢 */
    text = questionizeToAction(text)
    if (text === '') continue
    /* 防复述 1: 归一化后回显草稿（短草稿尤其容易漏，6 字闸门拦不住） */
    const normDraft = normalizeForCompare(prefix)
    const normCand = normalizeForCompare(text)
    if (normDraft.length >= 2 && normCand.startsWith(normDraft) === true) continue
    if (normDraft.length >= 2 && normCand.length >= 2 && normDraft.startsWith(normCand) === true) continue
    /* 防复述 2: 与草稿有连续 6 字重合 */
    if (hasCopiedShingle(text, prefix, 6)) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(text.slice(0, PREDICT_MAX_CHARS))
    if (out.length >= 5) break
  }
  return out
}
