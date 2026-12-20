/**
 * K 线运行环境诊断快照测试：文件契约、版本解析、失败状态、诊断包合并与脱敏。
 * 只读临时目录，不启动 K 线、不访问网络。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { Context } from '@deepseek-ai/cordis'
import * as plugin from '../lib/index.js'
import { LOGS_ARCHIVE_LOG, LOGS_ARCHIVE_MANIFEST } from '../lib/features/logs/contract.js'
import { buildLogArchive } from '../lib/features/logs/archive.js'
import { buildLogExport } from '../lib/features/logs/export.js'
import { collectKlineDiagnostics } from '../lib/features/logs/kline.js'

const clockStart = Date.parse('2026-12-14T15:00:00.000+08:00')
let counter = 0

async function tempRoot(t) {
  const root = fileURLToPath(new URL(`../tmp/kline-diagnostics-${process.pid}-${++counter}/`, import.meta.url))
  await mkdir(root, { recursive: true })
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true }).catch(() => {})
  await writeFile(path, JSON.stringify(value), 'utf8')
}

function fakePackageLookup(bundleDir, version) {
  return {
    packageOf(name, parent) {
      if (name === '@dsh-ft/finance-all-in-one') return { dir: bundleDir, version: '1.4.0' }
      if (name === '@ftshare-lab/dsh-kline' && parent.includes(bundleDir)) return { dir: join(bundleDir, 'node_modules/@ftshare-lab/dsh-kline'), version }
      return undefined
    },
  }
}

async function makeDiagnostics(t, { status = true } = {}) {
  const root = await tempRoot(t)
  const cache = join(root, 'cache')
  const logs = join(cache, 'logs')
  await mkdir(logs, { recursive: true })
  await writeFile(join(cache, 'bootstrap.log'), '[dsh_kline] Python candidate: {"code":"PYTHON_VERSION_TOO_OLD","version":"3.9"}\n', 'utf8')
  await writeFile(join(logs, 'backend-4242.log'), '[dsh_kline] Runtime preparation failed [PYTHON_VERSION_TOO_OLD]\n', 'utf8')
  if (status) {
    await writeFile(join(logs, 'backend-4242.json'), JSON.stringify({
      ok: false,
      phase: 'recovering',
      error: 'backend_exited',
      host_process_id: 4242,
      updated_at: clockStart,
      runtime: {
        stage: 'blocked',
        failure_code: 'PYTHON_VERSION_TOO_OLD',
        python: { status: 'too_old', minimum: '3.11', version: '3.9' },
        dependencies: 'pending',
      },
    }), 'utf8')
  }
  const bundleDir = join(root, 'bundle')
  const klineDir = join(bundleDir, 'node_modules/@ftshare-lab/dsh-kline')
  await mkdir(klineDir, { recursive: true })
  await writeJson(join(bundleDir, 'package.json'), { name: '@dsh-ft/finance-all-in-one', version: '1.4.0' })
  await writeJson(join(klineDir, 'package.json'), { name: '@ftshare-lab/dsh-kline', version: '0.7.1' })
  return {
    root,
    cache,
    diagnostics: await collectKlineDiagnostics({
      ctx: { baseUrl: 'file:///profile/cordis.yml', get: name => name === 'pluginPackages' ? fakePackageLookup(bundleDir, '0.7.1') : undefined },
      env: { ...process.env, DSH_KLINE_CACHE_DIR: cache },
      pid: 4242,
      home: root,
      platform: process.platform,
    }),
  }
}

test('reads the current host backend status and resolves the bundle-nested K line version', async t => {
  const { diagnostics } = await makeDiagnostics(t)
  assert.equal(diagnostics.manifest.version, '0.7.1')
  assert.equal(diagnostics.manifest.versionSource, 'bundle')
  assert.equal(diagnostics.manifest.state, 'failed')
  assert.equal(diagnostics.manifest.backendPresent, true)
  assert.equal(diagnostics.manifest.python?.version, '3.9')
  assert.equal(diagnostics.manifest.python?.status, 'too_old')
  assert.equal(diagnostics.manifest.failureCode, 'PYTHON_VERSION_TOO_OLD')
  assert.equal(diagnostics.manifest.hostProcessId, 4242)
  assert.equal(diagnostics.files.length, 3)
})

test('missing backend JSON keeps the export usable and reports unknown state', async t => {
  const { diagnostics } = await makeDiagnostics(t, { status: false })
  assert.equal(diagnostics.manifest.backendPresent, false)
  assert.equal(diagnostics.manifest.state, 'unknown')
  assert.equal(diagnostics.manifest.python, undefined)
  assert.equal(diagnostics.manifest.version, '0.7.1')
})

test('renamed superkline wins over the legacy scoped package', async t => {
  const root = await tempRoot(t)
  const bundleDir = join(root, 'bundle')
  const packages = new Map([
    ['superkline', { dir: join(bundleDir, 'node_modules/superkline'), version: '0.9.0', nested: true }],
    ['@ftshare-lab/dsh-kline', { dir: join(bundleDir, 'node_modules/@ftshare-lab/dsh-kline'), version: '0.7.1', nested: true }],
  ])
  const diagnostics = await collectKlineDiagnostics({
    ctx: {
      baseUrl: 'file:///profile/cordis.yml',
      get: name => name === 'pluginPackages' ? {
        packageOf(name, parent) {
          if (name === '@dsh-ft/finance-all-in-one') return { dir: bundleDir, version: '1.5.1' }
          const pkg = packages.get(name)
          return pkg !== undefined && parent.includes(bundleDir) ? pkg : undefined
        },
      } : undefined,
    },
    env: { ...process.env, DSH_KLINE_CACHE_DIR: join(root, 'cache') },
    pid: 1,
    home: root,
  })
  assert.equal(diagnostics.manifest.version, '0.9.0')
  assert.equal(diagnostics.manifest.versionSource, 'bundle')
})

test('renamed superkline resolves when installed directly without the finance bundle', async t => {
  const root = await tempRoot(t)
  const klineDir = join(root, 'node_modules/superkline')
  const diagnostics = await collectKlineDiagnostics({
    ctx: {
      baseUrl: 'file:///profile/cordis.yml',
      get: name => name === 'pluginPackages' ? {
        packageOf(packageName) {
          return packageName === 'superkline' ? { dir: klineDir, version: '0.9.0' } : undefined
        },
      } : undefined,
    },
    env: { ...process.env, DSH_KLINE_CACHE_DIR: join(root, 'cache') },
    pid: 1,
    home: root,
  })
  assert.equal(diagnostics.manifest.version, '0.9.0')
  assert.equal(diagnostics.manifest.versionSource, 'direct')
})

test('an explicit package root wins over the host lookup', async t => {
  const root = await tempRoot(t)
  const packageRoot = join(root, 'kline-package')
  await mkdir(packageRoot, { recursive: true })
  await writeJson(join(packageRoot, 'package.json'), { name: '@ftshare-lab/dsh-kline', version: '0.7.2' })
  const diagnostics = await collectKlineDiagnostics({
    env: { ...process.env, DSH_KLINE_CACHE_DIR: join(root, 'cache'), DSH_KLINE_PACKAGE_ROOT: packageRoot },
    pid: 1,
    home: root,
  })
  assert.equal(diagnostics.manifest.version, '0.7.2')
  assert.equal(diagnostics.manifest.versionSource, 'override')
})

test('the archive manifest carries the K line snapshot and includes its logs', async t => {
  const { root, diagnostics } = await makeDiagnostics(t)
  const primary = join(root, 'current.log')
  await writeFile(primary, '2026-12-14T15:00:00.000+08:00 WARN  ft-probe 主日志\n', 'utf8')
  const archive = await buildLogArchive({
    filePath: primary,
    sources: [],
    homeDisplay: '~/.dsh',
    pluginVersion: '0.8.0',
    environment: 'node v24.0.0 darwin arm64',
    now: () => clockStart,
    kline: diagnostics,
  })
  const files = unzipSync(archive.bytes)
  const log = new TextDecoder().decode(files[LOGS_ARCHIVE_LOG])
  const manifest = JSON.parse(new TextDecoder().decode(files[LOGS_ARCHIVE_MANIFEST]))
  assert.match(log, /K 线：版本=0\.7\.1 状态=failed Python=3\.9/)
  assert.match(log, /PYTHON_VERSION_TOO_OLD/)
  assert.equal(manifest.kline.version, '0.7.1')
  assert.equal(manifest.kline.python.version, '3.9')
  assert.equal(manifest.kline.failureCode, 'PYTHON_VERSION_TOO_OLD')
  assert.ok(manifest.sources.some(source => source.path.endsWith('bootstrap.log')))
  assert.ok(manifest.sources.some(source => source.path.endsWith('backend-4242.json')))
})

test('redaction applies to extra sources before they are summarized', async t => {
  const root = await tempRoot(t)
  const primary = join(root, 'current.log')
  const extra = join(root, 'kline.log')
  await writeFile(primary, '2026-12-14T15:00:00.000+08:00 INFO  ft-probe 主日志\n', 'utf8')
  await writeFile(extra, 'sk-live-secret must not leak\n', 'utf8')
  const result = await buildLogExport({
    filePath: primary,
    sources: [extra],
    homeDisplay: '~/.dsh',
    pluginVersion: '0.8.0',
    now: () => clockStart,
    redact: text => text.replace('sk-live-secret', '***'),
  })
  assert.doesNotMatch(result.text, /sk-live-secret/)
  assert.match(result.text, /\*\*\* must not leak/)
})


test('the settings logs service includes the K line snapshot in its own export', async t => {
  const root = await tempRoot(t)
  const cache = join(root, 'cache')
  const logs = join(cache, 'logs')
  const packageRoot = join(root, 'kline-package')
  await mkdir(logs, { recursive: true })
  await mkdir(packageRoot, { recursive: true })
  await writeFile(join(cache, 'bootstrap.log'), '[dsh_kline] Python candidate: PYTHON_VERSION_TOO_OLD 3.9\n', 'utf8')
  await writeFile(join(logs, `backend-${process.pid}.log`), '[dsh_kline] Runtime preparation failed [PYTHON_VERSION_TOO_OLD]\n', 'utf8')
  await writeFile(join(logs, `backend-${process.pid}.json`), JSON.stringify({
    ok: false, error: 'backend_exited', host_process_id: process.pid,
    runtime: { stage: 'blocked', failure_code: 'PYTHON_VERSION_TOO_OLD', python: { status: 'too_old', version: '3.9', minimum: '3.11' } },
  }), 'utf8')
  await writeJson(join(packageRoot, 'package.json'), { name: '@ftshare-lab/dsh-kline', version: '0.7.2' })

  const previousCache = process.env.DSH_KLINE_CACHE_DIR
  const previousPackage = process.env.DSH_KLINE_PACKAGE_ROOT
  const previousHome = process.env.DSH_HOME
  process.env.DSH_KLINE_CACHE_DIR = cache
  process.env.DSH_KLINE_PACKAGE_ROOT = packageRoot
  process.env.DSH_HOME = join(root, 'home')
  t.after(() => {
    for (const [key, value] of [['DSH_KLINE_CACHE_DIR', previousCache], ['DSH_KLINE_PACKAGE_ROOT', previousPackage], ['DSH_HOME', previousHome]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const ctx = new Context()
  ctx.provide('credentials', { async resolve() { return undefined }, async describe() { return { configured: false, writable: true } }, async set() {}, async unset() {} })
  const fiber = await ctx.plugin(plugin)
  t.after(() => fiber.dispose())
  ctx.logger('ft-probe').warn('host-export')
  await ctx.ftshareSettings.logs.flush()
  const exported = await ctx.ftshareSettings.logs.export()
  assert.match(exported.text, /# K 线：版本=0\.7\.2 状态=failed Python=3\.9/)
  assert.match(exported.text, /PYTHON_VERSION_TOO_OLD/)
})
