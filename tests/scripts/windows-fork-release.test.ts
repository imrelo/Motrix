import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Platform } from 'app-builder-lib'
import { getAppUpdatePublishConfiguration } from 'app-builder-lib/out/publish/PublishManager'
import { validateConfiguration } from 'app-builder-lib/out/util/config/config'
import { Arch, DebugLogger } from 'builder-util'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error -- Script JavaScript không có khai báo TypeScript.
import {
  bundleWindowsForkRelease,
  configureWindowsForkUpdates,
  prepareWindowsForkPackage,
  resolveWindowsForkMetadata,
  resolveWindowsForkReleaseVersion,
  verifyWindowsForkBundle,
  verifyWindowsForkPackage,
  windowsForkPublishConfiguration,
} from '../../scripts/windows-fork-release.mjs'

const INPUTS = {
  packageVersion: '2.5.1',
  version: '2.5.1-hls.1',
  feature: 'HLS Fix',
  sourceSha: '140e02dcb6cbbfea5ec13dabf0337b199d73334e',
  sourceRef: 'custom/hls',
}
const directories: string[] = []

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'motrix-fork-release-'))
  directories.push(root)
  const releaseDir = root
  const bundleDir = path.join(root, 'bundle')
  await writeFile(path.join(root, 'Motrix-Setup-2.5.1-hls.1.exe'), 'installer')
  await writeFile(path.join(root, 'Motrix-2.5.1-hls.1-win.zip'), 'archive')
  await writeFile(
    path.join(root, 'Motrix-Setup-2.5.1-hls.1.exe.blockmap'),
    'blockmap'
  )
  return { metadata: resolveWindowsForkMetadata(INPUTS), releaseDir, bundleDir }
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('Windows fork automatic release version', () => {
  const options = {
    packageVersion: '2.5.2',
    repository: 'imrelo/Motrix',
    token: 'synthetic-token',
  }

  function githubPages(tags: unknown[][] = [[]], releases: unknown[][] = [[]]) {
    return vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      expect(url.origin).toBe('https://api.github.com')
      expect(url.searchParams.get('per_page')).toBe('100')
      expect(new Headers(init?.headers).get('authorization')).toBe(
        'Bearer synthetic-token'
      )
      const page = Number(url.searchParams.get('page'))
      expect(Number.isInteger(page) && page >= 1).toBe(true)
      const pages = url.pathname.endsWith('/tags') ? tags : releases
      expect(url.pathname).toMatch(/^\/repos\/imrelo\/Motrix\/(tags|releases)$/)
      return Response.json(pages[page - 1] ?? [])
    })
  }

  it.each(['', undefined])(
    'starts the first HLS revision when version is %s',
    async (version) => {
      const fetchImpl = githubPages()
      await expect(
        resolveWindowsForkReleaseVersion({ ...options, version, fetchImpl })
      ).resolves.toBe('2.5.2-hls.1')
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    }
  )

  it('starts a new source base independently of older HLS tags and releases', async () => {
    const fetchImpl = githubPages(
      [[{ name: 'v2.5.1-hls.99' }, { name: 'v2.5.3-hls.7' }]],
      [[{ tag_name: 'v2.5.1-hls.100', draft: false }]]
    )
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).resolves.toBe('2.5.2-hls.1')
  })

  it('increments numerically across tags and unpublished draft releases', async () => {
    const fetchImpl = githubPages(
      [[{ name: 'v2.5.2-hls.8' }, { name: 'v2.5.2-hls.2' }]],
      [[{ tag_name: 'v2.5.2-hls.9', draft: true }]]
    )
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).resolves.toBe('2.5.2-hls.10')
  })

  it('retains integer precision when an existing revision exceeds safe numbers', async () => {
    const fetchImpl = githubPages([[{ name: 'v2.5.2-hls.9007199254740993' }]])
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).resolves.toBe('2.5.2-hls.9007199254740994')
  })

  it('ignores other channels and malformed revision names', async () => {
    const names = [
      'v2.5.2',
      'v2.5.2-beta.100',
      'v2.5.2-HLS.100',
      '2.5.2-hls.100',
      'v2.5.2-hls.0',
      'v2.5.2-hls.01',
      'v2.5.2-hls.-1',
      'v2.5.2-hls.1.1',
      'v2.5.2-hls.100+build',
      'v2.5.2-hls.100\nINJECTED=true',
    ]
    const fetchImpl = githubPages(
      [names.map((name) => ({ name }))],
      [names.map((tag_name) => ({ tag_name, draft: true }))]
    )
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).resolves.toBe('2.5.2-hls.1')
  })

  it('reads every tags and releases page before choosing the revision', async () => {
    const tags = Array.from({ length: 100 }, (_, index) => ({
      name: `v2.5.1-hls.${index + 1}`,
    }))
    const releases = Array.from({ length: 100 }, (_, index) => ({
      tag_name: `v2.5.1-hls.${index + 1}`,
      draft: false,
    }))
    const fetchImpl = githubPages(
      [tags, [{ name: 'v2.5.2-hls.10' }]],
      [releases, [{ tag_name: 'v2.5.2-hls.11', draft: true }]]
    )
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).resolves.toBe('2.5.2-hls.12')
    expect(
      fetchImpl.mock.calls.map(([url]) => {
        const request = new URL(url)
        return `${request.pathname}?${request.searchParams.get('page')}`
      })
    ).toEqual(
      expect.arrayContaining([
        '/repos/imrelo/Motrix/tags?1',
        '/repos/imrelo/Motrix/tags?2',
        '/repos/imrelo/Motrix/releases?1',
        '/repos/imrelo/Motrix/releases?2',
      ])
    )
    expect(fetchImpl).toHaveBeenCalledTimes(4)
  })

  it.each(['2.5.2-hls.15', '2.5.2-hotfix.3'])(
    'preserves explicit override %s without API credentials or requests',
    async (version) => {
      const fetchImpl = vi.fn(() => {
        throw new Error('Manual version must not query GitHub')
      })
      await expect(
        resolveWindowsForkReleaseVersion({
          packageVersion: options.packageVersion,
          version,
          fetchImpl,
        })
      ).resolves.toBe(version)
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it('leaves an invalid explicit override for existing metadata validation', async () => {
    const version = '2.5.2-hls.1\nINJECTED=true'
    const fetchImpl = vi.fn()
    const resolved = await resolveWindowsForkReleaseVersion({
      ...options,
      version,
      fetchImpl,
    })
    expect(resolved).toBe(version)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(() =>
      resolveWindowsForkMetadata({ ...INPUTS, ...options, version: resolved })
    ).toThrow()
  })

  it.each(['2.5.2-hls.1', '2.5', '02.5.2', '2.5.2\nINJECTED=true'])(
    'rejects non-stable source package version %s before API access',
    async (packageVersion) => {
      const fetchImpl = vi.fn()
      await expect(
        resolveWindowsForkReleaseVersion({
          ...options,
          packageVersion,
          fetchImpl,
        })
      ).rejects.toThrow()
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it.each([{ repository: '' }, { token: '' }])(
    'requires automatic-version API authority: %o',
    async (missing) => {
      const fetchImpl = vi.fn()
      await expect(
        resolveWindowsForkReleaseVersion({ ...options, ...missing, fetchImpl })
      ).rejects.toThrow()
      expect(fetchImpl).not.toHaveBeenCalled()
    }
  )

  it.each(['tags', 'releases'])(
    'fails closed if the %s inventory request fails',
    async (route) => {
      const fetchImpl = vi.fn(async (input: string) =>
        new URL(input).pathname.endsWith(`/${route}`)
          ? new Response('Unavailable', { status: 503 })
          : Response.json([])
      )
      await expect(
        resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
      ).rejects.toThrow()
    }
  )

  it.each([
    { body: null },
    { body: { message: 'Unexpected object' } },
    { body: [null] },
    { body: ['v2.5.2-hls.1'] },
    { body: [{}] },
    { body: [{ name: 10, tag_name: 10 }] },
  ])('rejects invalid inventory data $body', async ({ body }) => {
    for (const route of ['tags', 'releases']) {
      const fetchImpl = vi.fn(async (input: string) =>
        Response.json(new URL(input).pathname.endsWith(`/${route}`) ? body : [])
      )
      await expect(
        resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
      ).rejects.toThrow()
    }
  })

  it('does not select a revision from a partial inventory after a later page fails', async () => {
    const fetchImpl = vi.fn(async (input: string) => {
      const url = new URL(input)
      if (url.pathname.endsWith('/releases')) return Response.json([])
      if (url.searchParams.get('page') === '2')
        return new Response('Unavailable', { status: 503 })
      return Response.json(
        Array.from({ length: 100 }, () => ({ name: 'v2.5.2-hls.8' }))
      )
    })
    await expect(
      resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
    ).rejects.toThrow()
  })

  it('fails closed on network and JSON parsing errors', async () => {
    for (const fetchImpl of [
      vi.fn(async () => {
        throw new Error('Network unavailable')
      }),
      vi.fn(async () => new Response('{invalid json')),
    ]) {
      await expect(
        resolveWindowsForkReleaseVersion({ ...options, fetchImpl })
      ).rejects.toThrow()
    }
  })
})

describe('Windows fork release metadata', () => {
  it('keeps feature and revision visible in release names and tags', () => {
    expect(resolveWindowsForkMetadata(INPUTS)).toMatchObject({
      baseVersion: '2.5.1',
      version: '2.5.1-hls.1',
      tag: 'v2.5.1-hls.1',
      title: 'Motrix 2.5.1-hls.1 — HLS Fix',
    })
  })

  it.each([
    { version: '2.5.1' },
    { version: '2.5.1-HLS.1' },
    { version: '2.5.1-hls.0' },
    { version: '2.5.1-hls.01' },
    { version: '2.5.1-hls.1+metadata' },
    { version: '2.5.1-hls.1\n' },
    { version: '2.5.1-hls.1\nINJECTED=true' },
    { version: '2.5.2-hls.1' },
    { packageVersion: '2.5.1-hls.1' },
    { feature: 'HLS Fix\n' },
    { feature: 'HLS Fix\nINJECTED=true' },
    { feature: 'HLS `command`' },
    { feature: ' ' },
    { sourceSha: 'main' },
    { sourceSha: `${INPUTS.sourceSha}\n` },
    { sourceRef: 'custom/hls\n' },
    { sourceRef: 'custom/hls\nmain' },
    { sourceRef: 'custom/`hls`' },
  ])('rejects invalid or mismatched metadata %o', (invalid) => {
    expect(() =>
      resolveWindowsForkMetadata({ ...INPUTS, ...invalid })
    ).toThrow()
  })

  it('updates only the package version before building and staging', async () => {
    const { releaseDir } = await fixture()
    const packageFile = path.join(releaseDir, 'package.json')
    const manifest = {
      name: 'motrix-turbo',
      version: '2.5.1',
      scripts: { build: 'keep' },
    }
    await writeFile(packageFile, JSON.stringify(manifest))
    await prepareWindowsForkPackage(packageFile, INPUTS)
    expect(JSON.parse(await readFile(packageFile, 'utf8'))).toEqual({
      ...manifest,
      version: INPUTS.version,
    })
  })
})

describe('Windows fork release bundle', () => {
  it('verifies the renamed Windows downloads, checksums and source identity', async () => {
    const options = await fixture()
    const assets = await bundleWindowsForkRelease(options)
    expect(assets.map((asset: { name: string }) => asset.name)).toEqual([
      'Motrix-Setup-2.5.1-hls.1-win-x64.exe',
      'Motrix-2.5.1-hls.1-win-x64.zip',
      'Motrix-Setup-2.5.1-hls.1-win-x64.exe.blockmap',
    ])
    expect(await verifyWindowsForkBundle(options)).toEqual(assets)
    const manifest = JSON.parse(
      await readFile(path.join(options.bundleDir, 'release.json'), 'utf8')
    )
    expect(manifest).toMatchObject({
      sourceSha: INPUTS.sourceSha,
      feature: INPUTS.feature,
      signed: false,
    })
  })

  it('rejects modified asset bytes before publication', async () => {
    const options = await fixture()
    await bundleWindowsForkRelease(options)
    await writeFile(
      path.join(options.bundleDir, 'Motrix-2.5.1-hls.1-win-x64.zip'),
      'tampered'
    )
    await expect(verifyWindowsForkBundle(options)).rejects.toThrow(
      'verification failed'
    )
  })

  it('rejects extra files and mismatched source identity', async () => {
    const options = await fixture()
    await bundleWindowsForkRelease(options)
    await expect(
      verifyWindowsForkBundle({
        ...options,
        metadata: { ...options.metadata, sourceSha: 'a'.repeat(40) },
      })
    ).rejects.toThrow('verification failed')
    await writeFile(
      path.join(options.bundleDir, 'latest.yml'),
      'unwanted update feed'
    )
    await expect(verifyWindowsForkBundle(options)).rejects.toThrow(
      'exactly the expected Windows assets'
    )
  })

  it('rejects empty downloads instead of releasing an incomplete build', async () => {
    const options = await fixture()
    await writeFile(
      path.join(options.releaseDir, 'Motrix-Setup-2.5.1-hls.1.exe'),
      ''
    )
    await expect(bundleWindowsForkRelease(options)).rejects.toThrow(
      'non-empty regular file'
    )
  })

  it('rejects a missing download instead of releasing one format', async () => {
    const options = await fixture()
    await rm(path.join(options.releaseDir, 'Motrix-2.5.1-hls.1-win.zip'))
    await expect(bundleWindowsForkRelease(options)).rejects.toThrow('ENOENT')
  })

  it('publishes an HLS feed matching the renamed installer bytes', async () => {
    const options = await fixture()
    await bundleWindowsForkRelease(options)
    const feed = JSON.parse(
      await readFile(path.join(options.bundleDir, 'hls.yml'), 'utf8')
    )
    const sha512 = createHash('sha512').update('installer').digest('base64')
    expect(feed).toEqual({
      version: INPUTS.version,
      files: [
        {
          url: 'Motrix-Setup-2.5.1-hls.1-win-x64.exe',
          sha512,
          size: 9,
        },
      ],
      path: 'Motrix-Setup-2.5.1-hls.1-win-x64.exe',
      sha512,
    })
  })

  it.each([
    { version: '2.5.1-hls.2' },
    { path: '../installer.exe' },
    { path: 'https://example.com/installer.exe' },
    { sha512: 'wrong-checksum' },
    { files: [] },
  ])('rejects tampered update metadata %o', async (change) => {
    const options = await fixture()
    await bundleWindowsForkRelease(options)
    const file = path.join(options.bundleDir, 'hls.yml')
    const feed = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify({ ...feed, ...change }))
    await expect(verifyWindowsForkBundle(options)).rejects.toThrow(
      'verification failed: hls.yml'
    )
  })

  it('rejects modified or missing differential download metadata', async () => {
    const options = await fixture()
    await bundleWindowsForkRelease(options)
    const blockmap = path.join(
      options.bundleDir,
      'Motrix-Setup-2.5.1-hls.1-win-x64.exe.blockmap'
    )
    await writeFile(blockmap, 'changed')
    await expect(verifyWindowsForkBundle(options)).rejects.toThrow(
      'verification failed'
    )
    await rm(blockmap)
    await expect(verifyWindowsForkBundle(options)).rejects.toThrow('ENOENT')
  })

  it('keeps other feature builds manual instead of advertising an incompatible channel', async () => {
    const options = await fixture()
    const metadata = resolveWindowsForkMetadata({
      ...INPUTS,
      version: '2.5.1-other.1',
    })
    await writeFile(
      path.join(options.releaseDir, 'Motrix-Setup-2.5.1-other.1.exe'),
      'installer'
    )
    await writeFile(
      path.join(options.releaseDir, 'Motrix-2.5.1-other.1-win.zip'),
      'archive'
    )
    expect(windowsForkPublishConfiguration(metadata)).toBeNull()
    await bundleWindowsForkRelease({ ...options, metadata })
    expect(await readdir(options.bundleDir)).not.toContain('hls.yml')
  })
})

describe('Windows fork packaged update authority', () => {
  it('configures the private build checkout for the fork GitHub channel', async () => {
    const options = await fixture()
    const file = path.join(options.releaseDir, 'electron-builder.json')
    await writeFile(file, JSON.stringify({ publish: null, other: 'preserve' }))
    await configureWindowsForkUpdates(file, options.metadata)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      publish: windowsForkPublishConfiguration(options.metadata),
      detectUpdateChannel: true,
      generateUpdatesFilesForAllChannels: false,
      other: 'preserve',
    })
  })

  it('retains the channel and release authority in electron-builder embedded configuration', async () => {
    const options = await fixture()
    const config = {
      publish: windowsForkPublishConfiguration(options.metadata),
      detectUpdateChannel: true,
      generateUpdatesFilesForAllChannels: false,
    }
    await validateConfiguration(config, new DebugLogger(false))
    const appInfo = {
      channel: 'hls',
      version: INPUTS.version,
      updaterCacheDirName: 'motrix-turbo-updater',
    }
    const actual = await getAppUpdatePublishConfiguration(
      {
        platform: Platform.WINDOWS,
        config,
        platformSpecificBuildOptions: {},
        appInfo,
        info: { config, appInfo },
        expandMacro: (value: string) => value,
        isForceCodeSigningVerification: false,
      } as unknown as Parameters<typeof getAppUpdatePublishConfiguration>[0],
      null,
      Arch.x64,
      true
    )
    expect(actual).toEqual({
      ...windowsForkPublishConfiguration(options.metadata),
      updaterCacheDirName: 'motrix-turbo-updater',
    })
  })

  it('accepts only the fork feed embedded in both distributable package forms', async () => {
    const options = await fixture()
    const resources = path.join(options.releaseDir, 'resources')
    await mkdir(resources)
    const file = path.join(resources, 'app-update.yml')
    const config = {
      ...windowsForkPublishConfiguration(options.metadata),
      updaterCacheDirName: 'motrix-turbo-updater',
    }
    const verify = () =>
      verifyWindowsForkPackage({
        appDir: options.releaseDir,
        metadata: options.metadata,
        projectDir: process.cwd(),
      })
    await writeFile(file, JSON.stringify(config))
    await expect(verify()).resolves.toBeUndefined()
    for (const change of [
      { owner: 'agalwood' },
      { repo: 'other' },
      { provider: 'generic', url: 'https://dl.motrix.app/releases/' },
      { channel: 'beta' },
      { token: 'must-not-embed-credentials' },
    ]) {
      await writeFile(file, JSON.stringify({ ...config, ...change }))
      await expect(verify()).rejects.toThrow('imrelo/Motrix hls feed')
    }
  })
})
