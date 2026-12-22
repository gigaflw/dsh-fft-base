import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { FTSHARE_API_KEY_REF, FTSHARE_CREDENTIAL_EVENTS, type ApiKeySettings } from './contract.js'
import type { FeatureLogger } from './logging.js'
import { createApiKeySettings } from './service.js'
import { defineSettingsModule } from '../../core/module-registry.js'
import { createApiKeyRpcMethods } from './rpc.js'
import { KeyAccessController } from '../key-access/controller.js'
declare module '@deepseek-ai/cordis' {
  interface Events {
    'credentials/reference-updated'(ref: CredentialRef): void
  }
}
/**
 * Build the `apiKey` module, closing over the plugin's named logger.
 *
 * 工厂化与 `createLogsModule` 一致：插件入口在 `apply` 里取一次 `ctx.logger()`
 * （无参 = 插件名）再传进来，因此 feature 不依赖模块级单例，也不认识 cordis。
 * @param logger - 可选具名 logger；省略时本模块不写任何日志（既有调用方不变）。
 * @returns 可交给 `ctx.ftshareSettings.modules.register` 的模块。
 */
export function createApiKeyModule(logger?: FeatureLogger, access: KeyAccessController = new KeyAccessController()) {
  return defineSettingsModule<'apiKey', ApiKeySettings>({
    namespace: 'apiKey', inject: ['credentials'],
    create(ctx) {
      const ref = credentialRef(FTSHARE_API_KEY_REF)
      const owner = createApiKeySettings({
        resolve: async () => (await ctx.credentials.resolve(ref))?.value,
        describe: () => ctx.credentials.describe(ref),
        set: value => ctx.credentials.set(ref, value),
        clear: () => ctx.credentials.unset(ref),
      }, undefined, logger, access)
      for (const event of FTSHARE_CREDENTIAL_EVENTS) ctx.on(event, changed => { if (changed === ref) owner.invalidate() })
      // Turn boundaries are observed from committed session events; the lease
      // itself stays in memory and disappears with this process.
      const bus = ctx as unknown as { on(name: string, listener: (...args: any[]) => void): () => void }
      bus.on('session/event', (session: { id?: unknown } | undefined, event: { type?: unknown; data?: unknown } | undefined) => {
        if (typeof session?.id !== 'string' || typeof event?.type !== 'string') return
        access.observeSessionEvent(session.id, { type: event.type, data: event.data })
      })
      bus.on('session/disposed', (session: { id?: unknown } | undefined) => {
        if (typeof session?.id === 'string') access.observeSessionEvent(session.id, { type: 'session/disposed' })
      })
      ctx.effect(() => () => owner.dispose(), 'ftshare-settings: API key lifecycle')
      return { service: owner.api, rpcMethods: createApiKeyRpcMethods(owner.api) }
    },
  })
}
