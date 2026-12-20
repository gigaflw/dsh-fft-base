/**
 * K 线运行环境的只读诊断快照。
 *
 * 诊断包只能看到 FT 宿主自己的 cordis 日志；K 线后端的 Python 准备过程、失败分类
 * 和版本在另一个进程/另一套缓存目录里。这里不启动、不修复、不调用 K 线服务，只按
 * 它已经写下的文件契约读取当前宿主的快照，供日志导出合并：
 *
 * - `<DSH_KLINE_CACHE_DIR 或平台默认>/bootstrap.log`
 * - `<...>/logs/backend-<当前宿主 PID>.log`
 * - `<...>/logs/backend-<当前宿主 PID>.json`
 *
 * 版本从宿主自己的包解析取得（聚合包 → 嵌套的 K 线包）；解析不到时保留 `unknown`，
 * 不扫描目录、不猜安装布局。所有内容仍走日志导出的体积、脱敏和截断规则。
 */

import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Host package lookup slice; deliberately structural so tests need no Cordis. */
export interface KlinePackageLookup {
  packageOf(specifier: string, parentUrl: string): { readonly dir?: string; readonly version?: string } | undefined
}

/** Host context slice used for version resolution. */
export interface KlineDiagnosticsContext {
  readonly baseUrl?: string
  get?(name: string): unknown
}

export interface KlineManifest {
  readonly version?: string
  readonly versionSource?: 'bundle' | 'direct' | 'override' | 'none'
  readonly state: 'ready' | 'preparing' | 'failed' | 'unknown'
  readonly backendPresent: boolean
  readonly hostProcessId: number
  readonly updatedAt?: string
  readonly stage?: string
  readonly python?: {
    readonly status?: string
    readonly version?: string
    readonly minimum?: string
  }
  readonly dependencies?: string
  readonly failureCode?: string
  readonly sources: {
    readonly cacheDir: string
    readonly bootstrap: string
    readonly backendLog: string
    readonly backendJson: string
  }
}

export interface KlineDiagnostics {
  readonly manifest: KlineManifest
  /** Existing files in display order; missing files are still described by the manifest. */
  readonly files: readonly string[]
}

export interface KlineDiagnosticsOptions {
  readonly ctx?: KlineDiagnosticsContext
  readonly env?: NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
  readonly pid?: number
  readonly home?: string
}

const KLINE_BUNDLE = '@dsh-ft/finance-all-in-one'
// Upstream renamed the package in 0.8.0. Finance bundles from 1.5.1 depend on
// `superkline`, while older bundles still install the scoped name; keep both so
// one settings release can read the runtime version from either layout.
const KLINE_PACKAGES = ['superkline', '@ftshare-lab/dsh-kline'] as const
const MAX_JSON_BYTES = 256 * 1024

/** Same default cache root the K 线 launcher uses for a DSH host. */
export function klineCacheDirectory(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
  const explicit = String(env.DSH_KLINE_CACHE_DIR ?? '').trim()
  if (explicit !== '') return resolve(explicit)
  if (platform === 'win32') {
    const local = String(env.LOCALAPPDATA ?? env.APPDATA ?? '').trim()
    return join(local === '' ? join(home, 'AppData', 'Local') : local, 'dsh_kline')
  }
  const cache = String(env.XDG_CACHE_HOME ?? '').trim()
  return join(cache === '' ? join(home, '.cache') : cache, 'dsh_kline')
}

/** Read a small JSON file, returning undefined for missing/unreadable/invalid input. */
async function readJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const text = await readFile(path, 'utf8')
    if (text.length > MAX_JSON_BYTES) return undefined
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Resolve the installed K 线 version through the profile's package table. */
async function resolveKlineVersion(ctx: KlineDiagnosticsContext | undefined, env: NodeJS.ProcessEnv): Promise<Pick<KlineManifest, 'version' | 'versionSource'>> {
  const override = String(env.DSH_KLINE_PACKAGE_ROOT ?? '').trim()
  if (override !== '') {
    const manifest = await readJson(join(override, 'package.json'))
    const version = text(manifest?.version)
    if (version !== undefined) return { version, versionSource: 'override' }
  }
  let lookup: KlinePackageLookup | undefined
  try { lookup = ctx?.get?.('pluginPackages') as KlinePackageLookup | undefined } catch { lookup = undefined }
  if (lookup === undefined) return { versionSource: 'none' }
  // A plugin context normally carries the profile base URL. Falling back to
  // this module URL keeps the lookup useful in a hand-built/test context: Node
  // still walks up to the profile's node_modules from the settings package.
  const baseUrl = ctx?.baseUrl === undefined || ctx.baseUrl === '' ? import.meta.url : ctx.baseUrl
  try {
    const bundle = lookup.packageOf(KLINE_BUNDLE, baseUrl)
    const bundleUrl = bundle?.dir === undefined ? undefined : pathToFileURL(join(bundle.dir, 'package.json')).href
    for (const packageName of KLINE_PACKAGES) {
      if (bundleUrl !== undefined) {
        const nested = lookup.packageOf(packageName, bundleUrl)
        if (nested?.version !== undefined) return { version: nested.version, versionSource: 'bundle' }
      }
      const direct = lookup.packageOf(packageName, baseUrl)
      if (direct?.version !== undefined) return { version: direct.version, versionSource: 'direct' }
    }
  } catch {
    // A broken resolution is a missing version, not an export failure.
  }
  return { versionSource: 'none' }
}

/** Turn the backend status file into the small, stable manifest block. */
function manifestFromStatus(
  base: Pick<KlineManifest, 'version' | 'versionSource' | 'hostProcessId' | 'sources'>,
  status: Record<string, unknown> | undefined,
): KlineManifest {
  const runtime = record(status?.runtime)
  const python = record(runtime?.python)
  const stage = text(runtime?.stage) ?? text(status?.phase)
  const failureCode = text(runtime?.failure_code) ?? text(status?.failure_code) ?? text(status?.error)
  const ok = status?.ok === true || stage === 'ready'
  const blocked = stage === 'blocked' || (failureCode !== undefined && failureCode !== 'runtime_preparing')
  const state: KlineManifest['state'] = ok && failureCode === undefined
    ? 'ready'
    : blocked
      ? 'failed'
      : stage !== undefined
        ? 'preparing'
        : 'unknown'
  const updated = typeof status?.updated_at === 'number' && Number.isFinite(status.updated_at)
    ? new Date(status.updated_at).toISOString()
    : undefined
  const pythonValue = python === undefined
    ? undefined
    : {
        ...(text(python.status) === undefined ? {} : { status: text(python.status) }),
        ...(text(python.version) === undefined ? {} : { version: text(python.version) }),
        ...(text(python.minimum) === undefined ? {} : { minimum: text(python.minimum) }),
      }
  return {
    ...base,
    state,
    backendPresent: status !== undefined,
    ...(updated === undefined ? {} : { updatedAt: updated }),
    ...(stage === undefined ? {} : { stage }),
    ...(pythonValue === undefined || Object.keys(pythonValue).length === 0 ? {} : { python: pythonValue }),
    ...(text(runtime?.dependencies) === undefined ? {} : { dependencies: text(runtime?.dependencies) }),
    ...(failureCode === undefined ? {} : { failureCode }),
  }
}

/**
 * Collect one read of the current host's K 线 runtime files.
 *
 * This never starts K 线, never talks to its chart service, and never throws for a
 * missing or malformed file: the export must still work on a half-installed machine.
 */
export async function collectKlineDiagnostics(options: KlineDiagnosticsOptions = {}): Promise<KlineDiagnostics> {
  const env = options.env ?? process.env
  const pid = options.pid ?? process.pid
  const cacheDir = klineCacheDirectory(env, options.platform ?? process.platform, options.home ?? homedir())
  const bootstrap = join(cacheDir, 'bootstrap.log')
  const backendLog = join(cacheDir, 'logs', `backend-${pid}.log`)
  const backendJson = join(cacheDir, 'logs', `backend-${pid}.json`)
  const version = await resolveKlineVersion(options.ctx, env)
  const status = await readJson(backendJson)
  const sources = { cacheDir, bootstrap, backendLog, backendJson }
  const manifest = manifestFromStatus({ ...version, hostProcessId: pid, sources }, status)
  const candidates = [bootstrap, backendLog, backendJson]
  const files: string[] = []
  for (const path of candidates) {
    try {
      if ((await stat(path)).isFile()) files.push(path)
    } catch {
      // Missing files are still described in the manifest; loadLogExport will
      // report them as missing for the source list.
    }
  }
  return { manifest, files }
}
