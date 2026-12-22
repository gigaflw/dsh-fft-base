/**
 * FtShare Key namespace contract: the credential reference and lifecycle events,
 * the status/validation vocabulary, and the two faces the namespace exposes
 * (the browser-safe subset and the host-only superset).
 *
 * It merges its own line into the generic {@link FtshareSettingsNamespaces}
 * merge point, so `ctx.ftshareSettings.apiKey` keeps its existing type for
 * every consumer.
 */
import type { KeyAccessHost, KeyAccessView } from '../key-access/contract.js'
export const FTSHARE_API_KEY_REF = 'FTSHARE_API_KEY' as const
/**
 * 申请／购买 FtShare Key 的 FtShare 落地页（申请与升级同页）。`utm_*` 三件套固定为
 * 来源 dsh-fft、媒介 AI、计划 dsh：站点按这三个维度归因，缺一项就少一个维度；
 * 卡片与一次性提示共用这一条地址，不要在别处另写一份。
 */
export const FTSHARE_API_KEY_APPLY_URL = 'https://ftai.chat/?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh' as const
/**
 * 网关请求上的渠道归因参数：与上面的落地页三件套同口径（来源 dsh-fft、媒介 AI、计划 dsh）。
 *
 * 落地页那三件套由浏览器带走，进不了网关日志；探针请求是少数「由插件直接发往网关」
 * 的固定流量，带上它才能让网关侧按 dsh 渠道统计设置页的 Key 验证行为。
 */
export const FTSHARE_GATEWAY_UTM = {
  utm_campaign_id: 'dsh-channel',
  utm_source: 'dsh-fft',
  utm_medium: 'AI',
  utm_campaign: 'dsh',
} as const
export const FTSHARE_CREDENTIAL_EVENTS = ['credentials/reference-updated'] as const
export const API_KEY_METHODS = ['describe', 'set', 'clear', 'configureAndTest', 'testConnection', 'getValidationStatus'] as const
export type ApiKeyMethod = typeof API_KEY_METHODS[number]
export type SubscribeChanges = (listener: () => void) => () => void
export interface CredentialStatus { configured: boolean; writable: boolean; source?: string }
export type ProbeState = 'available' | 'auth_required' | 'auth_failed' | 'permission_denied' | 'permission_limited' | 'quota_exceeded' | 'rate_limited' | 'network_error' | 'timeout' | 'upstream_error' | 'invalid_response' | 'local_error' | 'not_run'
export type ValidationStatus = 'not_tested' | 'not_run' | 'passed' | 'limited' | 'key_invalid' | 'partial' | 'failed' | 'superseded'
export interface ProbeResult { status: ProbeState; message: string }
/**
 * 一次验证的三项结论。
 *
 * `remote` 与 `apiKey` 来自同一次基础接口请求（2026-12 起）：HTTP 401 表示
 * 服务在应答、Key 未通过认证，不能把这两件事混成一项。`minutes` 是历史分钟
 * 行情的套餐权限，免费档不含；它不是 Key 有效性的一部分，所以单独一项。
 */
export interface ValidationResult {
  status: ValidationStatus
  remote: ProbeResult
  apiKey: ProbeResult
  minutes?: ProbeResult
  testedAt?: string
}
export interface ApiKeyStatus extends CredentialStatus {
  /** Display only. Fixed mask plus last four characters; never submit as a Key. */
  maskedValue?: string
  revision: number
  validation: ValidationResult
  /** Local access view; absent only when a bare service is embedded without the access controller. */
  access?: KeyAccessView
}
export interface ConfigureResult {
  save: { status: 'saved' | 'failed'; code?: 'invalid_input' | 'read_only' | 'save_failed'; message: string }
  validation: ValidationResult
}
/** Local syntax validation, never an assertion of upstream validity. */
export function normalizeApiKey(input: string): string {
  const value = input.trim()
  if (!value) throw new Error('请输入 FtShare Key')
  if (value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('FtShare Key 长度不能超过 512 个字符，且不能包含控制字符')
  return value
}
export function untested(status: 'not_tested' | 'not_run' | 'superseded' = 'not_tested', message = '尚未测试'): ValidationResult {
  return { status, remote: { status: 'not_run', message }, apiKey: { status: 'not_run', message }, minutes: { status: 'not_run', message } }
}
/** Everything the browser adapter may call; `resolve`/`createEnvironment` are not here. */
export interface ApiKeyPublicApi {
  describe(options?: { readonly readOnly?: boolean }): Promise<ApiKeyStatus>
  set(value: string): Promise<void>
  clear(): Promise<void>
  configureAndTest(value: string): Promise<ConfigureResult>
  testConnection(): Promise<ValidationResult>
  getValidationStatus(): Promise<ValidationResult>
}
/** The host namespace object: the public API plus the secret-bearing host methods. */
export interface ApiKeySettings extends ApiKeyPublicApi {
  readonly credentialRef: typeof FTSHARE_API_KEY_REF
  /** Host-only Key-access ledger; never serialized to the browser. */
  readonly access?: KeyAccessHost
  /** Host only. Re-resolve per operation; never send this value to browsers. */
  resolve(): Promise<string | undefined>
  createEnvironment(base?: Readonly<Record<string, string | undefined>>): Promise<Record<string, string | undefined>>
  subscribe: SubscribeChanges
}
declare module '../../core/contract.js' {
  interface FtshareSettingsNamespaces { apiKey: ApiKeySettings }
}
