import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const hostRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const hostRequire = createRequire(new URL('../../../../package.json', import.meta.url))
const { build } = hostRequire('esbuild')
const manifest = JSON.parse(await readFile(new URL('../motrix-plugin.json', import.meta.url), 'utf8'))

// Dùng parser thật để xác nhận wildcard chỉ bỏ chặn version của host.
const result = await build({
  absWorkingDir: hostRoot,
  entryPoints: ['src/core/plugin/manifest/parse.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
})
const { parseManifest } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)

function parse(candidate = manifest, hostVersion = '2.7.1-hls.1') {
  return parseManifest(JSON.stringify(candidate), { hostVersion, origin: 'community' })
}

test('the plugin manifest admits old, current and future host versions without a version gate', () => {
  for (const hostVersion of [
    '2.5.2-hls.1',
    '2.6.0-beta.1',
    '2.6.0-hls.1',
    '2.6.1-hls.1',
    '2.7.1-hls.1',
    '2.7.1',
    '3.0.0-hls.1',
    '3.0.0',
  ]) {
    const result = parse(manifest, hostVersion)
    assert.equal(result.manifest.id, manifest.id, hostVersion)
    assert.equal(result.manifest.version, manifest.version, hostVersion)
  }
})

test('the host still requires the engines manifest field', () => {
  const candidate = structuredClone(manifest)
  delete candidate.engines
  assert.throws(() => parse(candidate), /manifest failed schema validation/)
})

test('wildcard host compatibility does not bypass permission validation', () => {
  const candidate = structuredClone(manifest)
  candidate.permissions = ['http invalid']
  assert.throws(() => parse(candidate), /manifest failed schema validation/)
})

test('wildcard host compatibility does not bypass the command namespace boundary', () => {
  const candidate = structuredClone(manifest)
  candidate.contributes.commands[0].id = 'another.plugin.preview'
  assert.throws(() => parse(candidate), /must start with/)
})
