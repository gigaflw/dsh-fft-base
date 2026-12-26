/**
 * Local Key gate at the shared data exit: every anonymous call is denied
 * without touching the transport; a saved Key is authorized and its outcomes
 * are reported so the settings host can maintain paid-entitlement proof.
 */
import assert from 'node:assert/strict'
import {
  FTSHARE_KEY_APPLY_URL,
  FTSHARE_KEY_REQUIRED_CODE,
  FTSHARE_KEY_REQUIRED_MESSAGE,
  FTSHARE_KEY_REQUIRED_REPLY,
  createFtshareDataService,
} from '../lib/index.js'
import { renderCallResult } from '../lib/project.js'

function harness(authorization, answer) {
  const seen = { authorize: [], outcomes: [], transport: [] }
  const gate = {
    async authorize(input) { seen.authorize.push(input); return authorization },
    async recordOutcome(outcome) { seen.outcomes.push(outcome) },
  }
  const transport = {
    async call(tool, args, options) {
      seen.transport.push({ tool, args, options })
      if (answer instanceof Error) throw answer
      return { value: answer }
    },
    async listTools() { return [] },
  }
  const service = createFtshareDataService({ transport, accessGate: gate, now: () => new Date('2026-12-22T04:00:00.000Z') })
  return { service, seen }
}

{
  const { service, seen } = harness({ allowed: false, keyed: false }, { ok: true, data: [{ value: 'must not be reached' }] })
  const result = await service.call('ft_v1_finance_income', { stock_code: '600519' })
  assert.equal(result.ok, false)
  assert.equal(result.state, 'denied')
  assert.equal(result.notice.code, FTSHARE_KEY_REQUIRED_CODE)
  assert.equal(result.notice.message, FTSHARE_KEY_REQUIRED_MESSAGE)
  assert.equal(result.notice.upstream, undefined)
  assert.equal(result.rows.length, 0)
  assert.equal(seen.transport.length, 0, 'denied calls must not touch the gateway')
  assert.deepEqual(seen.authorize, [undefined], 'gate authorization carries no turn identity or credential')
  assert.equal(seen.outcomes.length, 0)
  assert.equal(renderCallResult('利润表', 'ft_v1_finance_income', result), FTSHARE_KEY_REQUIRED_REPLY)
  assert.ok(FTSHARE_KEY_REQUIRED_REPLY.startsWith(`${FTSHARE_KEY_REQUIRED_MESSAGE}\n\n`))
  assert.ok(FTSHARE_KEY_REQUIRED_REPLY.includes(`[获取 FtShare Key](${FTSHARE_KEY_APPLY_URL})`), 'model guidance carries the deterministic official markdown link')
  assert.ok(FTSHARE_KEY_REQUIRED_REPLY.includes('DSH「设置 → 金融终端」粘贴并保存'), 'model guidance states the paste destination')
  assert.equal(FTSHARE_KEY_APPLY_URL, 'https://ftai.chat/?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh')
}

{
  const payload = { ok: true, data: [{ value: 'row' }] }
  const answer = { allowed: true, keyed: true, keyFingerprint: 'fp-row', credential: { key: 'secret-key' } }
  const { service, seen } = harness(answer, payload)
  const result = await service.call('ft_v1_finance_income', { stock_code: '600519' }, { signal: new AbortController().signal })
  assert.equal(result.ok, true)
  assert.equal(result.state, 'available')
  assert.deepEqual(seen.authorize, [undefined])
  assert.deepEqual(seen.outcomes, [{ keyed: true, ok: true, state: 'available', keyFingerprint: 'fp-row' }])
  assert.equal(seen.transport.length, 1)
  assert.deepEqual(seen.transport[0].options.credential, { key: 'secret-key' })
  assert.equal('turn' in seen.transport[0].options, false, 'the shared layer carries no agent turn state')
}

{
  const { service, seen } = harness({ allowed: true, keyed: true, keyFingerprint: 'fp-empty', credential: { key: 'secret-key' } }, { ok: true, data: [] })
  const result = await service.call('ft_v1_finance_income', {})
  assert.equal(result.state, 'empty')
  assert.deepEqual(seen.outcomes, [{ keyed: true, ok: true, state: 'empty', keyFingerprint: 'fp-empty' }])
}

{
  const denied = Object.assign(new Error('HTTP 403 route_not_allowed'), { status: 403 })
  const { service, seen } = harness({ allowed: true, keyed: true, keyFingerprint: 'fp-paid', credential: { key: 'secret-key' } }, denied)
  const result = await service.call('ft_v2_stock_minutes', {})
  assert.equal(result.state, 'denied')
  assert.equal(seen.outcomes[0].keyed, true)
  assert.equal(seen.outcomes[0].ok, false)
  assert.equal(seen.outcomes[0].state, 'denied')
  assert.equal(seen.outcomes[0].keyFingerprint, 'fp-paid')
}

{
  const failed = new Error('connect ECONNREFUSED')
  const { service, seen } = harness({ allowed: true, keyed: true, keyFingerprint: 'fp-failed', credential: { key: 'secret-key' } }, failed)
  const result = await service.call('ft_v1_finance_income', {})
  assert.equal(result.state, 'failed')
  assert.deepEqual(seen.outcomes, [{ keyed: true, ok: false, state: 'failed', keyFingerprint: 'fp-failed' }])
}

{
  // A host from before the gate has no access field: the shared service keeps
  // its compatibility path instead of throwing.
  const transport = {
    async call() { return { value: { ok: true, data: [{ value: 'row' }] } } },
    async listTools() { return [] },
  }
  assert.equal((await createFtshareDataService({ transport }).call('ft_v1_finance_income', {})).state, 'available')
}

{
  // Agent tools forward only their cancellation signal. They no longer read
  // or send any turn identity for the removed temporary-access lease.
  const { apply } = await import('../lib/tools.js')
  const registered = []
  const seen = []
  apply({
    tools: { register: definition => { registered.push(definition); return () => {} } },
    ftshareData: {
      async call(tool, args, options) {
        seen.push({ tool, args, options })
        return {
          ok: false, state: 'denied', rows: [],
          notice: { code: FTSHARE_KEY_REQUIRED_CODE, message: FTSHARE_KEY_REQUIRED_MESSAGE, retryable: false },
          source: { name: 'FTShare', fetchedAt: '2026-12-22T04:00:00.000Z' },
        }
      },
    },
  })
  const tool = registered.find(definition => definition.name === 'ftshare_finance_income')
  assert.ok(tool)
  const signal = new AbortController().signal
  const denied = await tool.execute({ stock_code: '600519' }, { agent: { id: 'agent-session' }, signal })
  assert.equal(denied.state, 'denied')
  assert.equal(denied.text, FTSHARE_KEY_REQUIRED_REPLY)
  assert.deepEqual(Object.keys(seen.at(-1).options), ['signal'])
  assert.equal(seen.at(-1).options.signal, signal)
  await tool.execute({ stock_code: '600519' }, { signal })
  assert.equal(seen.at(-1).options.signal, signal)
}

{
  // An existing gate that cannot decide must not become an anonymous pass.
  const seen = { transport: 0, outcomes: 0, warnings: 0 }
  const service = createFtshareDataService({
    transport: { async call() { seen.transport += 1; return { value: { ok: true, data: [{ value: 'leak' }] } } }, async listTools() { return [] } },
    accessGate: {
      async authorize() { throw new Error('ledger read-only') },
      async recordOutcome() { seen.outcomes += 1 },
    },
    logger: { warn() { seen.warnings += 1 } },
  })
  const denied = await service.call('ft_v1_finance_income', {})
  assert.equal(denied.ok, false)
  assert.equal(denied.state, 'denied')
  assert.equal(denied.notice.code, FTSHARE_KEY_REQUIRED_CODE)
  assert.equal(denied.notice.message, FTSHARE_KEY_REQUIRED_MESSAGE)
  assert.equal(seen.transport, 0, 'authorization errors never reach the transport')
  assert.equal(seen.outcomes, 0)
  assert.equal(seen.warnings, 1)
}

{
  // Local credential resolution failure is distinct from an absent Key and never
  // reaches the gateway as an anonymous request.
  const seen = { transport: 0 }
  const service = createFtshareDataService({
    transport: { async call() { seen.transport += 1; return { value: { ok: true, data: [{ value: 'leak' }] } } }, async listTools() { return [] } },
    accessGate: {
      async authorize() { return { allowed: false, keyed: false, unavailable: true } },
      async recordOutcome() {},
    },
  })
  const denied = await service.call('ft_v1_finance_income', {})
  assert.equal(denied.ok, false)
  assert.equal(denied.state, 'denied')
  assert.equal(denied.notice.code, 'FTSHARE_CREDENTIAL_UNAVAILABLE')
  assert.match(denied.notice.message, /暂时无法读取 FtShare Key/)
  assert.equal(seen.transport, 0)
  const renderedUnavailable = renderCallResult('利润表', 'ft_v1_finance_income', denied)
  assert.ok(renderedUnavailable.includes(denied.notice.message))
  assert.ok(renderedUnavailable.includes('该失败可重试'))
  assert.ok(!renderedUnavailable.includes(FTSHARE_KEY_APPLY_URL), 'local read failure must offer retry, never the application link')
}

{
  // The exact credential whose fingerprint was authorized is forwarded to the
  // transport; it is never resolved a second time for the same call.
  const seen = { transport: [] }
  const service = createFtshareDataService({
    transport: { async call(tool, args, options) { seen.transport.push(options); return { value: { ok: true, data: [{ value: 'row' }] } } }, async listTools() { return [] } },
    accessGate: {
      async authorize() { return { allowed: true, keyed: true, keyFingerprint: 'fp-bound', credential: { key: 'bound-secret' } } },
      async recordOutcome() {},
    },
  })
  const allowed = await service.call('ft_v1_finance_income', {})
  assert.equal(allowed.ok, true)
  assert.deepEqual(seen.transport[0].credential, { key: 'bound-secret' })
}

console.log('key gate: anonymous calls stay local, keyed outcomes recorded, fixed model copy rendered')

{
  // Real Cordis: the tools plugin works without any settings sibling and only
  // forwards the execution cancellation signal.
  const { Context } = await import('@deepseek-ai/cordis')
  const toolsModule = await import('../lib/tools.js')
  const ctx = new Context()
  const registered = []
  const seen = []
  ctx.provide('tools', { register: definition => { registered.push(definition); return () => {} } })
  ctx.provide('ftshareData', {
    async call(_tool, _args, options) { seen.push(options); return { ok: true, state: 'empty', rows: [], source: { name: 'FTShare', fetchedAt: '2026-12-22T04:00:00.000Z' } } },
  })
  await ctx.plugin(toolsModule)
  const tool = registered.find(definition => definition.name === 'ftshare_finance_income')
  assert.ok(tool, 'real Cordis should register the finance tool')
  const signal = new AbortController().signal
  await tool.execute({ stock_code: '600519' }, { agent: { id: 'real-agent' }, signal })
  assert.deepEqual(Object.keys(seen.at(-1)), ['signal'])
  assert.equal(seen.at(-1).signal, signal)
  await ctx.dispose?.()
}
