/**
 * 投影面的证据。
 *
 * 断言的不是「函数能跑」，而是四件事：
 * 1. **修复前**的摘要行长什么样（`fetch_candles · 600519.XSHG · 220 bars`），**修复后**长什么样；
 * 2. 明细真的被投影出来了（收盘价、自选明细），而摘要里根本没有；
 * 3. 空结果写成「无数据」而不是 `0`（P8 的形态），形状不符时**原样放行**；
 * 4. 三个 FTShare wrapper（`security_intelligence` / `market_pulse` /
 *    `market_board_detail`）不再由本行接管——它们由 `./mask` 从模型可见面掩掉。
 *
 * fixture 的形状抄自 `@ftshare-lab/dsh-kline` 的真实载荷。
 */
import assert from 'node:assert/strict'
import {
  apply,
  isProjectedTool,
  mcpToolNameOf,
  projectContent,
  renderCallResult,
  renderGenericPayload,
  renderProjection,
} from '../lib/project.js'

/** 修复前模型看到的那一行（`server.py` 里 `fetch_candles` 的摘要）。 */
const BEFORE_TEXT = 'fetch_candles · 600519.XSHG · 220 bars · source=ftshare'

/** 保留工具的真实形状载荷：标量 + 数组。 */
const CANDLES = {
  ok: true,
  cached: false,
  symbol: '600519.XSHG',
  interval: 'day',
  count: 220,
  source: { name: 'FTShare', status: 'retrieved', updated_at: '2026-10-13 06:00 UTC' },
  rows: [
    { time: 1790000000, close: 1274.89 },
    { time: 1790086400, close: 1270.1 },
  ],
}

const PUBLIC_NAME = 'mcp__dsh-kline__fetch_candles'

// —— 修复前的现场：摘要里只有条数，明细一个字都没有 ——
assert.equal(mcpToolNameOf(PUBLIC_NAME).tool, 'fetch_candles')
assert.ok(BEFORE_TEXT.includes('220 bars'), '修复前的摘要必须包含裸计数才能作为对照')
assert.ok(!BEFORE_TEXT.includes('1274.89'), '修复前的摘要里不该有收盘价')

// —— 修复后的对照 ——
const after = renderProjection(PUBLIC_NAME, { content: [{ type: 'text', text: BEFORE_TEXT }], structuredContent: CANDLES })
assert.ok(after, '真实形状的载荷必须渲染出内容')
assert.ok(after.includes('symbol：600519.XSHG'), '标量字段必须完整渲染')
assert.ok(after.includes('close 1274.89'), '非情报卡片形状的行也要如实摊开')
assert.ok(after.includes('rows（2 条）'), '数组必须摊开')
assert.ok(after.includes('数据源 FTShare · 2026-10-13 06:00 UTC'), '出处必须带上')
assert.ok(!after.includes('220 bars'), '投影结果里不该出现裸计数摘要')
// —— 空结果写「无数据」而不是 0（P8）——
assert.equal(renderGenericPayload({ ok: true, data: [] }), 'data：无数据', '空数组写「无数据」而不是 0')
assert.equal(renderGenericPayload({ ok: true, items: [] }), 'items：无数据', '空数组写「无数据」，不写 0')
assert.ok(!renderGenericPayload({ ok: true, items: [] }).includes('=0'))
console.log('[投影对照] 修复前：', BEFORE_TEXT)
console.log('[投影对照] 修复后：\n' + after)

// —— 一个上限：按字节预算整行截断，先报数据量，再报已给到哪 ——
const BUDGET = 12 * 1024
const byteLength = text => new TextEncoder().encode(text).length
const rowLines = text => text.split('\n').filter(line => /^\d+\. /u.test(line)).length

const small = renderGenericPayload({ ok: true, rows: Array.from({ length: 20 }, (_, index) => ({ time: index, close: 1000 + index })) })
assert.ok(small.includes('rows（20 条）'), '数组条数要报全')
assert.equal(rowLines(small), 20, '没超预算就不许按条数砍')
assert.ok(!small.includes('已截断'), '没超预算就不该出现截断说明')

const big = renderGenericPayload({ ok: true, rows: Array.from({ length: 2000 }, (_, index) => ({ time: index, close: 1000 + index })) })
assert.ok(byteLength(big) <= BUDGET, `截断后必须落在预算内（实际 ${byteLength(big)}）`)
assert.ok(rowLines(big) > 100 && rowLines(big) < 2000, '截断后仍要给足正文')
assert.ok(big.includes('全文'), '截断说明要报数据量')
assert.ok(big.includes('成批取数建议用官方 Python SDK ftshare'), '截断说明要指向官方 SDK')
assert.ok(!/次调用/u.test(big), '不估算还要几次调用')

// —— 单行就超预算：行内截断，绝不得到 0 行 ——
const giant = renderGenericPayload({ ok: true, rows: [{ note: 'x'.repeat(40000) }] })
assert.ok(giant.includes('单行字段过大已截断'), '单行超预算要在末尾说明里讲清原因')
assert.ok(giant.includes('官方 Python SDK ftshare'), '单行超预算也要指向官方 SDK')
assert.ok(giant.split('\n')[1].endsWith('…'), '行内只留省略号，原因放到末尾')
assert.ok(!giant.includes('该行过长'), '行内不再重复原因')
assert.ok(byteLength(giant) <= BUDGET, '行内截断后仍要落在预算内')
assert.equal(rowLines(giant), 1, '行内截断也必须保留一行')

// —— 工具结果走同一个预算：头尾不截，正文按行截，说明报「本次 N 行」——
const manyRows = Array.from({ length: 500 }, (_, i) => ({ trade_date: 20260101 + i, broker: '某券商研究部', stock_code: '600519' }))
const many = renderCallResult('公告（按日期）', 'ft_v1_report_announcements_list', {
  ok: true,
  state: 'available',
  rows: manyRows,
  source: { name: 'FTShare', fetchedAt: '2026-12-07T00:00:00Z' },
})
assert.ok(byteLength(many) <= BUDGET, `工具结果也要落在预算内（实际 ${byteLength(many)}）`)
assert.ok(many.includes('本次 500 行'), '截断说明要报总行数')
assert.ok(/已显示前 \d+ 行/u.test(many), '截断说明要报已给到哪')
assert.ok(many.includes('成批取数建议用官方 Python SDK ftshare'), '截断说明要指向官方 SDK')
assert.ok(many.trimEnd().split('\n').at(-1).includes('数据源 FTShare'), '数据来源行不许被截掉')
assert.equal(many.split('\n')[0], '公告（按日期）（ft_v1_report_announcements_list）：可用', '标题行不许被截掉')

const few = renderCallResult('公告（按日期）', 'ft_v1_report_announcements_list', {
  ok: true,
  state: 'available',
  rows: [{ trade_date: 20260101, title: '公告 A', stock_code: '600519' }],
  source: { name: 'FTShare', fetchedAt: '2026-12-07T00:00:00Z' },
})
assert.ok(!few.includes('建议用脚本'), '小结果不出现建议')
assert.equal(few.split('\n').length, 3, '小结果保持「标题 + 明细 + 来源」三行')

// —— 行内字段不许丢：数字、嵌套对象、null 都是上游事实 ——
const rich = renderGenericPayload({
  ok: true,
  data: [
    { title: 'PE', value: 23.5, change: 0.12 },
    { stock_code: '600519', financials: { revenue: 1 }, note: null },
  ],
})
assert.ok(rich.includes('PE · 23.5 · 0.12'), '数值字段不许被当成空')
assert.ok(rich.includes('financials {"revenue":1}'), '嵌套对象要摊开')
assert.ok(rich.includes('note null'), 'null 是事实，要写出来')

// —— 两个平面在 null/空白标量上同口径 ——
assert.equal(renderGenericPayload({ ok: true, data: [null] }), 'data：无数据', '全是不可用元素就不算数据')
const mixedScalars = renderGenericPayload({ ok: true, data: [' ', 'x'] })
assert.ok(mixedScalars.includes('data（1 条）'), '条数按可用行算')
assert.ok(!mixedScalars.includes('null'))

// —— 空白串不是内容：不许渲染出空段 ——
const blanks = renderGenericPayload({ ok: true, data: [{ title: '涨停', value: '3', change: '', detail: '当日涨停池' }] })
assert.ok(blanks.includes('涨停 · 3 · 当日涨停池'), '空白字段不占位')
assert.ok(!blanks.includes(' ·  · '), '不许出现连续分隔符')
// —— 取数平面同样保留数字卡片 ——
const numericCard = renderCallResult('估值', 'ft_v1_demo', {
  ok: true,
  state: 'available',
  rows: [{ title: 'PE', value: 23.5 }],
  source: { name: 'FTShare', fetchedAt: '2026-12-07T00:00:00Z' },
})
assert.ok(numericCard.includes('PE · 23.5'), '取数平面也不许吞数字')

// —— 标量数组：两个平面同一口径，逐行渲染 ——
const scalars = renderGenericPayload({ ok: true, data: ['2026-01-05', '2026-01-06'] })
assert.equal(scalars.split('\n').filter(line => /^\d+\. /u.test(line)).length, 2, '标量数组逐行渲染')
assert.ok(scalars.includes('1. 2026-01-05'))
const scalarCall = renderCallResult('交易日', 'ft_v1_trade_calendar', {
  ok: true,
  state: 'available',
  rows: [{ value: '2026-01-05' }, { value: '2026-01-06' }],
  source: { name: 'FTShare', fetchedAt: '2026-12-07T00:00:00Z' },
})
assert.ok(scalarCall.includes('1. 2026-01-05'), '取数平面也逐行渲染标量')

// —— 取数平面的单行超长：同一路径，不同理由 ——
const longRow = renderCallResult('公告', 'ft_v1_demo', {
  ok: true,
  state: 'available',
  rows: [{ note: 'x'.repeat(40000) }],
  source: { name: 'FTShare', fetchedAt: '2026-12-08T00:00:00Z' },
})
assert.ok(longRow.includes('本次 1 行'), '仍要报数据量')
assert.ok(longRow.includes('该行字段过大已截断'), '说明为什么被切')
assert.ok(longRow.includes('官方 Python SDK ftshare'), '单行也要指出 SDK')
assert.ok(!longRow.includes('成批取数'), '单行不是批量问题')

// —— 没有任何可渲染内容时必须原样放行 ——
for (const weird of [undefined, null, 42, 'text', [], { ok: true }]) {
  assert.equal(renderProjection(PUBLIC_NAME, weird), undefined, `无可渲染内容必须放行：${JSON.stringify(weird)}`)
}
assert.equal(renderProjection(PUBLIC_NAME, { foo: 'bar' }), 'foo：bar', '单字段对象是可渲染的形状')
assert.equal(renderProjection('mcp__other-server__fetch_candles', CANDLES), undefined, '别的 MCP 服务器不归本包管')
assert.equal(renderProjection('bash', CANDLES), undefined, '非 MCP 工具不归本包管')
assert.equal(renderProjection('mcp__dsh-kline__analyze_kline', CANDLES), undefined, '带有自足正文的工具不接管')

// —— 三个 FTShare wrapper 已经交给 mask，本行不再接管 ——
for (const tool of ['security_intelligence', 'market_pulse', 'market_board_detail']) {
  assert.ok(!isProjectedTool(tool), `${tool} 已掩码，不该再出现在投影面`)
  assert.equal(renderProjection(`mcp__dsh-kline__${tool}`, { flows: [] }), undefined, `${tool} 不该被投影`)
}

// —— 嵌套对象与自选清单 ——
const watchlist = renderProjection('mcp__dsh-kline__get_watchlist', {
  structuredContent: { ok: true, watchlist: { activeGroupId: 'g1', items: [{ symbol: '600519.XSHG', name: '贵州茅台' }] } },
})
assert.ok(watchlist.includes('watchlist.items（1 条）'), '嵌套数组必须递归摊开')
assert.ok(watchlist.includes('600519.XSHG'), '自选明细必须可见')

// —— projectContent：只换文本块，非文本块保留；失败结果放行 ——
const content = projectContent(PUBLIC_NAME, {
  isError: false,
  value: { content: [], structuredContent: CANDLES },
  content: [{ type: 'text', text: BEFORE_TEXT }, { type: 'image', source: { data: 'x' } }],
})
assert.equal(content.length, 2, '文本块被替换、图片块保留')
assert.equal(content[0].type, 'image')
assert.equal(content[1].type, 'text')
assert.ok(content[1].text.includes('close 1274.89'))
assert.equal(projectContent(PUBLIC_NAME, { isError: true, content: [] }), undefined, '失败结果必须放行')
assert.equal(
  projectContent(PUBLIC_NAME, { isError: false, value: { structuredContent: { ok: true } }, content: [] }),
  undefined,
  '没有可渲染内容时必须放行',
)

// —— 钩子本体：注册在 tools/post-execute，命中就换文本，不命中就原样返回 next 的决定 ——
const listeners = []
const warnings = []
const ctx = {
  on: (event, listener) => { listeners.push({ event, listener }) },
  logger: () => ({ warn: (message, meta) => warnings.push({ message, meta }) }),
}
apply(ctx)
assert.equal(listeners.length, 1, '必须注册恰好一个钩子')
assert.equal(listeners[0].event, 'tools/post-execute', '钩子必须挂在 tools/post-execute 上')

const exec = { name: PUBLIC_NAME }
const successResult = {
  isError: false,
  value: { content: [{ type: 'text', text: BEFORE_TEXT }], structuredContent: CANDLES },
  content: [{ type: 'text', text: BEFORE_TEXT }],
}
const unchanged = { kind: 'accept' }
const matched = await listeners[0].listener(exec, successResult, () => Promise.resolve(unchanged))
assert.equal(matched.kind, 'accept', '命中时仍是 accept，绝不是 block')
assert.equal(matched.value, undefined, '绝不能同时给出 value（会抛 TypeError）')
assert.ok(matched.content[0].text.includes('close 1274.89'), '模型可见文本被换成明细')
assert.ok(!matched.content[0].text.includes('220 bars'))

const unmatchedExec = { name: 'mcp__dsh-kline__search_symbols' }
const unmatched = await listeners[0].listener(unmatchedExec, successResult, () => Promise.resolve(unchanged))
assert.equal(unmatched, unchanged, '未接管的工具必须原样返回 next 的决定')

const maskedExec = { name: 'mcp__dsh-kline__security_intelligence' }
const maskedResult = { isError: false, value: { content: [{ type: 'text', text: 'security_intelligence · 600519.XSHG · flows=10 · events=0' }], structuredContent: { flows: [] } }, content: [] }
const masked = await listeners[0].listener(maskedExec, maskedResult, () => Promise.resolve(unchanged))
assert.equal(masked, unchanged, '已掩码的 wrapper 不再由本行投影（它根本不该被调用到）')

const weirdResult = { isError: false, value: { content: [], structuredContent: { ok: true } }, content: [] }
const passthrough = await listeners[0].listener(exec, weirdResult, () => Promise.resolve(unchanged))
assert.equal(passthrough, unchanged, '形状不符必须原样放行')
assert.equal(warnings.length, 1, '形状不符必须记一条 warn')
assert.equal(warnings[0].message, 'ftshare.projection_shape_mismatch')

const blocked = { kind: 'block', feedback: [{ type: 'text', text: 'denied by policy' }] }
const afterBlock = await listeners[0].listener(exec, successResult, () => Promise.resolve(blocked))
assert.equal(afterBlock, blocked, '下游已经判成失败时不许改写它的决定')

const replaced = { kind: 'accept', value: { anything: true } }
const afterReplace = await listeners[0].listener(exec, successResult, () => Promise.resolve(replaced))
assert.equal(afterReplace, replaced, '下游整块替换 value 之后不许再动 content')

console.log('projection: detail rendering, no bare counts, length caps, mask handoff, passthrough and hook behaviour passed')
