import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import {
  KeyAccessController,
  KEY_ACCESS_DIR_NAME,
  KEY_ACCESS_FILE_NAME,
} from '../lib/index.js'
import { ensureInstallation } from '../lib/features/installation/index.js'
import * as plugin from '../lib/index.js'
import { keyHasPaidAccess } from '../lib/features/api-key/model.js'
import { createApiKeySettings } from '../lib/features/api-key/service.js'

const sha = key => createHash('sha256').update(key).digest('hex')
const KEY_ACCESS_STORE_ID_FOR_TEST = 'keyAccess'
const DENIED = { allowed: false, keyed: false }
const NO_KEY_VIEW = { freeRunAvailable: false, paidConfirmed: false }
function setup(t, { clock } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ftshare-key-access-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const time = clock ?? { now: Date.parse('2026-12-22T04:00:00.000Z') }
  const access = new KeyAccessController({ home, now: () => time.now, uuid: () => '00000000-0000-4000-8000-000000000001' })
  return { home, time, access }
}
function rawHome(t, name) {
  const home = mkdtempSync(join(tmpdir(), `ftshare-${name}-`))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}
function oldPreset(home) {
  mkdirSync(join(home, KEY_ACCESS_DIR_NAME), { recursive: true })
  writeFileSync(join(home, KEY_ACCESS_DIR_NAME, 'default-preset.json'), JSON.stringify({ preset: 'ft-finance', at: '2025-01-01T00:00:00.000Z' }))
}
function oldPaper(home) {
  mkdirSync(join(home, 'paper-trading'), { recursive: true })
  writeFileSync(join(home, 'paper-trading', 'accounts.json'), JSON.stringify({ version: 4, accounts: [{ id: 'default', kind: 'stock', name: '默认账户', createdAt: '2025-01-01T00:00:00.000Z' }] }))
}

test('a fresh install without a Key is denied from the first request; no window ever starts', async t => {
  const { home, time, access } = setup(t)
  assert.equal(access.peek().cohort, 'new')
  assert.equal(existsSync(join(home, KEY_ACCESS_DIR_NAME, KEY_ACCESS_FILE_NAME)), true)
  assert.deepEqual(await access.snapshot(false), NO_KEY_VIEW)
  assert.deepEqual(access.snapshotReadOnly(false), NO_KEY_VIEW)
  assert.deepEqual(await access.authorize(), DENIED)
  assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)

  // Successful-looking anonymous outcomes cannot start a grant or lease.
  await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  await access.recordOutcome({ keyed: false, ok: true, state: 'empty' })
  time.now += 60 * 60_000
  assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)
  assert.deepEqual(await access.snapshot(false), NO_KEY_VIEW)
  assert.equal(access.peek().firstSuccessAt, undefined)
  assert.equal(access.peek().expiresAt, undefined)
})

test('existing installs are recognized but get the same Key requirement as fresh installs', async t => {
  for (const [name, seed] of [['preset', oldPreset], ['paper', oldPaper]]) {
    const home = rawHome(t, `legacy-${name}`); seed(home)
    const access = new KeyAccessController({ home })
    assert.equal(access.peek().cohort, 'legacy')
    const manifest = ensureInstallation(home).snapshot()
    assert.equal(manifest.origin, 'existing')
    assert.deepEqual(manifest.evidence, [name === 'preset' ? 'settings.default-preset' : 'paper.accounts'])
    assert.deepEqual(await access.authorize(), DENIED)
    assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)
    assert.deepEqual(await access.snapshot(false), NO_KEY_VIEW)
    assert.deepEqual(access.snapshotReadOnly(false), NO_KEY_VIEW)
  }
  // Empty runtime directories created by this boot are still not old evidence,
  // and both origins follow the same deny rule.
  const dirs = rawHome(t, 'dirs')
  mkdirSync(join(dirs, 'paper-trading'), { recursive: true })
  mkdirSync(join(dirs, KEY_ACCESS_DIR_NAME), { recursive: true })
  const access = new KeyAccessController({ home: dirs })
  assert.equal(access.peek().cohort, 'new')
  assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)
})

test('a saved Key authorizes only while it is present; clearing it denies again immediately', async t => {
  const { time, access } = setup(t)
  access.observeKey('first-key')
  assert.equal(access.peek().keyEverSaved, true)
  assert.deepEqual(await access.authorize(), { allowed: true, keyed: true, keyFingerprint: sha('first-key') })
  assert.deepEqual(await access.snapshot(true, sha('first-key')), { freeRunAvailable: true, paidConfirmed: false })

  access.observeKey(undefined)
  time.now += 60 * 60_000
  assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)
  assert.deepEqual(await access.authorize(), DENIED)
  assert.deepEqual(await access.snapshot(false), NO_KEY_VIEW)
})

test('gate authorization uses the credential resolved for this call, never a stale earlier observation', async t => {
  const { access } = setup(t)
  access.observeKey('old-paid-key')
  await access.noteValidation('old-paid-key', true)
  const fresh = await access.authorize({ resolvedKey: 'replacement-key' })
  assert.deepEqual(fresh, { allowed: true, keyed: true, keyFingerprint: sha('replacement-key') })
  assert.deepEqual((await access.snapshot(true, sha('replacement-key'))).paidConfirmed, false)

  // A call that truly resolved no credential is anonymous and denied, even
  // though this process previously observed a Key.
  access.observeKey('remembered-old-key')
  assert.deepEqual(await access.authorize({ resolvedKey: null }), DENIED)
})

test('paid confirmation survives restart only for the same Key and is cleared by denial', async t => {
  const { home, time, access } = setup(t)
  access.observeKey('paid-key')
  await access.noteValidation('paid-key', true)
  assert.deepEqual(await access.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: true })
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).paidConfirmation.keyFingerprint, sha('paid-key'))

  const restarted = new KeyAccessController({ home, now: () => time.now })
  assert.deepEqual(await restarted.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: true })
  assert.deepEqual(await restarted.snapshot(true, sha('another-key')), { freeRunAvailable: true, paidConfirmed: false })
  assert.deepEqual(await restarted.snapshot(false, sha('paid-key')), NO_KEY_VIEW)

  restarted.observeKey('paid-key')
  await restarted.recordOutcome({ keyed: true, ok: false, state: 'denied', code: 'route_not_allowed' })
  assert.deepEqual(await restarted.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: false })

  await restarted.noteValidation('paid-key', true)
  restarted.observeKey(undefined)
  restarted.observeKey('paid-key')
  assert.deepEqual(await restarted.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: false }, 'clearing and re-entering the same Key must not revive paid confirmation')
  await restarted.noteValidation('paid-key', true)
  restarted.observeKey('replacement-key')
  assert.deepEqual(await restarted.snapshot(true, sha('replacement-key')), { freeRunAvailable: true, paidConfirmed: false })
})

test('a schema-1 ledger with legacy window fields is read, but those fields never grant access', async t => {
  const { home, access } = setup(t)
  access.observeKey('paid-key')
  await access.noteValidation('paid-key', true)
  const old = { ...access.peek(), keyEverSaved: false, firstSuccessAt: new Date(Date.parse('2026-12-22T04:00:00.000Z')).toISOString(), expiresAt: new Date(Date.parse('2099-01-01T00:00:00.000Z')).toISOString() }
  writeFileSync(access.ledgerPath, JSON.stringify(old))
  const restarted = new KeyAccessController({ home })
  assert.deepEqual(await restarted.authorize({ resolvedKey: null }), DENIED)
  assert.deepEqual(await restarted.snapshot(false), NO_KEY_VIEW)
  assert.deepEqual(restarted.snapshotReadOnly(false), NO_KEY_VIEW)
  assert.deepEqual(await restarted.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: true }, 'existing paid proof survives the policy change')
})

test('the real settings host attaches the access view without leaking timing or the Key', async t => {
  const home = mkdtempSync(join(tmpdir(), 'ftshare-key-host-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => { if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous })
  const ctx = new Context()
  let saved
  ctx.provide('credentials', {
    async resolve() { return saved === undefined ? undefined : { value: saved, source: 'file' } },
    async describe() { return { configured: saved !== undefined, writable: true, source: saved === undefined ? undefined : 'file' } },
    async set(_ref, value) { saved = value; ctx.emit('credentials/reference-updated', _ref) },
    async unset(ref) { saved = undefined; ctx.emit('credentials/reference-updated', ref) },
  })
  const fiber = await ctx.plugin(plugin)
  t.after(() => fiber.dispose())
  const service = ctx.ftshareSettings.apiKey
  const initial = await service.describe()
  assert.deepEqual(initial.access, NO_KEY_VIEW)
  assert.equal((await service.access.authorize({ resolvedKey: null })).allowed, false)
  await service.set('host-secret-key')
  const keyed = await service.describe()
  assert.equal(keyed.configured, true)
  assert.deepEqual(keyed.access, { freeRunAvailable: true, paidConfirmed: false })
  assert.equal(JSON.stringify(keyed).includes('host-secret-key'), false)
  assert.deepEqual(await service.access.authorize({ resolvedKey: saved }), { allowed: true, keyed: true, keyFingerprint: sha('host-secret-key') })
  await service.clear()
  assert.deepEqual((await service.describe()).access, NO_KEY_VIEW)
  assert.equal((await service.access.authorize({ resolvedKey: null })).allowed, false)
})

test('synchronous Key observation cannot be overwritten by an earlier queued snapshot', async t => {
  const { home, access } = setup(t)
  const pending = access.snapshot(false)
  access.observeKey('secret-key')
  await pending
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).keyEverSaved, true)

  await access.noteValidation('secret-key', true)
  const clearing = access.snapshot(true, sha('secret-key'))
  access.observeKey(undefined)
  await clearing
  const disk = JSON.parse(readFileSync(access.ledgerPath, 'utf8'))
  assert.equal(disk.paidConfirmation, undefined, 'cleared confirmation is not resurrected')
  const restarted = new KeyAccessController({ home })
  assert.deepEqual(await restarted.snapshot(true), { freeRunAvailable: true, paidConfirmed: false })
  await restarted.recordOutcome({ keyed: false, ok: true, state: 'available' })
  assert.equal(restarted.peek().firstSuccessAt, undefined)
  assert.deepEqual(await restarted.authorize({ resolvedKey: null }), DENIED)
})

test('background anonymous outcomes never affect paid confirmation or start any grant', async t => {
  const { access } = setup(t)
  await Promise.all(Array.from({ length: 8 }, () => access.recordOutcome({ keyed: false, ok: true, state: 'available' })))
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).firstSuccessAt, undefined)
  assert.deepEqual(await access.authorize(), DENIED)
})

test('transient validation failures preserve paid confirmation; only explicit auth or permission denial revokes it', async t => {
  const { access } = setup(t)
  let key
  const store = {
    resolve: async () => key,
    describe: async () => ({ configured: key !== undefined, writable: true, source: key === undefined ? undefined : 'file' }),
    set: async value => { key = value },
    clear: async () => { key = undefined },
  }
  const passed = { status: 'passed', remote: { status: 'available', message: 'ok' }, apiKey: { status: 'available', message: 'ok' }, minutes: { status: 'available', message: 'ok' } }
  let answer = passed
  const owner = createApiKeySettings(store, async () => structuredClone(answer), undefined, access)
  t.after(() => owner.dispose())
  await owner.api.set('paid-key')
  assert.equal((await owner.api.testConnection()).status, 'passed')
  assert.deepEqual(await access.snapshot(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: true })

  for (const transient of [
    { status: 'failed', remote: { status: 'network_error', message: 'offline' }, apiKey: { status: 'not_run', message: 'unknown' }, minutes: { status: 'not_run', message: 'unknown' } },
    { status: 'limited', remote: { status: 'available', message: 'ok' }, apiKey: { status: 'available', message: 'ok' }, minutes: { status: 'rate_limited', message: 'busy' } },
    { status: 'failed', remote: { status: 'timeout', message: 'timeout' }, apiKey: { status: 'not_run', message: 'unknown' }, minutes: { status: 'not_run', message: 'unknown' } },
  ]) {
    answer = transient
    await owner.api.testConnection()
    assert.equal((await owner.api.describe()).access.paidConfirmed, true, transient.remote.status)
  }
  // Real permitted request denied for a transient IP throttle does not revoke,
  // even when the upstream numeric envelope code is just "403" and the reason
  // lives in raw msg metadata forwarded as transient/upstream text.
  const authorized = await access.authorize({ resolvedKey: 'paid-key' })
  assert.equal(authorized.keyFingerprint, sha('paid-key'))
  await access.recordOutcome({ keyed: true, ok: false, state: 'denied', code: '403', transient: true, keyFingerprint: authorized.keyFingerprint })
  assert.equal((await owner.api.describe()).access.paidConfirmed, true)
  // Chinese throttle copy with no English marker still preserves paid proof.
  await access.recordOutcome({ keyed: true, ok: false, state: 'denied', code: '访问已被临时限制，请稍后重试', keyFingerprint: authorized.keyFingerprint })
  assert.equal((await owner.api.describe()).access.paidConfirmed, true)
  // A late denial from an old Key cannot revoke the replacement Key's proof.
  await access.recordOutcome({ keyed: true, ok: false, state: 'denied', code: 'route_not_allowed', keyFingerprint: sha('previous-key') })
  assert.equal((await owner.api.describe()).access.paidConfirmed, true)

  answer = { status: 'key_invalid', remote: { status: 'available', message: 'ok' }, apiKey: { status: 'auth_failed', message: 'invalid' }, minutes: { status: 'not_run', message: 'unknown' } }
  await owner.api.testConnection()
  assert.equal((await owner.api.describe()).access.paidConfirmed, false, 'explicit auth rejection revokes paid proof')
  answer = passed
  await owner.api.testConnection()
  assert.equal((await owner.api.describe()).access.paidConfirmed, true)
  await access.recordOutcome({ keyed: true, ok: false, state: 'denied', code: 'route_not_allowed', keyFingerprint: authorized.keyFingerprint })
  assert.equal((await owner.api.describe()).access.paidConfirmed, false, 'explicit plan denial for the current Key revokes paid proof')
})

test('an authoritative access view overrides a stale in-memory paid validation', () => {
  const status = {
    configured: true, writable: true, revision: 1,
    validation: { status: 'passed', remote: { status: 'available', message: '' }, apiKey: { status: 'available', message: '' }, minutes: { status: 'available', message: '' } },
    access: { freeRunAvailable: true, paidConfirmed: false },
  }
  assert.equal(keyHasPaidAccess(status), false, 'a revoked persisted proof wins over the last in-memory probe')
  assert.equal(keyHasPaidAccess({ ...status, access: { freeRunAvailable: true, paidConfirmed: true } }), true)
  // Bare embeddings without the ledger keep the historical validation-only behaviour.
  const { access, ...bare } = status
  assert.equal(keyHasPaidAccess(bare), true)
})

test('two controllers sharing a home merge paid confirmation through the durable ledger', async t => {
  const { home, time, access: first } = setup(t)
  const second = new KeyAccessController({ home, now: () => time.now })
  first.observeKey('shared-key')
  second.observeKey('shared-key')
  await second.noteValidation('shared-key', true)
  assert.equal((await first.snapshot(true, sha('shared-key'))).paidConfirmed, true, 'fresh reload adopts the durable confirmation')
  // A stale process clearing its own view cannot resurrect or erase the other's
  // newer durable confirmation: each reloads before its read-modify-write.
  await first.observeKey(undefined)
  await second.observeKey(undefined)
  assert.equal((await first.snapshot(true, sha('shared-key'))).paidConfirmed, false)
  assert.equal(JSON.parse(readFileSync(first.ledgerPath, 'utf8')).paidConfirmation, undefined)
  assert.deepEqual(await second.authorize({ resolvedKey: null }), DENIED)
})

test('a late non-authoritative Key read does not erase another process confirmation', async t => {
  const { time, access: first } = setup(t)
  first.observeKey('old-key')
  const second = new KeyAccessController({ home: first.home, now: () => time.now })
  second.observeKey('new-key')
  await second.noteValidation('new-key', true)
  // The first process's slow read still returns the old Key after the second
  // process confirmed the replacement. A read is not a replacement write.
  first.observeKey('old-key', { replaced: false })
  assert.equal((await second.snapshot(true, sha('new-key'))).paidConfirmed, true)
  assert.equal(JSON.parse(readFileSync(second.ledgerPath, 'utf8')).paidConfirmation.keyFingerprint, sha('new-key'))
})

test('a future Key access ledger is refused before any recovery or rewrite', t => {
  const home = mkdtempSync(join(tmpdir(), 'ftshare-key-future-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const installation = ensureInstallation(home, { uuid: () => '00000000-0000-4000-8000-000000000002' })
  const dir = join(home, KEY_ACCESS_DIR_NAME); mkdirSync(dir, { recursive: true })
  const file = join(dir, KEY_ACCESS_FILE_NAME)
  const future = JSON.stringify({ schema: 2, installId: installation.installId, futureField: 'preserve' })
  writeFileSync(file, future)
  installation.recordStore(KEY_ACCESS_STORE_ID_FOR_TEST, 2)
  assert.throws(() => new KeyAccessController({ home, uuid: () => '00000000-0000-4000-8000-000000000002' }), error => error.code === 'store_newer')
  assert.equal(readFileSync(file, 'utf8'), future, 'future bytes are never downgraded')
})

test('read-only snapshots never write the ledger or take the blocking lock', async t => {
  const { access } = setup(t)
  access.observeKey('paid-key')
  await access.noteValidation('paid-key', true)
  const before = readFileSync(access.ledgerPath, 'utf8')
  const mtime = statSync(access.ledgerPath).mtimeMs
  assert.deepEqual(access.snapshotReadOnly(true, sha('paid-key')), { freeRunAvailable: true, paidConfirmed: true })
  assert.deepEqual(access.snapshotReadOnly(false), NO_KEY_VIEW)
  assert.equal(readFileSync(access.ledgerPath, 'utf8'), before, 'passive polling never writes policy state')
  assert.equal(statSync(access.ledgerPath).mtimeMs, mtime)
})
