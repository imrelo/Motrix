import { BridgeReceiverError } from '@core/bridge-receiver/errors'
import {
  admitMediaRequest,
  type MediaRequestPolicy,
} from '@core/media/media-request-policy'
import { ErrorCodes, makeMdxpError } from '@motrix/mdxp'
import {
  type PluginHlsResult,
  pluginHlsResultSchema,
} from '@shared/schemas/plugin-hls-result'
import { urlMatchesHostPermissions } from './hooks/eligibility'
import type { PluginHost } from './host/plugin-host'
import type { PluginRegistry } from './plugin-registry'

export type ResolvedHls = PluginHlsResult & {
  requestPolicy: MediaRequestPolicy
}
export type ResolveToHls = (
  url: string,
  cookieHeader?: string,
  options?: { sourceKind: 'hls' }
) => Promise<ResolvedHls | null>

export function makeResolveToHls(
  registry: Pick<PluginRegistry, 'entries'>,
  host: Pick<PluginHost, 'activate' | 'invokeCommand'>,
  getUserAgent?: () => string | undefined
): ResolveToHls {
  return async (url, cookieHeader, options) => {
    const candidates = registry
      .entries()
      .filter(
        (entry) =>
          entry.enabled &&
          entry.manifest.categories?.includes('site-resolver') &&
          entry.manifest.permissions.includes('http') &&
          entry.manifest.contributes.commands?.some(
            (command) =>
              command.public === true &&
              command.id === `${entry.manifest.id}.resolve`
          ) &&
          urlMatchesHostPermissions(entry.manifest.hostPermissions, url)
      )
      .sort((a, b) => {
        if (a.origin !== b.origin) return a.origin === 'builtin' ? -1 : 1
        return a.manifest.id < b.manifest.id
          ? -1
          : a.manifest.id > b.manifest.id
            ? 1
            : 0
      })
    let failed = false
    for (const entry of candidates) {
      let value: unknown
      try {
        const schema = entry.manifest.contributes.commands?.find(
          (command) => command.id === `${entry.manifest.id}.resolve`
        )?.argsSchema
        const acceptsUserAgent =
          schema !== null &&
          typeof schema === 'object' &&
          'properties' in schema &&
          schema.properties !== null &&
          typeof schema.properties === 'object' &&
          Object.hasOwn(schema.properties, 'userAgent')
        const userAgent = acceptsUserAgent ? getUserAgent?.() : undefined
        await host.activate(entry.manifest.id)
        value = await host.invokeCommand(
          entry.manifest.id,
          `${entry.manifest.id}.resolve`,
          {
            url,
            ...(cookieHeader ? { cookies: cookieHeader } : {}),
            ...(userAgent ? { userAgent } : {}),
          }
        )
      } catch {
        failed = true
        continue
      }
      if (
        !value ||
        typeof value !== 'object' ||
        !('kind' in value) ||
        value.kind !== 'hls'
      )
        continue
      const current = registry
        .entries()
        .find((candidate) => candidate.manifest.id === entry.manifest.id)
      if (!current?.enabled || current.manifest !== entry.manifest) {
        throw new BridgeReceiverError(
          'invalid-payload',
          'HLS resolver policy changed during resolution'
        )
      }
      const parsed = pluginHlsResultSchema.safeParse(value)
      if (!parsed.success)
        throw new BridgeReceiverError(
          'invalid-payload',
          'Invalid resolved HLS input'
        )
      const resolved = parsed.data
      const requestPolicy: MediaRequestPolicy = {
        hostPermissions: [...(entry.manifest.hostPermissions ?? [])],
        ...(resolved.expiresAt !== undefined
          ? { expiresAt: resolved.expiresAt }
          : {}),
      }
      admitMediaRequest(resolved.baseUrl, requestPolicy)
      if (resolved.audio)
        admitMediaRequest(resolved.audio.baseUrl, requestPolicy)
      return { ...resolved, requestPolicy }
    }
    if (failed && options?.sourceKind === 'hls') {
      throw makeMdxpError(
        ErrorCodes.CapabilityNotSupported,
        'HLS source resolution failed. Check the configured User-Agent and retry.',
        { retryable: true }
      )
    }
    return null
  }
}
