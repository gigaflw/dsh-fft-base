import { normalizeApiKey, type ApiKeyPublicApi, type ApiKeyStatus, type ConfigureResult, type SubscribeChanges } from './contract.js'
export interface SettingsState { status?: ApiKeyStatus; busy: boolean; message: string; statusError?: string; save?: ConfigureResult['save'] }

/** View state for the collapsible test-results panel. */
export interface TestResultsView {
  /** True once the first credential status has been read. */
  readonly hydrated: boolean
  /** `testedAt` of the result currently represented by the panel. */
  readonly lastTestedAt?: string
  readonly open: boolean
}

/** Fresh state before the first status read. */
export function initialTestResultsView(): TestResultsView {
  return { hydrated: false, open: false }
}

/**
 * Decide the panel state from one status snapshot.
 *
 * The first snapshot is history: open only when it failed. A later snapshot
 * with a different `testedAt` is a result that just landed, so open even when
 * it passed or partially passed. Snapshots without a new timestamp preserve a
 * manual collapse.
 */
export function syncTestResultsView(previous: TestResultsView, input: {
  readonly statusReady: boolean
  readonly failed: boolean
  readonly testedAt?: string
}): TestResultsView {
  if (!input.statusReady) return previous
  if (!previous.hydrated) return { hydrated: true, lastTestedAt: input.testedAt, open: input.failed }
  if (input.testedAt === undefined || input.testedAt === previous.lastTestedAt) return previous
  return { ...previous, lastTestedAt: input.testedAt, open: true }
}
export class FtshareSettingsModel {
  private state: SettingsState = { busy: false, message: '' }
  private listeners = new Set<() => void>()
  private request = 0
  private lifetime = 0
  constructor(private api: ApiKeyPublicApi) {}
  getSnapshot = (): SettingsState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private update(patch: Partial<SettingsState>): void { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener() }
  connect(subscribe?: SubscribeChanges): () => void {
    const dispose = subscribe?.(() => { void this.refresh() })
    void this.refresh()
    return () => { this.request++; this.lifetime++; dispose?.() }
  }
  async refresh(): Promise<void> {
    const request = ++this.request
    try {
      const status = await this.api.describe()
      if (!status || typeof status.configured !== 'boolean') throw new Error('missing_status')
      if (request === this.request) this.update({ status, statusError: undefined, ...(!this.state.busy ? { message: '', save: undefined } : {}) })
    } catch { if (request === this.request) this.update({ status: undefined, statusError: '无法读取设置状态，请刷新重试', message: '', save: undefined }) }
  }
  async configureAndTest(input: string): Promise<boolean> {
    if (this.state.busy || !this.state.status?.writable) return false
    let value: string
    try { value = normalizeApiKey(input) } catch (error) { this.update({ message: (error as Error).message }); return false }
    const lifetime = this.lifetime
    this.update({ busy: true, save: undefined, message: '正在保存并检查远端服务和 FtShare Key…' })
    let saved = false
    try {
      const result = await this.api.configureAndTest(value)
      saved = result.save.status === 'saved'
      if (lifetime === this.lifetime) this.update({ save: result.save, message: saved ? validationMessage(result.validation.status) : result.save.message })
    } catch { if (lifetime === this.lifetime) this.update({ message: '请求未完成，保存状态待确认；请刷新后测试当前连接' }) }
    if (lifetime === this.lifetime) { await this.refresh(); this.update({ busy: false }) }
    return saved
  }
  async testConnection(): Promise<void> {
    if (this.state.busy || !this.state.status) return
    const lifetime = this.lifetime
    this.update({ busy: true, message: '正在检查远端服务和当前 FtShare Key…' })
    try {
      const result = await this.api.testConnection()
      if (lifetime === this.lifetime) this.update({ message: validationMessage(result.status) })
    } catch { if (lifetime === this.lifetime) this.update({ message: '测试请求失败，请重试' }) }
    if (lifetime === this.lifetime) { await this.refresh(); this.update({ busy: false }) }
  }
  async clear(): Promise<void> {
    if (this.state.busy || !this.state.status?.writable) return
    const lifetime = this.lifetime
    this.update({ busy: true, save: undefined, message: '' })
    try {
      await this.api.clear()
      if (lifetime === this.lifetime) this.update({ message: '已清除 DSH 保存的密钥；若有 .env 配置，请查看当前生效密钥' })
    } catch { if (lifetime === this.lifetime) this.update({ message: '清除失败，请刷新状态后重试' }) }
    if (lifetime === this.lifetime) { await this.refresh(); this.update({ busy: false }) }
  }
}
/**
 * Whether the saved credential is usable now: stored and accepted by the
 * gateway. `limited` still has a valid key (only paid endpoints are closed),
 * so both accepted outcomes count; saved-but-failed and unverified do not.
 */
export function keyUsable(status?: ApiKeyStatus): boolean {
  const result = status?.validation.status
  return status?.configured === true && (result === 'passed' || result === 'limited')
}
/**
 * Whether validation positively confirmed the paid endpoint capability.
 * `passed` means the paid historical-minute probe returned available; a
 * `limited` result (free tier, or a transient inability to confirm) stays
 * conservative. This is a capability signal, not a billing-plan lookup.
 */
export function keyHasPaidAccess(status?: ApiKeyStatus): boolean {
  // A host with the access ledger is authoritative: a permission denial from a
  // real request can revoke the proof while the in-memory probe still says passed.
  if (status?.access !== undefined) return status.configured === true && status.access.paidConfirmed === true
  return status?.configured === true && status.validation.status === 'passed' && status.validation.minutes?.status === 'available'
}
/** Visual outcome of one check row; `neutral` stays deliberately unstyled. */
export type CheckTone = 'ok' | 'fail' | 'neutral' | 'skipped'
export interface CheckItem {
  readonly key: 'save' | 'remote' | 'apiKey' | 'minutes'
  readonly label: string
  readonly message: string
  readonly tone: CheckTone
}
/**
 * Project the saved result and its validation into the four visible checks.
 * The paid probe is a capability signal, not part of key validity: a valid key
 * without that capability is `neutral`, never a failure. Historical panels
 * without a save result show only the three validation rows.
 */
export function validationChecks(save: ConfigureResult['save'] | undefined, validation?: ApiKeyStatus['validation']): CheckItem[] {
  const items: CheckItem[] = []
  if (save !== undefined) {
    items.push({ key: 'save', label: '本次保存', message: save.message, tone: save.status === 'saved' ? 'ok' : 'fail' })
  }
  if (validation === undefined) return items
  const probeTone = (status: string): CheckTone => status === 'available' ? 'ok' : status === 'not_run' ? 'skipped' : 'fail'
  items.push({ key: 'remote', label: '远端服务', message: validation.remote.message, tone: probeTone(validation.remote.status) })
  items.push({ key: 'apiKey', label: 'FtShare Key', message: validation.apiKey.message, tone: probeTone(validation.apiKey.status) })
  const minutesTone = (): CheckTone => {
    const minutes = validation.minutes
    if (minutes === undefined) return 'skipped'
    if (minutes.status === 'available') return 'ok'
    if (minutes.status === 'not_run') return 'skipped'
    return validation.status === 'limited' ? 'neutral' : 'fail'
  }
  const minutes = validation.minutes
  if (minutes !== undefined) items.push({ key: 'minutes', label: '付费接口', message: minutes.message, tone: minutesTone() })
  return items
}
function validationMessage(status: string): string {
  return ({
    passed: '远端服务正常，FtShare Key 验证通过',
    limited: 'FtShare Key 有效；付费接口受限或暂不可用',
    key_invalid: 'FtShare Key 未通过认证，请检查或重新获取',
    partial: '远端服务正常，请查看分项结果',
    failed: '测试未通过，请查看分项结果',
    not_run: '未执行测试，请先确认凭据配置',
    superseded: '凭据已变化，请重新测试',
    not_tested: '尚未测试',
  } as Record<string, string>)[status] ?? '请查看分项结果'
}

/** Key validity is independent of paid access and anonymous connectivity. */
export function credentialView(status?: ApiKeyStatus) {
  const result = status?.validation.status
  const valid = keyUsable(status)
  const failed = result === 'failed' || result === 'key_invalid'
  const tested = valid || failed || result === 'partial'
  const label = !status ? '读取中…' : !status.configured ? '未配置' : valid ? '已验证' : failed ? '验证失败' : '已配置，未验证'
  // Unconfigured is a todo, not a neutral fact: the card is asking for an action.
  const tone = !status ? 'neutral' : !status.configured ? 'warn' : valid ? 'ok' : failed ? 'warn' : 'neutral'
  return { label, tone, tested, failed }
}
