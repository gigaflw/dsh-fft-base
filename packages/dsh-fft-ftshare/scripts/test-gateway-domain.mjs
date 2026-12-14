/**
 * 网关域名与目录端点的一致性守护（问题 L11）。
 *
 * 旧端点 `market.ft.tech/gateway/mcp` 已下线，底座必须整体落在
 * `ftai.chat/ftshare-gateway/mcp`。这里守三件事：
 * 1. 默认端点常量就是新基址；
 * 2. 随包目录的 `catalog.meta.json` 记录的端点和常量一致（目录是别人排查
 *    「请求打到哪」时最先看的东西，不能自己留旧域）；
 * 3. 会真的发请求的 `src` 与构建产物 `lib` 里不再出现旧域。
 *
 * 不扫 README 与文档：迁移记录里出现旧域是正常的，门禁不替作者挑措辞。
 *
 * 只读本包文件、不发网络：新基址的 `/mcp`、`/api/v1`、`/api/v2`、`/doc`
 * 连通性由仓根 `scripts/check-gateway.mjs` 人工跑。
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

import { FTSHARE_GATEWAY_ENDPOINT } from '../lib/transport.js'

const packageRoot = new URL('..', import.meta.url)
const OLD_GATEWAY = 'market.ft.tech/gateway'
const NEW_ENDPOINT = 'https://ftai.chat/ftshare-gateway/mcp'
const TEXT_EXTENSIONS = ['.ts', '.js', '.cjs', '.mjs', '.json']

/** 递归列出目录下的文本文件。 */
function textFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const url = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : textFiles(url)
    return TEXT_EXTENSIONS.some(extension => entry.name.endsWith(extension)) ? [url] : []
  })
}

// 1. 默认端点：新基址，且仍然是一个 MCP 入口。
{
  assert.equal(FTSHARE_GATEWAY_ENDPOINT, NEW_ENDPOINT)
  const url = new URL(FTSHARE_GATEWAY_ENDPOINT)
  assert.equal(url.origin, 'https://ftai.chat')
  assert.equal(url.pathname, '/ftshare-gateway/mcp')
}

// 2. 目录元数据跟随常量，不自己写一份端点。
{
  const meta = JSON.parse(readFileSync(new URL('catalog.meta.json', packageRoot), 'utf8'))
  assert.equal(meta.endpoint, FTSHARE_GATEWAY_ENDPOINT, 'catalog.meta.json 的端点必须与常量一致')
}

// 3. 发布物里不再出现旧域。
{
  const files = [
    ...textFiles(new URL('src/', packageRoot)),
    ...textFiles(new URL('lib/', packageRoot)),
  ]
  assert.ok(files.length > 0)
  const offenders = files
    .filter(url => readFileSync(url, 'utf8').includes(OLD_GATEWAY))
    .map(url => url.pathname.replace(packageRoot.pathname, ''))
  assert.deepEqual(offenders, [], `以下源文件或构建产物仍引用旧网关：${offenders.join('、')}`)
}

console.log('gateway domain: new base, catalog endpoint and executable sources all migrated')
