import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FTSHARE_API_KEY_APPLY_URL, FTSHARE_API_KEY_REF, FTSHARE_CREDENTIAL_EVENTS, type SubscribeChanges, type ApiKeyPublicApi } from './contract.js'
import { FTSHARE_SETTINGS_CARD_SLOT } from '../../core/contract.js'
import { FtshareSettingsModel } from './model.js'
import { createApiKeyClient } from './client-api.js'
import { createSettingsTransport } from '../../core/client-transport.js'
import type { FtshareSettingsShellContext } from '../../core/shell.js'
import { API_KEY_CARD_CSS } from './styles.js'

/** Remember whether the user collapsed the test-result panel. */
const TEST_RESULTS_COLLAPSED_KEY = 'dsh-fft.api-key.test-results.collapsed.v1'

function readTestResultsOpen(): boolean {
  try { return globalThis.localStorage?.getItem(TEST_RESULTS_COLLAPSED_KEY) !== '1' } catch { return true }
}

function writeTestResultsOpen(open: boolean): void {
  try { globalThis.localStorage?.setItem(TEST_RESULTS_COLLAPSED_KEY, open ? '0' : '1') } catch { /* storage is optional */ }
}

/**
 * Browser context this card requires: the shell's slots service plus the
 * invalidations that make a cached credential status stale.
 */
export interface ApiKeyCardContext extends FtshareSettingsShellContext {
  remote: { $on(event: string, listener: (ref: string) => void): () => void }
  on(event: 'connection/reset', listener: () => void): () => void
}

/**
 * Contribute the built-in API Key card through the same slot a third-party
 * card uses. Nothing about it is privileged: same declaration, same options.
 * @param ctx - client context carrying the renderer's slots service.
 * @returns idempotent disposer for the card registration.
 */
export function registerApiKeyCard(ctx: ApiKeyCardContext): () => void {
  return ctx.slots.inject(FTSHARE_SETTINGS_CARD_SLOT, () => ctx.slots.register(
    { name: FTSHARE_SETTINGS_CARD_SLOT, id: 'apiKey', order: 10 },
    createApiKeyCard(ctx),
  ))
}

/** Bind the card's adapters; subscriptions are acquired in the component's effect. */
function createApiKeyCard(ctx: ApiKeyCardContext): () => ReactNode {
  const api = createApiKeyClient(createSettingsTransport())
  const subscribeChanges: SubscribeChanges = listener => {
    const disposers = FTSHARE_CREDENTIAL_EVENTS.map(event => ctx.remote.$on(event, ref => { if (ref === FTSHARE_API_KEY_REF) listener() }))
    disposers.push(ctx.on('connection/reset', listener))
    return () => { for (const dispose of disposers) dispose() }
  }
  return () => <ApiKeyCard api={api} subscribeChanges={subscribeChanges} />
}

export function ApiKeyCard({ api, subscribeChanges }: { readonly api: ApiKeyPublicApi; readonly subscribeChanges?: SubscribeChanges }): ReactNode {
  const model = useMemo(() => new FtshareSettingsModel(api), [api])
  const { status, busy, message, statusError, save } = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot)
  const [draft, setDraft] = useState('')
  const [highlight, setHighlight] = useState(false)
  const [testResultsOpen, setTestResultsOpen] = useState(readTestResultsOpen)
  useEffect(() => model.connect(subscribeChanges), [model, subscribeChanges])
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onRuntimeReady = () => { if (!status?.configured) setHighlight(true) }
    window.addEventListener('dsh-fft:runtime-ready', onRuntimeReady)
    return () => window.removeEventListener('dsh-fft:runtime-ready', onRuntimeReady)
  }, [status?.configured])
  useEffect(() => {
    let ready = false
    try { ready = globalThis.sessionStorage?.getItem('dsh-fft:runtime-ready') === '1' } catch { /* storage is optional */ }
    if (ready && !status?.configured) setHighlight(true)
  }, [])
  useEffect(() => { if (status?.configured) setHighlight(false) }, [status?.configured])
  const toggleTestResults = () => {
    setTestResultsOpen(previous => {
      const next = !previous
      writeTestResultsOpen(next)
      return next
    })
  }
  const disabled = busy || !status?.writable
  const validationStatus = status?.validation.status
  const validKey = validationStatus === 'passed' || validationStatus === 'limited'
  const keyState = status === undefined
    ? 'unknown'
    : !status.configured
      ? 'warn'
      : validKey
        ? 'ok'
        : validationStatus === 'key_invalid' || validationStatus === 'failed'
          ? 'warn'
          : 'neutral'
  const keyStateText = status === undefined ? '状态待确认' : !status.configured ? '! 未就绪' : validKey ? '✓ 已就绪' : validationStatus === 'key_invalid' ? '! Key 无效' : validationStatus === 'failed' ? '! 需要处理' : '待验证'
  const testTone = validKey ? 'ok' : validationStatus === 'key_invalid' || validationStatus === 'failed' ? 'warn' : 'muted'
  const testText = validKey ? '通过' : validationStatus === 'key_invalid' ? 'Key 无效' : validationStatus === 'failed' ? '失败' : validationStatus === 'partial' ? '未验证' : '未测试'
  const configure = async () => { if (await model.configureAndTest(draft)) setDraft('') }
  return <>
    <style>{API_KEY_CARD_CSS}</style>
    <section className={`ftshare-settings${highlight && !status?.configured ? ' ftshare-key-highlight' : ''}`} aria-label="FTShare 设置" aria-busy={busy}>
    <header className="ftshare-section-head">
      <h2 className="ftshare-section-title">访问凭据</h2>
      <span className={`ftshare-section-state ftshare-state-${keyState}`}>{keyStateText}</span>
    </header>
    {status && !status.writable && <p>当前来源为只读，可测试连接；修改密钥请到对应来源操作。</p>}
    <div className="ftshare-card"><label htmlFor="ftshare-api-key">FTShare API Key</label>
      <input id="ftshare-api-key" type="password" value={draft} placeholder={status?.configured ? status.maskedValue ?? '••••••••' : '请输入 API Key'} onChange={e => setDraft(e.target.value)} disabled={disabled} autoComplete="new-password" maxLength={512} />
      <div className="ftshare-actions">
        <button className="primary" type="button" onClick={() => void configure()} disabled={disabled || !draft.trim()}>配置并测试</button>
        <button type="button" onClick={() => void model.testConnection()} disabled={busy || !status}>测试当前连接</button>
        <button type="button" onClick={() => void model.clear()} disabled={disabled || !status?.configured}>清除已保存密钥</button>
        <button type="button" onClick={() => void model.refresh()} disabled={busy} title="重新读取已保存的配置和上次检测结果，不会发起联网检测">重新读取状态</button>
        <a className="ftshare-key-pill" href={FTSHARE_API_KEY_APPLY_URL} target="_blank" rel="noreferrer" aria-label="获取 FtShare Key">
          <span className="ftshare-key-mark" aria-hidden="true">FT</span>
          <span className="ftshare-key-swap" aria-hidden="true">
            <span className="ftshare-key-idle">获取 FtShare Key</span>
            <span className="ftshare-key-hover">有智能的金融数据</span>
          </span>
          <svg className="ftshare-key-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
      </div>
      {draft && <small>“测试当前连接”使用已生效的密钥，不测试输入框内尚未保存的内容。</small>}
      {busy && <p role="status">正在处理，请稍候…</p>}
    </div>
    <button
      type="button"
      className={`ftshare-test-toggle ftshare-test-${testTone}`}
      aria-expanded={testResultsOpen}
      onClick={toggleTestResults}
    >
      <span>测试结果</span>
      <span className="ftshare-test-state">· {testText}</span>
      <svg className="ftshare-test-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {testResultsOpen && <div className="ftshare-card ftshare-test-panel" aria-live="polite"><dl>
      {save && <div className="ftshare-result"><dt>本次保存</dt><dd>{save.message}</dd></div>}
      <div className="ftshare-result"><dt>远端服务</dt><dd>{status?.validation.remote.message ?? '状态待确认'}</dd></div>
      <div className="ftshare-result"><dt>API Key</dt><dd>{status?.validation.apiKey.message ?? '状态待确认'}</dd></div>
      <div className="ftshare-result"><dt>分钟行情</dt><dd>{status?.validation.minutes?.message ?? '未验证'}</dd></div>
      {status?.validation.testedAt && <div className="ftshare-result"><dt>测试时间</dt><dd>{new Date(status.validation.testedAt).toLocaleString()}</dd></div>}
    </dl><small>节假日或收盘后的空数据不影响验证。</small></div>}
    {message && <p role="status">{message}</p>}{statusError && <p className="ftshare-error" role="alert">{statusError}</p>}
    </section>
  </>
}
