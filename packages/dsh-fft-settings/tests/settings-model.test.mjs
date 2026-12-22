import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentialView, FtshareSettingsModel, initialTestResultsView, keyHasPaidAccess, keyUsable, syncTestResultsView, validationChecks } from '../lib/features/api-key/model.js'

test('凭据四态区分匿名测试、付费权限和认证失败', () => {
  const view = (status, configured = true) => credentialView({ configured, validation: { status } })
  assert.equal(view('partial', false).label, '未配置')
  // A key nobody configured is a todo: the card asks for it instead of staying neutral.
  assert.equal(view('partial', false).tone, 'warn')
  assert.equal(credentialView(undefined).tone, 'neutral')
  assert.equal(view('failed', false).failed, true)
  for (const status of ['not_tested', 'not_run', 'superseded']) {
    assert.equal(view(status).label, '已配置，未验证')
    assert.equal(view(status).tested, false)
  }
  for (const status of ['passed', 'limited']) {
    assert.equal(view(status).label, '已验证')
    assert.equal(view(status).failed, false)
  }
  for (const status of ['failed', 'key_invalid']) {
    assert.equal(view(status).label, '验证失败')
    assert.equal(view(status).failed, true)
    assert.equal(view(status).tested, true)
  }
})

test('只有已保存且验证通过的凭据才算可用；未配置或验证失败不算', () => {
  const at = result => ({ configured: true, validation: { status: result } })
  assert.equal(keyUsable(undefined), false)
  assert.equal(keyUsable({ configured: false, validation: { status: 'partial' } }), false)
  for (const result of ['passed', 'limited']) {
    assert.equal(keyUsable(at(result)), true)
  }
  for (const result of ['not_tested', 'not_run', 'key_invalid', 'partial', 'failed', 'superseded']) {
    assert.equal(keyUsable(at(result)), false)
  }
})

test('验证清单把保存、远端、Key 和付费能力分开着色；付费档未开通是中性灰而不是失败', () => {
  const saved = { status: 'saved', message: '已保存到 DSH 凭据存储' }
  const passed = {
    status: 'passed', testedAt: '2026-12-21T00:00:00.000Z',
    remote: { status: 'available', message: '远端服务正常' },
    apiKey: { status: 'available', message: 'API Key 有效' },
    minutes: { status: 'available', message: '付费接口可用' },
  }
  const valid = validationChecks(saved, passed)
  assert.deepEqual(valid.map(item => [item.label, item.tone]), [
    ['本次保存', 'ok'], ['远端服务', 'ok'], ['FtShare Key', 'ok'], ['付费接口', 'ok'],
  ])
  assert.ok(validationChecks(undefined, passed).every(item => item.key !== 'save'), '历史结果没有本次保存时不虚报该行')

  const limited = validationChecks(saved, {
    ...passed, status: 'limited',
    minutes: { status: 'permission_limited', message: '免费档不含，付费档可用' },
  })
  assert.deepEqual(limited.map(item => item.tone), ['ok', 'ok', 'ok', 'neutral'])
  assert.equal(limited[3].message, '免费档不含，付费档可用')

  const invalidKey = validationChecks(saved, {
    ...passed, status: 'key_invalid',
    apiKey: { status: 'auth_failed', message: 'API Key 未通过认证' },
    minutes: { status: 'not_run', message: 'Key 未通过认证，未验证付费接口' },
  })
  assert.deepEqual(invalidKey.map(item => item.tone), ['ok', 'ok', 'fail', 'skipped'])

  const networkDown = validationChecks(saved, {
    ...passed, status: 'failed',
    remote: { status: 'network_error', message: '连接失败，请检查网络后重试' },
    apiKey: { status: 'not_run', message: '基础接口未通过，未验证 Key' },
    minutes: { status: 'not_run', message: '基础接口未通过，未验证付费接口' },
  })
  assert.deepEqual(networkDown.map(item => item.tone), ['ok', 'fail', 'skipped', 'skipped'])

  const saveFailed = validationChecks({ status: 'failed', message: '保存失败，请重试' }, {
    status: 'not_run',
    remote: { status: 'not_run', message: '保存失败，未执行测试' },
    apiKey: { status: 'not_run', message: '保存失败，未执行测试' },
    minutes: { status: 'not_run', message: '保存失败，未执行测试' },
  })
  assert.deepEqual(saveFailed.map(item => item.tone), ['fail', 'skipped', 'skipped', 'skipped'])
})

test('只有付费探测确认可用才解锁付费示例；免费档和暂时无法确认都保守锁定', () => {
  const base = {
    configured: true, writable: true, revision: 1,
    validation: {
      status: 'passed', testedAt: '2026-12-21T06:00:00.000Z',
      remote: { status: 'available', message: '远端服务正常' },
      apiKey: { status: 'available', message: 'API Key 有效' },
      minutes: { status: 'available', message: '付费接口可用' },
    },
  }
  assert.equal(keyHasPaidAccess(base), true)
  assert.equal(keyHasPaidAccess({ ...base, configured: false }), false)
  assert.equal(keyHasPaidAccess(undefined), false)
  assert.equal(keyHasPaidAccess({ ...base, validation: { ...base.validation, status: 'limited', minutes: { status: 'permission_limited', message: '免费档不含，付费档可用' } } }), false)
  assert.equal(keyHasPaidAccess({ ...base, validation: { ...base.validation, status: 'limited', minutes: { status: 'rate_limited', message: '暂时无法确认，请稍后重试' } } }), false)
  assert.equal(keyHasPaidAccess({ ...base, validation: { ...base.validation, status: 'failed' } }), false)
  assert.equal(keyHasPaidAccess({ ...base, validation: { ...base.validation, status: 'limited', minutes: { status: 'not_run', message: '未验证' } } }), false)
})
import { untested } from '../lib/contract.js'
const empty = { configured: false, writable: true, revision: 0, validation: untested() }
const tick = () => new Promise(r => setImmediate(r))
const api = (overrides = {}) => ({ describe: async () => structuredClone(empty), set: async () => {}, clear: async () => {}, ...overrides })
test('unknown status disables saving and recovery clears read errors', async () => {
  let failed = true; let calls = 0
  const model = new FtshareSettingsModel(api({ describe: async () => { if (failed) throw Error(); return empty }, configureAndTest: async () => { calls++ } }))
  await model.refresh(); assert.ok(model.getSnapshot().statusError)
  assert.equal(await model.configureAndTest('test-key'), false); assert.equal(calls, 0)
  failed = false; await model.refresh(); assert.equal(model.getSnapshot().statusError, undefined)
})
test('saved key remains saved even if validation failed; UI distinguishes results', async () => {
  const status = { ...empty, configured: true, validation: { ...untested(), status: 'failed' } }
  const model = new FtshareSettingsModel(api({ describe: async () => status, configureAndTest: async () => ({ save: { status: 'saved', message: '已保存' }, validation: status.validation }) }))
  await model.refresh()
  assert.equal(await model.configureAndTest('test-key'), true)
  assert.equal(model.getSnapshot().save.status, 'saved')
  assert.match(model.getSnapshot().message, /未通过/)
})
test('test current works for read-only key and never saves a draft', async () => {
  let tested = 0
  const model = new FtshareSettingsModel(api({ describe: async () => ({ ...empty, configured: true, writable: false }), testConnection: async () => { tested++; return untested() } }))
  await model.refresh()
  assert.equal(await model.configureAndTest('draft'), false)
  await model.testConnection(); assert.equal(tested, 1)
})
test('late refresh and unmounted requests do not overwrite current state', async () => {
  let resolveOld; let calls = 0
  const model = new FtshareSettingsModel(api({ describe: () => ++calls === 1 ? new Promise(r => { resolveOld = r }) : Promise.resolve({ ...empty, configured: true }) }))
  const old = model.refresh(); await model.refresh(); resolveOld(empty); await old
  assert.equal(model.getSnapshot().status.configured, true)
  let notify; const disconnect = model.connect(listener => { notify = listener; return () => {} }); await tick()
  notify(); disconnect(); await tick()
  assert.equal(model.getSnapshot().status.configured, true)
})
test('clear re-reads fallback and transport failure does not claim an unsaved key', async () => {
  let source = 'file'
  const model = new FtshareSettingsModel(api({ describe: async () => ({ ...empty, configured: true, source }), clear: async () => { source = 'user-env' }, configureAndTest: async () => { throw Error('secret') } }))
  await model.refresh(); await model.clear(); assert.equal(model.getSnapshot().status.source, 'user-env')
  assert.equal(await model.configureAndTest('test-key'), false)
  assert.match(model.getSnapshot().message, /待确认/); assert.ok(!model.getSnapshot().message.includes('secret'))
})


test('测试结果：历史成功保持收起，新结果展开，手动收起后下一次测试再展开', () => {
  let view = initialTestResultsView()
  view = syncTestResultsView(view, { statusReady: false, failed: false, testedAt: undefined })
  assert.equal(view.hydrated, false)

  // 首次读到历史成功：不弹出。
  view = syncTestResultsView(view, { statusReady: true, failed: false, testedAt: '2026-12-15T15:00:00.000Z' })
  assert.equal(view.open, false)
  assert.equal(view.hydrated, true)

  // 同一结果重复刷新不改变手动收起状态。
  view = { ...view, open: false }
  view = syncTestResultsView(view, { statusReady: true, failed: false, testedAt: '2026-12-15T15:00:00.000Z' })
  assert.equal(view.open, false)

  // 新测试落地（包括成功）自动展开。
  view = syncTestResultsView(view, { statusReady: true, failed: false, testedAt: '2026-12-15T15:01:00.000Z' })
  assert.equal(view.open, true)

  // 手动收起后，再测试一次仍展开。
  view = { ...view, open: false }
  view = syncTestResultsView(view, { statusReady: true, failed: false, testedAt: '2026-12-15T15:02:00.000Z' })
  assert.equal(view.open, true)
})

test('测试结果：首次读到的历史失败仍自动展开', () => {
  const view = syncTestResultsView(initialTestResultsView(), {
    statusReady: true,
    failed: true,
    testedAt: '2026-12-15T15:00:00.000Z',
  })
  assert.equal(view.hydrated, true)
  assert.equal(view.open, true)
})

test('测试结果：首次读到未测试后，新结果可以展开', () => {
  let view = syncTestResultsView(initialTestResultsView(), { statusReady: true, failed: false, testedAt: undefined })
  assert.equal(view.open, false)
  view = syncTestResultsView(view, { statusReady: true, failed: false, testedAt: '2026-12-15T15:03:00.000Z' })
  assert.equal(view.open, true)
})
