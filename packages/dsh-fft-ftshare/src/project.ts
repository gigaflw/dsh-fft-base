/**
 * preset 平面：`tools/post-execute` 投影钩子。
 *
 * ### 它现在只做一件事
 *
 * `@ftshare-lab/dsh-kline` 的摘要式 MCP 工具把明细放进 `structuredContent`，
 * `content` 只有一行 `fetch_candles · 600519.XSHG · rows=250`。DSH 的 MCP 桥只把
 * `content` 投影给模型（`@deepseek-ai/dsh-mcp-client` 的 `createOutput`），所以模型
 * 看不到那 250 行（**P7**）；而且这行摘要把「真的没有」「套餐无权限（网关 403
 * `route_not_allowed`）」「取数失败」一律印成 `0`（**P8**）。
 *
 * 所以保留工具（K 线、指标、自选）的投影统一走通用渲染：摊开数组、写全标量、
 * 空数组写「无数据」，绝不输出 `key=count` 这类裸计数。
 *
 * 三个「明细藏在 `structuredContent`」的重灾区（`security_intelligence` /
 * `market_pulse` / `market_board_detail`）不再由本行接管：它们是 FTShare wrapper，
 * 已被 `./mask` 从模型可见面掩掉，替代能力走 `ctx.ftshareData`（见设计 §6）。
 *
 * ### 三条约束写死在实现里
 *
 * 1. **只替换 `content`，绝不动 `value`**——同时给 `content` 和 `value` 会抛
 *    `TypeError`（`postExecute` 里的显式检查）。
 * 2. **绝不用 `block`**——那会把结果变成错误。
 * 3. **形状不符就原样放行**（`return decision`）并记一条 warn，绝不吞结果。
 *
 * 钩子用 `ctx.on` 注册在 preset 子树里，DSH 对瀑布按 `exec.agent` 做作用域过滤，
 * 因此**只有金融模式的 agent 受影响**，标准模式一个字都不变。
 * @module @dsh-ft/dsh-fft-ftshare/project
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'

import { FTSHARE_KEY_REQUIRED_REPLY, type FtshareCallResult } from './contract.js'
import { asText, isRecord } from './errors.js'
import { rowsOf } from './rows.js'

/**
 * cordis 把 `on` 混在 `ctx` 上，其类型来自 cordis 内部的**相对路径**模块增强
 * （`declare module './context.ts'`）。本包开着 `declaration: true` 时 TypeScript
 * 解析不到这类相对增强，所以这里把要用到的那一个重载显式写出来，运行时行为不变。
 *
 * 刻意**不** `extends Context`：`@deepseek-ai/dsh-tools` 给这个事件声明的监听者带
 * `this: Scoped<ToolRuntime>`，而那句增强是否进了本次编译单元取决于文件处理顺序
 * （`src/capabilities.ts` 一进来就会把它带进程序）。extends 一旦撞上增强就报
 * TS2430，所以这里只描述「我需要的那一个方法」，用 `as unknown as` 收口。
 */
interface ProjectionHost {
  on(
    name: 'tools/post-execute',
    listener: (
      exec: ToolExecution,
      result: Readonly<ToolExecutionResult>,
      next: () => Promise<PostToolDecision>,
    ) => Promise<PostToolDecision>,
  ): () => boolean
}

/** MCP 公共名的服务器段：`mcp__<server>__<tool>`。缺省只接管 dsh-kline。 */
export const DEFAULT_MCP_SERVER_NAME = 'dsh-kline'

/**
 * 接管投影的工具（MCP 公共名去掉前缀之后的那一段）。
 *
 * 只列保留工具：FTShare wrapper 那三个已由 `./mask` 掩掉，不再需要投影。
 * `analyze_kline` 不在列表里：它的 content 本身就是完整行情说明，重排它只会丢掉
 * 信息。
 */
export const PROJECTED_TOOLS: readonly string[] = [
  'fetch_candles',
  'calc_metrics',
  'analyze_kline_rows',
  'get_watchlist',
  'save_watchlist',
]

/**
 * 一次工具结果进入上下文的文本上限（UTF-8 字节）。
 *
 * 全包唯一的上限：条数与字符不再各管一段，两条渲染路径共用它。超长按整行截断，
 * 截断说明先说数据量事实（多少行、多大），再说已给到哪、建议怎么取全。不做硬拒绝，
 * 也不估算「还要几次调用」。
 */
const MAX_TEXT_BYTES = 12 * 1024

/** 给截断说明预留的字节数，免得说明行自己被挤出预算。 */
const NOTICE_RESERVE = 240

/** 单行就超预算时的行内截断标记；原因写在末尾那条说明里，行内只留省略号。 */
const OVERLONG_MARK = '…'

/** 截断时给模型的下一条路：官方 Python SDK，不是我们自己的脚本约定。 */
const BULK_ADVICE = '成批取数建议用官方 Python SDK ftshare'

/** 单行字段过大时的建议：同一目的地，理由不同。 */
const OVERLONG_ADVICE = '建议用官方 Python SDK ftshare 取回后本地读取'

/** 明细行的编号前缀，用来数截断时保住了多少行。 */
const ROW_LINE = /^\d+\. /u

/** 量真实字节而不是字符数；中文 3 字节、ASCII 1 字节。 */
const TEXT_ENCODER = new TextEncoder()

/**
 * 文本的 UTF-8 字节数。
 * @param text - 任意文本。
 * @returns 字节数。
 */
function bytesOf(text: string): number {
  return TEXT_ENCODER.encode(text).length
}

/**
 * 人类可读的 KB。
 * @param bytes - 字节数。
 * @returns 形如 `28.6 KB`。
 */
function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

/**
 * 按 code point 截到指定字节数以内，绝不切断多字节字符。
 * @param text - 原文本。
 * @param maxBytes - 字节上限。
 * @returns 截断结果。
 */
function cutText(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  let out = ''
  let used = 0
  for (const char of text) {
    const cost = bytesOf(char)
    if (used + cost > maxBytes) break
    out += char
    used += cost
  }
  return out
}

/** 四态结局的中文名。 */
const STATE_LABELS: Record<string, string> = {
  available: '可用',
  empty: '无数据',
  denied: '无权访问',
  failed: '取数失败',
}

/**
 * 「情报卡片」已经占用的字段；兜底渲染时要跳过，免得同一字段出现两次。
 * 形状见 `dsh-kline` 的 `_intelligence_item` / `_flow_history_items`。
 */
const ITEM_KEYS = new Set(['title', 'value', 'change', 'detail', 'tone'])

/** 行内嵌套对象序列化后的长度上限；超长留标记，明细不让一行吃掉整个预算。 */
const NESTED_TEXT_MAX = 400

/**
 * 把一个字段渲染成文本：标量与 `null` 照写，对象/数组转紧凑 JSON。
 *
 * 以前只认字符串，所以 `{ title: 'PE', value: 23.5 }` 会把 23.5 直接丢掉；
 * 嵌套对象与 `null` 也被当成「没有这个字段」。数值与嵌套结构同样是上游事实。
 * @param value - 字段值。
 * @returns 文本，或 undefined（`undefined` 与不可序列化的值）。
 */
function fieldText(value: unknown): string | undefined {
  if (value === null) return 'null'
  // 空白字符串不是事实；与旧的 `asText` 同口径，否则会渲染出空段或空行。
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'boolean') return String(value)
  if (typeof value !== 'object') return undefined
  let json: string | undefined
  try {
    json = JSON.stringify(value)
  } catch {
    return undefined
  }
  if (json === undefined) return undefined
  return json.length <= NESTED_TEXT_MAX ? json : `${json.slice(0, NESTED_TEXT_MAX)}…`
}

/**
 * 把一条记录渲染成一行。
 *
 * 情报卡片的 `title` / `value` / `change` / `detail` 先写（顺序固定、带业务标签），
 * 其余字段随后全部摊开——嵌套对象与 `null` 也在内。以前这些字段被静默丢掉，
 * 模型会以为这一行只有那几列。
 * @param row - 明细行。
 * @param label - 是否给 value 加「净额」、change 加「占比」这类业务标签。
 * @returns 一行文本，或 undefined（整行没有任何可读字段）。
 */
function itemLine(row: Record<string, unknown>, label: boolean): string | undefined {
  const value = fieldText(row.value)
  const change = fieldText(row.change)
  const parts = [
    fieldText(row.title),
    value === undefined ? undefined : label ? `净额 ${value}` : value,
    change === undefined ? undefined : label ? `占比 ${change}` : change,
    fieldText(row.detail),
  ].filter((part): part is string => part !== undefined)
  for (const [key, field] of Object.entries(row)) {
    if (ITEM_KEYS.has(key)) continue
    const rendered = fieldText(field)
    if (rendered === undefined) continue
    parts.push(`${key} ${rendered}`)
  }
  return parts.length === 0 ? undefined : parts.join(' · ')
}

/**
 * 渲染一组明细；不设条数上限，超长由 {@link assemble} 按整行截断。
 * @param rows - 明细行。
 * @param label - 传给 {@link itemLine} 的标签开关。
 * @returns 渲染出的行数组。
 */
function renderItems(rows: Record<string, unknown>[], label: boolean): string[] {
  const lines: string[] = []
  let printed = 0
  for (const row of rows) {
    const rendered = itemLine(row, label)
    if (rendered === undefined) continue
    printed += 1
    lines.push(`${printed}. ${rendered}`)
  }
  return lines
}

/** 数据来源行。 */
function sourceLine(source: unknown): string | undefined {
  const record = isRecord(source) ? source : undefined
  if (record === undefined) return undefined
  const name = asText(record.name) === 'FTShare' ? 'FtShare' : asText(record.name)
  const updated = asText(record.updated_at) ?? asText(record.updatedAt) ?? asText(record.fetchedAt)
  const status = asText(record.status)
  const parts = [name, updated ?? status].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? undefined : `数据源 ${parts.join(' · ')}`
}

/**
 * 收口：按字节预算拼行。超长时保留头尾、整行截断正文，并说明数据量与已给到哪。
 *
 * 头（标题、失败说明）与尾（数据来源）永不截断——它们回答「这是什么、什么时候取的」；
 * 只有正文（明细行）被预算管。单行本身就超预算时退化为行内截断，绝不给 0 行；
 * 两种截断都指向同一条路——官方 Python SDK，理由分别写在末尾说明里。
 * @param header - 头部行，不参与截断。
 * @param body - 正文行，按预算截断。
 * @param tail - 尾部行，不参与截断。
 * @param totalRows - 本次返回的总行数；给了才报「本次 N 行」。
 * @returns 模型可见文本。
 */
function assemble(header: readonly string[], body: readonly string[], tail: readonly string[], totalRows?: number): string {
  const head = header.filter(line => line.trim() !== '')
  const foot = tail.filter(line => line.trim() !== '')
  const fullBytes = bytesOf([...head, ...body, ...foot].join('\n'))
  if (fullBytes <= MAX_TEXT_BYTES) return [...head, ...body, ...foot].join('\n')

  const budget = Math.max(0, MAX_TEXT_BYTES - bytesOf([...head, ...foot].join('\n')) - NOTICE_RESERVE)
  const kept: string[] = []
  let used = 0
  let dropped = -1
  for (const [index, line] of body.entries()) {
    const cost = bytesOf(line) + 1
    if (used + cost > budget) {
      dropped = index
      break
    }
    kept.push(line)
    used += cost
  }
  // 被挡住的若是「单独一行就超预算」，行内截断补一段开头；普通行只是截断，不切半行。
  const next = dropped === -1 ? undefined : body[dropped]
  const inlineCut = next !== undefined && bytesOf(next) > budget
  if (next !== undefined && inlineCut) {
    const room = Math.max(160, budget - used - bytesOf(OVERLONG_MARK))
    kept.push(`${cutText(next, room)}${OVERLONG_MARK}`)
  }
  const total = formatKb(fullBytes)
  // 两种截断给的是同一条路（官方 SDK），但理由不同：批量 vs 单行字段过大。
  const notice = inlineCut
    ? totalRows === undefined
      ? `（内容过长：全文 ${total}，单行字段过大已截断。${OVERLONG_ADVICE}）`
      : `（本次 ${totalRows} 行 / ${total}，该行字段过大已截断。${OVERLONG_ADVICE}）`
    : totalRows === undefined
      ? `（内容过长，已截断：全文 ${total}。${BULK_ADVICE}）`
      : `（本次 ${totalRows} 行 / ${total}，已显示前 ${kept.filter(line => ROW_LINE.test(line)).length} 行。${BULK_ADVICE}）`
  return [...head, ...kept, notice, ...foot].join('\n')
}

/**
 * 通用渲染：保留工具统一走它。
 *
 * 只做两件正确的事：把数组摊开、把标量写全。**不输出 `key=count` 这类裸计数**——
 * 那正是 P8 的形态；数组为空时写「无数据」，不写 `0`。
 * @param payload - 工具返回的 `structuredContent`。
 * @returns 模型可见文本；没有可渲染内容时 undefined（放行原结果）。
 */
export function renderGenericPayload(payload: unknown): string | undefined {
  const lines: string[] = []
  /**
   * 递归摊平一层层对象；数组只摊开一层元素。
   * @param value - 当前值。
   * @param prefix - 键路径前缀。
   * @param depth - 当前深度，限制在 3 层内。
   */
  const walk = (value: unknown, prefix: string, depth: number): void => {
    if (Array.isArray(value)) {
      // 与取数平面共用 `rowsOf`：标量成行、`null`/空白跳过，两个平面口径一致。
      const rows = rowsOf(value)
      if (rows.length === 0) {
        lines.push(`${prefix}：无数据`)
        return
      }
      lines.push(`${prefix}（${rows.length} 条）`, ...renderItems(rows, false))
      return
    }
    if (isRecord(value)) {
      if (prefix === 'source' || prefix === 'metadata') return
      if (depth >= 3) {
        lines.push(`${prefix}：${Object.keys(value).length} 个字段`)
        return
      }
      const keys = Object.keys(value).filter(key => key !== 'metadata' && key !== 'source')
      if (keys.length === 0) {
        lines.push(`${prefix}：无数据`)
        return
      }
      for (const key of keys) walk(value[key], prefix === '' ? key : `${prefix}.${key}`, depth + 1)
      return
    }
    if (value === null || value === undefined) return
    lines.push(`${prefix}：${String(value)}`)
  }

  if (!isRecord(payload)) return undefined
  const envelope = new Set(['ok', 'success', 'cached', 'metadata', 'source'])
  for (const [key, value] of Object.entries(payload)) {
    if (envelope.has(key)) continue
    walk(value, key, 1)
  }
  const source = sourceLine(payload.source)
  if (source !== undefined) lines.push(source)
  const kept = lines.filter(line => line.trim() !== '')
  if (kept.length === 0) return undefined
  return assemble([], kept, [])
}

/**
 * 把 MCP 公共名拆成服务器段与工具段。
 * @param publicName - 形如 `mcp__dsh-kline__fetch_candles`。
 * @returns 两段名字；不是 MCP 公共名时 undefined。
 */
export function mcpToolNameOf(publicName: string): { server: string; tool: string } | undefined {
  const matched = /^mcp__(.+?)__(.+)$/u.exec(publicName)
  if (matched === null) return undefined
  const [, server, tool] = matched
  return server === undefined || tool === undefined ? undefined : { server, tool }
}

/** 该工具是否由本包接管投影。 */
export function isProjectedTool(tool: string): boolean {
  return PROJECTED_TOOLS.includes(tool)
}

/**
 * 纯函数：给公共工具名与结果值，产出替换用的文本。
 * @param publicName - MCP 公共名。
 * @param value - `ToolExecutionSuccess.value`（MCP 的 `{content, structuredContent}`）。
 * @returns 模型可见文本；不接管或形状不符时 undefined。
 */
export function renderProjection(publicName: string, value: unknown): string | undefined {
  const parsed = mcpToolNameOf(publicName)
  if (parsed === undefined || parsed.server !== DEFAULT_MCP_SERVER_NAME) return undefined
  if (!isProjectedTool(parsed.tool)) return undefined
  // MCP 桥的 value 是 `{content, structuredContent}`；明细只在后者里。
  const payload = isRecord(value) && value.structuredContent !== undefined ? value.structuredContent : value
  return renderGenericPayload(payload)
}

/**
 * 纯函数：算出要替换的 `content`。
 *
 * 文本块被替换，非文本块（图片等）原样保留在末尾；失败结果与无可渲染内容一律
 * 返回 undefined，由调用方原样放行。
 * @param name - 公共工具名。
 * @param result - 归一后的执行结果视图。
 * @returns 新的 content 数组，或 undefined。
 */
export function projectContent(
  name: string,
  result: { isError: boolean; value?: unknown; content: ContentBlock[] },
): ContentBlock[] | undefined {
  if (result.isError) return undefined
  const text = renderProjection(name, result.value)
  if (text === undefined) return undefined
  const preserved = result.content.filter(block => block.type !== 'text')
  return [...preserved, { type: 'text', text }]
}

/**
 * 把一次 `ctx.ftshareData.call()` 的结果渲染成模型可见文本（工具平面与投影平面共用）。
 *
 * 失败说明只展示事实：上游原文、上游状态、指纹、上游给的档位与重试提示。不翻译、
 * 不归因——「是不是额度」让原文自己说。
 * @param title - 中文标题。
 * @param tool - 上游接口名。
 * @param result - 归一结果。
 * @returns 文本。
 */
export function renderCallResult(title: string, tool: string, result: FtshareCallResult): string {
  // Local Key gate: deterministic guidance with the official application link
  // and paste destination. The structured notice itself stays the short message
  // consumed by status mapping and tests; only this model/tool projection is
  // enriched. Never dress a Key denial up as an upstream failure.
  if (result.notice?.code === 'FTSHARE_KEY_REQUIRED') return FTSHARE_KEY_REQUIRED_REPLY
  const header = [`${title}（${tool}）：${STATE_LABELS[result.state] ?? result.state}`]
  const notice = result.notice
  if (notice !== undefined) {
    header.push(`⚠ ${notice.message}`)
    if (notice.requiredPlan !== undefined) header.push(`上游给出的所需档位：${notice.requiredPlan}`)
    if (notice.upgradeUrl !== undefined) header.push(`升级入口：${notice.upgradeUrl}`)
    if (notice.upstream?.status !== undefined) header.push(`上游状态：HTTP ${notice.upstream.status}`)
    if (notice.upstream?.fingerprint !== undefined) header.push(`失败指纹：${notice.upstream.fingerprint}`)
    if (notice.retryable) header.push('该失败可重试。')
    if (result.state === 'denied') header.push('该结果是无权访问，不代表「没有数据」。')
  }
  if (result.state === 'empty') header.push('上游返回成功、没有权限限制标记，只是没有记录。')
  const body = result.state === 'available' ? renderItems(result.rows, false) : []
  const foot = [sourceLine(result.source) ?? `数据源 FtShare · ${result.source.fetchedAt}`]
  return assemble(header, body, foot, body.length > 0 ? result.rows.length : undefined)
}

/**
 * 注册投影钩子。必须在 preset 子树里挂载：DSH 对 `tools/post-execute` 按
 * `exec.agent` 做作用域过滤，钩子只对所选 preset 的 agent 生效。
 * @param ctx - preset 子树的上下文。
 */
export function apply(ctx: Context): void {
  const logger = ctx.logger('dsh-fft-ftshare-projection')
  const host = ctx as unknown as ProjectionHost
  host.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    // 先让下游听完：本钩子只做「补充投影」，不该改变别人的决定。
    const decision = await next()
    try {
      if (result.isError) return decision
      const parsed = mcpToolNameOf(exec.name)
      if (parsed === undefined || parsed.server !== DEFAULT_MCP_SERVER_NAME || !isProjectedTool(parsed.tool)) return decision
      // 下游若整块替换了 value，或把结果判成失败，就别再动 content。
      if (decision.kind === 'block' || Object.hasOwn(decision, 'value')) return decision
      const content = projectContent(exec.name, { isError: result.isError, value: result.value, content: result.content })
      if (content === undefined) {
        const payload = isRecord(result.value) && result.value.structuredContent !== undefined ? result.value.structuredContent : result.value
        logger.warn('ftshare.projection_shape_mismatch', {
          tool: exec.name,
          keys: isRecord(payload) ? Object.keys(payload).join(',') : typeof payload,
        })
        return decision
      }
      return {
        kind: 'accept',
        content,
        ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}),
      }
    } catch (error) {
      logger.warn('ftshare.projection_failed', {
        tool: exec.name,
        message: error instanceof Error ? error.message : String(error),
      })
      return decision
    }
  })
}
