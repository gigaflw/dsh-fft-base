/** Non-blocking token-owned file lock for asynchronous local store migrations. */
import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { InstallationError } from './contract.js'

function ownerAlive(token: string): boolean {
  const pid = Number(token.split(':')[0])
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

export async function withAsyncFileLock<T>(target: string, operation: () => Promise<T>, timeoutMs = 12_000): Promise<T> {
  const lock = `${target}.lock`
  await mkdir(dirname(lock), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${randomUUID()}`
  const staging = `${lock}.token-${process.pid}-${randomUUID()}`
  await writeFile(staging, token, { mode: 0o600 })
  const deadline = Date.now() + timeoutMs
  try {
    for (;;) {
      try { await link(staging, lock); break } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          if (Date.now() > deadline) throw new InstallationError('lock_timeout', `local store is busy: ${target}`)
          await sleep(10); continue
        }
      }
      let observed = ''
      let stale = false
      let observedIno: number | undefined
      try {
        observed = await readFile(lock, 'utf8')
        const info = await stat(lock, { bigint: true })
        observedIno = Number(info.ino)
        stale = /^\d+:[^:]+$/.test(observed) && !ownerAlive(observed) && Date.now() - Number(info.mtimeNs / 1_000_000n) > 250
      } catch { /* unreadable or changed: retry within deadline */ }
      if (stale && observedIno !== undefined) {
        const tomb = `${lock}.reclaim-${process.pid}-${randomUUID()}`
        try {
          await link(lock, tomb)
          const same = await readFile(tomb, 'utf8') === observed && Number((await stat(lock, { bigint: true })).ino) === observedIno
          if (same) await unlink(lock)
        } catch { /* another waiter changed or reclaimed it */ } finally { await unlink(tomb).catch(() => undefined) }
        await sleep(5); continue
      }
      if (Date.now() > deadline) throw new InstallationError('lock_timeout', `local store is busy: ${target}`)
      await sleep(10)
    }
    try { return await operation() } finally {
      try { if (await readFile(lock, 'utf8') === token) await unlink(lock) } catch { /* not ours */ }
    }
  } finally { await unlink(staging).catch(() => undefined) }
}
