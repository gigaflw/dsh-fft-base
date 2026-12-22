/**
 * Generic half of the settings contract: the seam's identity, its transport
 * constants, and the service shape. It carries no feature vocabulary — a
 * feature's own contract lives beside that feature and merges into
 * {@link FtshareSettingsNamespaces}.
 */
import type { FtshareSettingsModuleRegistry } from './module-registry.js'
export type { FtshareSettingsModuleRegistry, SettingsModule, SettingsRegistration } from './module-registry.js'
export type { SettingsRpcMethod, SettingsRpcMethods } from './rpc-core.js'
/** Protocol version of the settings route and envelope. */
export const FTSHARE_SETTINGS_API_VERSION = 1 as const
/**
 * Section label per interface language.
 *
 * Resolved on every read, not at module load: the host re-reads the label
 * thunk per render, so the nav row follows a language change without the
 * plugin reloading. Only the nav-row label is localized — the section is
 * reached before any of this plugin's own UI renders, so it has to read
 * correctly in the host's language; card copy stays single-language.
 * @returns the section name in the active interface language.
 */
export function settingsSectionLabel(): string {
  // `navigator` is absent in the Node half and in tests: those get English.
  const tag = typeof navigator === 'undefined' ? '' : navigator.language
  return tag.toLowerCase().startsWith('zh') ? '金融终端' : 'FT Terminal'
}
/**
 * Identity of the settings section that carries this plugin's cards.
 *
 * The id replaces the old `ftshare`. The label is a neutral product name, not
 * the internal brand: the page ships publicly, and the data source it
 * integrates is named inside the cards instead.
 *
 * The label is a thunk so the nav row follows the active locale without
 * re-registering. The host re-reads it per render through `resolveSlotLabel`;
 * a plain string would freeze whatever language was active at registration.
 */
export const FTSHARE_SETTINGS_SECTION = {
  id: 'dsh-fft',
  order: 120,
  label: settingsSectionLabel,
} as const
/**
 * Child slot of {@link FTSHARE_SETTINGS_SECTION} that carries its cards.
 *
 * The section declares the slot when it registers; every card — ours and a
 * third party's — contributes through it with `id`/`order`/`label`, and
 * `order` (ascending, default 100) decides the card's position.
 */
export const FTSHARE_SETTINGS_CARD_SLOT = 'ftshare.settings.card' as const
/**
 * Child slot of {@link FTSHARE_SETTINGS_SECTION} for product-owned guidance
 * shown inside a card before and after a first-run setup becomes usable.
 *
 * The shared settings base owns the transition and the surrounding success
 * view; a product that knows which next steps make sense contributes them
 * here in `preview` mode (nothing configured yet) and `ready` mode (the first
 * setup just succeeded). The owner props carry the host's `close` so a ready
 * contribution can leave settings and open a conversation.
 */
export const FTSHARE_SETTINGS_KEY_READY_SLOT = 'ftshare.settings.key-ready' as const
/**
 * Nav-row icon slot declared by the host, addressed by the matching section id.
 *
 * Introduced in DSH 0.2.2; on 0.2.1 the slot does not exist and the host keeps
 * its built-in gear for this section. Registration id must equal
 * {@link FTSHARE_SETTINGS_SECTION}.id, or the host filters the icon out.
 */
export const FTSHARE_SETTINGS_ICON_SLOT = 'settings.section.icon' as const
/**
 * Browser-facing route for this plugin's settings calls.
 *
 * It sits below `/api` so the shared connection carrier applies the Host/Origin
 * fence and browser authentication before dispatch; this plugin only handles
 * the call itself.
 */
export const FTSHARE_SETTINGS_ROUTE = '/api/ftshare-settings' as const
/** Largest request body accepted on {@link FTSHARE_SETTINGS_ROUTE}. */
export const FTSHARE_SETTINGS_MAX_BODY_BYTES = 64 * 1024
/**
 * Merge point for namespaces a package reads but does not produce. A producer
 * gets its type from `register` inference; a consumer that reads someone
 * else's namespace declares one line, e.g. `cockpit: CockpitSettings`. Each
 * built-in feature merges its own line from its own feature directory.
 */
export interface FtshareSettingsNamespaces {}
/**
 * Host service published as `ctx.ftshareSettings`.
 *
 * `apiVersion` and `modules` are permanent; every other member appears only
 * while its namespace is registered, so consumers must read properties at call
 * time instead of caching them during their own apply.
 */
/**
 * Host-only lifecycle handle owned by the settings base. Other plugins wait for
 * `ctx.ftshareSettings` and report durable local stores through this object;
 * they never create or write the installation manifest themselves.
 */
export interface FtshareInstallationService {
  readonly apiVersion: 1
  /** Report a successfully persisted store; the base updates both manifest copies. */
  recordStore(id: string, version: number): void
  /** Recorded schema for a store, or undefined when it has never been registered. */
  storeVersion(id: string): number | undefined
}
export type FtshareSettingsService =
  & {
    readonly apiVersion: typeof FTSHARE_SETTINGS_API_VERSION
    readonly modules: FtshareSettingsModuleRegistry
    /** Present from the release that introduced versioned local data. */
    readonly installation: FtshareInstallationService
  }
  & { readonly [N in keyof FtshareSettingsNamespaces & string]: FtshareSettingsNamespaces[N] }
