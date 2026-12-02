import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- Script JavaScript không có khai báo TypeScript.
import {
  bundleWindowsForkRelease,
  prepareWindowsForkPackage,
  resolveWindowsForkMetadata,
  verifyWindowsForkBundle,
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
      'exactly two Windows assets'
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
})
