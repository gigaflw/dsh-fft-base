/**
 * Public host entry for installation identity and versioned local data.
 * Features call `ensureInstallation()` before their first own write of a boot;
 * the first call adopts the home, later calls in the same process reuse it.
 */
import { resolveDshHome } from '../logs/home.js'
import { InstallationRegistry, type InstallationOptions } from './registry.js'

export * from './contract.js'
export * from './registry.js'
export * from './versioned-store.js'

const registries = new Map<string, InstallationRegistry>()

/**
 * Resolve or adopt this home's installation state. Synchronous by design: a
 * caller can establish the manifest before any async store opens.
 */
export function ensureInstallation(home: string = resolveDshHome(), options: Omit<InstallationOptions, 'home'> = {}): InstallationRegistry {
  const existing = registries.get(home)
  if (existing !== undefined) {
    existing.ensurePersisted()
    return existing
  }
  const registry = new InstallationRegistry({ home, ...options })
  registries.set(home, registry)
  return registry
}

/** Test seam: forget process-cached registries so file recovery can be exercised. */
export function forgetInstallationForTests(home?: string): void {
  if (home === undefined) registries.clear()
  else registries.delete(home)
}
