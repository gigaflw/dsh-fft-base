import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FTSHARE_API_KEY_APPLY_URL, FTSHARE_API_KEY_REF, FTSHARE_CREDENTIAL_EVENTS, type SubscribeChanges, type ApiKeyPublicApi } from './contract.js'
import { FTSHARE_SETTINGS_CARD_SLOT } from '../../core/contract.js'
import { credentialView, FtshareSettingsModel, initialTestResultsView, keyHasPaidAccess, keyUsable, syncTestResultsView, validationChecks, type CheckItem, type CheckTone, type TestResultsView } from './model.js'
import { createApiKeyClient } from './client-api.js'
import { createSettingsTransport } from '../../core/client-transport.js'
import type { FtshareKeyGuideRenderer, FtshareSettingsShellContext } from '../../core/shell.js'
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
 * Contribute the built-in FtShare Key card through the same slot a third-party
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
function createApiKeyCard(ctx: ApiKeyCardContext): (props?: { readonly keyGuide?: FtshareKeyGuideRenderer }) => ReactNode {
  const api = createApiKeyClient(createSettingsTransport())
  const subscribeChanges: SubscribeChanges = listener => {
    const disposers = FTSHARE_CREDENTIAL_EVENTS.map(event => ctx.remote.$on(event, ref => { if (ref === FTSHARE_API_KEY_REF) listener() }))
    disposers.push(ctx.on('connection/reset', listener))
    return () => { for (const dispose of disposers) dispose() }
  }
  return props => <ApiKeyCard api={api} subscribeChanges={subscribeChanges} guide={props?.keyGuide} />
}

type CheckDisplayTone = CheckTone | 'pending' | 'queued'
type ChecklistPhase = 'pending' | 'revealing' | 'leaving'
type SurfaceLayer = 'form' | 'check' | 'success'
interface ChecklistState {
  readonly phase: ChecklistPhase
  readonly checks: readonly CheckItem[]
  /** Number of leading rows already showing their final result. */
  readonly revealed: number
  readonly usable: boolean
  /** First-run flows keep the question dock mounted; rotations do not show it. */
  readonly anchored: boolean
  readonly paidAvailable: boolean
  /** How long the check sheet takes to fold away or leave. */
  readonly leaveMs: number
}
const PENDING_CHECKS: readonly CheckItem[] = [
  { key: 'save', label: '本次保存', message: '', tone: 'skipped' },
  { key: 'remote', label: '远端服务', message: '', tone: 'skipped' },
  { key: 'apiKey', label: 'FtShare Key', message: '', tone: 'skipped' },
  { key: 'minutes', label: '付费接口', message: '', tone: 'skipped' },
]
const FAIL_HOLD_MIN_MS = 900
const FAIL_HOLD_SPREAD_MS = 110
const CHECK_LEAVE_MS = 200
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
/** Small timing spread so sequential ticks read as arriving results, not a metronome. */
const jitter = (min: number, spread: number): number => Math.round(min + Math.random() * spread)
function prefersReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true } catch { return false }
}
const useSurfaceLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
function hasContent(node: ReactNode): boolean {
  return Array.isArray(node) ? node.length > 0 : node !== undefined && node !== null && node !== false
}

/** One row of the validation checklist; the same marks are reused in test results. */
function CheckRow({ item, tone, message }: { readonly item: CheckItem; readonly tone: CheckDisplayTone; readonly message?: string }): ReactNode {
  return <div className={`fts-check-row is-${tone}`} role="listitem">
    <CheckGlyph tone={tone} />
    <span className="fts-check-label">{item.label}</span>
    <span className="fts-check-message">{message ?? item.message}</span>
  </div>
}
function CheckGlyph({ tone }: { readonly tone: CheckDisplayTone }): ReactNode {
  if (tone === 'ok') return <span className="fts-check-icon is-ok" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path pathLength="1" d="m3 8.4 3.2 3.2L13 4.8" /></svg></span>
  if (tone === 'fail') return <span className="fts-check-icon is-fail" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg></span>
  if (tone === 'pending') return <span className="fts-check-icon is-pending" aria-hidden="true" />
  if (tone === 'queued') return <span className="fts-check-icon is-queued" aria-hidden="true" />
  return <span className="fts-check-icon is-blank" aria-hidden="true" />
}
function ChecklistContent({ checklist }: { readonly checklist: ChecklistState }): ReactNode {
  const done = checklist.phase !== 'pending' && checklist.revealed >= checklist.checks.length
  const title = checklist.phase === 'leaving' || done ? checklist.usable ? 'Key 已验证' : '验证未通过' : '正在验证 FtShare Key…'
  return <>
    <div className="fts-check-head">
      {!done && <span className="fts-check-spinner" aria-hidden="true" />}
      <p className="fts-check-title" role="status">{title}</p>
    </div>
    <div className="fts-checks" role="list">
      {checklist.checks.map((item, index) => {
        const final = checklist.phase !== 'pending' && index < checklist.revealed
        if (final) return <CheckRow key={item.key} item={item} tone={item.tone} />
        const active = checklist.phase !== 'leaving' && index === (checklist.phase === 'pending' ? 0 : checklist.revealed)
        return <CheckRow key={item.key} item={item} tone={active ? 'pending' : 'queued'} message={active ? '检测中…' : '等待中'} />
      })}
    </div>
  </>
}

export function ApiKeyCard({ api, subscribeChanges, guide }: { readonly api: ApiKeyPublicApi; readonly subscribeChanges?: SubscribeChanges; readonly guide?: FtshareKeyGuideRenderer }): ReactNode {
  const model = useMemo(() => new FtshareSettingsModel(api), [api])
  const { status, busy, message, statusError, save } = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot)
  const [draft, setDraft] = useState('')
  const [highlight, setHighlight] = useState(false)
  const [testResults, setTestResults] = useState<TestResultsView>(initialTestResultsView)
  const [readyView, setReadyView] = useState(false)
  const [readyResultsOpen, setReadyResultsOpen] = useState(false)
  const [checklist, setChecklist] = useState<ChecklistState | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [keyHint, setKeyHint] = useState<'missing' | 'check-failed' | null>(null)
  const runId = useRef(0)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const formLayerRef = useRef<HTMLDivElement>(null)
  const checkLayerRef = useRef<HTMLDivElement>(null)
  const successLayerRef = useRef<HTMLDivElement>(null)
  const previousLayer = useRef<SurfaceLayer | undefined>(undefined)
  useEffect(() => model.connect(subscribeChanges), [model, subscribeChanges])
  useEffect(() => () => { runId.current += 1 }, [])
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
  useEffect(() => { if (status?.configured) setKeyHint(null) }, [status?.configured])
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
  // A key removed or invalidated elsewhere ends the success view; an unknown
  // snapshot while a refresh is in flight does not.
  useEffect(() => { if (readyView && status !== undefined && !keyUsable(status)) setReadyView(false) }, [readyView, status])

  const checking = checklist !== null
  const checklistFinished = checklist !== null && checklist.phase !== 'pending' && checklist.revealed >= checklist.checks.length
  // First-run onboarding (and the idle unconfigured form) uses one anchored
  // card. Rotating an already working key uses the plain checklist instead.
  const anchoredActive = readyView || checklist?.anchored === true || (!checking && !readyView && (status === undefined || !status.configured))
  const surfaceLayer: SurfaceLayer = checklist?.anchored === true
    ? checklist.phase === 'leaving' && checklist.usable ? 'success' : 'check'
    : readyView ? 'success' : 'form'
  const dockMode: 'preview' | 'ready' = readyView || (checklist?.anchored === true && checklist.phase === 'leaving' && checklist.usable) ? 'ready' : 'preview'
  const dockWaiting = checklist?.anchored === true && checklist.phase !== 'leaving'
  const paidAvailable = checklist?.anchored === true ? checklist.paidAvailable : keyHasPaidAccess(status)
  const freeRunAvailable = dockMode === 'ready' || (status?.access?.freeRunAvailable ?? status !== undefined)
  // Let transport failures reject: the guide distinguishes them from a
  // definitive "Key required" answer instead of blaming a missing credential.
  const canRunFree = async (): Promise<boolean> => {
    const fresh = await api.describe()
    return fresh.configured === true || fresh.access?.freeRunAvailable === true
  }
  const onKeyRequired = (): void => {
    setHighlight(true)
    setKeyHint('missing')
    if (typeof document !== 'undefined') document.getElementById('ftshare-api-key')?.focus()
  }
  const onCheckFailed = (): void => {
    setHighlight(false)
    setKeyHint('check-failed')
  }
  const guideContent = guide?.({
    mode: dockMode,
    paidAvailable: dockMode === 'ready' ? paidAvailable : false,
    freeRunAvailable,
    canRunFree,
    onKeyRequired,
    onCheckFailed,
  })
  const hasGuideContent = hasContent(guideContent)
  const showDock = hasGuideContent && (readyView || checklist?.anchored === true || (!checking && status !== undefined && !status.configured))

  // The surface holds absolutely positioned layers; animate its measured
  // height whenever the active layer changes or the ready details expand.
  useSurfaceLayoutEffect(() => {
    if (!anchoredActive) {
      previousLayer.current = undefined
      return
    }
    const surface = surfaceRef.current
    const layer = surfaceLayer === 'form' ? formLayerRef.current : surfaceLayer === 'check' ? checkLayerRef.current : successLayerRef.current
    if (surface === null || layer === null || layer === undefined) return
    const target = layer.offsetHeight
    const previous = previousLayer.current
    previousLayer.current = surfaceLayer
    const reduced = prefersReducedMotion()
    let duration = 0
    if (previous !== undefined && previous !== surfaceLayer && !reduced) {
      if (previous === 'form' && surfaceLayer === 'check') duration = 220
      else if (previous === 'check' && surfaceLayer === 'success') duration = checklist?.anchored === true ? checklist.leaveMs : CHECK_LEAVE_MS
      else duration = 240
    } else if (previous === surfaceLayer && surfaceLayer === 'success' && !reduced) {
      duration = 280
    }
    const current = surface.getBoundingClientRect().height
    if (duration <= 0 || Math.abs(current - target) < 0.5) {
      surface.style.transition = 'none'
      surface.style.height = `${target}px`
      return
    }
    surface.style.transition = 'none'
    surface.style.height = `${current}px`
    void surface.offsetHeight
    surface.style.transition = `height ${duration}ms cubic-bezier(.4,0,.2,1)`
    surface.style.height = `${target}px`
    window.setTimeout(() => { if (surface.isConnected) surface.style.transition = 'none' }, duration + 24)
  }, [anchoredActive, surfaceLayer, readyResultsOpen, readyView, checklist?.anchored, checklist?.leaveMs, message, statusError, busy])

  const toggleTestResults = () => setTestResults(previous => ({ ...previous, open: !previous.open }))
  const configure = async () => {
    const run = ++runId.current
    const wasUsable = keyUsable(model.getSnapshot().status)
    setReadyResultsOpen(false)
    setChecklist({ phase: 'pending', checks: PENDING_CHECKS, revealed: 0, usable: false, anchored: !wasUsable, paidAvailable: false, leaveMs: 0 })
    const saved = await model.configureAndTest(draft)
    if (runId.current !== run) return
    const snapshot = model.getSnapshot()
    if (saved) setDraft('')
    let checks = validationChecks(snapshot.save, snapshot.status?.validation)
    // Local rejection or a transport failure has no per-probe result: only the
    // save row speaks, then the ordinary view carries the actionable message.
    if (snapshot.save === undefined) {
      checks = [{ key: 'save', label: '本次保存', message: snapshot.message || '保存未完成，请重试', tone: 'fail' }]
    }
    const usable = keyUsable(snapshot.status)
    const paid = keyHasPaidAccess(snapshot.status)
    // Onboarding belongs to the moment the credential first becomes usable.
    // Rotating an already working key still plays the checks, then returns to
    // the ordinary credential view.
    const revealGuide = !wasUsable && usable
    const failIndex = checks.findIndex(item => item.tone === 'fail')
    const reduced = prefersReducedMotion()
    if (reduced) {
      setChecklist(previous => previous === null ? previous : { ...previous, phase: 'revealing', checks, revealed: checks.length, usable, paidAvailable: paid })
      await sleep(failIndex >= 0 ? FAIL_HOLD_MIN_MS : 120)
      if (runId.current !== run) return
    } else {
      setChecklist(previous => previous === null ? previous : { ...previous, phase: 'revealing', checks, revealed: 0, usable, paidAvailable: paid })
      // Stop at the first failed row; everything after it is already mapped to
      // `skipped`, so settling the list in one step dims only those trailing rows.
      const lastReveal = failIndex >= 0 ? failIndex : checks.length - 1
      for (let index = 0; index <= lastReveal; index += 1) {
        // The RPC has already returned; these varied gaps are purely the reveal.
        await sleep(index === 0 ? jitter(28, 24) : jitter(150, 110))
        if (runId.current !== run) return
        setChecklist(previous => previous === null ? previous : {
          ...previous,
          revealed: failIndex >= 0 && index === failIndex ? checks.length : index + 1,
        })
      }
      await sleep(failIndex >= 0 ? jitter(FAIL_HOLD_MIN_MS, FAIL_HOLD_SPREAD_MS) : jitter(300, 120))
      if (runId.current !== run) return
    }
    const leaveMs = reduced ? 0 : revealGuide ? jitter(350, 50) : CHECK_LEAVE_MS
    setChecklist(previous => previous === null ? previous : { ...previous, phase: 'leaving', leaveMs })
    await sleep(leaveMs)
    if (runId.current !== run) return
    setChecklist(null)
    if (revealGuide) {
      setReadyResultsOpen(false)
      setReadyView(true)
    }
  }

  const headerLabel = statusError ? '读取失败' : checking && checklist.phase === 'pending' ? '验证中' : label
  const headerTone = checking && checklist.phase === 'pending' ? 'neutral' : tone
  const results = validationChecks(save, validation)
  const resultsContent = <>
    <div className="fts-checks" role="list">
      {results.map(item => <CheckRow key={item.key} item={item} tone={item.tone} />)}
    </div>
    {validation?.testedAt && <div className="fts-check-time">测试时间：{new Date(validation.testedAt).toLocaleString()}</div>}
  </>
  const resultsPanel = <div className="ftshare-card ftshare-test-panel" aria-live="polite">{resultsContent}</div>
  const credentialForm = <>
    <label htmlFor="ftshare-api-key">FtShare Key</label>
    {status?.configured && <small>{status.writable ? '已保存' : '当前生效'}：{status.maskedValue ?? '••••••••'}{status.writable && '。将替换当前密钥。'}</small>}
    <input id="ftshare-api-key" className={highlight && !status?.configured ? 'ftshare-key-highlight' : undefined} type="password" value={draft} placeholder={status?.configured ? status.writable ? '输入新的 FtShare Key' : '只读' : '请输入 FtShare Key'} onChange={e => { setDraft(e.target.value); setKeyHint(null); setHighlight(false) }} disabled={disabled} autoComplete="new-password" maxLength={512} />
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
  </>
  const successSubtitle = hasGuideContent ? '选一个问题，点一下就会打开金融模式并填入输入框' : '回到对话界面，直接输入问题即可开始使用。'
  return <>
    <style>{API_KEY_CARD_CSS}</style>
    <section className="ftshare-settings" aria-label="FtShare 设置" aria-busy={busy || checking}>
    <header className="ftshare-section-head">
      <h2 className="ftshare-section-title">访问凭据</h2>
      <span className={`ftshare-section-state ftshare-state-${headerTone}`} role="status">{headerLabel}</span>
    </header>
    {keyHint !== null && <p className="ftshare-key-hint" role="status">{keyHint === 'missing' ? '请先配置 FtShare Key。' : '暂时无法读取 FtShare Key 状态，请稍后重试。'}</p>}
    {status && !status.writable && <p>当前来源为只读，可测试连接；修改密钥请到对应来源操作。</p>}
    {anchoredActive ? <div className={`ftshare-card fts-anchor-card is-${surfaceLayer}`}>
      <div className="fts-stage" ref={surfaceRef} aria-live="polite">
        <div ref={formLayerRef} className={`fts-stage-layer${surfaceLayer === 'form' ? ' is-active' : ''}`} data-layer="form">{credentialForm}</div>
        {checklist !== null && <div ref={checkLayerRef} className={`fts-stage-layer${surfaceLayer === 'check' ? ' is-active' : ''}${checklist.phase === 'leaving' && !checklist.usable ? ' is-leaving' : ''}${checklistFinished ? checklist.usable ? ' is-complete' : ' is-failed' : ''}`} data-layer="check">
          <ChecklistContent checklist={checklist} />
        </div>}
        <div ref={successLayerRef} className={`fts-stage-layer${surfaceLayer === 'success' ? ' is-active' : ''}`} data-layer="success">
          <div className="fts-success-head">
            <span className="fts-check" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path pathLength="1" d="m3 8.4 3.2 3.2L13 4.8" /></svg>
            </span>
            <div className="fts-success-copy">
              <p className="fts-guide-title" role="status">Key 已验证，可以开始提问了</p>
              <p className="fts-guide-sub">{successSubtitle}</p>
            </div>
            <button type="button" className="fts-link fts-results-toggle" aria-expanded={readyResultsOpen} onClick={() => setReadyResultsOpen(open => !open)}>
              <span>{readyResultsOpen ? '收起测试结果' : '查看测试结果'}</span>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
            </button>
          </div>
          {readyResultsOpen && <div className="fts-anchor-results" aria-live="polite">{resultsContent}</div>}
        </div>
      </div>
      {showDock && <div className={`fts-anchor-dock is-${dockMode}${dockWaiting ? ' is-waiting' : ''}`}>{guideContent}</div>}
    </div> : checklist !== null ? <div className={`ftshare-card ftshare-check-card is-${checklist.phase}${checklistFinished ? checklist.usable ? ' is-complete' : ' is-failed' : ''}`} aria-live="polite">
      <ChecklistContent checklist={checklist} />
    </div> : <>
    <div className="ftshare-card">{credentialForm}</div>
    {tested && <><button
      type="button"
      className={`ftshare-test-toggle ftshare-test-${failed ? 'warn' : 'ok'}`}
      aria-expanded={testResults.open}
      onClick={toggleTestResults}
    >
      <span>测试结果</span>
      <span className="ftshare-test-state">· {failed ? '验证失败' : validation?.status === 'partial' ? '连接正常' : validation?.status === 'limited' ? 'Key 有效，付费接口受限或暂不可用' : '已验证'}</span>
      <svg className="ftshare-test-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {testResults.open && resultsPanel}</>}
    </>}
    </section>
  </>
}
