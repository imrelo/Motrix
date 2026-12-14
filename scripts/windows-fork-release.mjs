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
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const RELEASE_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-([a-z][a-z0-9-]*)\.([1-9]\d*)$/

export async function resolveWindowsForkReleaseVersion({
  packageVersion,
  version,
  repository,
  token,
  fetchImpl = fetch,
}) {
  if (version !== undefined && version !== '') return version
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(
    packageVersion
  )
  if (!stable || stable[0] !== packageVersion) {
    throw new Error(
      'Automatic HLS version requires a stable source package version'
    )
  }
  if (
    typeof repository !== 'string' ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
    repository.includes('\n') ||
    !token
  ) {
    throw new Error(
      'Automatic HLS version requires a repository and GitHub token'
    )
  }
  const prefix = `v${packageVersion}-hls.`
  let revision = 0n
  // Duyệt cả tag và release để không tái dùng revision đã được giữ chỗ.
  for (const [route, field] of [
    ['tags', 'name'],
    ['releases', 'tag_name'],
  ]) {
    for (let page = 1; ; page += 1) {
      const response = await fetchImpl(
        `https://api.github.com/repos/${repository}/${route}?per_page=100&page=${page}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
          },
        }
      )
      if (!response.ok) {
        throw new Error(`Cannot list release ${route}: HTTP ${response.status}`)
      }
      const records = await response.json()
      if (
        !Array.isArray(records) ||
        records.some((record) => !record || typeof record[field] !== 'string')
      ) {
        throw new Error(`Invalid GitHub ${route} response`)
      }
      for (const record of records) {
        const tag = record[field]
        if (!tag.startsWith(prefix)) continue
        const suffix = tag.slice(prefix.length)
        const match = /^[1-9]\d*$/.exec(suffix)
        if (!match || match[0] !== suffix) continue
        const existing = BigInt(suffix)
        if (existing > revision) revision = existing
      }
      if (records.length < 100) break
    }
  }
  return `${packageVersion}-hls.${revision + 1n}`
}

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
    updateChannel: match[4] === 'hls' ? 'hls' : null,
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

export function windowsForkPublishConfiguration(metadata) {
  return metadata.updateChannel === 'hls'
    ? {
        provider: 'github',
        owner: 'imrelo',
        repo: 'Motrix',
        releaseType: 'prerelease',
        channel: 'hls',
      }
    : null
}

export async function configureWindowsForkUpdates(configFile, metadata) {
  const config = JSON.parse(await readFile(configFile, 'utf8'))
  config.publish = windowsForkPublishConfiguration(metadata)
  config.detectUpdateChannel = metadata.updateChannel === 'hls'
  config.generateUpdatesFilesForAllChannels = false
  await writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`)
}

export async function verifyWindowsForkPackage({
  appDir,
  metadata,
  projectDir,
}) {
  const file = path.join(appDir, 'resources', 'app-update.yml')
  if (!metadata.updateChannel) {
    try {
      await lstat(file)
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    throw new Error('Manual-only fork package must not contain an update feed')
  }
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || !info.size) {
    throw new Error('Fork update configuration must be a regular file')
  }
  // Chỉ build job đã cài dependencies mới đọc YAML của package.
  const require = createRequire(path.resolve(projectDir, 'package.json'))
  const config = require('js-yaml').load(await readFile(file, 'utf8'))
  const expected = windowsForkPublishConfiguration(metadata)
  if (
    !config ||
    Object.keys(config).some(
      (key) => !(key in expected) && key !== 'updaterCacheDirName'
    ) ||
    Object.entries(expected).some(([key, value]) => config[key] !== value)
  ) {
    throw new Error('Packaged updater must use the imrelo/Motrix hls feed')
  }
}

function assetNames(version, updateChannel) {
  const assets = [
    [`Motrix-Setup-${version}.exe`, `Motrix-Setup-${version}-win-x64.exe`],
    [`Motrix-${version}-win.zip`, `Motrix-${version}-win-x64.zip`],
  ]
  if (updateChannel === 'hls') {
    assets.push([
      `Motrix-Setup-${version}.exe.blockmap`,
      `Motrix-Setup-${version}-win-x64.exe.blockmap`,
    ])
  }
  return assets
}

async function assetRecord(directory, name) {
  const file = path.join(directory, name)
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size === 0) {
    throw new Error(`Release asset must be a non-empty regular file: ${name}`)
  }
  const hash = createHash('sha256')
  const sha512 = createHash('sha512')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
    sha512.update(chunk)
  }
  return {
    name,
    size: info.size,
    sha256: hash.digest('hex'),
    sha512: sha512.digest('base64'),
  }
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
    updateChannel: metadata.updateChannel,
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
      metadata.updateChannel
        ? 'Windows installer builds use the hls update channel from imrelo/Motrix. Older manual-only builds need one manual upgrade; ZIP/portable installations remain manual.'
        : 'Install this release manually; no automatic update feed is published.',
      'SHA256SUMS.txt contains the SHA-256 checksums of all release assets.',
      '',
    ].join('\n'),
  }
}

function updateDocument(metadata, assets) {
  if (!metadata.updateChannel) return {}
  const installer = assets.find((asset) => asset.name.endsWith('.exe'))
  // JSON cũng là YAML hợp lệ; định dạng canonical không cần parser trong publish job.
  return {
    'hls.yml': `${JSON.stringify(
      {
        version: metadata.version,
        files: [
          {
            url: installer.name,
            sha512: installer.sha512,
            size: installer.size,
          },
        ],
        path: installer.name,
        sha512: installer.sha512,
      },
      null,
      2
    )}\n`,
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
  for (const [source, destination] of assetNames(
    metadata.version,
    metadata.updateChannel
  )) {
    await assetRecord(releaseDir, source)
    await copyFile(
      path.join(releaseDir, source),
      path.join(bundleDir, destination)
    )
    assets.push(await assetRecord(bundleDir, destination))
  }
  for (const [name, text] of Object.entries({
    ...bundleDocuments(metadata, assets),
    ...updateDocument(metadata, assets),
  })) {
    await writeFile(path.join(bundleDir, name), text)
  }
  return verifyWindowsForkBundle({ metadata, bundleDir })
}

export async function verifyWindowsForkBundle({ metadata, bundleDir }) {
  await requireDirectory(bundleDir)
  const assets = await Promise.all(
    assetNames(metadata.version, metadata.updateChannel).map(([, name]) =>
      assetRecord(bundleDir, name)
    )
  )
  const documents = {
    ...bundleDocuments(metadata, assets),
    ...updateDocument(metadata, assets),
  }
  const expected = [
    ...assets.map((asset) => asset.name),
    ...Object.keys(documents),
  ].sort()
  const actual = (await readdir(bundleDir)).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      'Release bundle must contain exactly the expected Windows assets and verification documents'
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
    const packageVersion = JSON.parse(
      await readFile(packageFile, 'utf8')
    ).version
    if (mode === 'metadata') {
      inputs.version = await resolveWindowsForkReleaseVersion({
        packageVersion,
        version: inputs.version,
        repository: process.env.GITHUB_REPOSITORY,
        token: process.env.GH_TOKEN,
      })
    }
    const metadata =
      mode === 'prepare'
        ? await prepareWindowsForkPackage(packageFile, inputs)
        : resolveWindowsForkMetadata({
            ...inputs,
            packageVersion,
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
  if (mode === 'configure') {
    if (!process.env.CONFIG_FILE) throw new Error('CONFIG_FILE is required')
    await configureWindowsForkUpdates(process.env.CONFIG_FILE, metadata)
    return
  }
  if (mode === 'verify-package') {
    if (!process.env.APP_DIR) throw new Error('APP_DIR is required')
    await verifyWindowsForkPackage({
      appDir: process.env.APP_DIR,
      projectDir: process.cwd(),
      metadata,
    })
    return
  }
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
