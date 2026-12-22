/**
 * 宿主平面（**全局**）入口：`provide('ftshareData')`。
 *
 * 为什么这一行必须挂在全局、而不是金融 preset 里：preset 内 `provide` 会直接抛
 * `Preset services require isolate realms`
 * （`@deepseek-ai/dsh-agent-preset-registry` 的 `mount.ts`，`mountPreset` 结尾的
 * `leakedServices` 检查）；而按提示加上 `isolate` 之后，服务会变成 preset 私有
 * 的隔离域，preset 之外的插件再也 `inject` 不到，公用底座就白叫了。所以：
 * **provider 全局，工具与投影钩子在 preset**（见 `./tools`、`./project`）。
 *
 * 载荷判定只有一条硬规则：`empty` 必须**正向证据**——已知数据容器存在且为空数组。
 * 成功信封里既没有行、也没有空容器证据时落 `failed`，绝不冒充「没有数据」（P8 的
 * 病根）；但非空载荷仍保留兜底（单对象/任意数组），避免把能用的接口判死。
 *
 * 凭据一律走 `ctx.ftshareSettings.apiKey.resolve()`，本包不读任何凭据文件。
 * @module @dsh-ft/dsh-fft-ftshare
 */

import type { Context, Logger } from '@deepseek-ai/cordis'

/**
 * 本包对设置服务的**最小结构需求**：只要一个能重取 API Key 的命名空间。
 *
 * 不 import `@dsh-ft/dsh-fft-settings` 的类型是刻意的：底座与数据层各自独立发版，
 * 少一条依赖边就少一个发布顺序约束。`ctx.ftshareSettings` 在运行期由设置插件
 * `provide`，这里的公开面与它保持一致；设置服务缺席时 `inject` 不会挂载本行。
 */
declare module '@deepseek-ai/cordis' {
  interface Context {
    ftshareSettings?: {
      apiKey: {
        resolve(): Promise<string | undefined>
        access?: FtshareAccessGate
      }
    }
  }
}

import {
  FTSHARE_DATA_SERVICE,
  FTSHARE_KEY_REQUIRED_CODE,
  FTSHARE_KEY_REQUIRED_MESSAGE,
  FTSHARE_CREDENTIAL_UNAVAILABLE_CODE,
  FTSHARE_CREDENTIAL_UNAVAILABLE_MESSAGE,
  type FtshareCallResult,
  type FtshareCallState,
  type FtshareDataService,
  type FtshareNotice,
  type FtshareToolInfo,
  type FtshareTurnRef,
} from './contract.js'
import { asText, classifyFailure, fingerprintOf, isRecord, permissionNoticeFromPayload, stringifyQuietly } from './errors.js'
import { rowsOf } from './rows.js'
import { statusStore, type FailureStore } from './status.js'
import { createFtshareTransport, FTSHARE_GATEWAY_ENDPOINT, type FtshareTransport } from './transport.js'

export * from './contract.js'
export { FTSHARE_GATEWAY_ENDPOINT } from './transport.js'
export { statusStore } from './status.js'

/** Cordis 插件名。 */
export const name = '@dsh-ft/dsh-fft-ftshare'

/** 凭据来自设置服务；缺这一项本行挂起等待，属刻意的 fail-loud。 */
export const inject = ['ftshareSettings']

/** 本行发布的服务名。 */
export const provide = [FTSHARE_DATA_SERVICE]

/**
 * cordis 把 `provide` 混在 `ctx` 上，其类型来自 cordis 内部的**相对路径**模块增强
 * （`declare module './context.ts'`）。本包开着 `declaration: true` 时 TypeScript
 * 解析不到这类相对增强（实测：去掉 `declaration` 才看得到 `ctx.provide`），所以
 * 这里把要用到的那一个重载显式写出来。签名抄自 `@deepseek-ai/cordis` 的
 * `reflect.d.ts`，运行时调用与设置服务里的 `ctx.provide(...)` 完全一致。
 */
interface ProviderHost extends Context {
  provide(name: string, value?: unknown): () => void
}

/** 宿主行的可选配置。 */
export interface FtshareDataConfig {
  /** 覆盖网关地址；默认 {@link FTSHARE_GATEWAY_ENDPOINT}。 */
  endpoint?: string
  /** MCP 客户端自称的名字，只影响上游日志。 */
  clientName?: string
}

/** 建服务所需的依赖，全部可注入，便于测试。 */
export interface FtshareDataServiceOptions {
  /** 传输层；测试注入假实现即可完全不联网。 */
  transport: FtshareTransport
  /** 具名 logger。 */
  logger?: Logger
  /** 时钟，测试用来固定 `source.fetchedAt`。 */
  now?: () => Date
  /** 失败账本；缺省用进程级实例，测试传隔离实例。 */
  statusStore?: FailureStore
  /** Host-side Key access gate; absent only in standalone/bare embeddings. */
  accessGate?: FtshareAccessGate
}

/** Structural slice of the settings host's Key-access ledger. */
export interface FtshareAccessGate {
  authorize(input?: { readonly turn?: FtshareTurnRef }): Promise<{
    allowed: boolean
    keyed: boolean
    protectedTurn?: boolean
    keyFingerprint?: string
    /** Credential unavailable locally; distinct from a confirmed Key requirement. */
    unavailable?: boolean
    /** Exact resolved credential to send on an allowed call. */
    credential?: { key?: string }
  }>
  recordOutcome(outcome: {
    keyed: boolean
    ok: boolean
    state: FtshareCallState
    code?: string
    keyFingerprint?: string
    transient?: boolean
  }): Promise<void>
  turnForAgent(agentId: string | undefined): FtshareTurnRef | undefined
}

/**
 * 载荷里当「明细容器」看待的键，按优先级排列。
 *
 * 这个列表只用于**读容器**：非空时仍允许兜底（单对象/任意数组），但「空」必须来自
 * 列表里的容器为空数组——否则无法区分「真的没有」和「形状变了」。
 */
const PAYLOAD_KEYS = ['data', 'rows', 'items', 'records', 'list', 'result', 'payload', 'response'] as const

/** 只描述调用本身、不含事实的键；判断「是否存在事实」与「是不是一行」时忽略。 */
const ENVELOPE_KEYS = new Set(['ok', 'success', 'cached', 'metadata', 'message', 'error', 'code', 'status', 'request_id', 'permission', 'permissions', 'source'])

/** 载荷递归深度上限。真实载荷最多见到「两层对象套数组」，5 留了两倍余量。 */
const MAX_PAYLOAD_DEPTH = 5

/** 一次成功载荷的观测结果。 */
export interface PayloadObservation {
  /** 明细行；`available` 的依据。 */
  rows: Record<string, unknown>[]
  /** 已知数据容器存在且为空数组：这是 `empty` 的唯一正向证据。 */
  emptyEvidence: boolean
  /** 顶层键，用于未识别载荷的诊断。 */
  keys: string[]
  /** 成功信封里既没有行、也没有空证据。 */
  unrecognized: boolean
}

/**
 * 值里是否还有**非空**数组（可跳过给定键）。
 *
 * 空数组不可能藏着行，所以它不算证据：`{code, name, tags: []}` 仍然是一行数据。
 * @param value - 候选值。
 * @param skip - 判断某个键是否跳过（信封键 / 已看过的容器键）。
 * @param depth - 当前深度。
 * @returns 存在非空数组时 true。
 */
/** 深扫的深度上限；比 {@link MAX_PAYLOAD_DEPTH} 深得多，正常载荷不会触底。 */
const MAX_SCAN_DEPTH = 32

function hasArrayDeep(value: unknown, skip: (key: string) => boolean, depth = 0): boolean {
  if (depth > MAX_SCAN_DEPTH) return false
  if (Array.isArray(value)) return value.length > 0
  if (!isRecord(value)) return false
  return Object.entries(value).some(([key, field]) => !skip(key) && hasArrayDeep(field, skip, depth + 1))
}

/**
 * 记录的对象字段（任意层级）里是否藏着非空数组。
 *
 * 直接挂在记录上的数组不算——那些会被渲染成 JSON 字段，不会丢；藏在对象里的
 * 数组才说明「真正的行在更深的地方」，这时把整条记录压成一行只会产出一行垃圾。
 * @param value - 候选记录。
 * @returns 存在时 true。
 */
function hasArrayUnderObject(value: Record<string, unknown>): boolean {
  const skipEnvelope = (key: string): boolean => ENVELOPE_KEYS.has(key)
  return Object.entries(value).some(([key, field]) =>
    !ENVELOPE_KEYS.has(key) && isRecord(field) && hasArrayDeep(field, skipEnvelope))
}

/**
 * 观测上游载荷：只回答「有没有行」「空有没有证据」「是不是不认识」。
 *
 * 规则：数组本身是行；已知容器里的非空数组（含标量）是行；任意数组键里的**记录**
 * 是行；叶子记录本身就是一行；全部容器为空且外面没藏数组时才算 `emptyEvidence`；
 * 其余（含「行藏在对象深处」）一律 `unrecognized`，不编造行。
 * @param value - 上游结构化载荷。
 * @param depth - 当前递归深度（内部用）。
 * @returns 观测结果。
 */
export function observePayload(value: unknown, depth = 0): PayloadObservation {
  if (Array.isArray(value)) {
    return { rows: rowsOf(value), emptyEvidence: value.length === 0, keys: [], unrecognized: false }
  }
  if (!isRecord(value)) return { rows: [], emptyEvidence: false, keys: [], unrecognized: true }
  const keys = Object.keys(value)
  const isPayloadKey = (key: string): boolean => (PAYLOAD_KEYS as readonly string[]).includes(key)
  // 空容器不遮蔽兄弟：`{data: [], rows: [...]}` 有数据，必须判有数据。
  let emptyCandidate = false
  // 容器给了元素却全都不是数据（`[null]`、`['']`）：既不算 empty，也不许再编造行。
  let unusableRows = false
  if (depth < MAX_PAYLOAD_DEPTH) {
    for (const key of PAYLOAD_KEYS) {
      if (!(key in value)) continue
      const child = value[key]
      if (Array.isArray(child)) {
        if (child.length === 0) {
          emptyCandidate = true
          continue
        }
        const rows = rowsOf(child)
        if (rows.length > 0) return { rows, emptyEvidence: false, keys, unrecognized: false }
        unusableRows = true
        continue
      }
      if (isRecord(child)) {
        const nested = observePayload(child, depth + 1)
        if (nested.rows.length > 0) return { ...nested, keys }
        // 认不出的嵌套容器不是「不可用元素」：`{data: [], result: {}}` 仍然是 empty。
        if (nested.emptyEvidence) emptyCandidate = true
      }
    }
  }
  // 非空兜底：任意数组键里的**记录**行。标量数组只认容器与顶层——否则 `tags` /
  // `warnings` 这类辅助数组会被当成数据行，把真正的字段挤掉。
  for (const [key, candidate] of Object.entries(value)) {
    if (ENVELOPE_KEYS.has(key) || !Array.isArray(candidate)) continue
    const rows = candidate.filter(isRecord)
    if (rows.length > 0) return { rows, emptyEvidence: false, keys, unrecognized: false }
  }
  // 空证据优先于单对象兜底：`{data: [], name: 'x'}` 是「没有数据」，不是「一行 name」。
  // 直接挂在记录上的辅助数组（`warnings` / `columns`）不阻断 empty——它们不是行。
  if (emptyCandidate && !unusableRows && !hasArrayUnderObject(value)) {
    return { rows: [], emptyEvidence: true, keys, unrecognized: false }
  }
  // 单对象返回值也是一行——只要没有对象字段里藏着数组。
  const meaningful = keys.filter(key => !ENVELOPE_KEYS.has(key) && !isPayloadKey(key) && !Array.isArray(value[key]))
  if (!unusableRows && meaningful.length > 0 && !hasArrayUnderObject(value)) {
    return { rows: [value], emptyEvidence: false, keys, unrecognized: false }
  }
  return { rows: [], emptyEvidence: false, keys, unrecognized: true }
}

/**
 * 从任意上游载荷里找出明细行（`observePayload` 的兼容薄包装）。
 * @param value - 上游结构化载荷。
 * @returns 明细行；空数组表示没有行（**不**代表 `empty`，见 `observePayload`）。
 */
export function normalizeRows(value: unknown): Record<string, unknown>[] {
  return observePayload(value).rows
}

/**
 * 未识别载荷的提示：这是本地事实（上游成功了，但我们读不出数据容器），不是上游原文。
 * @param value - 上游结构化载荷。
 * @param keys - 顶层键。
 * @returns 失败提示。
 */
function unrecognizedPayloadNotice(value: unknown, keys: string[]): FtshareNotice {
  const raw = stringifyQuietly(value) ?? ''
  return {
    message: `上游返回成功，但没有可识别的数据容器（顶层键：${keys.join('、') === '' ? '无' : keys.join('、')}）`,
    retryable: false,
    upstream: {
      raw: raw.slice(0, 2048),
      fingerprint: fingerprintOf(undefined, undefined, `unrecognized|${keys.slice().sort().join(',')}`),
    },
  }
}

/**
 * 记一次失败到账本，并按指纹节流日志：首次带原文，之后每 100 次带一次计数。
 *
 * 线上同一个 429 一天能打几千行（日志里 5835/11653 行是同一个指纹），节流的依据是
 * 指纹本身，不是「这条日志重不重复」。
 * @param logger - 具名 logger。
 * @param store - 失败账本。
 * @param tool - 上游接口名。
 * @param state - 结局。
 * @param notice - 提示。
 * @param durationMs - 本次耗时。
 */
function recordFailure(logger: Logger | undefined, store: FailureStore, tool: string, state: FtshareCallState, notice: FtshareNotice, durationMs: number): void {
  const fingerprint = notice.upstream?.fingerprint ?? fingerprintOf(undefined, notice.code, notice.message)
  const message = notice.upstream?.raw ?? notice.message
  const { record, isNew } = store.recordFailure({
    fingerprint,
    tool,
    state: state === 'denied' ? 'denied' : 'failed',
    ...notice.code !== undefined ? { code: notice.code } : {},
    ...notice.upstream?.status !== undefined ? { status: notice.upstream.status } : {},
    message,
    durationMs,
  })
  if (logger === undefined) return
  if (isNew) {
    logger.warn('ftshare.call_classified', {
      tool,
      state,
      ...notice.code !== undefined ? { code: notice.code } : {},
      ...notice.upstream?.status !== undefined ? { status: notice.upstream.status } : {},
      fingerprint,
      durationMs,
      count: record.count,
      message: message.slice(0, 1000),
    })
  } else if (record.count % 100 === 0) {
    logger.warn('ftshare.call_classified', {
      tool,
      state,
      ...notice.code !== undefined ? { code: notice.code } : {},
      ...notice.upstream?.status !== undefined ? { status: notice.upstream.status } : {},
      fingerprint,
      durationMs,
      count: record.count,
    })
  }
}

/**
 * 上游接口清单的缓存时长。清单一天最多变几次，而目录产物是发版时生成的，运行期
 * 只用来回答「这个接口名上游认不认」，所以短缓存足够。
 */
const TOOLS_TTL_MS = 5 * 60_000

/**
 * 建一个 `ctx.ftshareData`。
 * @param options - 见 {@link FtshareDataServiceOptions}。
 * @returns 服务实现；`call` 不抛异常，失败走 `state`/`notice`。
 */
export function createFtshareDataService(options: FtshareDataServiceOptions): FtshareDataService {
  const now = options.now ?? (() => new Date())
  const store = options.statusStore ?? statusStore
  const gate = options.accessGate
  let cache: { tools: readonly FtshareToolInfo[]; at: number } | undefined

  return {
    async call(interfaceName, args = {}, callOptions): Promise<FtshareCallResult> {
      const source = { name: 'FTShare' as const, fetchedAt: now().toISOString() }
      const startedAt = Date.now()
      let keyed = false
      let keyFingerprint: string | undefined
      let credential: { key?: string } | undefined
      let credentialUnavailable = false
      let authorizationUnavailable = false
      if (gate !== undefined) {
        let allowed = false
        try {
          const authorization = await gate.authorize(callOptions?.turn === undefined ? undefined : { turn: callOptions.turn })
          allowed = authorization.allowed
          keyed = authorization.keyed
          keyFingerprint = authorization.keyFingerprint
          credential = authorization.credential
          authorizationUnavailable = authorization.unavailable === true
        } catch (error) {
          // A configured gate that cannot decide is never permission to call
          // the gateway. Only a genuinely absent gate uses the compatibility path.
          options.logger?.warn('ftshare.key_gate_unavailable', { message: error instanceof Error ? error.message : String(error) })
          allowed = false
        }
        if (!allowed) {
          credentialUnavailable = authorizationUnavailable
          return {
            ok: false,
            state: 'denied',
            rows: [],
            notice: credentialUnavailable
              ? { code: FTSHARE_CREDENTIAL_UNAVAILABLE_CODE, message: FTSHARE_CREDENTIAL_UNAVAILABLE_MESSAGE, retryable: true }
              : { code: FTSHARE_KEY_REQUIRED_CODE, message: FTSHARE_KEY_REQUIRED_MESSAGE, retryable: false },
            source,
          }
        }
      }
      const settle = async (result: FtshareCallResult): Promise<FtshareCallResult> => {
        if (gate !== undefined) {
          try {
            const notice = result.notice
            const diagnostic = `${notice?.code ?? ''} ${notice?.upstream?.raw ?? ''}`.toLowerCase()
            const transient = notice?.upstream?.status === 429 || /temporarily_banned|rate.?limit|too.?many|quota|临时限制|限流|配额/.test(diagnostic)
            await gate.recordOutcome({
              keyed, ok: result.ok, state: result.state,
              ...(notice?.code === undefined ? {} : { code: notice.code }),
              ...(keyFingerprint === undefined ? {} : { keyFingerprint }),
              ...(transient ? { transient: true } : {}),
            })
          } catch (error) {
            options.logger?.warn('ftshare.key_access_record_failed', { message: error instanceof Error ? error.message : String(error) })
          }
        }
        return result
      }
      try {
        const { value } = await options.transport.call(interfaceName, args, { ...callOptions, ...(credential === undefined ? {} : { credential }) })
        const observation = observePayload(value)
        if (observation.rows.length > 0) return await settle({ ok: true, state: 'available', rows: observation.rows, source })
        // 成功信封 + 显式权限标记 = denied，不是没有数据。这是 P8 的第二种形态。
        const gated = permissionNoticeFromPayload(interfaceName, value)
        if (gated !== undefined) {
          recordFailure(options.logger, store, interfaceName, 'denied', gated, Date.now() - startedAt)
          return await settle({ ok: false, state: 'denied', rows: [], notice: gated, source })
        }
        if (observation.emptyEvidence) return await settle({ ok: true, state: 'empty', rows: [], source })
        const notice = unrecognizedPayloadNotice(value, observation.keys)
        recordFailure(options.logger, store, interfaceName, 'failed', notice, Date.now() - startedAt)
        return await settle({ ok: false, state: 'failed', rows: [], notice, source })
      } catch (error) {
        const { state, notice } = classifyFailure(error, interfaceName)
        recordFailure(options.logger, store, interfaceName, state, notice, Date.now() - startedAt)
        return await settle({ ok: false, state, rows: [], notice, source })
      }
    },

    async listTools(): Promise<readonly FtshareToolInfo[]> {
      if (cache !== undefined && Date.now() - cache.at < TOOLS_TTL_MS) return cache.tools
      try {
        const tools = await options.transport.listTools()
        cache = { tools, at: Date.now() }
        // 目录漂移：随包快照 vs 上游实时清单的规范化哈希，不一致就留痕。
        store.recordCatalog(tools)
        const observation = store.snapshot().catalog
        if (observation.changed === true) {
          options.logger?.warn('ftshare.catalog_changed', {
            shippedCount: observation.shippedCount,
            liveCount: observation.liveCount,
            shippedHash: observation.shippedHash,
            liveHash: observation.liveHash,
          })
        }
        return tools
      } catch (error) {
        // 清单是增强信息，不该让调用方拿到异常；失败就退回上一次的清单。
        options.logger?.warn('ftshare.list_tools_failed', { message: error instanceof Error ? error.message : String(error) })
        return cache?.tools ?? []
      }
    },
  }
}

/**
 * 取一次凭据。设置服务缺失或读取抛错都不让整行崩掉：返回 undefined，网关会以
 * 「未携带 API Key」给出可诊断的拒绝。
 * @param ctx - 宿主上下文。
 * @param logger - 具名 logger。
 * @returns API Key，或 undefined。
 */
async function resolveApiKey(ctx: Context, logger: Logger): Promise<string | undefined> {
  const apiKey = ctx.ftshareSettings?.apiKey
  if (apiKey === undefined) {
    logger.warn('ftshare.api_key_namespace_missing', { message: '设置服务未注册 API Key 命名空间，FTShare 取数将不可用' })
    return undefined
  }
  try {
    return asText(await apiKey.resolve())
  } catch (error) {
    logger.warn('ftshare.api_key_resolve_failed', { message: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}

/**
 * 注册 `ctx.ftshareData`。
 * @param ctx - 宿主上下文；必须是全局（根 loader）子树，preset 子树会抛错。
 * @param config - 可选配置。
 */
export function apply(ctx: Context, config?: FtshareDataConfig): void {
  const logger = ctx.logger('dsh-fft-ftshare')
  const transport = createFtshareTransport({
    endpoint: config?.endpoint,
    clientName: config?.clientName,
    resolveApiKey: () => resolveApiKey(ctx, logger),
    logger,
  })
  const host = ctx as ProviderHost
  host.provide(FTSHARE_DATA_SERVICE, createFtshareDataService({
    transport,
    logger,
    accessGate: {
      authorize: async input => {
        let key: string | undefined
        try {
          const apiKey = ctx.ftshareSettings?.apiKey
          if (apiKey === undefined) {
            logger.warn('ftshare.api_key_namespace_missing', { message: '设置服务未注册 API Key 命名空间，FTShare 取数将不可用' })
            return { allowed: false, keyed: false, unavailable: true }
          }
          // Resolve exactly once per call. The resolved credential is both
          // fingerprinted for policy and forwarded verbatim to the transport.
          key = asText(await apiKey.resolve())
        } catch (error) {
          logger.warn('ftshare.api_key_resolve_failed', { message: error instanceof Error ? error.message : String(error) })
          return { allowed: false, keyed: false, unavailable: true }
        }
        const access = ctx.ftshareSettings?.apiKey.access
        const authInput = { ...(input ?? {}), resolvedKey: key === undefined ? null : key }
        if (access === undefined) {
          return key === undefined
            ? { allowed: true, keyed: false, credential: {} }
            : { allowed: true, keyed: true, credential: { key } }
        }
        const authorization = await access.authorize(authInput)
        // Keep the secret out of the policy controller; only the wrapper hands
        // it to the transport after the controller has bound its fingerprint.
        return { ...authorization, credential: key === undefined ? {} : { key } }
      },
      recordOutcome: async outcome => {
        const access = ctx.ftshareSettings?.apiKey.access
        if (access !== undefined) await access.recordOutcome(outcome)
      },
      turnForAgent: agentId => ctx.ftshareSettings?.apiKey.access?.turnForAgent(agentId),
    },
  }))
}
