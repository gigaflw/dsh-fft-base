import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FTSHARE_API_KEY_APPLY_URL, FTSHARE_GATEWAY_UTM } from '../lib/features/api-key/contract.js'
import { probeApiKey } from '../lib/features/api-key/probe.js'

const row = { open: '10', high: '12', low: '9', close: '11', ts_millis: 1720000000000 }
const response = () => new Response(JSON.stringify({ code: 200, message: 'success', data: [row] }), { status: 200 })

const utmOf = url => ({
  utm_campaign_id: url.searchParams.get('utm_campaign_id'),
  utm_source: url.searchParams.get('utm_source'),
  utm_medium: url.searchParams.get('utm_medium'),
  utm_campaign: url.searchParams.get('utm_campaign'),
})

test('both key probes carry the channel utm trio, and business params survive', async () => {
  const calls = []
  const report = await probeApiKey('test-secret', new AbortController().signal, async (url, init) => {
    calls.push({ url, init })
    return response()
  }, 1789516800000)
  assert.equal(report.status, 'passed')
  assert.equal(calls.length, 2)
  // 归因与落地页同口径：source/medium/campaign 三项一致（campaign_id 只在网关请求上）。
  const landing = new URL(FTSHARE_API_KEY_APPLY_URL)
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign']) {
    assert.equal(landing.searchParams.get(name), FTSHARE_GATEWAY_UTM[name])
  }
  assert.equal(landing.searchParams.has('utm_campaign_id'), false)
  for (const { url } of calls) {
    assert.deepEqual(utmOf(url), { ...FTSHARE_GATEWAY_UTM })
  }
  // 归因不能挤掉探针自己的校验参数。
  assert.equal(calls[0].url.searchParams.get('symbol'), '600519.SH')
  assert.equal(calls[1].url.searchParams.get('limit'), '1')
  assert.equal(calls[1].url.searchParams.get('adjust_kind'), 'none')
  assert.ok(calls[1].url.searchParams.has('since_ts_millis'))
  assert.ok(calls[1].url.searchParams.has('until_ts_millis'))
  // 凭据仍然只在请求头里，不进 URL。
  assert.ok(!calls.some(({ url }) => url.toString().includes('test-secret')))
})

test('utm params are not duplicated across the two probes', async () => {
  const calls = []
  await probeApiKey('test-secret', new AbortController().signal, async url => {
    calls.push(url)
    return response()
  }, 1789516800000)
  for (const url of calls) {
    for (const name of Object.keys(FTSHARE_GATEWAY_UTM)) {
      assert.equal(url.searchParams.getAll(name).length, 1)
    }
  }
})