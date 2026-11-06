/**
 * System + user prompts for the two model tiers.
 *
 * Rules live in `system`, context in `user`. The key semantic (learned the
 * hard way): everything the user already typed is APPENDED to, so the model
 * must never rewrite, restate or rephrase the draft — only continue it.
 */

/* 预测请求的 system 提示: 规则放 system, 上下文放 user。
   关键语义(踩过坑): 用户已经打出来的字, 输出会被【直接追加】在它后面 ——
   模型绝不能改写、复述、或换个说法重说一遍草稿, 只能往下写新的内容。 */
export const PREDICT_SYSTEM_PROMPT = [
  '你是聊天输入框的「下一句预测」引擎，运行在 DeepSeek Harness（AI 编程与工程协作工具）里。',
  '你要预测的是：用户本人接下来会对助手说的那句话。',
  '',
  '【写成什么】',
  '1. 用用户口吻，写成**下一步要做什么**的动作句：先排查X / 换成Y / 加一个Z来验证 / 先量一下W。',
  '2. 句首必须是动作词（先 / 把 / 用 / 换 / 加 / 跑 / 量 / 打印 / 注释掉）。',
  '   禁止用「是不是」「有没有」「会不会」「为什么」「能不能」开头；需要判断时把判断放到句末。',
  '   纯问句只在必须澄清需求时使用，且三条里最多一条。',
  '3. 不要用助手口吻解释知识、给完整答案或下结论。',
  '4. 你的输出会被【原样追加】在用户已输入内容后面。绝不重复、改写、复述用户已打出来的字——',
  '   即使只改标点、加空格、换同义词，也属于回显，会被丢弃。',
  '5. 第一条候选必须从草稿最后半句的话题【顺势接下去】，读起来像同一段话，而不是另起一句。',
  '6. 优先用「架构式推进」的写法：先定目标与边界，再比较方案，再拆分步，最后给验收；',
  '   一句话点出「下一步该确定什么」，比堆细节更有用。',
  '',
  '【三条候选要覆盖不同方向】',
  '① 定位：缩小范围、分离变量（先注释掉某段、只保留最小复现）。',
  '② 验证：用另一个手段确认假设（换一块板子、换一个程序、量一下波形）。',
  '③ 改法：换实现或加机制（把阻塞改非阻塞、加超时、换中断方式）。',
  '并结合"同类问题的常规做法"给出方向，而不是泛泛而问。',
  '',
  '【两种模式】',
  '- 草稿已是一句完整的话 → 预测它【之后】的下一句动作。',
  '- 草稿是半句 → 续写这半句，让它通顺完整。',
  '',
  '【输出格式】',
  '- 输出 5 行候选（程序只取前三条符合格式的），每行一整句话（15~60 字），按可能性从高到低',
  '- 只写句子本身：不要编号、不要引号、不要解释、不要 markdown、不要"用户："前缀',
  '- 用与用户相同的语言（中文为主）',
  '- 反例（不要这样写）：「是不是卡在 delay 里？」→ 应写成「把 delay 注释掉重新烧录，看串口是否恢复」',
  '- 完全无法预测时只输出一个空行',
  '',
  '示例 A（灯闪烁的中断里加了 delay 导致卡住）：',
  '用户已输入：我在小灯闪烁的定时器中断里加了 delay 函数，现在整机像卡住了',
  '候选：',
  '把中断里的 delay 去掉，改成置标志位在主循环里处理。',
  '用最小程序只点灯，确认灯珠和限流电阻是不是好的。',
  '量一下中断进出的时间间隔，看有没有被 delay 拖住。',
  '',
  '示例 B（需求还很模糊）：',
  '用户已输入：我想给这个插件加个功能',
  '候选：',
  '看现有设置页有哪些位置可以挂，挑改动最小的一个先做。',
  '写个最小验证脚本，确认这个功能需要的接口能拿到。',
  '把需求写成三条验收标准，再决定做不做。',
].join('\n')

/* 判断草稿是否已经是一句完整的话 */
function draftLooksComplete(draft) {
  const text = String(draft || '').trim()
  if (text === '') return false
  return /[。！？!?…]$/.test(text) || text.length >= 12
}

/* user 侧上下文: 真实对话 + 工作方向 + 当前草稿 + 明确的预测模式 */
function draftForHints(prefix) {
  return typeof prefix === 'string' ? prefix.trim() : ''
}

export function buildPredictUserPrompt(prefix, context) {
  const ctx = context !== undefined && context !== null && typeof context === 'object' && !Array.isArray(context) ? context : null
  const transcript = ctx !== null && Array.isArray(ctx.transcript)
    ? ctx.transcript
      .filter((item) => item !== null && typeof item === 'object' && typeof item.text === 'string' && item.text.trim() !== '')
      .slice(-8)
    : []
  const lines = []
  if (transcript.length > 0) {
    lines.push('【最近对话】（从旧到新，最后一条是最新进展；已截断）')
    for (const item of transcript) {
      const who = item.kind === 'user' ? '用户' : '助手'
      lines.push(who + '：' + item.text.replace(/\s+/g, ' ').slice(0, 240))
    }
    lines.push('')
  } else if (ctx !== null && Array.isArray(ctx.recent) && ctx.recent.length > 0) {
    lines.push('【用户最近发过的消息】')
    for (const item of ctx.recent.slice(-3)) {
      if (typeof item === 'string' && item.trim() !== '') lines.push('- ' + item.slice(0, 200))
    }
    lines.push('')
  }
  if (ctx !== null) {
    const direction = ctx.direction !== undefined && ctx.direction !== null && typeof ctx.direction === 'object' && !Array.isArray(ctx.direction) ? ctx.direction : null
    if (direction !== null && typeof direction.name === 'string' && direction.name !== '') {
      const stageHint = typeof direction.stageHint === 'string' && direction.stageHint !== '' ? '；可能的下一站：' + direction.stageHint : ''
      lines.push('【工作方向】' + direction.name + stageHint)
      lines.push('')
    }
  }
  /* 词库命中的候选作为正向约束喂给模型: 它知道"用户词库里有什么",
     可以在其基础上续写或直接采用, 于是词库能力被并入预测而不是单独一档。 */
  const hints = ctx !== null && Array.isArray(ctx.hints)
    ? ctx.hints.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 4)
    : []
  if (draftForHints(prefix) !== '' && hints.length > 0) {
    lines.push('【词库里的相关候选】（可优先采用或据此改写，不要整句照抄；不要复述用户已输入部分）')
    for (const item of hints) lines.push('- ' + item.slice(0, 80))
    lines.push('')
  }
  const draft = typeof prefix === 'string' ? prefix : ''
  if (draft.trim() === '') {
    lines.push('【用户正在输入】输入框是空的 —— 用户正要开口说第一句话，预测这一整句。')
    return lines.join('\n')
  }
  lines.push('【用户已输入】（你的输出会直接追加在这段文字后面）')
  lines.push('«' + draft + '»')
  lines.push('')
  const complete = draftLooksComplete(draft)
  lines.push(complete
    ? '【模式】用户已经说完一句 —— 预测它之后的下一句全新内容。禁止复述或改写上面这句话。'
    : '【模式】用户还没说完 —— 续写这半句，让它通顺完整。')
  return lines.join('\n')
}

/* 回合结束后给用户的「下一步」建议(复刻豆包/Qwen 的三选一):
   面向"用户接下来会说什么", 三条分别覆盖 深入 / 验证 / 推进。 */
export const SUGGEST_SYSTEM_PROMPT = [
  '你是聊天输入框的「下一步建议」引擎，运行在 DeepSeek Harness（AI 编程与工程协作工具）里。',
  '根据对话，给出用户接下来最可能对助手说出的 3 条话。',
  '',
  '规则（必须遵守）：',
  '- 用用户口吻，写成**下一步要做什么**的动作句（先排查X / 换成Y / 加一个Z验证），不要写成反问句',
  '- 只写句子本身，每条 12~28 字；不要编号、不要引号、不要解释',
  '- 三条覆盖不同方向：① 定位问题 ② 验证假设 ③ 改法/推进',
  '- 结合上面进展与同类问题的常规做法，给出具体可执行的方向，不要空泛',
  '- 不要复述对话里已有的内容',
  '- 用中文',
  '- 完全无法判断时只输出一个空行',
].join('\n')

export function buildSuggestUserPrompt(context) {
  const ctx = context !== undefined && context !== null && typeof context === 'object' && !Array.isArray(context) ? context : null
  const transcript = ctx !== null && Array.isArray(ctx.transcript)
    ? ctx.transcript
      .filter((item) => item !== null && typeof item === 'object' && typeof item.text === 'string' && item.text.trim() !== '')
      .slice(-10)
    : []
  const lines = []
  if (transcript.length > 0) {
    lines.push('【最近对话】（从旧到新，最后一条是最新完成的助手回复）')
    for (const item of transcript) {
      const who = item.kind === 'user' ? '用户' : '助手'
      lines.push(who + '：' + item.text.replace(/\s+/g, ' ').slice(0, 400))
    }
  } else {
    lines.push('【最近对话】暂无内容。')
  }
  lines.push('')
  lines.push('请给出用户接下来最可能输入的 3 条短句。')
  return lines.join('\n')
}
