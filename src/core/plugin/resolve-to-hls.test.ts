import type { PluginManifest } from '@shared/types/plugin'
import { describe, expect, it, vi } from 'vitest'
import { makeResolveToHls } from './resolve-to-hls'

function fixture(overrides: Partial<PluginManifest> = {}) {
  const manifest: PluginManifest = {
    manifestVersion: 1,
    id: 'example.hls',
    name: 'HLS',
    description: 'Test',
    version: '1.0.0',
    engines: { motrix: '>=2.4.8' },
    main: 'index.js',
    categories: ['site-resolver'],
    activationEvents: [],
    permissions: ['http'],
    hostPermissions: ['https://example.test/*'],
    contributes: {
      commands: [{ id: 'example.hls.resolve', title: 'Resolve', public: true }],
    },
    ...overrides,
  }
  const entry = { manifest, enabled: true, origin: 'community' as const }
  const invokeCommand = vi.fn().mockResolvedValue({
    kind: 'hls',
    playlist: '#EXTM3U\n#EXT-X-ENDLIST',
    baseUrl: 'https://example.test/playlist',
    requestPolicy: { hostPermissions: ['<all_urls>'] },
  })
  const host = { activate: vi.fn().mockResolvedValue(undefined), invokeCommand }
  const resolve = makeResolveToHls({ entries: () => [entry] }, host)
  return { resolve, host, entry }
}

describe('plugin HLS resolver', () => {
  it('derives policy from the manifest rather than guest output and omits absent cookies', async () => {
    const { resolve, host } = fixture()
    const result = await resolve('https://example.test/episode')
    expect(result).toMatchObject({
      kind: 'hls',
      container: 'mp4',
      requestPolicy: { hostPermissions: ['https://example.test/*'] },
    })
    expect(host.invokeCommand).toHaveBeenCalledWith(
      'example.hls',
      'example.hls.resolve',
      { url: 'https://example.test/episode' }
    )
  })

  it.each([
    { permissions: [] },
    { hostPermissions: [] },
    { categories: ['post-action'] },
    {
      contributes: {
        commands: [
          { id: 'example.hls.resolve', title: 'Resolve', public: false },
        ],
      },
    },
  ])('does not invoke an ineligible plugin: %j', async (overrides) => {
    const { resolve, host } = fixture(overrides)
    expect(await resolve('https://example.test/episode')).toBeNull()
    expect(host.invokeCommand).not.toHaveBeenCalled()
  })

  it('skips disabled plugins and keeps null or mux results available to the existing route', async () => {
    const { resolve, host, entry } = fixture()
    entry.enabled = false
    expect(await resolve('https://example.test/episode')).toBeNull()
    expect(host.invokeCommand).not.toHaveBeenCalled()
    entry.enabled = true
    host.invokeCommand
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ kind: 'mux' })
    expect(await resolve('https://example.test/episode')).toBeNull()
    expect(await resolve('https://example.test/episode')).toBeNull()
  })

  it.each([
    { baseUrl: 'https://outside.test/list' },
    { baseUrl: 'file:///playlist.m3u8' },
    { expiresAt: 1 },
    { headers: { Referer: 'safe\r\nInjected: value' } },
    { playlist: '' },
  ])(
    'rejects recognized invalid input instead of downloading the source page: %j',
    async (patch) => {
      const { resolve, host } = fixture()
      host.invokeCommand.mockResolvedValue({
        kind: 'hls',
        playlist: '#EXTM3U\n#EXT-X-ENDLIST',
        baseUrl: 'https://example.test/list',
        ...patch,
      })
      await expect(resolve('https://example.test/episode')).rejects.toThrow()
    }
  )

  it('rejects an HLS result if the plugin is disabled during resolution', async () => {
    const { resolve, host, entry } = fixture()
    host.invokeCommand.mockImplementationOnce(async () => {
      entry.enabled = false
      return {
        kind: 'hls',
        playlist: '#EXTM3U\n#EXT-X-ENDLIST',
        baseUrl: 'https://example.test/list',
      }
    })
    await expect(resolve('https://example.test/episode')).rejects.toThrow(
      'policy changed'
    )
  })

  it('tries plugins deterministically and forwards only supplied cookies', async () => {
    const { host, entry } = fixture()
    const builtin = {
      ...entry,
      origin: 'builtin' as const,
      manifest: {
        ...entry.manifest,
        id: 'example.builtin',
        contributes: {
          commands: [
            { id: 'example.builtin.resolve', title: 'Resolve', public: true },
          ],
        },
      },
    }
    const resolve = makeResolveToHls({ entries: () => [entry, builtin] }, host)
    host.invokeCommand.mockResolvedValueOnce(null)
    await resolve('https://example.test/episode', 'session=test')
    expect(host.invokeCommand.mock.calls.map((call) => call[0])).toEqual([
      'example.builtin',
      'example.hls',
    ])
    expect(host.invokeCommand.mock.calls[0]?.[2]).toEqual({
      url: 'https://example.test/episode',
      cookies: 'session=test',
    })
  })
})
