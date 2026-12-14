/**
 * 网关新基址的连通性自检（问题 L11）。
 *
 * 设置页与 FTShare 底座都改指 `ftai.chat/ftshare-gateway` 后，四条对外面必须
 * 各自可达：MCP 会话 `/mcp`、日 K 探测 `/api/v1`、分钟探测 `/api/v2`、接口文档
 * `/doc`。旧域下线前先跑这一条，避免「单测都过、真实地址已不可用」。
 *
 * 用法：`node scripts/check-gateway.mjs`
 * 说明：要联网，所以不在 `pnpm test` 里；发版前（改了基址，或怀疑网关路由
 * 变动时）人工跑一次。判定只看「服务在不在」：401/403/400 都算可达，只有
 * 连不通、404 和 5xx 算失败。
 */
import assert from 'node:assert/strict'

const ORIGIN = 'https://ftai.chat/ftshare-gateway'
const TIMEOUT_MS = 20_000
/** 404 之外的服务端拒绝都说明路由在：用户没带 Key 时这是预期结果。 */
const REACHABLE_STATUSES = new Set([200, 400, 401, 403, 429])

const DAY = 86_400_000
const now = Date.now()

/** 取一段有界的 JSON 应答，失败时把状态码带进错误。 */
async function request(path, init, expect) {
  const response = await fetch(`${ORIGIN}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  const text = await response.text()
  assert.ok(expect(response.status), `${path} 返回 ${response.status}，不是预期可达状态`)
  return { status: response.status, text }
}

const results = []

// 1. `/doc`：文档页必须真的返回文档。
{
  const { status } = await request('/doc/p/owq0364i', { headers: { Accept: 'text/html' } }, code => code === 200)
  results.push(['/doc', `${status} 文档可读`])
}

// 2. `/api/v1`：匿名日 K 本来就开，用与设置页探测相同的参数核对。
{
  const query = new URLSearchParams({
    symbol: '600519.SH', interval_unit: 'day', adjust_kind: 'none',
    since_ts_millis: String(now - 30 * DAY), until_ts_millis: String(now), limit: '2',
  })
  const { status, text } = await request(`/api/v1/market/data/stock-candlesticks?${query}`, { headers: { Accept: 'application/json' } }, code => REACHABLE_STATUSES.has(code))
  assert.equal(status, 200, `匿名日 K 应可直接读取，实际 ${status}：${text.slice(0, 200)}`)
  results.push(['/api/v1', `${status} 匿名日 K 可读`])
}

// 3. `/api/v2`：分钟行情是套餐能力，匿名被拒也要看到网关信封而不是 404。
{
  const query = new URLSearchParams({
    symbol: '600519.SH', interval_value: '1', adjust_kind: 'none',
    since_ts_millis: String(now - DAY), until_ts_millis: String(now), limit: '1',
  })
  const { status, text } = await request(`/api/v2/market/data/stock_minutes?${query}`, { headers: { Accept: 'application/json' } }, code => REACHABLE_STATUSES.has(code))
  assert.ok(text.includes('"code"'), `分钟接口应返回网关信封，实际：${text.slice(0, 200)}`)
  results.push(['/api/v2', `${status} 网关路由在（套餐限制另算）`])
}

// 4. `/mcp`：一次 initialize 握手，确认 StreamableHTTP 入口还在。
{
  const { status, text } = await request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dsh-fft-check', version: '0.0.0' } },
    }),
  }, code => code === 200)
  assert.ok(text.includes('"result"') && text.includes('protocolVersion'), `MCP 握手应答异常：${text.slice(0, 200)}`)
  results.push(['/mcp', `${status} MCP 握手成功`])
}

for (const [surface, outcome] of results) console.log(`${surface}\t${outcome}`)
console.log(`gateway check: ${ORIGIN} 四条对外面均可达`)
