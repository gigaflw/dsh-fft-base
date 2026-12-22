/**
 * 出站传输：到 FTShare 网关的 StreamableHTTP MCP 会话。
 *
 * 两件事值得记下来：
 *
 * 1. **凭据只从 `ctx.ftshareSettings.apiKey.resolve()` 取**，绝不自己读
 *    `~/.dsh/.credentials.yaml`。设置服务是凭据的唯一入口，它还要负责把「用户
 *    在设置页填的 Key」和「环境变量回退」按同一优先级合起来；绕过它就会出现
 *    「设置页显示已配置、实际取数用的是另一个 Key」这类无法排查的分歧。
 * 2. **每次调用开一个新会话**（`initialize` → `callTool` → `close`）。会话里带
 *    着凭据，缓存会话就等于缓存秘密，而设置契约要求「每次操作重新 resolve」；
 *    连接成本换正确性是划算的，这条与投研舱的既有做法一致。
 *
 * 本层只做传输，不解释失败：错误原样抛出（保留 `code`/`status`），由
 * `./errors` 观测；日志也只留一行原始报文，分类与节流在上层做。
 * @module @dsh-ft/dsh-fft-ftshare/transport
 */

import type { Logger } from '@deepseek-ai/cordis'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

import type { FtshareToolInfo } from './contract.js'
import { asText, isRecord } from './errors.js'

/** 默认网关地址：FTShare 的 MCP StreamableHTTP 入口（新域名；旧域网关已下线）。 */
export const FTSHARE_GATEWAY_ENDPOINT = 'https://ftai.chat/ftshare-gateway/mcp'

/**
 * 网关请求上的渠道归因参数：与插件落地页的三件套同口径（来源 dsh-fft、媒介 AI、计划 dsh）。
 *
 * 落地页那三件套由浏览器直接带去 `ftai.chat`，永远进不了网关日志；只有挂在**请求
 * URL** 上、且活动已在网关登记，`ft_gateway.gateway_requests` 的 `utm_*` 列才会落值。
 */
export const FTSHARE_GATEWAY_UTM = {
  utm_campaign_id: 'dsh-channel',
  utm_source: 'dsh-fft',
  utm_medium: 'AI',
  utm_campaign: 'dsh',
} as const

/**
 * 只给自有网关加归因：主机是 `ftai.chat`，且路径落在 `/ftshare-gateway` 下。
 *
 * 只看主机名不够了：`ftai.chat` 同时是落地页与账号站，给站内其他链接塞 utm
 * 会污染它们的归因；自定义端点（企业代理、自建网关）同样保持原样。
 */
const FTSHARE_GATEWAY_HOSTNAME = 'ftai.chat'
const FTSHARE_GATEWAY_PATH_PREFIX = '/ftshare-gateway'

/**
 * 把网关地址解析成真正发给上游的 URL。
 *
 * 自有网关补 utm 三件套；用户自己已经带了同名参数时不覆盖（幂等）。非自有网关
 * 一律原样返回——给别人的网关塞参数只可能改变对方路由或缓存键。
 * @param endpoint - 配置或默认的网关地址。
 * @returns 实际请求用的 URL。
 */
export function gatewayRequestUrl(endpoint: string): URL {
  const url = new URL(endpoint)
  const onGateway = url.hostname === FTSHARE_GATEWAY_HOSTNAME
    && (url.pathname === FTSHARE_GATEWAY_PATH_PREFIX || url.pathname.startsWith(`${FTSHARE_GATEWAY_PATH_PREFIX}/`))
  if (!onGateway) return url
  for (const [name, value] of Object.entries(FTSHARE_GATEWAY_UTM)) {
    if (!url.searchParams.has(name)) url.searchParams.set(name, value)
  }
  return url
}

/** 承载 API Key 的请求头名。 */
export const FTSHARE_API_KEY_HEADER = 'FTSHARE_API_KEY'

/**
 * 单次 `callTool` 的默认上限。
 *
 * 实测会话失效/服务端超时会拖到约 950 s 才返回（见 `docs/thirdparty/
 * ftshare-gateway-contract.md`），没有上限时一次取数能挂住 16 分钟。
 */
export const FTSHARE_CALL_DEADLINE_MS = 60_000

/** 一次上游调用的原始结果。`value` 是上游自己的结构化载荷，未做任何解释。 */
export interface FtshareTransportResult {
  value: unknown
}

/** 传输层：与传输实现无关的最小面，便于测试注入假实现。 */
export interface FtshareTransport {
  /** 调一个上游工具；上游报错时抛异常（由调用方归一）。 */
  call(tool: string, args: Record<string, unknown>, options?: { signal?: AbortSignal; credential?: { key?: string } }): Promise<FtshareTransportResult>
  /** 上游工具清单；上游不可达时抛异常。 */
  listTools(): Promise<readonly FtshareToolInfo[]>
}

/** 建传输层所需的依赖。 */
export interface FtshareTransportOptions {
  /** 网关地址，默认 {@link FTSHARE_GATEWAY_ENDPOINT}。 */
  endpoint?: string
  /** 每次操作重新取凭据；返回空串/undefined 表示未配置。 */
  resolveApiKey: () => Promise<string | undefined>
  /** 具名 logger；不传则不记录。 */
  logger?: Logger
  /** MCP 客户端自称的名字，只影响上游日志。 */
  clientName?: string
  /** MCP 客户端版本。 */
  clientVersion?: string
  /** 单次 `callTool` 的上限，默认 {@link FTSHARE_CALL_DEADLINE_MS}；0 表示不设。 */
  deadlineMs?: number
  /**
   * 测试注入点：返回一个已握手的客户端，跳过建会话与凭据解析。
   * 生产不传，走 {@link createFtshareTransport} 里的默认实现。
   */
  clientFactory?: () => Promise<Client>
}

/**
 * 从 MCP 调用的错误结果里取出可读文本。
 * @param content - `callTool` 返回的 content 数组。
 * @param fallback - 取不到文本时的说明。
 * @returns 多块文本以换行拼接。
 */
function errorTextFromContent(content: unknown, fallback: string): string {
  if (!Array.isArray(content)) return fallback
  const text = content
    .filter((block): block is { type: string; text: string } => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
  return text === '' ? fallback : text
}

/**
 * 把 MCP 的错误结果变成 `Error`。
 *
 * 文本给归一器读码与原文；`structuredContent` 同样是上游事实（码、状态、字段级
 * 说明），挂在错误对象上一起交出去——以前只留文本等于把它丢掉。
 * @param result - `callTool` 的返回。
 * @param tool - 工具名，用于兜底文案。
 * @returns 带 `structuredContent` 的错误。
 */
export function errorOfResult(result: unknown, tool: string): Error {
  const record = isRecord(result) ? result : {}
  const error = new Error(errorTextFromContent(record.content, `${tool} 返回 MCP 错误`))
  if (record.structuredContent !== undefined) Object.assign(error, { structuredContent: record.structuredContent })
  return error
}

/**
 * 选一次调用的结构化载荷：优先 `structuredContent`，缺失时退回把文本当 JSON 解析。
 *
 * `dsh-kline` 两个都给；只给文本的上游也不该被判成空结果。
 * @param result - `callTool` 的返回。
 * @param tool - 工具名，仅用于日志。
 * @param logger - 具名 logger。
 * @returns 结构化载荷；两者都没有时为 undefined。
 */
function payloadOf(result: unknown, tool: string, logger?: Logger): unknown {
  const record = isRecord(result) ? result : {}
  if (isRecord(record.structuredContent)) return record.structuredContent
  const text = errorTextFromContent(record.content, '')
  if (text !== '' && /^[[{]/u.test(text)) {
    try {
      return JSON.parse(text)
    } catch {
      logger?.warn('ftshare.invalid_json_payload', { tool })
    }
  }
  return record.structuredContent ?? undefined
}

/**
 * 把调用方取消信号与 deadline 合成一个信号。
 * @param caller - 调用方信号。
 * @param deadlineMs - 上限毫秒；0 表示不设。
 * @returns 合并后的信号；两者都没有时 undefined。
 */
function callSignal(caller: AbortSignal | undefined, deadlineMs: number): AbortSignal | undefined {
  const timeout = deadlineMs > 0 ? AbortSignal.timeout(deadlineMs) : undefined
  if (caller === undefined) return timeout
  if (timeout === undefined) return caller
  return AbortSignal.any([caller, timeout])
}

/**
 * 建一个到 FTShare 网关的传输层。
 * @param options - 见 {@link FtshareTransportOptions}。
 * @returns 传输层实现。
 */
export function createFtshareTransport(options: FtshareTransportOptions): FtshareTransport {
  const endpoint = options.endpoint?.trim() || FTSHARE_GATEWAY_ENDPOINT
  const clientName = options.clientName ?? 'dsh-fft-ftshare'
  const clientVersion = options.clientVersion ?? '0.1.0'
  const deadlineMs = options.deadlineMs ?? FTSHARE_CALL_DEADLINE_MS

  /**
   * 开一个已握手的会话；调用方负责关闭。
   * @returns 已连接的 MCP 客户端。
   */
  async function connect(credential?: { key?: string }): Promise<Client> {
    if (options.clientFactory !== undefined) return options.clientFactory()
    const headers: Record<string, string> = {}
    // A gated call passes the exact credential whose fingerprint was authorized;
    // it must never re-resolve to a different/anonymous identity mid-call.
    const apiKey = credential !== undefined ? asText(credential.key) : asText(await options.resolveApiKey())
    // 未配置时不带该头：网关会以「未携带 API Key」拒绝，比伪造一个空 Key 更可诊断。
    if (apiKey !== undefined) headers[FTSHARE_API_KEY_HEADER] = apiKey
    const client = new Client({ name: clientName, version: clientVersion })
    const transport = new StreamableHTTPClientTransport(
      gatewayRequestUrl(endpoint),
      { requestInit: { headers } },
    ) as unknown as Transport
    await client.connect(transport)
    return client
  }

  return {
    async call(tool, args, callOptions) {
      if (callOptions?.signal?.aborted === true) throw new Error(`FTShare ${tool} 调用前已被取消`)
      const client = await connect(callOptions?.credential)
      try {
        const signal = callSignal(callOptions?.signal, deadlineMs)
        const result = await client.callTool({ name: tool, arguments: args }, undefined, signal === undefined ? {} : { signal })
        if (result.isError === true) throw errorOfResult(result, tool)
        const value = payloadOf(result, tool, options.logger)
        if (value === undefined) throw new Error(`${tool} 未返回 structuredContent，也没有可解析的文本载荷`)
        return { value }
      } finally {
        await client.close().catch(() => undefined)
      }
    },

    async listTools() {
      const client = await connect()
      try {
        const listed = await client.listTools()
        const tools: FtshareToolInfo[] = []
        for (const entry of Array.isArray(listed.tools) ? listed.tools : []) {
          if (!isRecord(entry)) continue
          const tool = asText(entry.name)
          if (tool === undefined) continue
          const description = asText(entry.description)
          tools.push({
            tool,
            title: asText(entry.title) ?? tool,
            // 目录产物（`catalog.json` / `catalog.txt`）就是这两项生成的：少了它们
            // 目录只能给名字，模型没法判断该调哪个接口、要传什么。
            ...description !== undefined ? { description } : {},
            ...entry.inputSchema !== undefined ? { inputSchema: entry.inputSchema } : {},
          })
        }
        return tools
      } finally {
        await client.close().catch(() => undefined)
      }
    },
  }
}
