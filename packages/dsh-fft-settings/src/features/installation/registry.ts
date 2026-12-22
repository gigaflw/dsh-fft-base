/**
 * Installation identity and the per-store schema registry.
 *
 * Pre-history probing happens exactly once, before this release creates any
 * business data: files already present came from an older installation, while
 * an empty home is a new installation. Repository age, file timestamps and
 * wall-clock comparisons are deliberately not evidence.
 */
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDshHome } from '../logs/home.js'
import { InstallationError, type InstallationManifest, type InstallationOrigin } from './contract.js'
import { withSyncFileLock } from './sync-lock.js'

export const INSTALLATION_DIR_NAME = '.dsh-fft'
export const INSTALLATION_FILE_NAME = 'installation.json'
export const INSTALLATION_BACKUP_FILE_NAME = 'installation.backup.json'
export const KEY_ACCESS_STORE_ID = 'keyAccess'
export const PAPER_ACCOUNTS_STORE_ID = 'paper.accounts'
export const SETTINGS_PRESET_STORE_ID = 'settings.preset'

/** Schema versions already in the field when the registry is introduced. */
export const BASELINE_STORE_VERSIONS = Object.freeze({
  [SETTINGS_PRESET_STORE_ID]: 0,
  [PAPER_ACCOUNTS_STORE_ID]: 4,
})

const validVersion = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

export function isInstallationManifest(value: unknown): value is InstallationManifest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const raw = value as Record<string, unknown>
  if (raw.manifestVersion !== 1) return false
  if (typeof raw.installId !== 'string' || raw.installId.length === 0) return false
  if (raw.origin !== 'existing' && raw.origin !== 'created') return false
  if (typeof raw.adoptedAt !== 'string') return false
  if (!Array.isArray(raw.evidence) || !raw.evidence.every(item => typeof item === 'string')) return false
  if (typeof raw.stores !== 'object' || raw.stores === null || Array.isArray(raw.stores)) return false
  return Object.values(raw.stores as Record<string, unknown>).every(validVersion)
}

/** Known stores from releases before this registry existed. */
function probeLegacyStores(home: string): { versions: Record<string, number>; evidence: string[] } {
  const versions: Record<string, number> = {}
  const evidence: string[] = []
  const settingsDir = join(home, '.dsh-fft-settings')
  const preset = join(settingsDir, 'default-preset.json')
  const presetBackup = join(settingsDir, 'cordis.patch.yml.bak')
  if (existsSync(preset) || existsSync(presetBackup)) {
    versions[SETTINGS_PRESET_STORE_ID] = BASELINE_STORE_VERSIONS[SETTINGS_PRESET_STORE_ID]
    evidence.push(existsSync(preset) ? 'settings.default-preset' : 'settings.preset-backup')
  }
  const paperDir = join(home, 'paper-trading')
  let paper = false
  if (existsSync(join(paperDir, 'accounts.json'))) paper = true
  else {
    try {
      // The oldest paper-trading layout had ledgers but no accounts registry.
      // A ledger directory is a directory containing events.jsonl.
      for (const entry of readdirSync(paperDir)) {
        try { if (statSync(join(paperDir, entry)).isDirectory() && existsSync(join(paperDir, entry, 'events.jsonl'))) { paper = true; break } } catch { /* racing entry */ }
      }
    } catch { /* directory absent */ }
  }
  if (paper) {
    versions[PAPER_ACCOUNTS_STORE_ID] = BASELINE_STORE_VERSIONS[PAPER_ACCOUNTS_STORE_ID]
    evidence.push('paper.accounts')
  }
  return { versions, evidence }
}

export interface InstallationOptions {
  readonly home?: string
  readonly now?: () => number
  readonly uuid?: () => string
}

interface RecoveryPoint { installId: string; origin: InstallationOrigin }

/** A valid gate-aware ledger is a second copy of identity when the manifest is lost. */
function recoverFromKeyLedger(home: string): RecoveryPoint | undefined {
  try {
    const path = join(home, '.dsh-fft-settings', 'key-access.json')
    if (!existsSync(path)) return undefined
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    if (typeof raw !== 'object' || raw === null || raw.schema !== 1) return undefined
    if (typeof raw.installId !== 'string' || raw.installId.length === 0) return undefined
    if (raw.cohort !== 'new' && raw.cohort !== 'legacy') return undefined
    // Same structural validation as the controller's ledger reader: a truncated
    // or hand-edited fragment must not skip the old-business-data probe.
    if (typeof raw.firstSeenAt !== 'string' || typeof raw.lastObservedAt !== 'string' || typeof raw.keyEverSaved !== 'boolean') return undefined
    if (raw.firstSuccessAt !== undefined && typeof raw.firstSuccessAt !== 'string') return undefined
    if (raw.expiresAt !== undefined && typeof raw.expiresAt !== 'string') return undefined
    if (raw.paidConfirmation !== undefined) {
      const paid = raw.paidConfirmation as Record<string, unknown>
      if (typeof paid !== 'object' || paid === null || typeof paid.keyFingerprint !== 'string' || typeof paid.confirmedAt !== 'string') return undefined
    }
    return { installId: raw.installId, origin: raw.cohort === 'legacy' ? 'existing' : 'created' }
  } catch { return undefined }
}


export class InstallationRegistry {
  readonly home: string
  readonly directory: string
  readonly manifestPath: string
  readonly backupPath: string
  private manifest: InstallationManifest
  private readonly now: () => number
  private readonly uuid: () => string

  constructor(options: InstallationOptions = {}) {
    this.home = options.home ?? resolveDshHome()
    this.now = options.now ?? (() => Date.now())
    this.uuid = options.uuid ?? randomUUID
    this.directory = join(this.home, INSTALLATION_DIR_NAME)
    this.manifestPath = join(this.directory, INSTALLATION_FILE_NAME)
    this.backupPath = join(this.directory, INSTALLATION_BACKUP_FILE_NAME)
    this.manifest = this.withLock(() => this.resolveSync())
  }

  /**
   * Short exclusive section for manifest read-modify-write across processes
   * sharing one DSH_HOME. The lock is advisory and only covers manifest work;
   * stale locks from a killed process are reclaimed after ten seconds.
   */
  private withLock<T>(operation: () => T): T {
    return withSyncFileLock(join(this.directory, 'installation.lock'), operation)
  }

  private read(path: string): { manifest?: InstallationManifest; newer?: boolean } {
    try {
      if (!existsSync(path)) return {}
      const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        const version = (raw as Record<string, unknown>).manifestVersion
        if (typeof version === 'number' && version > 1) return { newer: true }
      }
      return isInstallationManifest(raw) ? { manifest: raw } : {}
    } catch { return {} }
  }

  private resolveSync(): InstallationManifest {
    const primary = this.read(this.manifestPath)
    const backup = this.read(this.backupPath)
    if (primary.newer === true || backup.newer === true) {
      throw new InstallationError('manifest_newer', `installation manifest is newer than this program (${this.directory})`)
    }
    if (this.same(primary.manifest, backup.manifest) && primary.manifest !== undefined) return this.clone(primary.manifest)
    if (primary.manifest !== undefined && backup.manifest !== undefined) {
      const a = primary.manifest; const b = backup.manifest
      if (a.installId !== b.installId || a.origin !== b.origin || a.adoptedAt !== b.adoptedAt) {
        throw new InstallationError('migration_failed', `installation manifest copies disagree on identity (${this.directory})`)
      }
      const stores: Record<string, number> = { ...a.stores }
      for (const [id, version] of Object.entries(b.stores)) stores[id] = Math.max(version, stores[id] ?? 0)
      const merged: InstallationManifest = { ...a, stores, evidence: [...new Set([...a.evidence, ...b.evidence])] }
      this.writeCopies(merged)
      return this.clone(merged)
    }
    if (primary.manifest !== undefined) { this.writeCopies(primary.manifest); return this.clone(primary.manifest) }
    if (backup.manifest !== undefined) { this.writeCopies(backup.manifest); return this.clone(backup.manifest) }
    return this.adopt()
  }

  private same(a: InstallationManifest | undefined, b: InstallationManifest | undefined): boolean {
    return a !== undefined && b !== undefined && a.installId === b.installId && a.origin === b.origin
      && a.adoptedAt === b.adoptedAt && JSON.stringify(a.stores) === JSON.stringify(b.stores)
      && JSON.stringify(a.evidence) === JSON.stringify(b.evidence)
  }

  private clone(value: InstallationManifest): InstallationManifest {
    return { ...value, evidence: [...value.evidence], stores: { ...value.stores } }
  }

  /** First boot of this release. Nothing here is allowed to run after another store writes. */
  private adopt(): InstallationManifest {
    const recovered = recoverFromKeyLedger(this.home)
    let manifest: InstallationManifest
    if (recovered !== undefined) {
      manifest = {
        manifestVersion: 1, installId: recovered.installId, origin: recovered.origin,
        adoptedAt: new Date(this.now()).toISOString(), evidence: ['keyAccess.ledger'], stores: { [KEY_ACCESS_STORE_ID]: 1 },
      }
    } else {
      const legacy = probeLegacyStores(this.home)
      manifest = {
        manifestVersion: 1, installId: this.uuid(),
        origin: legacy.evidence.length > 0 ? 'existing' : 'created',
        adoptedAt: new Date(this.now()).toISOString(), evidence: legacy.evidence, stores: legacy.versions,
      }
    }
    this.writeCopies(manifest)
    return this.clone(manifest)
  }

  private writeCopies(manifest: InstallationManifest): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    const body = `${JSON.stringify(manifest, null, 2)}\n`
    for (const path of [this.manifestPath, this.backupPath]) {
      const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`
      writeFileSync(tmp, body, { mode: 0o600 })
      renameSync(tmp, path)
      try { chmodSync(path, 0o600) } catch { /* best effort on filesystems without POSIX modes */ }
    }
  }

  /** Immutable identity and current version map; callers cannot mutate the registry through it. */
  snapshot(): InstallationManifest { return this.clone(this.manifest) }
  get installId(): string { return this.manifest.installId }
  get origin(): InstallationOrigin { return this.manifest.origin }

  /**
   * Record that a store was persisted at this schema version. Versions only
   * move forward; downgrading or forgetting an origin is never allowed.
   */
  recordStore(id: string, version: number): void {
    if (typeof id !== 'string' || id.length === 0 || !validVersion(version)) throw new TypeError('invalid local store registration')
    this.withLock(() => {
      // Another process may have registered stores or repaired a copy since our
      // constructor ran. Merge over the freshest durable manifest, never over
      // this instance's stale in-memory map.
      const primary = this.read(this.manifestPath)
      const backup = this.read(this.backupPath)
      if (primary.newer === true || backup.newer === true) throw new InstallationError('manifest_newer', `installation manifest is newer than this program (${this.directory})`)
      const latestBase = primary.manifest ?? backup.manifest ?? this.manifest
      const stores: Record<string, number> = { ...latestBase.stores }
      for (const candidate of [primary.manifest, backup.manifest]) {
        if (candidate === undefined) continue
        if (candidate.installId !== latestBase.installId || candidate.origin !== latestBase.origin) throw new InstallationError('migration_failed', 'installation manifest copies disagree on identity')
        for (const [id, version] of Object.entries(candidate.stores)) stores[id] = Math.max(version, stores[id] ?? 0)
      }
      const latest = { ...latestBase, stores }
      if (latest.installId !== this.manifest.installId) throw new InstallationError('migration_failed', 'installation identity changed while this process was running')
      const previous = latest.stores[id] ?? this.manifest.stores[id]
      if (previous === version) {
        if (!this.same(latest, this.manifest)) { this.writeCopies(latest); this.manifest = this.clone(latest) }
        else this.manifest = this.clone(latest)
        return
      }
      if (previous !== undefined && version < previous) {
        throw new InstallationError('store_newer', `${id} is already recorded at schema ${previous}; refusing to write schema ${version}`)
      }
      const next: InstallationManifest = { ...latest, stores: { ...latest.stores, [id]: version } }
      this.writeCopies(next)
      this.manifest = this.clone(next)
    })
  }

  /** Freshest durable schema for a store, read under the registry lock. */
  readStoreVersion(id: string): number | undefined {
    return this.withLock(() => {
      const primary = this.read(this.manifestPath)
      const backup = this.read(this.backupPath)
      if (primary.newer === true || backup.newer === true) throw new InstallationError('manifest_newer', `installation manifest is newer than this program (${this.directory})`)
      let version = this.manifest.stores[id]
      for (const candidate of [primary.manifest, backup.manifest]) {
        if (candidate === undefined) continue
        if (candidate.installId !== this.manifest.installId || candidate.origin !== this.manifest.origin) throw new InstallationError('migration_failed', 'installation manifest copies disagree on identity')
        const found = candidate.stores[id]
        if (found !== undefined) version = Math.max(found, version ?? 0)
      }
      return version
    })
  }

  /** Last-resort repair if another process removed files after this instance resolved them. */
  ensurePersisted(): void {
    if (existsSync(this.manifestPath) && existsSync(this.backupPath)) return
    this.withLock(() => {
      const primary = this.read(this.manifestPath)
      const backup = this.read(this.backupPath)
      if (primary.newer === true || backup.newer === true) throw new InstallationError('manifest_newer', `installation manifest is newer than this program (${this.directory})`)
      this.writeCopies(primary.manifest ?? backup.manifest ?? this.manifest)
    })
  }
}
