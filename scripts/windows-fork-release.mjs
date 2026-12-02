import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const RELEASE_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-([a-z][a-z0-9-]*)\.([1-9]\d*)$/

export function resolveWindowsForkMetadata({
  packageVersion,
  version,
  feature,
  sourceSha,
  sourceRef,
}) {
  const match = typeof version === 'string' && RELEASE_VERSION.exec(version)
  if (!match || match[0] !== version) {
    throw new Error(
      'Release version must use X.Y.Z-feature.N, for example 2.5.1-hls.1'
    )
  }
  const baseVersion = `${match[1]}.${match[2]}.${match[3]}`
  if (packageVersion !== baseVersion) {
    throw new Error(
      `Release base ${baseVersion} must match source package version ${packageVersion}`
    )
  }
  if (
    typeof feature !== 'string' ||
    feature.length > 60 ||
    !/^[A-Za-z0-9][A-Za-z0-9 ()+.,_-]*$/.test(feature) ||
    feature !== feature.trim()
  ) {
    throw new Error(
      'Feature must be 1-60 ASCII letters, numbers, spaces or ()+.,_-'
    )
  }
  if (
    typeof sourceSha !== 'string' ||
    sourceSha.length !== 40 ||
    !/^[a-f0-9]{40}$/.test(sourceSha)
  ) {
    throw new Error('Source SHA must be a full lowercase Git commit SHA')
  }
  if (
    typeof sourceRef !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_./-]{0,199}$/.test(sourceRef) ||
    /[\r\n]/.test(sourceRef)
  ) {
    throw new Error(
      'Source ref must use 1-200 ASCII letters, numbers or _./- and start with a letter or number'
    )
  }
  return {
    baseVersion,
    version,
    feature,
    sourceSha,
    sourceRef,
    tag: `v${version}`,
    title: `Motrix ${version} — ${feature}`,
  }
}

export async function prepareWindowsForkPackage(packageFile, inputs) {
  const manifest = JSON.parse(await readFile(packageFile, 'utf8'))
  const metadata = resolveWindowsForkMetadata({
    ...inputs,
    packageVersion: manifest.version,
  })
  manifest.version = metadata.version
  await writeFile(packageFile, `${JSON.stringify(manifest, null, 2)}\n`)
  return metadata
}

function assetNames(version) {
  return [
    [`Motrix-Setup-${version}.exe`, `Motrix-Setup-${version}-win-x64.exe`],
    [`Motrix-${version}-win.zip`, `Motrix-${version}-win-x64.zip`],
  ]
}

async function assetRecord(directory, name) {
  const file = path.join(directory, name)
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size === 0) {
    throw new Error(`Release asset must be a non-empty regular file: ${name}`)
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return { name, size: info.size, sha256: hash.digest('hex') }
}

function bundleDocuments(metadata, assets) {
  const manifest = {
    schema: 1,
    version: metadata.version,
    feature: metadata.feature,
    sourceSha: metadata.sourceSha,
    sourceRef: metadata.sourceRef,
    platform: 'win32',
    arch: 'x64',
    signed: false,
    assets,
  }
  return {
    'release.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'SHA256SUMS.txt': `${assets.map((asset) => `${asset.sha256}  ${asset.name}`).join('\n')}\n`,
    'release-notes.md': [
      `# ${metadata.title}`,
      '',
      `Feature: ${metadata.feature}`,
      `Version: ${metadata.version}`,
      `Source ref: ${metadata.sourceRef}`,
      `Source commit: ${metadata.sourceSha}`,
      '',
      'Windows x64 only. Download the Setup .exe installer or the .zip archive.',
      'This custom fork prerelease is unsigned. Windows may display an unknown publisher warning.',
      'Install this release manually; no automatic update feed is published.',
      'SHA256SUMS.txt contains the SHA-256 checksums of both downloads.',
      '',
    ].join('\n'),
  }
}

async function requireDirectory(directory) {
  const info = await lstat(directory)
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Expected a regular directory: ${directory}`)
  }
}

export async function bundleWindowsForkRelease({
  metadata,
  releaseDir,
  bundleDir,
}) {
  await requireDirectory(releaseDir)
  await mkdir(bundleDir, { recursive: true })
  await requireDirectory(bundleDir)
  if ((await readdir(bundleDir)).length !== 0) {
    throw new Error('Release bundle directory must be empty')
  }
  const assets = []
  for (const [source, destination] of assetNames(metadata.version)) {
    await assetRecord(releaseDir, source)
    await copyFile(
      path.join(releaseDir, source),
      path.join(bundleDir, destination)
    )
    assets.push(await assetRecord(bundleDir, destination))
  }
  for (const [name, text] of Object.entries(
    bundleDocuments(metadata, assets)
  )) {
    await writeFile(path.join(bundleDir, name), text)
  }
  return verifyWindowsForkBundle({ metadata, bundleDir })
}

export async function verifyWindowsForkBundle({ metadata, bundleDir }) {
  await requireDirectory(bundleDir)
  const assets = await Promise.all(
    assetNames(metadata.version).map(([, name]) => assetRecord(bundleDir, name))
  )
  const documents = bundleDocuments(metadata, assets)
  const expected = [
    ...assets.map((asset) => asset.name),
    ...Object.keys(documents),
  ].sort()
  const actual = (await readdir(bundleDir)).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      'Release bundle must contain exactly two Windows assets and three verification documents'
    )
  }
  for (const [name, text] of Object.entries(documents)) {
    const file = path.join(bundleDir, name)
    const info = await lstat(file)
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      (await readFile(file, 'utf8')) !== text
    ) {
      throw new Error(`Release bundle verification failed: ${name}`)
    }
  }
  return assets
}

async function main() {
  const mode = process.argv[2]
  const inputs = {
    version: process.env.RELEASE_VERSION,
    feature: process.env.RELEASE_FEATURE,
    sourceSha: process.env.SOURCE_SHA,
    sourceRef: process.env.SOURCE_REF,
  }
  if (mode === 'metadata' || mode === 'prepare') {
    const packageFile = process.env.PACKAGE_FILE || 'package.json'
    const metadata =
      mode === 'prepare'
        ? await prepareWindowsForkPackage(packageFile, inputs)
        : resolveWindowsForkMetadata({
            ...inputs,
            packageVersion: JSON.parse(await readFile(packageFile, 'utf8'))
              .version,
          })
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(
        process.env.GITHUB_OUTPUT,
        [
          `version=${metadata.version}`,
          `tag=${metadata.tag}`,
          `title=${metadata.title}`,
          `base_version=${metadata.baseVersion}`,
          '',
        ].join('\n')
      )
    }
    console.log(JSON.stringify(metadata))
    return
  }
  const metadata = resolveWindowsForkMetadata({
    ...inputs,
    packageVersion: inputs.version?.split('-')[0],
  })
  if (!process.env.BUNDLE_DIR) throw new Error('BUNDLE_DIR is required')
  if (mode === 'bundle') {
    if (!process.env.RELEASE_DIR) throw new Error('RELEASE_DIR is required')
    await bundleWindowsForkRelease({
      metadata,
      releaseDir: process.env.RELEASE_DIR,
      bundleDir: process.env.BUNDLE_DIR,
    })
  } else if (mode === 'verify') {
    await verifyWindowsForkBundle({
      metadata,
      bundleDir: process.env.BUNDLE_DIR,
    })
  } else {
    throw new Error(`Unknown mode: ${mode}`)
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
