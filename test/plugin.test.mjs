import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const PROVIDER = 'aihot-strength-rank'
const ORIGINAL_FETCH = globalThis.fetch

// Deterministic 12-row leaderboard fixture (parser requires at least 10 rows).
const FIXTURE = [
  '# 测试榜单',
  '',
  '- 更新：2026-12-31 08:05（北京时间）',
  '',
  '## 排名',
  '',
  '| 排名 | 模型 | 厂商 | 评分 | 上线 | 备注 | 链接 |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  '| 1 | [DeepSeek V4.1 Flash 1214](https://example.com) | DeepSeek | 80.0 | 2026-12-14 | 旗舰 | x |',
  '| 2 | [Kimi K3.2 Flash](https://example.com) | Moonshot | 79.0 | 2026-12-21 | 轻量 | x |',
  '| 3 | [Kimi K3.1 Pro](https://example.com) | Moonshot | 78.0 | 2026-10-23 | 专业 | x |',
  '| 4 | [Qwen4 Max](https://example.com) | Alibaba | 77.0 | 2026-11-16 | 旗舰 | x |',
  '| 5 | [MiniMax-M4](https://example.com) | MiniMax | 76.0 | 2026-12-03 | 旗舰 | x |',
  '| 6 | [Step 5](https://example.com) | StepFun | 75.0 | 2026-11-30 | 旗舰 | x |',
  '| 7 | [Hy4](https://example.com) | Tencent | 74.0 | 2026-11-03 | 旗舰 | x |',
  '| 8 | [GLM-5.4](https://example.com) | Zhipu | 73.0 | 2026-12-02 | 旗舰 | x |',
  '| 9 | [GLM-5.3](https://example.com) | Zhipu | 72.0 | 2026-08-18 | 均衡 | x |',
  '| 10 | [Kimi K3](https://example.com) | Moonshot | 71.0 | 2026-07-16 | 旧旗舰 | x |',
  '| 11 | [DeepSeek V4 Pro 0813](https://example.com) | DeepSeek | 70.0 | 2026-08-13 | 专业 | x |',
  '| 12 | [Qwen4 35B A3B](https://example.com) | Alibaba | 69.0 | 2026-12-04 | 小模型 | x |',
  '',
  '## 说明',
  '仅测试用。',
].join('\n')

function createHarness(options = {}) {
  const registry = new Map()
  const listeners = new Map()
  const emitted = []
  const cleanups = []
  const providers = options.providers || []
  const models = options.models || {}
  let fetchCalls = []
  let releaseCalls = 0

  const llm = {
    adapters: registry,
    listProviders: () => providers.filter((p) => registry.has(p.id)),
    async listModels(providerId) {
      const registration = registry.get(providerId)
      if (registration && registration.adapter && typeof registration.adapter.listModels === 'function') {
        return registration.adapter.listModels(providerId)
      }
      return models[providerId] || []
    },
    registerAdapter(ids, adapter) {
      for (const id of ids) {
        if (registry.has(id)) throw new Error('duplicate adapter ' + id)
        const provider = providers.find((item) => item.id === id) || { id, name: id }
        registry.set(id, { provider, adapter })
      }
      emit('llm/adapters-updated', ids)
      let released = false
      return () => {
        if (released) return
        released = true
        releaseCalls += 1
        for (const id of ids) {
          if (registry.get(id) && registry.get(id).adapter === adapter) registry.delete(id)
        }
      }
    },
    async resolveModelInfo(providerId, modelId) {
      const list = models[providerId] || []
      const model = list.find((item) => item.id === modelId)
      if (!model) throw new Error('model not found: ' + providerId + '/' + modelId)
      return { provider: providerId, id: modelId, name: model.name, description: model.description }
    },
    imageRequestPricing: (providerId, modelId) => 'pricing:' + providerId + '/' + modelId,
    imageRequestTarget: (providerId, modelId, image) => ({ providerId, modelId, image }),
  }

  const emit = (event, ...args) => {
    emitted.push([event, ...args])
    for (const callback of listeners.get(event) || []) callback(...args)
  }

  const ctx = {
    llm,
    logger: { debug() {}, warn() {} },
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(callback)
      return () => {
        const list = listeners.get(event) || []
        const index = list.indexOf(callback)
        if (index >= 0) list.splice(index, 1)
      }
    },
    emit,
    effect(setup) {
      const cleanup = setup()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
  }

  const harness = {
    ctx,
    llm,
    registry,
    emitted,
    get fetchCalls() { return fetchCalls },
    get releaseCalls() { return releaseCalls },
    emit,
    registerInner(providerId, adapter) {
      const provider = providers.find((item) => item.id === providerId) || { id: providerId, name: providerId }
      registry.set(providerId, { provider, adapter })
    },
    async start(fetchImpl) {
      const original = globalThis.fetch
      globalThis.fetch = async (...args) => {
        fetchCalls.push(args)
        if (fetchImpl) return fetchImpl(...args)
        return { ok: true, status: 200, text: async () => FIXTURE }
      }
      try {
        for (const provider of providers) {
          if (!registry.has(provider.id)) {
            registry.set(provider.id, {
              provider,
              adapter: { listModels: async (providerId) => models[providerId] || [] },
            })
          }
        }
        apply(ctx)
        await new Promise((resolve) => setTimeout(resolve, 25))
      } finally {
        // Keep the stub installed until dispose() restores it, because the
        // plugin's interval stays alive for the duration of the test.
      }
    },
    dispose() {
      while (cleanups.length > 0) {
        const cleanup = cleanups.pop()
        try { cleanup() } catch {}
      }
      globalThis.fetch = ORIGINAL_FETCH
    },
  }
  return harness
}

function standardSetup() {
  const providers = [
    { id: 'tokenbank', name: 'TokenBank' },
    { id: 'workbuddy', name: 'WorkBuddy' },
    { id: 'aliyun', name: 'aliyun' },
  ]
  const models = {
    tokenbank: [
      { id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash' },
      { id: 'DeepSeek-Flash', name: 'DeepSeek-Flash' },
      { id: 'Kimi-K3.2-Flash', name: 'Kimi-K3.2-Flash' },
      { id: 'Mystery-Model', name: 'Mystery-Model' },
    ],
    workbuddy: [
      { id: 'hy4std', name: 'Hy4 · x0.29', badge: { text: { zh: '限时免费' }, tone: 'warning' } },
      { id: 'deepseek-v4.1-flash-paid', name: 'Deepseek-V4.1-Flash · x0.11' },
      { id: 'kimi-k3-1', name: 'Kimi-K3 · x1.62', badge: { text: '订阅优先', tone: 'info' } },
    ],
    aliyun: [
      { id: 'qwen-image-2.1-pro', name: 'qwen-image-2.1-pro', inputModalities: ['text', 'image'] },
    ],
  }
  return { providers, models }
}

test('lists sorted catalog, cleans promo suffixes, and keeps unscored models last', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  try {
    await h.start()
    const adapter = h.registry.get(PROVIDER).adapter
    const catalog = await adapter.listModels(PROVIDER)
    const names = catalog.map((item) => item.name)
    assert.deepEqual(names, [
      'DeepSeek-V4.1-Flash · 80.0 (#1)',
      'Deepseek-V4.1-Flash · 80.0 (#1)',
      'Kimi-K3.2-Flash · 79.0 (#2)',
      'Hy4 · 74.0 (#7)',
      'Kimi-K3 · 71.0 (#10)',
      'DeepSeek-Flash · 未收录',
      'Mystery-Model · 未收录',
      'qwen-image-2.1-pro · 未收录',
    ])
    assert.equal(catalog[0].provider, PROVIDER)
    assert.equal(catalog[0].id, 'tokenbank::DeepSeek-V4.1-Flash')
    assert.deepEqual(catalog[0].badge, { text: 'TokenBank', tone: 'neutral' })
    assert.equal(adapter.providerInfo(PROVIDER).name, '按实力排序')
    assert.ok(!adapter.providerInfo(PROVIDER).name.includes('AIHOT'))
    assert.match(catalog[0].description, /AIHOT 评分 80\.0/)
    assert.match(catalog[0].description, /数据来源 AIHOT 模型榜（https:\/\/aihot\.news\/leaderboard）/)
    assert.match(catalog[0].description, /第 1 名/)
    assert.match(catalog[0].description, /上线 2026-12-14/)
    assert.match(catalog[0].description, /来源 TokenBank（tokenbank）/)
    assert.match(catalog[0].description, /原模型 DeepSeek-V4\.1-Flash/)
    assert.deepEqual(catalog[3].badge, { text: 'WorkBuddy · 限时免费', tone: 'warning' })
    assert.deepEqual(catalog[4].badge, { text: 'WorkBuddy · 订阅优先', tone: 'info' })
    assert.deepEqual(catalog[7].inputModalities, ['text', 'image'])
    assert.ok(!names.some((name) => /x0\.|x1\./.test(name)))
    assert.equal(h.fetchCalls.length, 1)
    assert.equal(h.fetchCalls[0][0], 'https://aihot.news/leaderboard.md')
    assert.ok(h.emitted.some(([event, value]) => event === 'llm/models-updated' && value === PROVIDER))
  } finally {
    h.dispose()
  }
})

test('promotes the virtual provider ahead of existing third-party adapters', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  try {
    await h.start()
    assert.equal(Array.from(h.registry.keys())[0], PROVIDER)
    // A later adapter registration must not push the sorted group down.
    h.registerInner('late-provider', { listModels: async () => [] })
    h.emit('llm/adapters-updated', ['late-provider'])
    assert.equal(Array.from(h.registry.keys())[0], PROVIDER)
  } finally {
    h.dispose()
  }
})

test('resolves virtual ids and forwards streams to the original provider', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  const calls = []
  try {
    const innerAdapter = {
      parent: undefined,
      async prepareCall(providerId, modelId) {
        assert.equal(providerId, 'tokenbank')
        assert.equal(modelId, 'DeepSeek-V4.1-Flash')
        return {
          model: { provider: 'tokenbank', id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash · x0.00' },
          stream: async (options) => {
            calls.push(options)
            return ['ok']
          },
        }
      },
    }
    h.registerInner('tokenbank', innerAdapter)
    await h.start()
    const adapter = h.registry.get(PROVIDER).adapter
    const resolved = await adapter.resolveModel(PROVIDER, 'tokenbank::DeepSeek-V4.1-Flash')
    assert.equal(resolved.provider, PROVIDER)
    assert.equal(resolved.id, 'tokenbank::DeepSeek-V4.1-Flash')
    assert.equal(resolved.name, 'DeepSeek-V4.1-Flash · 80.0 (#1)')
    assert.match(resolved.description, /来源 TokenBank/)
    await assert.rejects(() => adapter.resolveModel(PROVIDER, PROVIDER + '::nested'), /nested routing is not supported/)
    await assert.rejects(() => adapter.resolveModel(PROVIDER, 'broken-id'), /invalid model id/)
    const prepared = await adapter.prepareCall(PROVIDER, 'tokenbank::DeepSeek-V4.1-Flash')
    assert.equal(prepared.model.provider, PROVIDER)
    assert.equal(prepared.model.id, 'tokenbank::DeepSeek-V4.1-Flash')
    assert.equal(prepared.model.name, 'DeepSeek-V4.1-Flash · 80.0 (#1)')
    const result = await prepared.stream({
      provider: PROVIDER,
      model: 'tokenbank::DeepSeek-V4.1-Flash',
      messages: [
        {
          role: 'assistant',
          content: 'hi',
          source: { kind: 'model', provider: PROVIDER, model: 'tokenbank::DeepSeek-V4.1-Flash', replayState: { token: 1 } },
        },
        { role: 'user', content: 'hello' },
      ],
    })
    assert.deepEqual(result, ['ok'])
    assert.equal(calls.length, 1)
    assert.equal(calls[0].provider, 'tokenbank')
    assert.equal(calls[0].model, 'DeepSeek-V4.1-Flash')
    assert.deepEqual(calls[0].messages[0].source, {
      kind: 'model',
      provider: 'tokenbank',
      model: 'DeepSeek-V4.1-Flash',
      replayState: { token: 1 },
    })
    assert.deepEqual(calls[0].messages[1], { role: 'user', content: 'hello' })
    assert.equal(adapter.imageRequestPricing(PROVIDER, 'tokenbank::DeepSeek-V4.1-Flash'), 'pricing:tokenbank/DeepSeek-V4.1-Flash')
    assert.deepEqual(adapter.imageRequestTarget(PROVIDER, 'tokenbank::DeepSeek-V4.1-Flash', { url: 'x' }), { providerId: 'tokenbank', modelId: 'DeepSeek-V4.1-Flash', image: { url: 'x' } })
    await assert.rejects(() => adapter.prepareCall(PROVIDER, 'ghost::model'), /underlying provider "ghost" is not available/)
  } finally {
    h.dispose()
  }
})

test('strips replay state when switching to a different underlying adapter', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  const calls = []
  try {
    const makeInner = (providerId) => ({
      async prepareCall() {
        return {
          model: { provider: providerId, id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash' },
          stream: async (options) => { calls.push(options); return [] },
        }
      },
    })
    h.registerInner('tokenbank', makeInner('tokenbank'))
    await h.start()
    const adapter = h.registry.get(PROVIDER).adapter
    const prepared = await adapter.prepareCall(PROVIDER, 'tokenbank::DeepSeek-V4.1-Flash')
    await prepared.stream({
      messages: [{
        role: 'assistant',
        content: 'rewritten',
        source: { kind: 'model', provider: PROVIDER, model: 'workbuddy::hy4std', replayState: { token: 1 } },
      }],
    })
    assert.deepEqual(calls[0].messages[0].source, { kind: 'model', provider: 'workbuddy', model: 'hy4std' })
  } finally {
    h.dispose()
  }
})

test('disposes registration and timers cleanly', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  await h.start()
  assert.ok(h.registry.has(PROVIDER))
  h.dispose()
  assert.equal(h.registry.has(PROVIDER), false)
  assert.equal(h.releaseCalls, 1)
})

test('keeps bundled snapshot when refresh fails', async () => {
  const { providers, models } = standardSetup()
  const h = createHarness({ providers, models })
  try {
    await h.start(async () => ({ ok: false, status: 503, text: async () => '' }))
    const adapter = h.registry.get(PROVIDER).adapter
    const catalog = await adapter.listModels(PROVIDER)
    assert.ok(catalog.length > 0)
    assert.ok(catalog.some((item) => item.id === 'tokenbank::DeepSeek-V4.1-Flash' && /68\.8 \(#19\)/.test(item.name)))
    assert.ok(!h.emitted.some(([event]) => event === 'llm/models-updated'))
  } finally {
    h.dispose()
  }
})
