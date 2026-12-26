import { type ApiKeySettings, type CredentialStatus, type ConfigureResult, type ValidationResult, normalizeApiKey, untested, FTSHARE_API_KEY_REF } from './contract.js'
import type { FeatureLogger } from './logging.js'
import { probeApiKey } from './probe.js'
import type { KeyAccessController } from '../key-access/controller.js'

export interface CredentialStore {
  resolve(): Promise<string | undefined>
  describe(): Promise<CredentialStatus>
  set(value: string): Promise<void>
  clear(): Promise<void>
}
export type Validator = (key: string | undefined, signal: AbortSignal) => Promise<ValidationResult>

/**
 * One Host instance owns validation state; the DSH provider owns all secrets.
 *
 * `logger` is optional so a directly constructed instance (tests, embeddings)
 * stays silent: the plugin entry passes `ctx.logger()` in through
 * `createApiKeyModule`. Fields never carry the Key or any token value.
 */
export function createApiKeySettings(store: CredentialStore, validator?: Validator, logger?: FeatureLogger, access?: KeyAccessController) {
  // 默认校验器 = 真实探测：只有这条路径才需要把 logger 传进 probe 记请求级失败。
  const validate: Validator = validator ?? ((key, signal) => probeApiKey(key, signal, fetch, Date.now(), logger))
  let revision = 0
  let fingerprint: string | undefined
  let validation = untested()
  let accessOverride: { hash: string; paid: boolean } | undefined
  let active: { revision: number; controller: AbortController; promise: Promise<ValidationResult> } | undefined
  let writes: Promise<unknown> = Promise.resolve()
  let reads: Promise<unknown> = Promise.resolve()
  let disposed = false
  const listeners = new Set<() => void>()
  function invalidate() {
    revision++
    fingerprint = undefined
    validation = untested()
    accessOverride = undefined
    active?.controller.abort()
    active = undefined
    for (const listener of listeners) {
      try { listener() } catch { /* Observers cannot turn a committed write into a failure. */ }
    }
  }
  const fingerprintOf = async (key: string): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))), b => b.toString(16).padStart(2, '0')).join('')
  /** Access bookkeeping is a side effect; it cannot undo committed credentials. */
  function safelyObserve(key: string | undefined, replaced = true): void {
    try { access?.observeKey(key, { replaced }) } catch (error) {
      logger?.warn('FtShare Key access observation deferred', { message: error instanceof Error ? error.message : String(error) })
    }
  }
  function current(readOnly = false): Promise<string | undefined> {
    const read = reads.then(async () => {
      while (true) {
        if (disposed) throw new Error('FtShare settings service is disposed')
        const started = revision
        const key = await store.resolve()
        const hash = key === undefined ? 'absent' : await fingerprintOf(key)
        if (started !== revision) continue
        // Passive guidance reads resolve the current Key but never touch
        // observation, fingerprint or validation state.
        if (readOnly) return key
        const replaced = fingerprint !== undefined && fingerprint !== hash
        // Observe only a read that is still current; a slow old read must not
        // revoke the replacement Key's confirmation written by another process.
        safelyObserve(key, replaced)
        if (replaced) invalidate()
        fingerprint = hash
        return key
      }
    })
    reads = read.catch(() => {})
    return read
  }
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const promise = writes.then(() => {
      if (disposed) throw new Error('FtShare settings service is disposed')
      return operation()
    })
    writes = promise.catch(() => {})
    return promise
  }
  async function write(value?: string) {
    if (!(await store.describe()).writable) throw new Error('当前配置来源为只读')
    const started = revision
    if (value === undefined) await store.clear()
    else await store.set(value)
    safelyObserve(value)
    // Also covers providers without update events. The credential write is
    // committed even if the optional access ledger cannot be updated.
    if (started === revision) invalidate()
  }
  function testSnapshot(key: string | undefined, expectedRevision: number): Promise<ValidationResult> {
    if (disposed || revision !== expectedRevision) return Promise.resolve(untested('superseded', '凭据已变化，请重新测试'))
    if (active?.revision === revision) return active.promise.then(value => structuredClone(value))
    const controller = new AbortController()
    const run = { revision, controller, promise: Promise.resolve(untested()) }
    run.promise = (async () => {
      let result: ValidationResult
      try { result = await validate(key, controller.signal) } catch {
        logger?.warn('FtShare 验证服务异常', { stage: 'validate', code: 'validator_failed' })
        result = { ...untested('not_run', '验证服务异常，请重试'), status: 'failed' }
      }
      try { if (!disposed) await current() } catch {
        logger?.warn('FtShare 凭据不可确认', { stage: 'resolve', code: 'credential_unavailable' })
        return { ...untested('not_run', '无法确认当前凭据，请重新测试'), status: 'failed' as const }
      }
      if (disposed || controller.signal.aborted || revision !== run.revision) return untested('superseded', '凭据已变化，旧测试结果已丢弃')
      const recorded = await recordValidation(structuredClone(result), key)
      validation = structuredClone(recorded)
      return recorded
    })().finally(() => { if (active === run) active = undefined })
    active = run
    return run.promise.then(value => structuredClone(value))
  }
  /**
   * Persist only definitive paid-entitlement conclusions for the tested Key.
   * Network failures, timeouts, throttling and inconclusive probes preserve a
   * prior confirmation; replacing/clearing a Key is handled by observeKey().
   */
  async function recordValidation(result: ValidationResult, key: string | undefined): Promise<ValidationResult> {
    if (access === undefined || key === undefined || result.status === 'not_run' || result.status === 'not_tested' || result.status === 'superseded') return result
    const paid = result.status === 'passed' && result.minutes?.status === 'available'
    const revoked = result.status === 'key_invalid'
      || result.apiKey.status === 'auth_failed' || result.apiKey.status === 'permission_denied' || result.apiKey.status === 'permission_limited'
      || result.minutes?.status === 'auth_failed' || result.minutes?.status === 'permission_denied' || result.minutes?.status === 'permission_limited'
    if (!paid && !revoked) return result
    const hash = await fingerprintOf(key)
    let syncFailed = false
    try { await access.noteValidation(key, paid) } catch (error) {
      syncFailed = true
      logger?.warn('FtShare Key access validation record failed', { message: error instanceof Error ? error.message : String(error) })
    }
    if (syncFailed || revoked) {
      // Keep the in-process access view consistent even when durable policy
      // storage is temporarily unavailable. A revoked Key never keeps paid UI;
      // a passed Key whose paid proof could not be saved reports a retryable
      // failure instead of claiming full entitlement.
      accessOverride = { hash, paid: false }
      if (syncFailed && paid) {
        return {
          ...result,
          status: 'failed',
          minutes: { status: 'local_error', message: 'Key 已验证，但付费权限确认未能保存，请重试' },
        }
      }
      return result
    }
    if (accessOverride?.hash === hash) accessOverride = undefined
    return result
  }
  const api: ApiKeySettings = {
    credentialRef: FTSHARE_API_KEY_REF,
    ...(access === undefined ? {} : { access }),
    async describe(options?: { readonly readOnly?: boolean }) {
      while (true) {
        // Passive observers still need the current Key fingerprint without
        // taking the ledger lock or changing in-process observation state.
        const key = options?.readOnly === true ? await current(true) : await current()
        const started = revision
        const { configured, writable, source } = await store.describe()
        if (started !== revision) continue
        const characters = Array.from(key ?? '')
        // Short/invalid keys must not be exposed in full by the suffix preview.
        const maskedValue = configured ? '••••••••' + (characters.length > 4 ? characters.slice(-4).join('') : '') : undefined
        let accessView
        if (access !== undefined) {
          try {
            // A passive read never updates the service's last fingerprint, so
            // compute the current one locally for the read-only access view.
            const viewFingerprint = options?.readOnly === true && key !== undefined ? await fingerprintOf(key) : (key === undefined ? undefined : fingerprint)
            accessView = options?.readOnly === true && typeof access.snapshotReadOnly === 'function'
              ? access.snapshotReadOnly(key !== undefined, viewFingerprint)
              : await access.snapshot(key !== undefined, viewFingerprint)
          } catch (error) {
            logger?.warn('FtShare Key access view unavailable', { message: error instanceof Error ? error.message : String(error) })
            // Fail closed for an unresolved access view while keeping a configured Key runnable.
            accessView = { freeRunAvailable: key !== undefined, paidConfirmed: false }
          }
        }
        if (accessView !== undefined && accessOverride !== undefined && key !== undefined && accessOverride.hash === (options?.readOnly === true ? await fingerprintOf(key) : fingerprint) && accessOverride.paid === false) {
          accessView = { ...accessView, paidConfirmed: false }
        }
        return { configured, writable, ...(source === undefined ? {} : { source }), ...(maskedValue === undefined ? {} : { maskedValue }), revision, validation: structuredClone(validation), ...(accessView === undefined ? {} : { access: accessView }) }
      }
    },
    resolve: current,
    async set(input) { const value = normalizeApiKey(input); await enqueue(() => write(value)) },
    async clear() { await enqueue(() => write()) },
    async createEnvironment(base = {}) {
      const env = { ...base }
      delete env[FTSHARE_API_KEY_REF]
      const key = await current()
      if (key !== undefined) env[FTSHARE_API_KEY_REF] = key
      return env
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async getValidationStatus() { await current(); return structuredClone(validation) },
    async testConnection() {
      await writes
      const key = await current()
      return testSnapshot(key, revision)
    },
    async configureAndTest(input): Promise<ConfigureResult> {
      let value: string
      try { value = normalizeApiKey(input) } catch {
        return { save: { status: 'failed', code: 'invalid_input', message: 'FtShare Key 格式不正确' }, validation: untested('not_run', '保存失败，未执行测试') }
      }
      const saved = await enqueue(async () => {
        try {
          if (!(await store.describe()).writable) return { code: 'read_only' as const }
          await write(value)
        } catch {
          logger?.warn('FtShare Key 保存失败', { code: 'save_failed' })
          return { code: 'save_failed' as const }
        }
        // Reading/testing can fail after a committed save. Preserve that fact.
        try {
          const key = await current()
          return { revision: key === value ? revision : -1, key }
        } catch { return { unavailable: true } }
      })
      if ('code' in saved) return {
        save: { status: 'failed', code: saved.code, message: saved.code === 'read_only' ? '当前配置来源为只读' : '保存失败，请重试' },
        validation: untested('not_run', '保存失败，未执行测试'),
      }
      if ('unavailable' in saved) return { save: { status: 'saved', message: '已保存到 DSH 凭据存储' }, validation: untested('not_run', '已保存，但无法读取生效凭据，请重试') }
      return { save: { status: 'saved', message: '已保存到 DSH 凭据存储' }, validation: await testSnapshot(saved.key, saved.revision) }
    },
  }
  return {
    api, invalidate,
    dispose() { disposed = true; active?.controller.abort(); active = undefined; listeners.clear() },
  }
}
