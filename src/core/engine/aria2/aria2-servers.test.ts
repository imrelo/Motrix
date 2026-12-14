import { TaskServerConnectionSchema } from '@shared/schemas/task-connections'
import { describe, expect, it, vi } from 'vitest'
import { Aria2Adapter } from './aria2-adapter'
import type { Aria2RpcClient } from './aria2-rpc-client'

function setup(result: unknown = []) {
  const getServers = vi.fn().mockResolvedValue(result)
  const rpc = {
    getServers,
    onBtDownloadComplete: vi.fn(),
    onDownloadComplete: vi.fn(),
    onDownloadError: vi.fn(),
  } as unknown as Aria2RpcClient
  return { adapter: new Aria2Adapter(rpc), getServers }
}

describe('aria2 server connections', () => {
  it('keeps duplicate connections and file indexes while stripping credentials and URL paths everywhere', async () => {
    const server = {
      uri: 'http://old-user:old-password@origin.example/private?key=original',
      currentUri:
        'https://user:password@cdn.example:9443/private/file?token=secret#fragment',
      downloadSpeed: '2048',
    }
    const { adapter, getServers } = setup([
      { index: '1', servers: [server, { ...server, downloadSpeed: '0' }] },
      {
        index: '2',
        servers: [
          {
            uri: 'ftp://user:password@ftp.example:2121/private/file',
            currentUri: '',
            downloadSpeed: '12',
          },
        ],
      },
    ])
    const rows = await adapter.getTaskServers('gid')
    expect(
      rows.map(({ fileIndex, endpoint, downloadSpeed }) => ({
        fileIndex,
        endpoint,
        downloadSpeed,
      }))
    ).toEqual([
      {
        fileIndex: 1,
        endpoint: 'https://cdn.example:9443',
        downloadSpeed: 2048,
      },
      { fileIndex: 1, endpoint: 'https://cdn.example:9443', downloadSpeed: 0 },
      { fileIndex: 2, endpoint: 'ftp://ftp.example:2121', downloadSpeed: 12 },
    ])
    expect(new Set(rows.map((row) => row.id)).size).toBe(3)
    expect(
      rows.every((row) => TaskServerConnectionSchema.safeParse(row).success)
    ).toBe(true)
    expect(JSON.stringify(rows)).not.toMatch(
      /user|password|private|token|secret|fragment|old-/
    )
    expect(getServers).toHaveBeenCalledWith('gid')
  })

  it('keeps zero distinct from missing, nonfinite, negative and malformed speeds', async () => {
    const speeds = [
      '0',
      '',
      ' ',
      '-1',
      'NaN',
      'Infinity',
      '1e999',
      'abc',
      null,
      42,
    ]
    const { adapter } = setup([
      {
        index: '1',
        servers: speeds.map((downloadSpeed) => ({
          uri: 'https://cdn.example/file',
          currentUri: 'https://cdn.example/file',
          downloadSpeed,
        })),
      },
    ])
    expect(
      (await adapter.getTaskServers('gid')).map((row) => row.downloadSpeed)
    ).toEqual([0, null, null, null, null, null, null, null, null, null])
  })

  it('drops unusable file indexes and endpoints without leaking their text', async () => {
    const server = (currentUri: string) => ({
      uri: 'https://fallback.example/file',
      currentUri,
      downloadSpeed: '1',
    })
    const { adapter } = setup([
      { index: '0', servers: [server('https://ignored.example/file')] },
      { index: '-1', servers: [server('https://ignored.example/file')] },
      { index: '1x', servers: [server('https://ignored.example/file')] },
      {
        index: '9007199254740992',
        servers: [server('https://ignored.example/file')],
      },
      {
        index: '2',
        servers: [
          server('bad URL?token=secret'),
          server('javascript:secret'),
          server('file:///secret'),
          server('https://[2001:db8::1]:8443/private?token=secret'),
          server('sftp://user:secret@host.example:2222/path'),
        ],
      },
    ])
    expect(
      (await adapter.getTaskServers('gid')).map((row) => row.endpoint)
    ).toEqual(['https://[2001:db8::1]:8443', 'sftp://host.example:2222'])
  })

  it('returns an empty list only for a missing GID and preserves other RPC failures', async () => {
    const { adapter, getServers } = setup()
    getServers.mockRejectedValueOnce(new Error('GID gid is not found'))
    await expect(adapter.getTaskServers('gid')).resolves.toEqual([])
    const failure = new Error('Engine connection lost')
    getServers.mockRejectedValueOnce(failure)
    await expect(adapter.getTaskServers('gid')).rejects.toBe(failure)
  })

  it('rejects a malformed wire response instead of displaying fabricated empty data', async () => {
    const { adapter } = setup({ servers: [] })
    await expect(adapter.getTaskServers('gid')).rejects.toThrow()
  })
})
