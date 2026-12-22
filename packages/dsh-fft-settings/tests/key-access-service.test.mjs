import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApiKeySettings } from '../lib/features/api-key/service.js'

const passed = {
  status: 'passed',
  remote: { status: 'available', message: '远端服务正常' },
  apiKey: { status: 'available', message: '验证通过' },
  minutes: { status: 'available', message: '付费接口可用' },
  testedAt: '2026-12-22T04:00:00.000Z',
}
const invalid = {
  status: 'key_invalid',
  remote: { status: 'available', message: '远端服务正常' },
  apiKey: { status: 'auth_failed', message: 'Key 无效' },
  minutes: { status: 'not_run', message: '未测试' },
  testedAt: '2026-12-22T04:00:00.000Z',
}
function harness({ validator, failNote = false, paid = false } = {}) {
  let key, pendingResolve
  const calls = { observe: [], note: [], snapshot: 0, readonly: 0 }
  const access = {
    observeKey(key, options) { calls.observe.push({ key, options }) },
    async snapshot() { calls.snapshot++; return { freeRunAvailable: true, paidConfirmed: paid } },
    snapshotReadOnly() { calls.readonly++; return { freeRunAvailable: true, paidConfirmed: paid } },
    async noteValidation(k, value) { calls.note.push({ key: k, paid: value }); if (failNote) throw new Error('manifest_newer'); paid = value },
    async authorize() { return { allowed: true, keyed: key !== undefined } },
    async recordOutcome() {},
    turnForAgent() { return undefined },
  }
  const store = {
    resolve: async () => { if (pendingResolve === undefined) return key; const gate = pendingResolve; pendingResolve = undefined; return await gate.promise },
    describe: async () => ({ configured: key !== undefined, writable: true }),
    set: async value => { key = value },
    clear: async () => { key = undefined },
  }
  const logger = { warn() {} }
  const owner = createApiKeySettings(store, validator, logger, access)
  return { owner, access, calls, setKey: value => { key = value }, deferFirstResolve() { const gate = { resolve: undefined, promise: undefined }; gate.promise = new Promise(resolve => { gate.resolve = resolve }); pendingResolve = gate; return gate } }
}

test('a passed validation whose paid proof cannot be saved is reported as retryable failure, not inconsistent success', async () => {
  const h = harness({ validator: async () => structuredClone(passed), failNote: true })
  const report = await h.owner.api.configureAndTest('good-key')
  assert.equal(report.save.status, 'saved', 'credential itself was saved')
  assert.equal(report.validation.status, 'failed')
  assert.equal(report.validation.minutes.status, 'local_error')
  assert.match(report.validation.minutes.message, /付费权限确认/)
  const status = await h.owner.api.describe()
  assert.equal(status.validation.status, 'failed')
  assert.equal(status.access.paidConfirmed, false, 'UI never claims paid entitlement that was not persisted')
})

test('a revoked Key hides stale paid proof in-process even when policy storage rejects the update', async () => {
  const h = harness({ validator: async () => structuredClone(invalid), failNote: true, paid: true })
  await h.owner.api.set('bad-key')
  const report = await h.owner.api.testConnection()
  assert.equal(report.status, 'key_invalid')
  const status = await h.owner.api.describe()
  assert.equal(status.validation.status, 'key_invalid')
  assert.equal(status.access.paidConfirmed, false, 'invalid Key cannot retain paid capability in UI')
})

test('a slow old credential read is discarded before observation and cannot revoke the replacement', async () => {
  const h = harness({ validator: async () => structuredClone(passed) })
  h.setKey('old-key')
  const gate = h.deferFirstResolve()
  const pending = h.owner.api.describe()
  await new Promise(resolve => setImmediate(resolve))
  h.setKey('new-key')
  h.owner.invalidate()
  gate.resolve('old-key')
  const status = await pending
  assert.equal(status.configured, true)
  assert.deepEqual(h.calls.observe.map(call => call.key), ['new-key'], 'stale old-key resolution is never observed')
})

test('passive guidance describe neither observes nor touches writable snapshot', async () => {
  const h = harness({ validator: async () => structuredClone(passed) })
  h.setKey('saved-key')
  const status = await h.owner.api.describe({ readOnly: true })
  assert.equal(status.configured, true)
  assert.equal(status.access.freeRunAvailable, true)
  assert.equal(h.calls.observe.length, 0)
  assert.equal(h.calls.snapshot, 0)
  assert.equal(h.calls.readonly, 1)
})
