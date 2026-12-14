import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const hostRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const hostRequire = createRequire(new URL('../../../../package.json', import.meta.url))
const { build } = hostRequire('esbuild')
const manifest = JSON.parse(await readFile(new URL('../motrix-plugin.json', import.meta.url), 'utf8'))

// Dùng parser thật của host để kiểm tra precedence prerelease và giới hạn phiên bản.
const result = await build({
  absWorkingDir: hostRoot,
  entryPoints: ['src/core/plugin/manifest/parse.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
})
const { semverSatisfies } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)

test('engine compatibility accepts the targeted HLS line and rejects incompatible hosts', () => {
  const versions = [
    ['2.5.1-hls.1', false],
    ['2.5.1-hls.2', false],
    ['2.5.1-hls.3', false],
    ['2.5.1-hls.20+local.1', false],
    ['2.5.1', false],
    ['2.5.2-beta.1', false],
    ['2.5.2-hls.0', false],
    ['2.5.2-hls.1', false],
    ['2.5.2-hls.2', false],
    ['2.5.2-hls.20+local.1', false],
    ['2.5.2', false],
    ['2.5.3-hls.1', false],
    ['2.6.0-beta.1', false],
    ['2.6.0-hls.0', false],
    ['2.6.0-hls.1', true],
    ['2.6.0-hls.2', true],
    ['2.6.0-hls.20+local.1', true],
    ['2.6.0', false],
    ['2.6.1-hls.1', false],
  ]
  for (const [version, expected] of versions) {
    assert.equal(semverSatisfies(version, manifest.engines.motrix), expected, version)
  }
})
