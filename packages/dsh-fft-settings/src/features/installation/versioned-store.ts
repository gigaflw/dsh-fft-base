/**
 * Small reusable migrator for local JSON data owned by a feature.
 *
 * The installation registry records identity and the versions already written;
 * this class performs an in-memory migration chain and replaces the business
 * file only after every step succeeds. A crash therefore leaves either the old
 * file intact (retry next start) or the fully migrated file, never a half step.
 */
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { InstallationError } from './contract.js'
import type { InstallationRegistry } from './registry.js'
import { withAsyncFileLock } from './lock-async.js'

export interface JsonStoreMigration {
  /** Stable migration name, for diagnostics. */
  readonly id: string
  readonly from: number
  readonly to: number
  /** Pure transformation of the decoded old value into the next schema. */
  migrate(raw: unknown): unknown | Promise<unknown>
}

export interface VersionedJsonStoreOptions<T> {
  readonly installation: InstallationRegistry
  /** Stable store id in the installation manifest. */
  readonly storeId: string
  /** Absolute path of the business JSON file. */
  readonly file: string
  readonly currentVersion: number
  /** Reads the schema number embedded in the decoded value. */
  readonly versionOf: (raw: unknown) => number
  /** Builds the current-format value for a store that has never been written. */
  readonly create: () => T | Promise<T>
  /** At most one step for each version pair; every gap must be covered. */
  readonly migrations?: readonly JsonStoreMigration[]
  readonly validate?: (raw: unknown) => boolean
}

const isVersion = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

export class VersionedJsonStore<T> {
  private queue: Promise<void> = Promise.resolve()
  constructor(private readonly options: VersionedJsonStoreOptions<T>) {
    if (!isVersion(options.currentVersion)) throw new TypeError('currentVersion must be a non-negative integer')
  }

  /** Open, creating or migrating as needed, then return the current value. */
  open(): Promise<T> {
    const run = this.queue.then(() => withAsyncFileLock(this.options.file, () => this.openOnce()))
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private async openOnce(): Promise<T> {
    const { installation, storeId, file, currentVersion, versionOf, validate, migrations = [] } = this.options
    // Refuse before creating or migrating anything: a manifest written by a
    // newer program is authoritative even if the business file looks old.
    const recorded = installation.readStoreVersion(storeId)
    if (recorded !== undefined && recorded > currentVersion) {
      throw new InstallationError('store_newer', `${storeId}: manifest already records schema ${recorded}; this program supports ${currentVersion}`)
    }
    let raw: unknown
    if (!existsSync(file)) {
      const fresh = await this.options.create()
      if (validate !== undefined && !validate(fresh)) throw new InstallationError('migration_failed', `${storeId}: fresh value failed validation`)
      if (versionOf(fresh) !== currentVersion) throw new InstallationError('invalid_migration', `${storeId}: fresh value is not schema ${currentVersion}`)
      await mkdir(dirname(file), { recursive: true })
      await this.writeAtomic(file, fresh)
      installation.recordStore(storeId, currentVersion)
      return fresh as T
    }
    let version: number
    try {
      raw = JSON.parse(await readFile(file, 'utf8')) as unknown
      version = versionOf(raw)
    } catch {
      throw new InstallationError('migration_failed', `${storeId}: unreadable data was left untouched`)
    }
    if (!isVersion(version)) throw new InstallationError('migration_failed', `${storeId}: missing data schema version`)
    if (version > currentVersion) throw new InstallationError('store_newer', `${storeId}: data schema ${version} is newer than supported ${currentVersion}`)
    if (version === currentVersion) {
      if (validate !== undefined && !validate(raw)) throw new InstallationError('migration_failed', `${storeId}: data failed validation`)
      installation.recordStore(storeId, currentVersion)
      return raw as T
    }

    // Keep the original once; a retry after a later failure uses the same copy.
    // A backup becomes visible under its final name only after a complete copy;
    // a truncated or otherwise invalid leftover is replaced before migration.
    const backup = `${file}.pre-v${currentVersion}.bak`
    let backupValid = false
    if (existsSync(backup)) {
      try { backupValid = JSON.stringify(JSON.parse(await readFile(backup, 'utf8'))) === JSON.stringify(raw) } catch { backupValid = false }
    }
    if (!backupValid) {
      const tmp = `${backup}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`
      try {
        await copyFile(file, tmp)
        await rename(tmp, backup)
      } catch (error) {
        await unlink(tmp).catch(() => undefined)
        throw new InstallationError('migration_failed', `${storeId}: could not preserve the original before migration`)
      }
    }
    let cursor = version
    let migrated: unknown = raw
    while (cursor < currentVersion) {
      const next = cursor + 1
      const steps = migrations.filter(step => step.from === cursor && step.to === next)
      if (steps.length !== 1) throw new InstallationError('invalid_migration', `${storeId}: no unique migration from schema ${cursor} to ${next}`)
      try {
        migrated = await steps[0].migrate(migrated)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new InstallationError('migration_failed', `${storeId}: migration ${steps[0].id} failed: ${message}`)
      }
      if (versionOf(migrated) !== next) throw new InstallationError('invalid_migration', `${storeId}: migration ${steps[0].id} did not produce schema ${next}`)
      cursor = next
    }
    if (validate !== undefined && !validate(migrated)) throw new InstallationError('invalid_migration', `${storeId}: migrated data failed validation`)
    await this.writeAtomic(file, migrated)
    installation.recordStore(storeId, currentVersion)
    return migrated as T
  }

  private async writeAtomic(file: string, raw: unknown): Promise<void> {
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`
    await writeFile(tmp, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 })
    await rename(tmp, file)
    try { await chmod(file, 0o600) } catch { /* best effort */ }
  }
}
