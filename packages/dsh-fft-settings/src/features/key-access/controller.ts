/**
 * Local Key-access ledger and hidden temporary window.
 *
 * Installation origin comes from the shared installation registry; this
 * controller owns only mutable Key policy state under
 * `$DSH_HOME/.dsh-fft-settings/`. It never talks to the gateway and is a
 * product rule rather than a security boundary.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '../logs/home.js'
import { ensureInstallation, InstallationError, KEY_ACCESS_STORE_ID, type InstallationRegistry } from '../installation/index.js'
import { withSyncFileLock } from '../installation/sync-lock.js'
import {
  KEY_ACCESS_WINDOW_MS,
  type KeyAccessAuthorization,
  type KeyAccessHost,
  type KeyAccessLedger,
  type KeyAccessOutcome,
  type KeyAccessTurnRef,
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

const turnKey = (turn: KeyAccessTurnRef): string => `${turn.sessionId}\u0000${turn.turn}`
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
  private readonly leases = new Set<string>()
  private readonly activeTurns = new Map<string, KeyAccessTurnRef>()
  private observedFingerprint: string | undefined
  private lastPersistedObservedMs = 0

  constructor(options: KeyAccessControllerOptions = {}) {
    this.home = options.home ?? resolveDshHome()
    this.now = options.now ?? (() => Date.now())
    this.ledgerPath = join(this.home, KEY_ACCESS_DIR_NAME, KEY_ACCESS_FILE_NAME)
    this.installation = options.installation ?? ensureInstallation(this.home, {
      now: () => this.now(),
      ...(options.uuid === undefined ? {} : { uuid: options.uuid }),
    })
    this.record = this.withLedgerLock(() => this.initializeSync())
    this.lastPersistedObservedMs = Date.parse(this.record.lastObservedAt) || this.now()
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

  /** Adopt the latest durable policy before every read-modify-write. */
  private reloadFromDisk(): void {
    this.assertSupportedSchema()
    const cohort = this.installation.origin === 'existing' ? 'legacy' as const : 'new' as const
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.ledgerPath, 'utf8'))
      this.assertNotFutureParsed(parsed)
      if (validRecord(parsed) && parsed.installId === this.installation.installId) {
        this.record = { ...parsed, cohort }
        this.lastPersistedObservedMs = Date.parse(this.record.lastObservedAt) || this.lastPersistedObservedMs
        return
      }
    } catch (error) { if (error instanceof InstallationError) throw error /* missing/corrupt: never reuse stale policy below */ }
    // A previously loaded process must not write back old confirmation or an
    // unstarted window after the durable ledger becomes missing/corrupt.
    const safe: KeyAccessLedger = { ...this.record, cohort }
    delete safe.paidConfirmation
    if (cohort === 'new') safe.keyEverSaved = true
    this.record = safe
  }

  /**
   * Reads or creates the mutable policy ledger synchronously. Origin is never
   * inferred here: only the installation registry can say whether this home
   * predates versioned data. A missing/damaged ledger cannot change origin.
   */
  private initializeSync(): KeyAccessLedger {
    this.assertSupportedSchema()
    const cohort = this.installation.origin === 'existing' ? 'legacy' as const : 'new' as const
    if (existsSync(this.ledgerPath)) {
      let parsed: unknown
      try { parsed = JSON.parse(readFileSync(this.ledgerPath, 'utf8')) } catch { /* recovered below */ }
      this.assertNotFutureParsed(parsed)
      try {
        if (validRecord(parsed) && parsed.installId === this.installation.installId) {
          if (parsed.cohort !== cohort) {
            // The immutable installation decision wins over a stale/edited ledger copy.
            const corrected = { ...parsed, cohort }
            this.record = corrected
            this.writeSync(corrected)
            return corrected
          }
          this.record = parsed
          this.installation.recordStore(KEY_ACCESS_STORE_ID, 1)
          return parsed
        }
      } catch (error) { if (error instanceof InstallationError) throw error /* recover below without upgrading origin */ }
    }
    const now = this.now()
    const recordedBefore = this.installation.snapshot().stores[KEY_ACCESS_STORE_ID] !== undefined
    // New install whose policy ledger disappeared or is unreadable: never grant
    // another hidden window. Consumed windows are represented by a past expiry.
    const consumed = cohort === 'new' && (existsSync(this.ledgerPath) || recordedBefore)
    const recovered: KeyAccessLedger = {
      schema: 1,
      installId: this.installation.installId,
      cohort,
      firstSeenAt: iso(now),
      keyEverSaved: false,
      lastObservedAt: iso(now),
      ...(consumed ? { firstSuccessAt: iso(now - 1), expiresAt: iso(now - 1) } : {}),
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
    this.lastPersistedObservedMs = Date.parse(this.record.lastObservedAt) || this.lastPersistedObservedMs
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  /** Effective wall clock never moves backwards relative to the persisted ledger. */
  private effectiveNow(): { now: number; advanced: boolean } {
    const wall = this.now()
    const seen = Date.parse(this.record.lastObservedAt)
    const now = Number.isFinite(seen) ? Math.max(wall, seen) : wall
    const advanced = !Number.isFinite(seen) || now > seen
    return { now, advanced }
  }

  private touch(): number {
    const { now, advanced } = this.effectiveNow()
    if (advanced) this.record.lastObservedAt = iso(now)
    // Clock-rollback protection needs the monotonic watermark on disk, but
    // writing it on every poll would turn each data call into a file replace.
    if (advanced && now - this.lastPersistedObservedMs >= 1_000) this.persistNoLock()
    return now
  }

  private inTemporaryWindow(now: number): boolean {
    if (this.record.cohort !== 'new' || this.record.keyEverSaved) return false
    if (this.record.expiresAt === undefined) return true
    const expires = Date.parse(this.record.expiresAt)
    return Number.isFinite(expires) && now <= expires
  }

  private view(hasKey: boolean, fingerprint?: string): KeyAccessView {
    const now = this.effectiveNow().now
    // Existing installs keep their original anonymous behaviour; the hidden
    // window rule describes only newly created installs.
    const freeRunAvailable = this.record.cohort === 'legacy' || hasKey || this.inTemporaryWindow(now)
    const paidConfirmed = hasKey && fingerprint !== undefined
      && this.record.paidConfirmation?.keyFingerprint === fingerprint
    return { freeRunAvailable, paidConfirmed }
  }

  /**
   * Read-only view for passive observers such as prompt guidance. It never
   * writes the observed-time watermark, takes the blocking ledger lock or
   * mutates process state; atomic rename gives it a consistent disk snapshot.
   */
  snapshotReadOnly(hasKey: boolean, keyFingerprint?: string): KeyAccessView {
    this.assertSupportedSchema()
    let record = this.record
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.ledgerPath, 'utf8'))
      this.assertNotFutureParsed(parsed)
      if (validRecord(parsed) && parsed.installId === this.installation.installId) record = { ...parsed, cohort: this.installation.origin === 'existing' ? 'legacy' : 'new' }
    } catch (error) { if (error instanceof InstallationError) throw error /* fall through to the last known policy */ }
    const wall = this.now()
    const seen = Date.parse(record.lastObservedAt)
    const now = Number.isFinite(seen) ? Math.max(wall, seen) : wall
    const freeRunAvailable = record.cohort === 'legacy' || hasKey
      || (record.cohort === 'new' && !record.keyEverSaved && (record.expiresAt === undefined || now < Date.parse(record.expiresAt)))
    const paidConfirmed = hasKey && keyFingerprint !== undefined && record.paidConfirmation?.keyFingerprint === keyFingerprint
    return { freeRunAvailable, paidConfirmed }
  }

  async snapshot(hasKey: boolean, keyFingerprint?: string): Promise<KeyAccessView> {
    return this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      const { now, advanced } = this.effectiveNow()
      if (advanced) this.record.lastObservedAt = iso(now)
      if (keyFingerprint !== undefined) this.observedFingerprint = keyFingerprint
      if (advanced) this.persistNoLock()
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
          const now = this.effectiveNow().now
          this.record.lastObservedAt = iso(now)
          this.writeSync(this.record)
          this.lastPersistedObservedMs = now
        }
        return
      }
      this.observedFingerprint = hashKey(key)
      let changed = false
      if (!this.record.keyEverSaved) {
        this.record.keyEverSaved = true
        changed = true
      }
      if (replaced && this.record.paidConfirmation !== undefined && this.record.paidConfirmation.keyFingerprint !== this.observedFingerprint) {
        delete this.record.paidConfirmation
        changed = true
      }
      if (changed) {
        const now = this.effectiveNow().now
        this.record.lastObservedAt = iso(now)
        this.writeSync(this.record)
        this.lastPersistedObservedMs = now
      }
    })
  }

  async noteValidation(key: string | undefined, paid: boolean): Promise<void> {
    await this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      const fingerprint = key === undefined ? undefined : hashKey(key)
      const now = this.touch()
      if (fingerprint === undefined) {
        if (this.record.paidConfirmation !== undefined) {
          delete this.record.paidConfirmation
          this.persistNoLock()
        }
        return
      }
      if (paid) {
        this.record.paidConfirmation = { keyFingerprint: fingerprint, confirmedAt: iso(now) }
      } else if (this.record.paidConfirmation?.keyFingerprint === fingerprint) {
        delete this.record.paidConfirmation
      } else {
        return
      }
      this.persistNoLock()
    }))
  }

  async authorize(input?: { readonly turn?: KeyAccessTurnRef; readonly resolvedKey?: string | null }): Promise<KeyAccessAuthorization> {
    return this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      const now = this.touch()
      // When the gate supplies the credential it resolved for THIS call, bind
      // policy and outcome attribution to that value, never to an older read.
      if (input !== undefined && 'resolvedKey' in input) {
        const resolved = input.resolvedKey
        this.observedFingerprint = resolved === null || resolved === undefined ? undefined : hashKey(resolved)
        if (this.observedFingerprint !== undefined && !this.record.keyEverSaved) {
          this.record.keyEverSaved = true
          this.record.lastObservedAt = iso(now)
          this.persistNoLock()
        }
      }
      if (this.observedFingerprint !== undefined) return { allowed: true, keyed: true, keyFingerprint: this.observedFingerprint }
      if (this.record.cohort === 'legacy') return { allowed: true, keyed: false }
      const turn = input?.turn
      if (turn !== undefined && this.leases.has(turnKey(turn))) return { allowed: true, keyed: false, protectedTurn: true }
      if (!this.inTemporaryWindow(now)) return { allowed: false, keyed: false }
      if (turn !== undefined) this.leases.add(turnKey(turn))
      return { allowed: true, keyed: false, ...(turn === undefined ? {} : { protectedTurn: true }) }
    }))
  }

  async recordOutcome(outcome: KeyAccessOutcome): Promise<void> {
    await this.enqueue(async () => this.withLedgerLock(() => {
      this.reloadFromDisk()
      if (outcome.keyed) {
        // A permission denial (including a revoked/downgraded plan) or an auth
        // rejection invalidates the persisted paid entitlement proof.
        const sameKey = outcome.keyFingerprint === undefined || outcome.keyFingerprint === this.observedFingerprint
        if (revokesPaid(outcome) && sameKey && this.record.paidConfirmation !== undefined) {
          this.touch()
          delete this.record.paidConfirmation
          this.persistNoLock()
        }
        return
      }
      if (outcome.ok && (outcome.state === 'available' || outcome.state === 'empty')) {
        const now = this.touch()
        if (this.record.cohort === 'new' && !this.record.keyEverSaved && this.record.firstSuccessAt === undefined) {
          this.record.firstSuccessAt = iso(now)
          this.record.expiresAt = iso(now + KEY_ACCESS_WINDOW_MS)
          this.persistNoLock()
        }
      }
    }))
  }

  observeSessionEvent(sessionId: string, event: { readonly type: string; readonly data?: unknown }): void {
    if (event.type === 'turn/start') {
      const data = typeof event.data === 'object' && event.data !== null ? event.data as { turn?: unknown } : {}
      if (typeof data.turn === 'number') this.activeTurns.set(sessionId, { sessionId, turn: data.turn })
      return
    }
    if (event.type === 'turn/end') {
      const data = typeof event.data === 'object' && event.data !== null ? event.data as { turn?: unknown } : {}
      if (typeof data.turn === 'number') {
        this.activeTurns.delete(sessionId)
        this.leases.delete(turnKey({ sessionId, turn: data.turn }))
      }
      return
    }
    if (event.type === 'session/disposed') {
      this.activeTurns.delete(sessionId)
      for (const key of [...this.leases]) if (key.startsWith(`${sessionId}\u0000`)) this.leases.delete(key)
    }
  }

  turnForAgent(agentId: string | undefined): KeyAccessTurnRef | undefined {
    if (agentId === undefined) return undefined
    return this.activeTurns.get(agentId)
  }

  /** Test/diagnostic view; never exposed to the browser. */
  peek(): KeyAccessLedger {
    return structuredClone(this.record)
  }
}
