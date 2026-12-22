/** Synchronous token-owned advisory lock with atomic token publication. */
import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { InstallationError } from './contract.js'

const sleepBriefly = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }

function ownerAlive(token: string): boolean {
  const pid = Number(token.split(':')[0])
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

export function withSyncFileLock<T>(lock: string, operation: () => T, timeoutMs = 12_000): T {
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 })
  const token = `${process.pid}:${randomUUID()}`
  const staging = `${lock}.token-${process.pid}-${randomUUID()}`
  writeFileSync(staging, token, { mode: 0o600 })
  const deadline = Date.now() + timeoutMs
  try {
    for (;;) {
      try {
        // The lock name appears only with its complete owner token already in it.
        linkSync(staging, lock)
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EEXIST') {
          if (Date.now() > deadline) throw new InstallationError('lock_timeout', `local state is busy: ${lock}`)
          sleepBriefly(10)
          continue
        }
      }
      let observed = ''
      let stale = false
      let observedIno: number | undefined
      try {
        observed = readFileSync(lock, 'utf8')
        const info = statSync(lock, { bigint: true })
        observedIno = Number(info.ino)
        // Empty/unparseable/new tokens are treated as occupied, never as stale.
        stale = /^\d+:[^:]+$/.test(observed) && !ownerAlive(observed) && Date.now() - Number(info.mtimeNs / 1_000_000n) > 250
      } catch { /* unreadable or just disappeared: retry within deadline */ }
      if (stale && observedIno !== undefined) {
        const tomb = `${lock}.reclaim-${process.pid}-${randomUUID()}`
        try {
          linkSync(lock, tomb)
          const same = readFileSync(tomb, 'utf8') === observed && Number(statSync(lock, { bigint: true }).ino) === observedIno
          if (same) unlinkSync(lock)
        } catch { /* another waiter changed or reclaimed it */ } finally { try { unlinkSync(tomb) } catch { /* never created */ } }
        sleepBriefly(5)
        continue
      }
      if (Date.now() > deadline) throw new InstallationError('lock_timeout', `local state is busy: ${lock}`)
      sleepBriefly(10)
    }
    try { return operation() } finally {
      try { if (readFileSync(lock, 'utf8') === token) unlinkSync(lock) } catch { /* not ours or already removed */ }
    }
  } finally { try { unlinkSync(staging) } catch { /* already removed */ } }
}
