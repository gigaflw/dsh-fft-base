import { FTSHARE_GATEWAY_UTM, type ProbeResult, type ValidationResult, type ValidationStatus } from './contract.js'
import type { FeatureLogger } from './logging.js'

/**
 * 探测基址：FtShare 网关现用域名（旧域已随 L11 下线）。
 * 以 `/` 结尾，下面按相对路径拼 `api/v1/...` 与 `api/v2/...`。
 */
const ORIGIN = 'https://ftai.chat/ftshare-gateway/'
const MAX_RESPONSE_BYTES = 128 * 1024
const DAY = 86_400_000
export const PROBE_TIMEOUT_MS = 8_000
/**
 * 两项固定探测：
 * - `daily` 先跑。带 Key 时它同时回答「服务在不在」与「Key 有没有被接受」；
 * - `historicalMinute` 只在 Key 被接受后跑，回答「分钟行情这个付费能力开没开」。
 *
 * 2026-12-11 实测：日 K 匿名可过、带非法 Key 返回 401 `api_key_malformed`；
 * 历史分钟匿名/免费档返回 403 `route_not_allowed`。所以 Key 有效性看 401，
 * 套餐档位看 403 的 `route_not_allowed`，两者不能混成一项。
 */
export const PROBE_CONTRACTS = {
  daily: 'api/v1/market/data/stock-candlesticks',
  historicalMinute: 'api/v2/market/data/stock_minutes',
} as const
const result = (status: ProbeResult['status'], message: string): ProbeResult => ({ status, message })
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const dailyParams = (now: number) => ({
  symbol: '600519.SH', interval_unit: 'day', adjust_kind: 'none',
  since_ts_millis: String(now - 30 * DAY), until_ts_millis: String(now), limit: '2',
})
// The server counts inclusive Beijing calendar dates, not elapsed days.
// A 24-hour window covers at most two dates; empty data still verifies auth.
const minuteParams = (now: number) => ({
  symbol: '600519.SH', interval_value: '1', adjust_kind: 'none',
  since_ts_millis: String(now - DAY), until_ts_millis: String(now), limit: '1',
})

/**
 * 把失败响应归类成用户能行动的原因。
 *
 * `upstreamCode` 是网关信封里的 `msg`（如 `route_not_allowed`、`api_key_malformed`），
 * 结构化且不会随中文文案变；文本正则只作旧接口的兜底。
 */
export function classifyFailure(code: number, text: string, upstreamCode?: string): ProbeResult {
  if (code === 400 || code === 422) return result('invalid_response', `检测请求参数被 FtShare 拒绝（错误码 ${code}），请更新插件；这不代表 Key 无效`)
  if (code === 429) return result('rate_limited', '请求受限，请稍后重试')
  if (code >= 500) return result('upstream_error', 'FtShare 服务暂时不可用')
  if (code === 401 || code === 403) {
    // 2026-12-11 实测：出口 IP 的匿名额度用尽后，连带格式非法 Key 的请求也会先收到
    // 这个码。它和 Key 无关，必须先于凭据/套餐判断，否则会误报「Key 无效」。
    if (upstreamCode === 'temporarily_banned' || /temporarily_banned|临时限制/i.test(text)) return result('rate_limited', '访问已被临时限制，请稍后重试')
    if (upstreamCode === 'route_not_allowed' || /route_not_allowed/i.test(text)) return result('permission_limited', '当前套餐未开通该接口')
    if (/quota|额度|配额/i.test(text)) return result('quota_exceeded', '接口额度不足，无法完成 Key 验证')
    if (/permission|权限|订阅|套餐|upgrade|plan/i.test(text)) return result('permission_denied', '接口权限不足，无法完成 Key 验证')
    if (/missing|required|未携带|缺少/i.test(text)) return result('auth_required', 'FtShare 未收到所需凭据')
    if (code === 403 && !/invalid|expired|malformed|无效|过期/i.test(text)) return result('permission_denied', '请求被拒绝，请检查 Key 或接口权限')
    return result('auth_failed', 'FtShare Key 未通过认证')
  }
  return result('invalid_response', `检测接口返回未识别的错误（错误码 ${code}），未能完成检测`)
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('empty_body')
  const reader = response.body.getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new Error('oversized_body') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return JSON.parse(new TextDecoder().decode(bytes))
}

/** 日志里的分项：一次请求属于哪一项，不因是否携带 Key 而错位。 */
type ProbeTarget = 'remote' | 'apiKey' | 'minutes'

/**
 * 一次探测的原始观测，`result` 给界面，其余字段只用于归因与日志。
 *
 * `reachable` 表示网关给出了可解析的应答（HTTP 4xx 也算：服务在，只是拒绝）；
 * 网络错误、超时、无法解析的响应都不是。
 */
interface Observation {
  result: ProbeResult
  reachable: boolean
  serverUnavailable: boolean
  httpStatus?: number
  upstreamCode?: string
}

/**
 * 一次固定探测。失败（发出过请求且没有通过）写一条 `warn`，字段固定：
 * `{ target, status, durationMs }` 加上有值时的 `{ httpStatus, upstreamCode }`。
 * `not_run` 不是探测失败；`permission_limited` 是正常档位结论，都不记（规格 §6/§7）。
 */
async function probe(target: ProbeTarget, path: string, params: Record<string, string>, key: string | undefined, parent: AbortSignal, fetcher: typeof fetch, now: number, logger?: FeatureLogger): Promise<Observation> {
  const url = new URL(path, ORIGIN)
  // 这里整段覆写 search，所以归因参数必须并进 params；放在 ORIGIN 上会被冲掉。
  url.search = new URLSearchParams({ ...params, ...FTSHARE_GATEWAY_UTM }).toString()
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const signal = AbortSignal.any([parent, timeout])
  const started = Date.now()
  const finish = (observation: Observation): Observation => {
    const { status } = observation.result
    if (status !== 'available' && status !== 'not_run' && status !== 'permission_limited') {
      logger?.warn('FtShare 探测未通过', {
        target, status, durationMs: Date.now() - started,
        ...(observation.httpStatus === undefined ? {} : { httpStatus: observation.httpStatus }),
        ...(observation.upstreamCode === undefined ? {} : { upstreamCode: observation.upstreamCode }),
      })
    }
    return observation
  }
  try {
    // Never forward a credential across a redirect.
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (key !== undefined) headers.FTSHARE_API_KEY = key
    // 匿名请求的 401/403 只能说明网关拒绝匿名访问，不能拿来指控 Key。
    const failure = (code: number, text: string, upstreamCode?: string): ProbeResult => key === undefined && (code === 401 || code === 403)
      ? result('upstream_error', '远端服务拒绝了连通性检查') : classifyFailure(code, text, upstreamCode)
    const response = await fetcher(url, { headers, redirect: 'error', signal })
    const httpStatus = response.status
    let payload: unknown
    try { payload = await readBoundedJson(response) } catch (error) {
      if (signal.aborted) throw error
      return finish({ result: failure(httpStatus, ''), reachable: false, serverUnavailable: httpStatus >= 500, httpStatus })
    }
    const text = isRecord(payload) ? String(payload.message ?? payload.msg ?? '') : ''
    const upstreamCode = isRecord(payload) && typeof payload.msg === 'string' ? payload.msg : undefined
    if (!response.ok) {
      return finish({
        result: failure(httpStatus, text, upstreamCode),
        reachable: true, serverUnavailable: httpStatus >= 500, httpStatus,
        ...(upstreamCode === undefined ? {} : { upstreamCode }),
      })
    }
    if (!isRecord(payload) || typeof payload.code !== 'number') return finish({ result: result('invalid_response', '接口响应格式异常'), reachable: false, serverUnavailable: false, httpStatus })
    if (payload.code !== 200) {
      return finish({
        result: failure(payload.code, text, upstreamCode),
        reachable: true, serverUnavailable: payload.code >= 500, httpStatus,
        ...(upstreamCode === undefined ? {} : { upstreamCode }),
      })
    }
    if (!Array.isArray(payload.data)) return finish({ result: result('invalid_response', '接口未返回 K 线数组'), reachable: false, serverUnavailable: false, httpStatus })
    // This checks service/authentication success, not market-data availability.
    // Empty holiday or post-close windows are successful responses too.
    return finish({ result: result('available', target === 'apiKey' ? 'FtShare Key 有效' : target === 'minutes' ? '付费接口可用' : '远端服务正常'), reachable: true, serverUnavailable: false, httpStatus })
  } catch {
    if (parent.aborted) return finish({ result: result('not_run', '测试已取消或凭据已变化'), reachable: false, serverUnavailable: false })
    if (timeout.aborted) return finish({ result: result('timeout', '连接超时，请稍后重试'), reachable: false, serverUnavailable: false })
    return finish({ result: result('network_error', '连接失败，请检查网络后重试'), reachable: false, serverUnavailable: false })
  }
}

/**
 * Two fixed, bounded requests at most: one authenticated daily-K probe that
 * decides service and Key validity together, then one minute-K probe that
 * decides whether the paid tier is open. No SDK, arbitrary URL, retries or
 * stored rows.
 *
 * 配置了 Key 时先跑日 K：带非法 Key 会得到 401，说明服务在、Key 不对；200 才继续
 * 验证分钟行情。未配置 Key 时退回匿名远端检查（401/403 不能用来指控 Key）。
 *
 * 三档结论：`passed`（Key 有效且分钟可用）、`limited`（Key 有效但分钟未开通/
 * 暂时无法确认）、`key_invalid`（401）。分钟接口的 403 不是 Key 失败——免费档本
 * 就不含历史分钟，它只影响分钟这一项。`partial` 只留给「未配置 Key」。
 */
export async function probeApiKey(key: string | undefined, signal: AbortSignal, fetcher: typeof fetch = fetch, now: number = Date.now(), logger?: FeatureLogger): Promise<ValidationResult> {
  const basic = await probe(key ? 'apiKey' : 'remote', PROBE_CONTRACTS.daily, dailyParams(now), key, signal, fetcher, now, logger)
  // 网关应答了 401/403/429，说明服务本身在；远端这一项只回答「服务在不在」。
  // 匿名请求的 401/403 已经被归为 upstream_error（拒绝匿名），保持原样。
  const remote = key !== undefined && basic.reachable && !basic.serverUnavailable ? result('available', '远端服务正常') : basic.result
  let apiKey: ProbeResult
  let minutes: ProbeResult
  let status: ValidationStatus
  if (!key) {
    apiKey = result('auth_required', '未配置 FtShare Key')
    minutes = result('not_run', '未配置 FtShare Key')
    status = remote.status === 'available' ? 'partial' : 'failed'
  } else if (basic.result.status === 'available') {
    apiKey = basic.result
    const observed = await probe('minutes', PROBE_CONTRACTS.historicalMinute, minuteParams(now), key, signal, fetcher, now, logger)
    minutes = observed.result.status === 'permission_limited' ? result('permission_limited', '免费档不含，付费档可用') : observed.result
    // 基础接口说 Key 有效、分钟接口却说凭据不通过：结果自相矛盾，不能挑一个信。
    if (minutes.status === 'auth_failed' || minutes.status === 'auth_required') status = 'failed'
    else if (minutes.status === 'available') status = 'passed'
    else status = 'limited'
  } else if (basic.result.status === 'auth_failed') {
    apiKey = basic.result
    minutes = result('not_run', 'Key 未通过认证，未验证付费接口')
    status = 'key_invalid'
  } else {
    // 只有明确的「凭据/权限/限流」结论才放进 Key 项；超时、网络和 5xx 无法判断 Key，
    // 保持 not_run，避免把服务故障说成 Key 问题。
    const judged = basic.result.status === 'permission_denied' || basic.result.status === 'permission_limited'
      || basic.result.status === 'rate_limited' || basic.result.status === 'quota_exceeded'
    apiKey = judged ? basic.result : result('not_run', '基础接口未通过，未验证 Key')
    minutes = result('not_run', '基础接口未通过，未验证付费接口')
    status = 'failed'
  }
  // 未通过时补一条稳定的汇总，便于日志导出后一眼看出三档结论（分项 warn 只有细节）。
  if (status !== 'passed' && status !== 'partial') logger?.warn('FtShare 验证未完全通过', { result: status, remote: remote.status, apiKey: apiKey.status, minutes: minutes.status })
  return { status, remote, apiKey, minutes, testedAt: new Date(now).toISOString() }
}
