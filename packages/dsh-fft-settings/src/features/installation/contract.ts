/**
 * Host-only vocabulary for the suite's local installation state.
 *
 * This layer owns identity and data-format versions only. Credentials, the
 * hidden Key window and paid permissions stay in their own feature ledgers.
 */
export type InstallationOrigin = 'existing' | 'created'

export interface InstallationManifest {
  /** Format of this manifest itself. Unknown newer formats are never rewritten. */
  readonly manifestVersion: 1
  readonly installId: string
  /** Fixed at adoption; later releases and migrations never change it. */
  readonly origin: InstallationOrigin
  /** Diagnostic timestamp only; no decision compares wall clocks. */
  readonly adoptedAt: string
  /** Names of the pre-versioning stores that proved this was an existing install. */
  readonly evidence: readonly string[]
  /** Stores that have actually been persisted, and the schema version last written. */
  readonly stores: Readonly<Record<string, number>>
}

export class InstallationError extends Error {
  constructor(readonly code: 'manifest_newer' | 'store_newer' | 'invalid_migration' | 'migration_failed' | 'lock_timeout', message: string) {
    super(message)
    this.name = 'InstallationError'
  }
}
