import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  ensureInstallation, forgetInstallationForTests, InstallationError, InstallationRegistry, VersionedJsonStore,
  INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME, INSTALLATION_BACKUP_FILE_NAME,
  PAPER_ACCOUNTS_STORE_ID, SETTINGS_PRESET_STORE_ID, KEY_ACCESS_STORE_ID, BASELINE_STORE_VERSIONS,
} from '../lib/features/installation/index.js'

function homeFor(t, name = 'install') {
  const home = mkdtempSync(join(tmpdir(), `ftshare-${name}-`))
  t.after(() => { forgetInstallationForTests(home); rmSync(home, { recursive: true, force: true }) })
  return home
}
function oldPreset(home) {
  mkdirSync(join(home, '.dsh-fft-settings'), { recursive: true })
  writeFileSync(join(home, '.dsh-fft-settings', 'default-preset.json'), '{"preset":"ft-finance"}')
}
function oldPaperLedger(home) {
  mkdirSync(join(home, 'paper-trading', 'default'), { recursive: true })
  writeFileSync(join(home, 'paper-trading', 'default', 'events.jsonl'), '')
}

test('empty home adopts created; existing preset, paper registry, or oldest ledger-only layout adopts existing', t => {
  const empty = homeFor(t, 'empty')
  const created = ensureInstallation(empty).snapshot()
  assert.equal(created.origin, 'created')
  assert.deepEqual(created.evidence, [])
  assert.deepEqual(created.stores, {})
  assert.equal(created.manifestVersion, 1)

  for (const [name, seed, evidence, stores] of [
    ['preset', oldPreset, ['settings.default-preset'], { [SETTINGS_PRESET_STORE_ID]: BASELINE_STORE_VERSIONS[SETTINGS_PRESET_STORE_ID] }],
    ['ledger-only', oldPaperLedger, ['paper.accounts'], { [PAPER_ACCOUNTS_STORE_ID]: BASELINE_STORE_VERSIONS[PAPER_ACCOUNTS_STORE_ID] }],
  ]) {
    const home = homeFor(t, name); seed(home)
    const manifest = ensureInstallation(home).snapshot()
    assert.equal(manifest.origin, 'existing', name)
    assert.deepEqual(manifest.evidence, evidence, name)
    assert.deepEqual(manifest.stores, stores, name)
  }
})

test('both copies are written; either valid copy repairs the other without changing origin', t => {
  const home = homeFor(t)
  oldPreset(home)
  const manifest = ensureInstallation(home).snapshot()
  const primary = join(home, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME)
  const backup = join(home, INSTALLATION_DIR_NAME, INSTALLATION_BACKUP_FILE_NAME)
  assert.deepEqual(JSON.parse(readFileSync(primary, 'utf8')), JSON.parse(readFileSync(backup, 'utf8')))
  writeFileSync(primary, '{ broken')
  forgetInstallationForTests(home)
  assert.deepEqual(ensureInstallation(home).snapshot(), manifest)
  assert.deepEqual(JSON.parse(readFileSync(primary, 'utf8')), manifest)
  writeFileSync(primary, JSON.stringify(manifest)); writeFileSync(backup, 'not json')
  forgetInstallationForTests(home)
  assert.deepEqual(ensureInstallation(home).snapshot(), manifest)
  assert.deepEqual(JSON.parse(readFileSync(backup, 'utf8')), manifest)
})

test('two damaged copies are never evidence of being old; an actual old store still is', t => {
  const empty = homeFor(t)
  ensureInstallation(empty)
  const dir = join(empty, INSTALLATION_DIR_NAME)
  writeFileSync(join(dir, INSTALLATION_FILE_NAME), '{ bad'); writeFileSync(join(dir, INSTALLATION_BACKUP_FILE_NAME), '{ bad')
  forgetInstallationForTests(empty)
  assert.equal(ensureInstallation(empty).origin, 'created')

  const old = homeFor(t)
  mkdirSync(join(old, INSTALLATION_DIR_NAME), { recursive: true })
  writeFileSync(join(old, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME), '{ bad'); writeFileSync(join(old, INSTALLATION_DIR_NAME, INSTALLATION_BACKUP_FILE_NAME), '{ bad')
  oldPreset(old)
  assert.equal(ensureInstallation(old).origin, 'existing')
})

test('a valid Key ledger recovers install identity when both manifest copies are gone', t => {
  const home = homeFor(t)
  mkdirSync(join(home, '.dsh-fft-settings'), { recursive: true })
  writeFileSync(join(home, '.dsh-fft-settings', 'key-access.json'), JSON.stringify({ schema: 1, installId: 'recovered-id', cohort: 'new', firstSeenAt: '2026-01-01T00:00:00.000Z', keyEverSaved: false, lastObservedAt: '2026-01-01T00:00:00.000Z' }))
  const registry = ensureInstallation(home)
  assert.equal(registry.installId, 'recovered-id')
  assert.equal(registry.origin, 'created')
  assert.deepEqual(registry.snapshot().stores, { [KEY_ACCESS_STORE_ID]: 1 })
})

test('origin is immutable while store versions only advance and both copies stay complete', t => {
  const home = homeFor(t)
  const registry = ensureInstallation(home)
  const id = registry.installId
  registry.recordStore('future.feature', 3)
  registry.recordStore('future.feature', 3)
  registry.recordStore('future.feature', 4)
  assert.equal(registry.origin, 'created')
  assert.equal(registry.installId, id)
  assert.deepEqual(registry.snapshot().stores['future.feature'], 4)
  assert.throws(() => registry.recordStore('future.feature', 3), error => error instanceof InstallationError && error.code === 'store_newer')
  for (const file of [INSTALLATION_FILE_NAME, INSTALLATION_BACKUP_FILE_NAME]) {
    const onDisk = JSON.parse(readFileSync(join(home, INSTALLATION_DIR_NAME, file), 'utf8'))
    assert.equal(onDisk.origin, 'created'); assert.equal(onDisk.stores['future.feature'], 4)
  }
})

test('a manifest from a newer program is refused and left untouched', t => {
  const home = homeFor(t)
  mkdirSync(join(home, INSTALLATION_DIR_NAME), { recursive: true })
  const future = JSON.stringify({ manifestVersion: 99, installId: 'future', origin: 'created' })
  writeFileSync(join(home, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME), future)
  assert.throws(() => new InstallationRegistry({ home }), error => error instanceof InstallationError && error.code === 'manifest_newer')
  assert.equal(readFileSync(join(home, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME), 'utf8'), future)
})

function versioned(t, home, { migrations, currentVersion = 2, create = () => ({ version: 2, items: [] }) } = {}) {
  const installation = ensureInstallation(home)
  const file = join(home, 'feature.json')
  const store = new VersionedJsonStore({
    installation, storeId: 'feature', file, currentVersion,
    versionOf: raw => raw?.version,
    validate: raw => Array.isArray(raw?.items),
    create,
    migrations: migrations ?? [
      { id: 'add-owner', from: 0, to: 1, migrate: raw => ({ ...raw, version: 1, owner: 'local' }) },
      { id: 'items', from: 1, to: 2, migrate: raw => ({ version: 2, items: [raw.owner] }) },
    ],
  })
  return { installation, file, store }
}

test('versioned store creates fresh data and records its version', async t => {
  const home = homeFor(t)
  const { installation, file, store } = versioned(t, home)
  assert.deepEqual(await store.open(), { version: 2, items: [] })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2, items: [] })
  assert.equal(installation.snapshot().stores.feature, 2)
})

test('versioned store runs a chain in order, backs up the original, and is idempotent once current', async t => {
  const home = homeFor(t); mkdirSync(join(home, 'feature'), { recursive: true })
  const original = { version: 0, label: 'keep me' }
  writeFileSync(join(home, 'feature.json'), JSON.stringify(original))
  const order = []
  const { installation, file, store } = versioned(t, home, { migrations: [
    { id: 'one', from: 0, to: 1, migrate: raw => { order.push('one'); return { ...raw, version: 1, owner: 'local' } } },
    { id: 'two', from: 1, to: 2, migrate: raw => { order.push('two'); return { version: 2, items: [raw.label, raw.owner] } } },
  ] })
  assert.deepEqual(await store.open(), { version: 2, items: ['keep me', 'local'] })
  assert.deepEqual(order, ['one', 'two'])
  assert.deepEqual(JSON.parse(readFileSync(`${file}.pre-v2.bak`, 'utf8')), original)
  assert.equal(installation.snapshot().stores.feature, 2)
  assert.deepEqual(await store.open(), { version: 2, items: ['keep me', 'local'] })
  assert.deepEqual(order, ['one', 'two'], 'already current: no migration rerun')
})

test('failed or incomplete migration leaves the old file byte-for-byte intact and can be retried', async t => {
  const home = homeFor(t)
  const originalText = JSON.stringify({ version: 0, label: 'safe' })
  writeFileSync(join(home, 'feature.json'), originalText)
  let fail = true
  const steps = [
    { id: 'one', from: 0, to: 1, migrate: raw => ({ ...raw, version: 1, owner: 'local' }) },
    { id: 'two', from: 1, to: 2, migrate: raw => { if (fail) throw new Error('disk full'); return { version: 2, items: [raw.owner] } } },
  ]
  const { installation, file, store } = versioned(t, home, { migrations: steps })
  await assert.rejects(store.open(), error => error instanceof InstallationError && error.code === 'migration_failed')
  assert.equal(readFileSync(file, 'utf8'), originalText)
  assert.equal(installation.snapshot().stores.feature, undefined)
  fail = false
  assert.deepEqual(await store.open(), { version: 2, items: ['local'] })
  assert.equal(installation.snapshot().stores.feature, 2)
})

test('a gap in migrations is refused without touching data; newer data is never downgraded', async t => {
  const home = homeFor(t); const file = join(home, 'feature.json')
  writeFileSync(file, JSON.stringify({ version: 0, items: [] }))
  const { store } = versioned(t, home, { migrations: [{ id: 'only-final', from: 1, to: 2, migrate: raw => ({ version: 2, items: [raw.owner] }) }] })
  await assert.rejects(store.open(), error => error instanceof InstallationError && error.code === 'invalid_migration')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 0, items: [] })

  writeFileSync(file, JSON.stringify({ version: 7, items: ['from future'] }))
  await assert.rejects(store.open(), error => error instanceof InstallationError && error.code === 'store_newer')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 7, items: ['from future'] })
})


test('separate registry instances merge store registrations instead of losing another process entry', t => {
  const home = homeFor(t, 'merge')
  const first = new InstallationRegistry({ home })
  const second = new InstallationRegistry({ home })
  first.recordStore('store.a', 1)
  second.recordStore('store.b', 2)
  first.recordStore('store.c', 4)
  const onDisk = JSON.parse(readFileSync(join(home, INSTALLATION_DIR_NAME, INSTALLATION_FILE_NAME), 'utf8'))
  assert.deepEqual(onDisk.stores, { 'store.a': 1, 'store.b': 2, 'store.c': 4 })
  assert.deepEqual(JSON.parse(readFileSync(join(home, INSTALLATION_DIR_NAME, INSTALLATION_BACKUP_FILE_NAME), 'utf8')).stores, onDisk.stores)
  assert.equal(first.installId, second.installId)
})

test('an incomplete Key ledger is not accepted as legacy recovery evidence', t => {
  const home = homeFor(t, 'incomplete-ledger')
  mkdirSync(join(home, '.dsh-fft-settings'), { recursive: true })
  writeFileSync(join(home, '.dsh-fft-settings', 'key-access.json'), JSON.stringify({ schema: 1, installId: 'broken', cohort: 'legacy' }))
  const registry = ensureInstallation(home)
  assert.equal(registry.origin, 'created')
  assert.deepEqual(registry.snapshot().evidence, [])
})

test('manifest version higher than the running program is refused before creating or rewriting the store file', async t => {
  const home = homeFor(t, 'manifest-ahead')
  const installation = ensureInstallation(home)
  installation.recordStore('feature', 3)
  const { file, store } = versioned(t, home)
  const old = JSON.stringify({ version: 0, items: [] })
  writeFileSync(file, old)
  await assert.rejects(store.open(), error => error instanceof InstallationError && error.code === 'store_newer')
  assert.equal(readFileSync(file, 'utf8'), old)
  assert.equal(existsSync(`${file}.pre-v2.bak`), false)

  rmSync(file)
  await assert.rejects(store.open(), error => error instanceof InstallationError && error.code === 'store_newer')
  assert.equal(existsSync(file), false)
  assert.equal(installation.snapshot().stores.feature, 3)
})

test('a dead owner lock is reclaimed immediately instead of failing every restart', t => {
  const home = homeFor(t, 'stale-lock')
  const dir = join(home, INSTALLATION_DIR_NAME)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'installation.lock'), '99999999:dead-owner')
  const registry = ensureInstallation(home)
  assert.equal(registry.origin, 'created')
  assert.equal(existsSync(join(dir, 'installation.lock')), false, 'owner token lock is released after use')
})

test('a truncated migration backup is replaced atomically before the original is migrated', async t => {
  const home = homeFor(t, 'backup-repair')
  const old = JSON.stringify({ version: 0, label: 'original' })
  const { file, store } = versioned(t, home)
  writeFileSync(file, old)
  writeFileSync(`${file}.pre-v2.bak`, '{"version":0,"trunc')
  assert.deepEqual(await store.open(), { version: 2, items: ['local'] })
  assert.deepEqual(JSON.parse(readFileSync(`${file}.pre-v2.bak`, 'utf8')), { version: 0, label: 'original' })
})

test('a stale older store instance cannot overwrite data after a newer program migrated it', async t => {
  const home = homeFor(t, 'stale-store')
  const file = join(home, 'feature.json')
  writeFileSync(file, JSON.stringify({ version: 0, label: 'original' }))
  const installation = ensureInstallation(home)
  const oldProgram = new VersionedJsonStore({
    installation, storeId: 'feature', file, currentVersion: 2,
    versionOf: raw => raw?.version,
    create: () => ({ version: 2, items: [] }),
    migrations: [
      { id: 'v0-v1', from: 0, to: 1, migrate: raw => ({ ...raw, version: 1, owner: 'old' }) },
      { id: 'v1-v2', from: 1, to: 2, migrate: raw => ({ version: 2, items: ['old-program-only'], owner: raw.owner }) },
    ],
  })
  const newProgram = new VersionedJsonStore({
    installation, storeId: 'feature', file, currentVersion: 3,
    versionOf: raw => raw?.version,
    create: () => ({ version: 3, items: [] }),
    migrations: [
      { id: 'v0-v1', from: 0, to: 1, migrate: raw => ({ ...raw, version: 1, owner: 'old' }) },
      { id: 'v1-v2', from: 1, to: 2, migrate: raw => ({ version: 2, items: ['old'], owner: raw.owner }) },
      { id: 'v2-v3', from: 2, to: 3, migrate: raw => ({ version: 3, items: ['new-program'], owner: raw.owner }) },
    ],
  })
  assert.equal((await newProgram.open()).version, 3)
  await assert.rejects(oldProgram.open(), error => error instanceof InstallationError && error.code === 'store_newer')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 3, 'newer file is not downgraded')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).items[0], 'new-program')
})


test('unreadable lock paths time out instead of spinning forever', async t => {
  const { withSyncFileLock } = await import('../lib/features/installation/sync-lock.js')
  const { withAsyncFileLock } = await import('../lib/features/installation/lock-async.js')
  const home = homeFor(t, 'lock-timeout')
  const blocked = join(home, 'blocked.lock')
  mkdirSync(blocked, { recursive: true })
  assert.throws(() => withSyncFileLock(blocked, () => 'never', 35), error => error instanceof InstallationError && error.code === 'lock_timeout')
  await assert.rejects(withAsyncFileLock(join(home, 'blocked'), async () => 'never', 35), error => error instanceof InstallationError && error.code === 'lock_timeout')
})
