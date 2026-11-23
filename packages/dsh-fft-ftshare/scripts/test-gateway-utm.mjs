/**
 * 网关请求的渠道归因（utm 三件套）守护测试，**不发网络**。
 *
 * 背景：插件落地页上的 utm 由浏览器带走，永远进不了网关日志；只有请求 URL 上带
 * 三件套、且活动已在网关登记，`ft_gateway` 才会落 `utm_*` 值。这里守住四件事：
 * 1. 默认端点补齐三件套，且与落地页同口径；
 * 2. 幂等——重复调用不会出现同名参数两份；
 * 3. 用户自己带的归因参数不覆盖（可能属于别的渠道）；
 * 4. 自定义端点（企业代理/自建网关）一个参数都不加。
 */
import assert from 'node:assert/strict'

import { FTSHARE_GATEWAY_ENDPOINT, FTSHARE_GATEWAY_UTM, gatewayRequestUrl } from '../lib/transport.js'
import { FTSHARE_UPGRADE_URL } from '../lib/index.js'

/** 取出 URL 上的 utm 四件套。 */
const utmOf = url => ({
  utm_campaign_id: url.searchParams.get('utm_campaign_id'),
  utm_source: url.searchParams.get('utm_source'),
  utm_medium: url.searchParams.get('utm_medium'),
  utm_campaign: url.searchParams.get('utm_campaign'),
})

// 1. 默认端点：协议、主机、路径都不变，只多三件套。
{
  const url = gatewayRequestUrl(FTSHARE_GATEWAY_ENDPOINT)
  assert.equal(url.origin, 'https://market.ft.tech')
  assert.equal(url.pathname, '/gateway/mcp')
  assert.deepEqual(utmOf(url), { ...FTSHARE_GATEWAY_UTM })
  assert.equal(url.searchParams.get('utm_campaign_id'), 'dsh-channel')
}

// 2. 与落地页同口径：source/medium/campaign 三项必须一致，否则归因会被算成两个渠道；
//    campaign_id 只属于网关登记，落地页不带。
{
  const landing = utmOf(new URL(FTSHARE_UPGRADE_URL))
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign']) {
    assert.equal(landing[name], FTSHARE_GATEWAY_UTM[name])
  }
  assert.equal(landing.utm_campaign_id, null)
}

// 3. 幂等：同一个地址解析两次，每种参数仍然只有一份。
{
  const once = gatewayRequestUrl(FTSHARE_GATEWAY_ENDPOINT)
  const twice = gatewayRequestUrl(once.toString())
  assert.deepEqual([...twice.searchParams.keys()].sort(), [...once.searchParams.keys()].sort())
  assert.deepEqual(utmOf(twice), { ...FTSHARE_GATEWAY_UTM })
}

// 4. 用户自己带的归因参数不覆盖（幂等位已占，值保持用户给的）。
{
  const url = gatewayRequestUrl('https://market.ft.tech/gateway/mcp?utm_campaign=other')
  assert.equal(url.searchParams.get('utm_campaign'), 'other')
  assert.equal(url.searchParams.get('utm_source'), 'dsh-fft')
  assert.equal(url.searchParams.get('utm_medium'), 'AI')
}

// 5. 自定义端点原样返回：不塞参数，也不改写端口与路径。
{
  const custom = 'https://gateway.example.internal:8443/mcp?token=abc'
  const url = gatewayRequestUrl(custom)
  assert.equal(url.toString(), custom)
  assert.equal(url.searchParams.has('utm_source'), false)
}

// 6. 只看主机名，不匹配形似域名（避免把别人的网关当成自家网关）。
{
  const near = gatewayRequestUrl('https://market.ft.tech.example.com/gateway/mcp')
  assert.equal(near.searchParams.has('utm_source'), false)
}

console.log('gateway utm: ok')