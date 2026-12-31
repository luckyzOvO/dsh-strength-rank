/**
 * Strength-ranked model selector (host-only DSH bundle).
 *
 * Registers a virtual LLM provider named "按实力排序" that lists every
 * model from every other provider, sorted by its AIHOT leaderboard score, and
 * forwards each call to the real provider adapter without a second
 * "llm/stream" waterfall pass.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['llm']

const PROVIDER = 'aihot-strength-rank'
const PROVIDER_NAME = '按实力排序'
const MODEL_SEPARATOR = '::'
const LEADERBOARD_URL = 'https://aihot.news/leaderboard.md'
const SOURCE_PAGE = 'https://aihot.news/leaderboard'
const LEADERBOARD_FILE = join(dirname(fileURLToPath(import.meta.url)), 'leaderboard.json')
const REFRESH_AFTER_MS = 6 * 60 * 60 * 1000
const RETRY_AFTER_MS = 60 * 60 * 1000
const POLL_MS = 15 * 60 * 1000
const MIN_REFRESH_ROWS = 10

// Ids whose bare name differs from the exact leaderboard row. Explicitly
// versioned ids (for example "deepseek-v4.1-flash-1214") match exactly first.
const FORCED_ALIASES = {
  deepseekv41flash: 'DeepSeek V4.1 Flash 1214',
  deepseekv4pro: 'DeepSeek V4 Pro 0813',
}
const FALLBACK_ALIASES = {
  kimik31: 'Kimi K3',
}

function normalizeKey(value) {
  return String(value == null ? '' : value).toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function makeLeaderboard(updated, rows) {
  const cleanRows = []
  for (const raw of Array.isArray(rows) ? rows : []) {
    if (!raw || typeof raw !== 'object') continue
    const rank = Number(raw.rank)
    const score = Number(raw.score)
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name || !Number.isFinite(rank) || rank <= 0 || !Number.isFinite(score)) continue
    const date = typeof raw.date === 'string' ? raw.date.trim() : ''
    cleanRows.push({
      rank,
      name,
      vendor: typeof raw.vendor === 'string' ? raw.vendor : '',
      score,
      date,
    })
  }
  const bySlug = new Map()
  for (const row of cleanRows) {
    const key = normalizeKey(row.name)
    if (key && !bySlug.has(key)) bySlug.set(key, row)
  }
  return {
    updated: typeof updated === 'string' ? updated : '',
    rows: cleanRows,
    bySlug,
  }
}

function emptyLeaderboard() {
  return { updated: '', rows: [], bySlug: new Map() }
}

function loadBundledLeaderboard() {
  try {
    const raw = JSON.parse(readFileSync(LEADERBOARD_FILE, 'utf8'))
    const leaderboard = makeLeaderboard(raw.updated, raw.rows)
    return leaderboard.rows.length > 0 ? leaderboard : emptyLeaderboard()
  } catch {
    return emptyLeaderboard()
  }
}

function parseLeaderboardMarkdown(markdown) {
  const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  let updated = ''
  for (const line of lines) {
    const marker = line.indexOf('更新：') >= 0 ? '更新：' : (line.indexOf('更新:') >= 0 ? '更新:' : '')
    if (!marker) continue
    const rest = line.slice(line.indexOf(marker) + marker.length).trim()
    const match = rest.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/)
    if (match) {
      updated = match[1] + ' ' + match[2]
      break
    }
  }
  let inRanking = false
  const rows = []
  const consume = (line) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) return
    const cells = trimmed.split('|').map((cell) => cell.trim())
    if (cells.length < 7) return
    const rank = Number(cells[1])
    const nameCell = cells[2]
    const score = Number(cells[4])
    const date = cells[5]
    if (!Number.isFinite(rank) || rank <= 0 || !Number.isFinite(score)) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return
    let name = nameCell
    const linkStart = nameCell.indexOf('[')
    const linkMid = nameCell.indexOf('](', linkStart + 1)
    if (linkStart === 0 && linkMid > 1) name = nameCell.slice(1, linkMid)
    if (!name) return
    rows.push({ rank, name, vendor: cells[3], score, date })
  }
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('## ')) {
      if (inRanking && rows.length > 0) break
      inRanking = trimmed.indexOf('排名') >= 0
      continue
    }
    if (inRanking) consume(line)
  }
  if (rows.length === 0) {
    for (const line of lines) consume(line)
  }
  return makeLeaderboard(updated, rows)
}

function findEntry(leaderboard, model) {
  if (!leaderboard || !model) return undefined
  const rawId = typeof model.id === 'string' ? model.id : ''
  const idTail = rawId.split('/').filter(Boolean).pop() || rawId
  const candidates = [idTail, rawId, cleanModelName(model.name), model.name]
  for (const candidate of candidates) {
    const key = normalizeKey(candidate)
    if (!key) continue
    if (Object.prototype.hasOwnProperty.call(FORCED_ALIASES, key)) {
      const forced = leaderboard.bySlug.get(normalizeKey(FORCED_ALIASES[key]))
      if (forced) return forced
    }
    const exact = leaderboard.bySlug.get(key)
    if (exact) return exact
    if (Object.prototype.hasOwnProperty.call(FALLBACK_ALIASES, key)) {
      const fallback = leaderboard.bySlug.get(normalizeKey(FALLBACK_ALIASES[key]))
      if (fallback) return fallback
    }
  }
  return undefined
}

function formatScore(score) {
  return typeof score === 'number' && Number.isFinite(score) ? score.toFixed(1) : '?'
}

// Some providers (for example WorkBuddy) append a promotional multiplier such
// as " · x0.10" to the model name. Strip it for display and leaderboard
// matching so paid/free variants of the same model rank together.
function cleanModelName(name) {
  return String(name == null ? '' : name).replace(/\s*·\s*x\d+(?:\.\d+)?\s*$/i, '').trim()
}

function modelDisplayName(model, entry) {
  const cleaned = cleanModelName(model.name)
  const base = cleaned.length > 0 ? cleaned : model.id
  if (!entry) return base + ' · 未收录'
  return base + ' · ' + formatScore(entry.score) + ' (#' + entry.rank + ')'
}

function modelDescription(providerInfo, model, entry, leaderboard) {
  const providerName = providerInfo && providerInfo.name ? providerInfo.name : (providerInfo ? providerInfo.id : '未知')
  const providerId = providerInfo && providerInfo.id ? providerInfo.id : '未知'
  const parts = []
  if (entry) {
    parts.push('AIHOT 评分 ' + formatScore(entry.score))
    parts.push('第 ' + entry.rank + ' 名')
    parts.push('上线 ' + (entry.date || '未知'))
    parts.push('榜单条目「' + entry.name + '」')
  } else {
    parts.push('AIHOT 榜单未收录，不做评分推断')
  }
  parts.push('数据来源 AIHOT 模型榜（' + SOURCE_PAGE + '）')
  parts.push('来源 ' + providerName + '（' + providerId + '）')
  parts.push('原模型 ' + (model && model.id ? model.id : '未知'))
  parts.push('榜单更新 ' + (leaderboard && leaderboard.updated ? leaderboard.updated : '未知'))
  if (entry) {
    parts.push('权重：编程 38% / 科研 19% / 专业办公 19% / 知识问答 14% / 真人盲选 10%；50 分为参照平均，每 15 分约 1 个标准差')
  }
  if (model && typeof model.description === 'string' && model.description.length > 0) {
    parts.push('原模型说明：' + model.description)
  }
  return parts.join(' · ')
}

function resolveLocalizedText(value) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return undefined
  for (const key of ['zh', 'en']) {
    if (typeof value[key] === 'string' && value[key].length > 0) return value[key]
  }
  for (const item of Object.values(value)) {
    if (typeof item === 'string' && item.length > 0) return item
  }
  return undefined
}

function normalizeTone(tone) {
  if (tone === 'info' || tone === 'success' || tone === 'warning' || tone === 'neutral') return tone
  return 'neutral'
}

function makeModelId(providerId, modelId) {
  return providerId + MODEL_SEPARATOR + modelId
}

function parseModelId(raw) {
  if (typeof raw !== 'string') return undefined
  const at = raw.indexOf(MODEL_SEPARATOR)
  if (at <= 0) return undefined
  const providerId = raw.slice(0, at)
  const modelId = raw.slice(at + MODEL_SEPARATOR.length)
  if (!modelId) return undefined
  return { providerId, modelId }
}

function rewriteOptionsForInner(options, target, targetAdapter, llm) {
  const messages = Array.isArray(options.messages)
    ? options.messages.map((message) => rewriteMessageForInner(message, target, targetAdapter, llm))
    : options.messages
  return { ...options, provider: target.providerId, model: target.modelId, messages }
}

function rewriteMessageForInner(message, target, targetAdapter, llm) {
  if (!message || message.role !== 'assistant') return message
  const source = message.source
  if (!source || typeof source !== 'object' || source.provider !== PROVIDER) return message
  const parsed = parseModelId(source.model)
  const fromProvider = parsed ? parsed.providerId : target.providerId
  const fromModel = parsed ? parsed.modelId : target.modelId
  let historyAdapter
  try {
    const registry = llm.adapters
    const registration = registry && typeof registry.get === 'function' ? registry.get(fromProvider) : undefined
    historyAdapter = registration ? registration.adapter : undefined
  } catch {
    historyAdapter = undefined
  }
  if (historyAdapter === targetAdapter && source.replayState !== undefined) {
    return { ...message, source: { ...source, provider: fromProvider, model: fromModel } }
  }
  return { ...message, source: { kind: 'model', provider: fromProvider, model: fromModel } }
}

async function buildCatalog(llm, leaderboard) {
  const providers = llm.listProviders().filter((provider) => provider && provider.id !== PROVIDER)
  const collected = await Promise.all(providers.map(async (provider, providerIndex) => {
    try {
      const models = await llm.listModels(provider.id)
      return models.map((model, modelIndex) => ({
        provider,
        providerIndex,
        model,
        modelIndex,
        entry: findEntry(leaderboard, model),
      }))
    } catch {
      return []
    }
  }))
  const flat = collected.flat()
  flat.sort((a, b) => {
    if (a.entry && b.entry) {
      if (b.entry.score !== a.entry.score) return b.entry.score - a.entry.score
      if (a.entry.rank !== b.entry.rank) return a.entry.rank - b.entry.rank
      if (a.providerIndex !== b.providerIndex) return a.providerIndex - b.providerIndex
      return a.modelIndex - b.modelIndex
    }
    if (a.entry) return -1
    if (b.entry) return 1
    if (a.providerIndex !== b.providerIndex) return a.providerIndex - b.providerIndex
    return a.modelIndex - b.modelIndex
  })
  return flat.map(({ provider, model, entry }) => {
    const innerBadge = model.badge
    const innerBadgeText = resolveLocalizedText(innerBadge ? innerBadge.text : undefined)
    const badgeText = innerBadgeText ? provider.name + ' · ' + innerBadgeText : provider.name
    const item = {
      provider: PROVIDER,
      id: makeModelId(provider.id, model.id),
      name: modelDisplayName(model, entry),
      description: modelDescription(provider, model, entry, leaderboard),
      badge: { text: badgeText, tone: normalizeTone(innerBadge ? innerBadge.tone : undefined) },
    }
    if (Array.isArray(model.inputModalities)) item.inputModalities = [...model.inputModalities]
    return item
  })
}

function createAdapter(ctx, getLeaderboard) {
  const llm = ctx.llm
  return {
    providerInfo(provider) {
      return { id: provider, name: provider === PROVIDER ? PROVIDER_NAME : provider }
    },
    providerRetryPolicy() {
      return undefined
    },
    async listModels(provider) {
      if (provider !== PROVIDER) return []
      return buildCatalog(llm, getLeaderboard())
    },
    async resolveModel(provider, model, signal) {
      if (provider !== PROVIDER) throw new Error('aihot-strength-rank: unknown provider ' + provider)
      const target = parseModelId(model)
      if (!target) throw new Error('aihot-strength-rank: invalid model id ' + model)
      if (target.providerId === PROVIDER) throw new Error('aihot-strength-rank: nested routing is not supported')
      const inner = await llm.resolveModelInfo(target.providerId, target.modelId, signal)
      const leaderboard = getLeaderboard()
      const entry = findEntry(leaderboard, inner)
      let providerInfo = { id: target.providerId, name: target.providerId }
      try {
        const found = llm.listProviders().find((item) => item.id === target.providerId)
        if (found) providerInfo = found
      } catch {
        // keep the fallback provider metadata
      }
      return {
        ...inner,
        provider: PROVIDER,
        id: model,
        name: modelDisplayName(inner, entry),
        description: modelDescription(providerInfo, inner, entry, leaderboard),
      }
    },
    async prepareCall(provider, model, signal) {
      if (provider !== PROVIDER) throw new Error('aihot-strength-rank: unknown provider ' + provider)
      const target = parseModelId(model)
      if (!target) throw new Error('aihot-strength-rank: invalid model id ' + model)
      if (target.providerId === PROVIDER) throw new Error('aihot-strength-rank: nested routing is not supported')
      if (signal && typeof signal.throwIfAborted === 'function') signal.throwIfAborted()
      const registry = llm.adapters
      if (!registry || typeof registry.get !== 'function') {
        throw new Error('aihot-strength-rank: the host LLM adapter registry is unavailable')
      }
      const registration = registry.get(target.providerId)
      if (!registration || !registration.adapter || typeof registration.adapter.prepareCall !== 'function') {
        throw new Error('aihot-strength-rank: underlying provider "' + target.providerId + '" is not available')
      }
      const innerAdapter = registration.adapter
      const innerCall = await innerAdapter.prepareCall(target.providerId, target.modelId, signal)
      if (!innerCall || typeof innerCall.stream !== 'function') {
        throw new Error('aihot-strength-rank: underlying provider "' + target.providerId + '" returned an invalid prepared call')
      }
      const rawModel = innerCall.model && typeof innerCall.model === 'object'
        ? innerCall.model
        : { provider: target.providerId, id: target.modelId, name: target.modelId }
      const innerModel = typeof rawModel.name === 'string' && rawModel.name.length > 0
        ? rawModel
        : { ...rawModel, name: target.modelId }
      const leaderboard = getLeaderboard()
      const entry = findEntry(leaderboard, innerModel)
      const providerInfo = registration.provider && registration.provider.id === target.providerId
        ? registration.provider
        : { id: target.providerId, name: target.providerId }
      return {
        model: {
          ...innerModel,
          provider: PROVIDER,
          id: model,
          name: modelDisplayName(innerModel, entry),
          description: modelDescription(providerInfo, innerModel, entry, leaderboard),
        },
        stream: (options) => innerCall.stream(rewriteOptionsForInner(options, target, innerAdapter, llm)),
      }
    },
    imageRequestPricing(provider, model) {
      if (provider !== PROVIDER) return undefined
      const target = parseModelId(model)
      if (!target) return undefined
      return llm.imageRequestPricing(target.providerId, target.modelId)
    },
    imageRequestTarget(provider, model, image) {
      if (provider !== PROVIDER) throw new Error('aihot-strength-rank: unknown provider ' + provider)
      const target = parseModelId(model)
      if (!target) throw new Error('aihot-strength-rank: invalid model id ' + model)
      return llm.imageRequestTarget(target.providerId, target.modelId, image)
    },
  }
}

export function apply(ctx, config = {}) {
  const llm = ctx.llm
  if (!llm || typeof llm.registerAdapter !== 'function') {
    throw new Error('aihot-strength-rank: the llm service is unavailable')
  }
  let leaderboard = loadBundledLeaderboard()
  let refreshing = false
  let nextRefreshAt = 0
  const debug = (...args) => {
    try {
      if (ctx.logger && typeof ctx.logger.debug === 'function') ctx.logger.debug(...args)
    } catch {
      // logging must never break the plugin
    }
  }
  const warn = (...args) => {
    try {
      if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn(...args)
    } catch {
      // logging must never break the plugin
    }
  }

  const refresh = async () => {
    if (refreshing) return
    if (Date.now() < nextRefreshAt) return
    if (typeof fetch !== 'function') {
      nextRefreshAt = Date.now() + RETRY_AFTER_MS
      return
    }
    refreshing = true
    try {
      const options = { headers: { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' } }
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        options.signal = AbortSignal.timeout(20000)
      }
      const response = await fetch(LEADERBOARD_URL, options)
      if (!response || !response.ok) throw new Error('HTTP ' + (response ? response.status : 'error'))
      const parsed = parseLeaderboardMarkdown(await response.text())
      if (!parsed || parsed.rows.length < MIN_REFRESH_ROWS) {
        throw new Error('leaderboard page returned too few ranking rows')
      }
      leaderboard = parsed
      nextRefreshAt = Date.now() + REFRESH_AFTER_MS
      debug('aihot-strength-rank: refreshed leaderboard, ' + parsed.rows.length + ' entries, updated ' + parsed.updated)
      try {
        ctx.emit('llm/models-updated', PROVIDER)
      } catch (error) {
        warn('aihot-strength-rank: failed to publish model update', error)
      }
    } catch (error) {
      nextRefreshAt = Date.now() + RETRY_AFTER_MS
      debug('aihot-strength-rank: leaderboard refresh failed; keeping current snapshot', error)
    } finally {
      refreshing = false
    }
  }

  const adapter = createAdapter(ctx, () => leaderboard)
  const release = llm.registerAdapter([PROVIDER], adapter)
  try {
    ctx.effect(() => () => {
      try {
        release()
      } catch {
        // already released
      }
    })
  } catch (error) {
    try {
      release()
    } catch {
      // already released
    }
    throw error
  }

  // Internal ordering trick: the model picker keeps third-party providers in
  // LlmRuntime adapter-registration order. Move our registration to the front
  // so the sorted group appears first; re-apply whenever the registry changes.
  const promote = () => {
    const registry = llm.adapters
    if (!registry || typeof registry.clear !== 'function' || typeof registry.get !== 'function') return
    const mine = registry.get(PROVIDER)
    if (!mine) return
    const entries = Array.from(registry.entries())
    if (entries.length > 0 && entries[0][0] === PROVIDER) return
    registry.clear()
    registry.set(PROVIDER, mine)
    for (const pair of entries) {
      if (pair[0] !== PROVIDER) registry.set(pair[0], pair[1])
    }
  }
  promote()
  try {
    ctx.effect(() => {
      const off = ctx.on('llm/adapters-updated', () => { promote() })
      return () => {
        try {
          if (typeof off === 'function') off()
        } catch {
          // already disposed
        }
      }
    })
  } catch (error) {
    warn('aihot-strength-rank: could not watch adapter updates', error)
  }

  try {
    ctx.effect(() => {
      const kick = () => { void refresh() }
      const initial = setTimeout(kick, 0)
      const timer = setInterval(kick, POLL_MS)
      if (typeof initial.unref === 'function') initial.unref()
      if (typeof timer.unref === 'function') timer.unref()
      return () => {
        clearTimeout(initial)
        clearInterval(timer)
      }
    })
  } catch (error) {
    warn('aihot-strength-rank: could not schedule leaderboard refresh', error)
  }

}
