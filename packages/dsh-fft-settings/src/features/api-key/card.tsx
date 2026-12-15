import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FTSHARE_API_KEY_APPLY_URL, FTSHARE_API_KEY_REF, FTSHARE_CREDENTIAL_EVENTS, type SubscribeChanges, type ApiKeyPublicApi } from './contract.js'
import { FTSHARE_SETTINGS_CARD_SLOT } from '../../core/contract.js'
import { credentialView, FtshareSettingsModel, initialTestResultsView, syncTestResultsView, type TestResultsView } from './model.js'
import { createApiKeyClient } from './client-api.js'
import { createSettingsTransport } from '../../core/client-transport.js'
import type { FtshareSettingsShellContext } from '../../core/shell.js'
import { API_KEY_CARD_CSS } from './styles.js'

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
  const [testResults, setTestResults] = useState<TestResultsView>(initialTestResultsView)
  const [confirmClear, setConfirmClear] = useState(false)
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
  const disabled = busy || !status?.writable
  const validation = status?.validation
  const { label, tone, failed, tested } = credentialView(status)
  useEffect(() => {
    setTestResults(previous => syncTestResultsView(previous, {
      statusReady: status !== undefined,
      failed,
      testedAt: validation?.testedAt,
    }))
  }, [status, failed, validation?.testedAt])
  useEffect(() => { setConfirmClear(false) }, [status?.revision, busy])
  const testResultsOpen = testResults.open
  const toggleTestResults = () => setTestResults(previous => ({ ...previous, open: !previous.open }))
  const configure = async () => { if (await model.configureAndTest(draft)) setDraft('') }
  return <>
    <style>{API_KEY_CARD_CSS}</style>
    <section className={`ftshare-settings${highlight && !status?.configured ? ' ftshare-key-highlight' : ''}`} aria-label="FTShare 设置" aria-busy={busy}>
    <header className="ftshare-section-head">
      <h2 className="ftshare-section-title">访问凭据</h2>
      <span className={`ftshare-section-state ftshare-state-${tone}`} role="status">{statusError ? '读取失败' : label}</span>
    </header>
    {status && !status.writable && <p>当前来源为只读，可测试连接；修改密钥请到对应来源操作。</p>}
    <div className="ftshare-card"><label htmlFor="ftshare-api-key">FTShare API Key</label>
      {status?.configured && <small>{status.writable ? '已保存' : '当前生效'}：{status.maskedValue ?? '••••••••'}{status.writable && '。将替换当前密钥。'}</small>}
      <input id="ftshare-api-key" type="password" value={draft} placeholder={status?.configured ? status.writable ? '输入新 API Key' : '只读' : '请输入 API Key'} onChange={e => setDraft(e.target.value)} disabled={disabled} autoComplete="new-password" maxLength={512} />
      <div className="ftshare-actions">
        <button className="primary" type="button" onClick={() => void configure()} disabled={disabled || !draft.trim()}>保存并测试</button>
        <button type="button" onClick={() => void model.testConnection()} disabled={busy || !status}>测试当前连接</button>
        <a className="ftshare-key-pill" href={FTSHARE_API_KEY_APPLY_URL} target="_blank" rel="noreferrer" aria-label="获取 FtShare Key">
          <span className="ftshare-key-swap" aria-hidden="true">
            <span className="ftshare-key-idle">获取 FtShare Key</span>
            <span className="ftshare-key-hover">有智能的金融数据</span>
          </span>
          <svg className="ftshare-key-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
      </div>
      {status?.writable && status.configured && <small>测试当前连接仅使用已保存的 Key。</small>}
      <details onToggle={event => { if (!event.currentTarget.open) setConfirmClear(false) }}>
        <summary>更多操作</summary>
        <div className="ftshare-actions">
          <button type="button" onClick={() => void model.refresh()} disabled={busy}>重新读取状态</button>
          {status?.configured && status.writable && !confirmClear && <button className="ftshare-danger" type="button" onClick={() => setConfirmClear(true)} disabled={busy}>清除已保存密钥</button>}
        </div>
        {confirmClear && status?.configured && status.writable && <div className="ftshare-actions">
          <span>清除 DSH 保存的密钥？</span>
          <button type="button" onClick={() => setConfirmClear(false)}>取消</button>
          <button className="ftshare-danger" type="button" disabled={busy} onClick={() => void model.clear()}>确认清除</button>
        </div>}
      </details>
      {busy && <p role="status">正在处理，请稍候…</p>}
      {message && <p role="status">{message}</p>}
      {statusError && <p className="ftshare-error" role="alert">{statusError}</p>}
    </div>
    {tested && <><button
      type="button"
      className={`ftshare-test-toggle ftshare-test-${failed ? 'warn' : 'ok'}`}
      aria-expanded={testResultsOpen}
      onClick={toggleTestResults}
    >
      <span>测试结果</span>
      <span className="ftshare-test-state">· {failed ? '验证失败' : validation?.status === 'partial' ? '连接正常' : validation?.status === 'limited' ? 'Key 有效，付费接口受限或暂不可用' : '已验证'}</span>
      <svg className="ftshare-test-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {testResultsOpen && <div className="ftshare-card ftshare-test-panel" aria-live="polite"><dl>
      {save && <div className="ftshare-result"><dt>本次保存</dt><dd>{save.message}</dd></div>}
      <div className="ftshare-result"><dt>远端服务</dt><dd>{status?.validation.remote.message ?? '状态待确认'}</dd></div>
      <div className="ftshare-result"><dt>API Key</dt><dd>{status?.validation.apiKey.message ?? '状态待确认'}</dd></div>
      <div className="ftshare-result"><dt>付费接口</dt><dd>{status?.validation.minutes?.message ?? '未验证'}</dd></div>
      {status?.validation.testedAt && <div className="ftshare-result"><dt>测试时间</dt><dd>{new Date(status.validation.testedAt).toLocaleString()}</dd></div>}
    </dl></div>}</>}
    </section>
  </>
}
