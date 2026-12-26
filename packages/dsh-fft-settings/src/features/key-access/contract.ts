/**
 * Host-only access vocabulary for the FtShare Key gate.
 *
 * Data access has one rule for every installation: a saved FtShare Key is
 * required. The browser receives only the two booleans in {@link KeyAccessView};
 * the ledger fields and credential fingerprints never leave the host.
 */
/** What the settings UI needs to know; deliberately carries no timing. */
export interface KeyAccessView {
  /** Free-tier questions may be attempted now; true only with a saved Key. */
  readonly freeRunAvailable: boolean
  /** The currently saved Key has positively confirmed paid access. */
  readonly paidConfirmed: boolean
}

export interface KeyAccessAuthorization {
  readonly allowed: boolean
  readonly keyed: boolean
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
  authorize(input?: { readonly resolvedKey?: string | null }): Promise<KeyAccessAuthorization>
  recordOutcome(outcome: KeyAccessOutcome): Promise<void>
  snapshot(hasKey: boolean, keyFingerprint?: string): Promise<KeyAccessView>
  snapshotReadOnly?(hasKey: boolean, keyFingerprint?: string): KeyAccessView
}

/**
 * Internal persistent ledger shape; exported for tests and compatibility only.
 * Schema 1 is kept so existing installations keep their paid confirmation.
 * Timing fields written by older releases are ignored by the current policy.
 */
export interface KeyAccessLedger {
  schema: 1
  installId: string
  cohort: 'new' | 'legacy'
  firstSeenAt: string
  keyEverSaved: boolean
  lastObservedAt: string
  /** Legacy hidden-window fields; never read or written for access decisions. */
  firstSuccessAt?: string
  expiresAt?: string
  paidConfirmation?: { keyFingerprint: string; confirmedAt: string }
}

export const KEY_REQUIRED_MESSAGE = '需要 FtShare Key，请在设置页配置后继续。'
export const KEY_REQUIRED_SETTINGS_HINT = '请先配置 FtShare Key。'
export const KEY_REQUIRED_CODE = 'FTSHARE_KEY_REQUIRED'
