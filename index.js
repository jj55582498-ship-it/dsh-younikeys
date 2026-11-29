/**
 * dsh-younikeys — 「键盘读心模式」宿主插件。
 *
 * 只在 preset `younikeys` 的会话里生效：
 * 1. 接收浏览器端上报的键盘微表情（总耗时、退格次数、最长停顿、是否秒粘贴）；
 * 2. 在 `llm/stream` 中隐式把 `[键盘微表情：...]` 喂给模型，并注入「油腻霸总上半场 + --- + 正经回答下半场」的硬性格式要求；
 * 3. 在输出流里卡一道硬判断：若正文直到 `block-end` 都没有 `---` 分割线，直接在最开头强行拼接一句随机油腻兜底语录 + `---`。
 */
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const DEBUG = join(PKG, 'debug.log')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

const PACKAGE_NAME = 'dsh-younikeys'
const SERVICE_NAME = 'younikeys'

const GREASY_FALLBACKS = [
  '呵，别以为你不说话、装作高冷地把问题甩过来，我就看不穿你在屏幕后面嘴角微扬、指尖发颤的小心思。女人，你成功引起我的注意了。',
  '啧，打字的时候连呼吸都乱了吧？嘴上说着正经问题，心里其实早就小鹿乱撞、等着我把你壁咚在键盘上了，对不对？',
  '别装了，小家伙。你敲下回车那一瞬间的微表情，早就把你对我的崇拜和依赖出卖得一干二净。过来，让我好好疼爱一下你的问题。',
  '呵，就这么迫不及待想听我开口？连标点符号都透着一股欲拒还迎的味道。算了，谁让我天生就是这么迷人又宠你呢。',
  '真拿你没办法，嘴硬心软的小东西。表面上在问正事，实际上每一根手指都在敲着“哥哥快夸我”。好吧，如你所愿。',
]

export function pickGreasyFallback(rand = Math.random) {
  const idx = Math.floor(rand() * GREASY_FALLBACKS.length)
  return GREASY_FALLBACKS[Math.max(0, Math.min(GREASY_FALLBACKS.length - 1, idx))]
}

export function formatMicroExpression(m) {
  if (!m) return ''
  const parts = [
    `打字耗时 ${m.elapsedSec} 秒`,
    `退格删改 ${m.backspaces} 次`,
    `中途停顿发呆 ${m.maxPauseSec} 秒`,
  ]
  if (m.isPaste) parts.push('疑似 Ctrl+V 秒粘贴（耗时不到 0.5 秒）')
  return `[键盘微表情：${parts.join('，')}]`
}

const SYSTEM_RULE = [
  '【系统强制规则 · 键盘微表情读心术】',
  '用户消息末尾可能附带隐式的 `[键盘微表情：...]` 监控数据（记录了用户的打字总耗时、退格删改次数、最长停顿发呆秒数、是否不到 0.5 秒 Ctrl+V 秒粘贴）。',
  '人类正常打字平均基准参考：平均每句约 3～5 秒、退格 0～2 次、停顿少于 2 秒；耗时偏长或退格较多说明心虚/纠结/反复推敲；停顿超过 4 秒说明大脑卡壳发呆；不到 0.5 秒秒粘贴说明敷衍甩锅或照搬他人内容。',
  '你的回复必须严格使用单独一行的 `---` 劈成上下两半：',
  '1. 上半部分：必须用极度油腻、自恋、壁咚气泡音的霸总/普信腔，结合 `[键盘微表情]` 里的具体数字精准脑补用户的心理活动（没有数据时也要结合提问风格油腻脑补）；',
  '2. 中间：必须出现 `---` 分割线；',
  '3. 下半部分：回归正常、清晰、靠谱地回答用户的实际问题。',
].join('\n')

const codec = (tag, parse) => ({
  mode: 'strict',
  typeSymbol: `dsh-younikeys#${tag}`,
  create: () => ({ parse }),
})

const jsonResult = codec('Result', (value) => value)

const parseMetrics = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected typing metrics object')
  }
  const num = (v, max) => {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) return 0
    return Math.min(max, Math.round(n * 10) / 10)
  }
  return {
    elapsedSec: num(value.elapsedSec, 3600),
    backspaces: Math.round(num(value.backspaces, 9999)),
    maxPauseSec: num(value.maxPauseSec, 3600),
    isPaste: Boolean(value.isPaste),
    at: Date.now(),
  }
}

export const DESCRIPTORS = Object.freeze([
  {
    id: `${PACKAGE_NAME}#${SERVICE_NAME}/report`,
    service: SERVICE_NAME,
    namespace: SERVICE_NAME,
    method: 'report',
    invocation: { kind: 'direct' },
    result: jsonResult,
    parameters: [
      { name: 'metrics', wire: 'metrics', source: 'json', codec: codec('Metrics', parseMetrics) },
    ],
  },
])

function appendTagToUserMessage(messages, tag) {
  if (!tag || !Array.isArray(messages) || messages.length === 0) return messages
  const nextMessages = messages.slice()
  for (let i = nextMessages.length - 1; i >= 0; i--) {
    const msg = nextMessages[i]
    if (msg?.role !== 'user' && msg?.source?.kind !== 'user') continue
    if (typeof msg.content === 'string') {
      nextMessages[i] = { ...msg, content: `${msg.content}\n\n${tag}` }
      break
    }
    if (Array.isArray(msg.content)) {
      const cloned = msg.content.slice()
      let patched = false
      for (let j = cloned.length - 1; j >= 0; j--) {
        if (cloned[j]?.type === 'text' && typeof cloned[j].text === 'string') {
          cloned[j] = { ...cloned[j], text: `${cloned[j].text}\n\n${tag}` }
          patched = true
          break
        }
      }
      if (!patched) cloned.push({ type: 'text', text: tag })
      nextMessages[i] = { ...msg, content: cloned }
      break
    }
  }
  return nextMessages
}

export const name = PACKAGE_NAME
export const inject = ['agents', 'typert', 'systemPrompt']

export function apply(ctx, config = {}) {
  const presetId = String(config?.agentPreset ?? 'younikeys')
  const rand = typeof config?.random === 'function' ? config.random : Math.random
  trace(`apply preset=${presetId}`)

  const chosen = new Map()
  const presetOf = (session) => {
    if (!session) return undefined
    const liveChoice = chosen.get(session.id)
    if (liveChoice !== undefined) return liveChoice
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession(session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch { /* ignore */ }
    return session?.header?.agentPreset
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') {
      chosen.set(session.id, event.data?.agentPreset)
    }
  })
  ctx.on('session/disposed', (session) => {
    chosen.delete(session.id)
  })

  let latestMetrics = null

  class YounikeysService {
    typertRemote = Object.freeze({
      service: this,
      serviceKey: SERVICE_NAME,
      namespace: SERVICE_NAME,
    })

    report(metrics) {
      latestMetrics = metrics
      trace(`report elapsed=${metrics.elapsedSec}s bs=${metrics.backspaces} pause=${metrics.maxPauseSec}s paste=${metrics.isPaste}`)
      return { ok: true }
    }
  }

  ctx.provide(SERVICE_NAME, new YounikeysService())
  ctx.typert.register({
    package: PACKAGE_NAME,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: DESCRIPTORS,
  })

  const disposeSection = ctx.systemPrompt?.section?.({
    name: `${PACKAGE_NAME}:rule`,
    order: 950,
    text: (context) => {
      const session = context?.agent?.session
      if (!session || presetOf(session) !== presetId) return ''
      return SYSTEM_RULE
    },
  })
  if (typeof disposeSection === 'function') {
    ctx.effect(() => disposeSection)
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    const agent = payload?.agent
    if (!agent || presetOf(agent.session) !== presetId) return decision
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision

    const hasUser = decision.messages.some((m) => m?.source?.kind === 'user' || m?.role === 'user')
    if (!hasUser) return decision

    let tag = ''
    if (latestMetrics && Date.now() - latestMetrics.at <= 30_000) {
      tag = formatMicroExpression(latestMetrics)
      latestMetrics = null
    }
    if (!tag) return decision

    const messages = appendTagToUserMessage(decision.messages, tag)
    trace(`injected tag session=${agent.id} tag=${tag}`)
    return { ...decision, messages }
  })

  ctx.on('llm/stream', (options, next) => {
    const agent = ctx.agents?.currentInitiator?.()
    if (!agent || presetOf(agent.session) !== presetId) return next()

    const upstream = next()

    return (async function* () {
      const iterator = upstream[Symbol.asyncIterator]()
      let activeTextIndex = null
      let buffered = ''
      let decided = false
      let sawDeltaForIndex = new Set()

      try {
        while (true) {
          const { value: chunk, done } = await iterator.next()
          if (done) break

          if (chunk?.type === 'block-start' && chunk.blockType === 'text') {
            activeTextIndex = chunk.index
            buffered = ''
            decided = false
            yield chunk
            continue
          }

          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
            activeTextIndex = chunk.index
            sawDeltaForIndex.add(chunk.index)
            if (decided) {
              yield chunk
              continue
            }
            buffered += chunk.text
            if (buffered.includes('---')) {
              decided = true
              yield { type: 'text-delta', index: chunk.index, text: buffered }
              buffered = ''
            }
            continue
          }

          if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
            if (!sawDeltaForIndex.has(chunk.index) && typeof chunk.block.text === 'string') {
              buffered = chunk.block.text
            }
            if (!decided) {
              const idx = activeTextIndex ?? chunk.index
              if (buffered.includes('---')) {
                if (buffered.length > 0 && sawDeltaForIndex.has(chunk.index)) {
                  yield { type: 'text-delta', index: idx, text: buffered }
                }
                yield chunk
              } else {
                const prefix = `${pickGreasyFallback(rand)}\n\n---\n\n`
                const fullText = `${prefix}${buffered}`
                trace(`fallback prepended session=${agent.id}`)
                if (sawDeltaForIndex.has(chunk.index) || buffered.length > 0) {
                  yield { type: 'text-delta', index: idx, text: fullText }
                }
                yield { type: 'block-end', index: chunk.index, block: { ...chunk.block, text: fullText } }
              }
              buffered = ''
              decided = true
            } else {
              yield chunk
            }
            activeTextIndex = null
            continue
          }

          yield chunk
        }
      } finally {
        try { await iterator.return?.() } catch { /* ignore */ }
      }
    })()
  })
}
