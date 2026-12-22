import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import {
  KEY_ACCESS_WINDOW_MS,
  KeyAccessController,
  KEY_ACCESS_DIR_NAME,
  KEY_ACCESS_FILE_NAME,
} from '../lib/index.js'
import {
  ensureInstallation,
  forgetInstallationForTests,
  INSTALLATION_DIR_NAME,
  INSTALLATION_FILE_NAME,
  INSTALLATION_BACKUP_FILE_NAME,
} from '../lib/features/installation/index.js'
import * as plugin from '../lib/index.js'
import { keyHasPaidAccess } from '../lib/features/api-key/model.js'
import { createApiKeySettings } from '../lib/features/api-key/service.js'

const sha = key => createHash('sha256').update(key).digest('hex')
const KEY_ACCESS_STORE_ID_FOR_TEST = 'keyAccess'
const turn = (n, sessionId = 'session-a') => ({ sessionId, turn: n })
function setup(t, { clock } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ftshare-key-access-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const time = clock ?? { now: Date.parse('2026-12-22T04:00:00.000Z') }
  const access = new KeyAccessController({ home, now: () => time.now, uuid: () => '00000000-0000-4000-8000-000000000001' })
  return { home, time, access }
}

test('a fresh install gets one hidden 15-minute window from the first successful shared response', async t => {
  const { home, time, access } = setup(t)
  assert.equal(access.peek().cohort, 'new')
  assert.equal(existsSync(join(home, KEY_ACCESS_DIR_NAME, KEY_ACCESS_FILE_NAME)), true)
  assert.deepEqual(await access.snapshot(false), { freeRunAvailable: true, paidConfirmed: false })

  // The very first allowed request already gets a turn lease even though the
  // window starts only when that response succeeds.
  assert.deepEqual(await access.authorize({ turn: turn(1) }), { allowed: true, keyed: false, protectedTurn: true })
  assert.equal(access.peek().firstSuccessAt, undefined)
  await access.recordOutcome({ keyed: false, ok: false, state: 'failed' })
  assert.equal(access.peek().firstSuccessAt, undefined)
  await access.recordOutcome({ keyed: false, ok: true, state: 'empty' })
  assert.equal(Date.parse(access.peek().expiresAt) - Date.parse(access.peek().firstSuccessAt), KEY_ACCESS_WINDOW_MS)

  time.now += KEY_ACCESS_WINDOW_MS
  assert.deepEqual(await access.authorize({ turn: turn(2) }), { allowed: true, keyed: false, protectedTurn: true })
  time.now += 1
  // Another turn is blocked, while the first turn's in-memory lease survives.
  assert.deepEqual(await access.authorize({ turn: turn(3) }), { allowed: false, keyed: false })
  assert.deepEqual(await access.authorize({ turn: turn(1) }), { allowed: true, keyed: false, protectedTurn: true })
  assert.deepEqual(await access.snapshot(false), { freeRunAvailable: false, paidConfirmed: false })
  access.observeSessionEvent('session-a', { type: 'turn/end', data: { turn: 1 } })
  assert.deepEqual(await access.authorize({ turn: turn(1) }), { allowed: false, keyed: false })
})

test('background data calls start the window but never receive a turn lease', async t => {
  const { time, access } = setup(t)
  assert.deepEqual(await access.authorize(), { allowed: true, keyed: false })
  await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  time.now += KEY_ACCESS_WINDOW_MS + 1
  assert.deepEqual(await access.authorize(), { allowed: false, keyed: false })
})

test('concurrent first outcomes persist a single start time', async t => {
  const { access } = setup(t)
  await Promise.all(Array.from({ length: 8 }, () => access.recordOutcome({ keyed: false, ok: true, state: 'available' })))
  const first = access.peek().firstSuccessAt
  assert.equal(access.peek().expiresAt, new Date(Date.parse(first) + KEY_ACCESS_WINDOW_MS).toISOString())
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).firstSuccessAt, first)
})

test('saving any Key ends the temporary path permanently; clearing it does not reopen the window', async t => {
  const { time, access } = setup(t)
  access.observeKey('first-key')
  assert.equal(access.peek().keyEverSaved, true)
  assert.deepEqual(await access.authorize({ turn: turn(1) }), { allowed: true, keyed: true, keyFingerprint: sha('first-key') })
  access.observeKey(undefined)
  time.now += 60 * 60_000
  assert.deepEqual(await access.authorize({ turn: turn(2) }), { allowed: false, keyed: false })
  // Even a Key saved before any anonymous use never produces a later trial.
  const second = setup(t)
  second.access.observeKey('saved-immediately')
  second.access.observeKey(undefined)
  assert.deepEqual(await second.access.authorize({ turn: turn(1) }), { allowed: false, keyed: false })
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

test('wall-clock rollback cannot extend the window', async t => {
  const { time, access } = setup(t)
  const start = time.now
  await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  time.now = start + 14 * 60_000
  assert.equal((await access.snapshot(false)).freeRunAvailable, true)
  time.now = start - 24 * 60 * 60_000
  assert.equal((await access.snapshot(false)).freeRunAvailable, true)
  time.now = start + KEY_ACCESS_WINDOW_MS + 1
  assert.equal((await access.snapshot(false)).freeRunAvailable, false)
})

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

test('only real pre-versioning data marks an existing install; clocks and filesystem times are ignored', async t => {
  for (const [name, seed] of [['preset', oldPreset], ['paper', oldPaper]]) {
    const home = rawHome(t, `legacy-${name}`); seed(home)
    const access = new KeyAccessController({ home })
    assert.equal(access.peek().cohort, 'legacy')
    const manifest = ensureInstallation(home).snapshot()
    assert.equal(manifest.origin, 'existing')
    assert.deepEqual(manifest.evidence, [name === 'preset' ? 'settings.default-preset' : 'paper.accounts'])
    assert.deepEqual(await access.authorize(), { allowed: true, keyed: false })
    assert.deepEqual(await access.snapshot(false), { freeRunAvailable: true, paidConfirmed: false }, 'existing installs keep free questions runnable in the UI')
  }
  // Future mtimes on old data must not turn an old user into a new one.
  const touched = rawHome(t, 'legacy-touched'); oldPreset(touched)
  const future = new Date(Date.now() + 10 * 365 * 86400_000)
  utimesSync(join(touched, KEY_ACCESS_DIR_NAME, 'default-preset.json'), future, future)
  assert.equal(new KeyAccessController({ home: touched }).peek().cohort, 'legacy')
  // Copying an old home changes every filesystem time; content evidence survives.
  const copied = rawHome(t, 'legacy-copied'); cpSync(touched, copied, { recursive: true })
  assert.equal(new KeyAccessController({ home: copied }).peek().cohort, 'legacy')
})

test('an empty home is new; empty runtime directories created by this boot are not evidence', async t => {
  const empty = rawHome(t, 'empty')
  assert.equal(new KeyAccessController({ home: empty }).peek().cohort, 'new')
  assert.equal(ensureInstallation(empty).origin, 'created')
  const dirs = rawHome(t, 'dirs')
  mkdirSync(join(dirs, 'paper-trading'), { recursive: true })
  mkdirSync(join(dirs, KEY_ACCESS_DIR_NAME), { recursive: true })
  const access = new KeyAccessController({ home: dirs })
  assert.equal(access.peek().cohort, 'new')
  assert.deepEqual(await access.authorize({ turn: turn(1) }), { allowed: true, keyed: false, protectedTurn: true })
})

test('new install: deleting or corrupting the policy ledger never grants legacy or another window', async t => {
  for (const damage of ['delete', 'corrupt', 'foreign']) {
    const { home, access } = setup(t)
    await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
    forgetInstallationForTests(home)
    if (damage === 'delete') rmSync(access.ledgerPath)
    else if (damage === 'corrupt') writeFileSync(access.ledgerPath, '{ broken')
    else writeFileSync(access.ledgerPath, JSON.stringify({ ...access.peek(), installId: 'someone-elses-install' }))
    const restarted = new KeyAccessController({ home })
    assert.equal(restarted.peek().cohort, 'new', damage)
    assert.equal(ensureInstallation(home).origin, 'created')
    assert.deepEqual(await restarted.snapshot(false), { freeRunAvailable: false, paidConfirmed: false }, damage)
    assert.deepEqual(await restarted.authorize({ turn: turn(9) }), { allowed: false, keyed: false }, damage)
  }
})

test('corrupt origin record is repaired from its backup; damaged new ledger still never becomes legacy', async t => {
  const { home, access } = setup(t)
  await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  const manifest = join(home, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME)
  const backup = join(home, INSTALLATION_DIR_NAME, INSTALLATION_BACKUP_FILE_NAME)
  assert.equal(JSON.parse(readFileSync(backup, 'utf8')).origin, 'created')
  writeFileSync(manifest, '{ damaged')
  writeFileSync(access.ledgerPath, '{ damaged')
  forgetInstallationForTests(home)
  const restarted = new KeyAccessController({ home })
  assert.equal(JSON.parse(readFileSync(manifest, 'utf8')).origin, 'created')
  assert.equal(restarted.peek().cohort, 'new')
  assert.deepEqual(await restarted.snapshot(false), { freeRunAvailable: false, paidConfirmed: false })
})

test('legacy never changes: removing old artifacts later does not turn it into a new install', async t => {
  const home = rawHome(t, 'legacy-stays'); oldPaper(home)
  const first = new KeyAccessController({ home })
  assert.equal(first.peek().cohort, 'legacy')
  rmSync(join(home, 'paper-trading'), { recursive: true, force: true })
  rmSync(first.ledgerPath)
  forgetInstallationForTests(home)
  const restarted = new KeyAccessController({ home })
  assert.equal(restarted.peek().cohort, 'legacy')
  assert.deepEqual(await restarted.authorize(), { allowed: true, keyed: false })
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
  assert.deepEqual(initial.access, { freeRunAvailable: true, paidConfirmed: false })
  assert.equal(await service.access.authorize({ turn: turn(1) }).then(value => value.allowed), true)
  await service.access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  const started = await service.access.authorize({ turn: turn(2) })
  assert.equal(started.allowed, true)
  await service.set('host-secret-key')
  const keyed = await service.describe()
  assert.equal(keyed.configured, true)
  assert.deepEqual(keyed.access, { freeRunAvailable: true, paidConfirmed: false })
  assert.equal(JSON.stringify(keyed).includes('host-secret-key'), false)
  await service.clear()
  assert.deepEqual((await service.describe()).access, { freeRunAvailable: false, paidConfirmed: false })
  assert.equal((await service.access.authorize({ turn: turn(3) })).allowed, false)
})

test('synchronous Key observation cannot be overwritten by an earlier queued ledger write', async t => {
  const { home, access } = setup(t)
  const pending = access.snapshot(false)
  access.observeKey('secret-key')
  await pending
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).keyEverSaved, true, 'durable keyEverSaved survives an in-flight snapshot')

  await access.noteValidation('secret-key', true)
  const clearing = access.snapshot(true, sha('secret-key'))
  access.observeKey(undefined)
  await clearing
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).keyEverSaved, true)
  assert.equal(JSON.parse(readFileSync(access.ledgerPath, 'utf8')).paidConfirmation, undefined, 'cleared confirmation is not resurrected')
  const restarted = new KeyAccessController({ home })
  assert.deepEqual(await restarted.snapshot(true), { freeRunAvailable: true, paidConfirmed: false })
  await restarted.recordOutcome({ keyed: false, ok: true, state: 'available' })
  assert.equal(restarted.peek().firstSuccessAt, undefined, 'keyEverSaved on disk prevents a fresh temporary window after restart')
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
  const authorized = await access.authorize()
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

test('two controllers sharing a home merge through the durable ledger instead of overwriting newer policy', async t => {
  const { home, time, access: first } = setup(t)
  const second = new KeyAccessController({ home, now: () => time.now })
  await first.recordOutcome({ keyed: false, ok: true, state: 'available' })
  const started = first.peek().firstSuccessAt
  // The second process had the empty pre-window ledger in memory. Its read must
  // adopt the first process's window start and must never erase it.
  assert.deepEqual(await second.snapshot(false), { freeRunAvailable: true, paidConfirmed: false })
  assert.equal(JSON.parse(readFileSync(first.ledgerPath, 'utf8')).firstSuccessAt, started)

  second.observeKey('shared-key')
  first.observeKey('shared-key')
  await second.noteValidation('shared-key', true)
  assert.equal((await first.snapshot(true, sha('shared-key'))).paidConfirmed, true)
  // A stale process clearing its own view cannot resurrect or erase the other's
  // newer durable confirmation: each reloads before its read-modify-write.
  await first.observeKey(undefined)
  await second.observeKey(undefined)
  assert.equal((await first.snapshot(true, sha('shared-key'))).paidConfirmed, false)
  assert.equal(JSON.parse(readFileSync(first.ledgerPath, 'utf8')).paidConfirmation, undefined)

  time.now += KEY_ACCESS_WINDOW_MS + 1
  assert.deepEqual(await second.authorize({ turn: turn(20) }), { allowed: false, keyed: false })
})

test('gate authorization uses the credential resolved for this call, never a stale earlier observation', async t => {
  const { time, access } = setup(t)
  access.observeKey('old-paid-key')
  await access.noteValidation('old-paid-key', true)
  const fresh = await access.authorize({ resolvedKey: 'replacement-key' })
  assert.equal(fresh.keyed, true)
  assert.equal(fresh.keyFingerprint, sha('replacement-key'))
  assert.equal((await access.snapshot(true, sha('replacement-key'))).paidConfirmed, false)

  // After the window is consumed, a call that truly resolved no credential must
  // be anonymous even though this process previously observed an old Key.
  const anonymous = setup(t)
  await anonymous.access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  anonymous.time.now += KEY_ACCESS_WINDOW_MS + 1
  anonymous.access.observeKey('remembered-old-key')
  const result = await anonymous.access.authorize({ resolvedKey: null })
  assert.deepEqual(result, { allowed: false, keyed: false })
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

test('read-only snapshots follow expiry without writing the watermark or taking the blocking lock', async t => {
  const { time, access } = setup(t)
  await access.recordOutcome({ keyed: false, ok: true, state: 'available' })
  const before = readFileSync(access.ledgerPath, 'utf8')
  const mtime = statSync(access.ledgerPath).mtimeMs
  time.now += KEY_ACCESS_WINDOW_MS + 5_000
  assert.deepEqual(access.snapshotReadOnly(false), { freeRunAvailable: false, paidConfirmed: false })
  assert.equal(readFileSync(access.ledgerPath, 'utf8'), before, 'polling never advances persisted lastObservedAt')
  assert.equal(statSync(access.ledgerPath).mtimeMs, mtime)
})
