/**
 * Local FtShare Key access policy and durable paid-entitlement confirmation.
 *
 * Every installation — fresh or existing — must have a saved Key before any
 * anonymous shared data request is allowed. There is no temporary window and
 * no legacy exemption. This is a local product rule, not a security boundary:
 * the gateway still decides whether a Key is valid and what it may access.
 * Installation origin is consumed only to keep the schema-1 ledger's legacy
 * metadata coherent; it never grants access.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '../logs/home.js'
import { ensureInstallation, InstallationError, KEY_ACCESS_STORE_ID, type InstallationRegistry } from '../installation/index.js'
import { withSyncFileLock } from '../installation/sync-lock.js'
import {
  type KeyAccessAuthorization,
  type KeyAccessHost,
  type KeyAccessLedger,
  type KeyAccessOutcome,
  type KeyAccessView,
} from './contract.js'

export const KEY_ACCESS_DIR_NAME = '.dsh-fft-settings'
export const KEY_ACCESS_FILE_NAME = 'key-access.json'

export interface KeyAccessControllerOptions {
  readonly home?: string
  readonly now?: () => number
  readonly uuid?: () => string
  /** Host wiring may pass the already-adopted registry; tests may too. */
  readonly installation?: InstallationRegistry
}

const iso = (ms: number): string => new Date(ms).toISOString()
const validRecord = (value: unknown): value is KeyAccessLedger => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return record.schema === 1
    && typeof record.installId === 'string'
    && (record.cohort === 'new' || record.cohort === 'legacy')
    && typeof record.firstSeenAt === 'string'
    && typeof record.keyEverSaved === 'boolean'
    && typeof record.lastObservedAt === 'string'
}
const hashKey = (key: string): string => createHash('sha256').update(key).digest('hex')

/** A denied HTTP outcome only revokes paid access when it is not a transient throttle. */
const revokesPaid = (outcome: KeyAccessOutcome): boolean => {
  if (outcome.state !== 'denied') return false
  if (outcome.transient === true) return false
  const code = outcome.code?.toLowerCase() ?? ''
  return !/temporarily_banned|rate.?limit|quota|too.?many|^429$|临时限制|限流|配额/.test(code)
}

export class KeyAccessController implements KeyAccessHost {
  readonly home: string
  readonly ledgerPath: string
  private readonly now: () => number
  private readonly installation: InstallationRegistry
  private record: KeyAccessLedger
  private queue: Promise<void> = Promise.resolve()
  private observedFingerprint: string | undefined

  constructor(options: KeyAccessControllerOptions = {}) {
    this.home = options.home ?? resolveDshHome()
    this.now = options.now ?? (() => Date.now())
    this.ledgerPath = join(this.home, KEY_ACCESS_DIR_NAME, KEY_ACCESS_FILE_NAME)
    this.installation = options.installation ?? ensureInstallation(this.home, {
      now: () => this.now(),
      ...(options.uuid === undefined ? {} : { uuid: options.uuid }),
    })
    this.record = this.withLedgerLock(() => this.initializeSync())
  }

  /** Refuse a downgrade before touching a ledger written by a newer schema. */
  private assertSupportedSchema(): void {
    if ((this.installation.readStoreVersion(KEY_ACCESS_STORE_ID) ?? 1) > 1) {
      throw new InstallationError('store_newer', 'FtShare Key access ledger was written by a newer version')
    }
  }

  private assertNotFutureParsed(parsed: unknown): void {
    if (typeof parsed === 'object' && parsed !== null && typeof (parsed as { schema?: unknown }).schema === 'number' && (parsed as { schema: number }).schema > 1) {
      throw new InstallationError('store_newer', 'FtShare Key access ledger was written by a newer version')
    }
  }

  /** Short token-owned file lock shared by every controller on this home. */
  private withLedgerLock<T>(operation: () => T): T {
    return withSyncFileLock(`${this.ledgerPath}.lock`, operation)
  }

  private cohortOf(): KeyAccessLedger['cohort'] {
    return this.installation.origin === 'existing' ? 'legacy' : 'new'
  }

  /** Adopt the latest durable policy before every read-modify-write. */
  private reloadFromDisk(): void {
    this.assertSupportedSchema()
    const cohort = this.cohortOf()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.ledgerPath, 'utf8'))
      this.assertNotFutureParsed(parsed)
      if (validRecord(parsed) && parsed.installId === this.installation.installId) {
        this.record = { ...parsed, cohort }
        return
      }
    } catch (error) { if (error instanceof InstallationError) throw error /* missing/corrupt: never reuse stale policy below */ }
    // A previously loaded process must not write back an old paid confirmation
    // after the durable ledger becomes missing/corrupt.
    const safe: KeyAccessLedger = { ...this.record, cohort }
    delete safe.paidConfirmation
    this.record = safe
  }

  /**
   * Reads or creates the mutable policy ledger synchronously. Origin is never
   * inferred here: only the installation registry can say whether this home
   * predates versioned data. Both origins follow the same Key-required rule.
   */
  private initializeSync(): KeyAccessLedger {
    this.assertSupportedSchema()
    const cohort = this.cohortOf()
    if (existsSync(this.ledgerPath)) {
      let parsed: unknown
      try { parsed = JSON.parse(readFileSync(this.ledgerPath, 'utf8')) } catch { /* recovered below */ }
      this.assertNotFutureParsed(parsed)
      try {
        if (validRecord(parsed) && parsed.installId === this.installation.installId) {
          if (parsed.cohort !== cohort) {
            const corrected = { ...parsed, cohort }
            this.record = corrected
            this.writeSync(corrected)
            return corrected
          }
          this.record = parsed
          this.installation.recordStore(KEY_ACCESS_STORE_ID, 1)
          return parsed
        }
      } catch (error) { if (error instanceof InstallationError) throw error /* recover below without changing origin */ }
    }
    const now = this.now()
    const recovered: KeyAccessLedger = {
      schema: 1,
      installId: this.installation.installId,
      cohort,
      firstSeenAt: iso(now),
      keyEverSaved: false,
      lastObservedAt: iso(now),
    }
    this.record = recovered
    this.writeSync(recovered)
    return recovered
  }

  private writeSync(record: KeyAccessLedger): void {
    this.assertSupportedSchema()
    mkdirSync(dirname(this.ledgerPath), { recursive: true })
    const tmp = `${this.ledgerPath}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, this.ledgerPath)
    // Record existence/version only after the data is durable. The manifest is
    // a recovery aid; origin itself was fixed before any business write.
    this.installation.recordStore(KEY_ACCESS_STORE_ID, 1)
  }

  /**
   * The ledger is tiny and every write is synchronous. Keeping serialization
   * and rename in one JS turn prevents the synchronous observeKey() path from
   * racing an older in-flight async snapshot and being overwritten on disk.
   */
  private persistNoLock(): void {
    this.writeSync(this.record)
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private view(hasKey: boolean, fingerprint?: string): KeyAccessView {
    const paidConfirmed = hasKey && fingerprint !== undefined
      && this.record.paidConfirmation?.keyFingerprint === fingerprint
    // A saved Key is the only way to attempt a shared FtShare call, for every
    // installation. Whether that Key is valid is decided by the real request.
    return { freeRunAvailable: hasKey, paidConfirmed }
  }

  /**
   * Read-only view for passive observers such as prompt guidance. It never
   * writes the ledger, takes the blocking lock or mutates process state;
   * atomic rename gives it a consistent disk snapshot.
   */
  snapshotReadOnly(hasKey: boolean, keyFingerprint?: string): KeyAccessView {
    this.assertSupportedSchema()
    let record = this.record
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.ledgerPath, 'utf8'))
      this.assertNotFutureParsed(parsed)
      if (validRecord(parsed) && parsed.installId === this.installation.installId) record = { ...parsed, cohort: this.cohortOf() }
    } catch (error) { if (error instanceof InstallationError) throw error /* fall through to the last known policy */ }
    const paidConfirmed = hasKey && keyFingerprint !== undefined && record.paidConfirmation?.keyFingerprint === keyFingerprint
    return { freeRunAvailable: hasKey, paidConfirmed }
  }

  async snapshot(hasKey: boolean, keyFingerprint?: string): Promise<KeyAccessView> {
    return this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      if (keyFingerprint !== undefined) this.observedFingerprint = keyFingerprint
      return this.view(hasKey, keyFingerprint)
    }))
  }

  /**
   * Called by the Key service whenever it resolves a stored credential.
   * A generic read is not authoritative about a concurrent replacement: only an
   * explicit write, or a read that observes this process changing its own Key,
   * may revoke another fingerprint's confirmation. The snapshot still reports a
   * confirmation only when it matches the current Key.
   */
  observeKey(key: string | undefined, options: { readonly replaced?: boolean } = {}): void {
    const replaced = options.replaced !== false
    this.withLedgerLock(() => {
      this.reloadFromDisk()
      if (key === undefined) {
        this.observedFingerprint = undefined
        if (replaced && this.record.paidConfirmation !== undefined) {
          delete this.record.paidConfirmation
          this.record.lastObservedAt = iso(this.now())
          this.writeSync(this.record)
        }
        return
      }
      this.observedFingerprint = hashKey(key)
      let changed = false
      // Retained as historical schema-1 metadata only; it grants nothing.
      if (!this.record.keyEverSaved) {
        this.record.keyEverSaved = true
        changed = true
      }
      if (replaced && this.record.paidConfirmation !== undefined && this.record.paidConfirmation.keyFingerprint !== this.observedFingerprint) {
        delete this.record.paidConfirmation
        changed = true
      }
      if (changed) {
        this.record.lastObservedAt = iso(this.now())
        this.writeSync(this.record)
      }
    })
  }

  async noteValidation(key: string | undefined, paid: boolean): Promise<void> {
    await this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      const fingerprint = key === undefined ? undefined : hashKey(key)
      if (fingerprint === undefined) {
        if (this.record.paidConfirmation !== undefined) {
          delete this.record.paidConfirmation
          this.record.lastObservedAt = iso(this.now())
          this.persistNoLock()
        }
        return
      }
      if (paid) {
        this.record.paidConfirmation = { keyFingerprint: fingerprint, confirmedAt: iso(this.now()) }
      } else if (this.record.paidConfirmation?.keyFingerprint === fingerprint) {
        delete this.record.paidConfirmation
      } else {
        return
      }
      this.record.lastObservedAt = iso(this.now())
      this.persistNoLock()
    }))
  }

  async authorize(input?: { readonly resolvedKey?: string | null }): Promise<KeyAccessAuthorization> {
    return this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      // When the gate supplies the credential it resolved for THIS call, bind
      // policy and outcome attribution to that value, never to an older read.
      if (input !== undefined && 'resolvedKey' in input) {
        const resolved = input.resolvedKey
        this.observedFingerprint = resolved === null || resolved === undefined ? undefined : hashKey(resolved)
        if (this.observedFingerprint !== undefined && !this.record.keyEverSaved) {
          this.record.keyEverSaved = true
          this.record.lastObservedAt = iso(this.now())
          this.persistNoLock()
        }
      }
      if (this.observedFingerprint !== undefined) return { allowed: true, keyed: true, keyFingerprint: this.observedFingerprint }
      // No saved Key: no install generation, timing window or turn lease may
      // grant an anonymous request. Fail closed.
      return { allowed: false, keyed: false }
    }))
  }

  async recordOutcome(outcome: KeyAccessOutcome): Promise<void> {
    await this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      if (!outcome.keyed) return
      // A permission denial (including a revoked/downgraded plan) or an auth
      // rejection invalidates the persisted paid entitlement proof.
      const sameKey = outcome.keyFingerprint === undefined || outcome.keyFingerprint === this.observedFingerprint
      if (revokesPaid(outcome) && sameKey && this.record.paidConfirmation !== undefined) {
        delete this.record.paidConfirmation
        this.record.lastObservedAt = iso(this.now())
        this.persistNoLock()
      }
    }))
  }

  /** Test/diagnostic view; never exposed to the browser. */
  peek(): KeyAccessLedger {
    return structuredClone(this.record)
  }
}
