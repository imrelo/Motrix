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
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- Script JavaScript không có khai báo TypeScript.
import {
  bundleWindowsForkRelease,
  configureWindowsForkUpdates,
  prepareWindowsForkPackage,
  resolveWindowsForkMetadata,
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
