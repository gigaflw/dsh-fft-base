/**
 * Host-only access vocabulary for the FtShare Key gate.
 *
 * The browser receives only the two booleans in {@link KeyAccessView}; the
 * temporary window, ledger fields and turn leases never leave the host.
 */
export interface KeyAccessTurnRef {
  readonly sessionId: string
  readonly turn: number
}

/** What the settings UI needs to know; deliberately carries no timing. */
export interface KeyAccessView {
  /** Free-tier questions may be attempted now. */
  readonly freeRunAvailable: boolean
  /** The currently saved Key has positively confirmed paid access. */
  readonly paidConfirmed: boolean
}

export interface KeyAccessAuthorization {
  readonly allowed: boolean
  readonly keyed: boolean
  readonly protectedTurn?: boolean
  /** Opaque fingerprint of the Key used for this call; lets late outcomes target only that Key. */
  readonly keyFingerprint?: string
}

export interface KeyAccessOutcome {
  readonly keyed: boolean
  readonly ok: boolean
  readonly state: 'available' | 'empty' | 'denied' | 'failed'
  readonly code?: string
  /** Fingerprint returned by authorize for this call. */
  readonly keyFingerprint?: string
  /** Upstream throttling/quota denial that must not revoke paid proof. */
  readonly transient?: boolean
}

/** Structural host face attached to `ctx.ftshareSettings.apiKey.access`. */
export interface KeyAccessHost {
  authorize(input?: { readonly turn?: KeyAccessTurnRef; readonly resolvedKey?: string | null }): Promise<KeyAccessAuthorization>
  recordOutcome(outcome: KeyAccessOutcome): Promise<void>
  turnForAgent(agentId: string | undefined): KeyAccessTurnRef | undefined
  observeSessionEvent(sessionId: string, event: { readonly type: string; readonly data?: unknown }): void
  snapshot(hasKey: boolean, keyFingerprint?: string): Promise<KeyAccessView>
  snapshotReadOnly?(hasKey: boolean, keyFingerprint?: string): KeyAccessView
}

/** Internal persistent ledger shape; exported for tests and migration only. */
export interface KeyAccessLedger {
  schema: 1
  installId: string
  cohort: 'new' | 'legacy'
  firstSeenAt: string
  keyEverSaved: boolean
  firstSuccessAt?: string
  expiresAt?: string
  lastObservedAt: string
  paidConfirmation?: { keyFingerprint: string; confirmedAt: string }
}

export const KEY_REQUIRED_MESSAGE = '需要 FtShare Key，请在设置页配置后继续。'
export const KEY_REQUIRED_SETTINGS_HINT = '请先配置 FtShare Key。'
export const KEY_REQUIRED_CODE = 'FTSHARE_KEY_REQUIRED'
export const KEY_ACCESS_WINDOW_MS = 15 * 60 * 1000
