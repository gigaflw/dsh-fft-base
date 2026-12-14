/**
 * 网关域名的发布门禁（问题 L11）。
 *
 * 旧基址 `market.ft.tech/gateway` 已下线，设置页的 Key 探测必须整体落在
 * `ftai.chat/ftshare-gateway` 上。这里守两件事：
 * 1. 两条固定探测真的拼在新基址的 `api/v1`、`api/v2` 路径下；
 * 2. 会真的发请求的两处（`src` 与构建产物 `lib`）里不再出现旧域。
 *
 * 只守可执行面：README 与 `docs` 里的旧域属于迁移记录，写历史不算回退，
 * 不让门禁替作者挑措辞。
 *
 * 只读本包文件、不发网络：连通性由仓根 `scripts/check-gateway.mjs` 人工跑。
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

import { probeApiKey, PROBE_CONTRACTS } from '../lib/features/api-key/probe.js'

const packageRoot = new URL('..', import.meta.url)
const OLD_GATEWAY = 'market.ft.tech/gateway'
const TEXT_EXTENSIONS = ['.ts', '.tsx', '.js', '.cjs', '.mjs', '.json', '.d.ts']

const row = { open: '10', high: '12', low: '9', close: '11', ts_millis: 1720000000000 }
const response = () => new Response(JSON.stringify({ code: 200, message: 'success', data: [row] }), { status: 200 })

/** 递归列出目录下的文本文件。 */
function textFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const url = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : textFiles(url)
    return TEXT_EXTENSIONS.some(extension => entry.name.endsWith(extension)) ? [url] : []
  })
}

test('both key probes resolve under the new gateway base', async () => {
  const urls = []
  const report = await probeApiKey('test-secret', new AbortController().signal, async url => {
    urls.push(url)
    return response()
  }, 1789516800000)
  assert.equal(report.status, 'passed')
  assert.equal(urls.length, 2)
  for (const url of urls) {
    assert.equal(url.origin, 'https://ftai.chat')
    assert.ok(url.pathname.startsWith('/ftshare-gateway/'), `探测路径必须在新基址下：${url.pathname}`)
  }
  assert.equal(urls[0].pathname, `/ftshare-gateway/${PROBE_CONTRACTS.daily}`)
  assert.equal(urls[1].pathname, `/ftshare-gateway/${PROBE_CONTRACTS.historicalMinute}`)
  assert.ok(urls[0].pathname.startsWith('/ftshare-gateway/api/v1/'), '日 K 探测在 api/v1')
  assert.ok(urls[1].pathname.startsWith('/ftshare-gateway/api/v2/'), '分钟探测在 api/v2')
})

test('code that can still send requests no longer points at the retired gateway', () => {
  const files = [
    ...textFiles(new URL('src/', packageRoot)),
    ...textFiles(new URL('lib/', packageRoot)),
  ]
  assert.ok(files.length > 0)
  const offenders = files
    .filter(url => readFileSync(url, 'utf8').includes(OLD_GATEWAY))
    .map(url => url.pathname.replace(packageRoot.pathname, ''))
  assert.deepEqual(offenders, [], `以下源文件或构建产物仍引用旧网关：${offenders.join('、')}`)
})
