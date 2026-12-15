import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentialView, FtshareSettingsModel, initialTestResultsView, syncTestResultsView } from '../lib/features/api-key/model.js'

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
