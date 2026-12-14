import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Utf8Encoder, Utf8Decoder, encodeBase64, decodeBase64, entropyProvider, createURLAdapter } from '../src/browser.js'
import { createResolver } from '../src/resolver.js'
import { sourceParser } from '../src/source.js'
import { installCrypto } from '../src/crypto.js'
import { installPlayer } from '../src/vm-player.js'

test('UTF-8 adapter preserves multibyte text and replaces lone surrogates', () => {
  for (const input of ['Tiên Nghịch tập 168 🎬', '\uD800x']) {
    assert.deepEqual(new Utf8Encoder().encode(input), new TextEncoder().encode(input))
    assert.equal(new Utf8Decoder().decode(new TextEncoder().encode(input)), new TextDecoder().decode(new TextEncoder().encode(input)))
  }
})
test('Base64 adapters preserve arbitrary bytes and reject malformed input', () => {
  for (let size = 0; size < 32; size++) {
    const input = randomBytes(size).toString('latin1')
    assert.equal(encodeBase64(input), Buffer.from(input, 'latin1').toString('base64'))
    assert.equal(decodeBase64(encodeBase64(input)), input)
  }
  assert.throws(() => decodeBase64('x!'), /Invalid Base64/)
})
test('entropy comes only from host bytes and fails when exhausted', () => {
  const provider = entropyProvider(Array.from({ length: 32 }, (_, index) => index))
  assert.deepEqual(provider.getRandomValues(new Uint8Array(4)), new Uint8Array([0, 1, 2, 3]))
  assert.match(provider.randomUUID(), /^[\da-f-]{14}4[\da-f-]{3}-[89ab]/)
  assert.throws(() => provider.getRandomValues(new Uint8Array(32)), /exhausted/)
})
test('pure crypto hashes expected input without host AES marshalling', async () => {
  const runtime = { crypto: entropyProvider(randomBytes(4096)) }
  installCrypto(runtime)
  const crypto = runtime.StreamfreeCrypto.createWebCrypto()
  const result = await crypto.subtle.digest('SHA-256', new Utf8Encoder().encode('abc'))
  assert.equal(Buffer.from(result).toString('hex'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('per-resolution script digest reuse still checks each expected integrity hash', async () => {
  const runtime = { URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout }
  installPlayer(runtime)
  const context = runtime.StreamfreeVM.createPreviewContext()
  const script = 'Reviewed static player script'
  let digests = 0
  const crypto = { subtle: { digest: async (algorithm, data) => {
    digests++
    return globalThis.crypto.subtle.digest(algorithm, data)
  } } }
  const expected = Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(script))).toString('hex')
  assert.equal(await runtime.StreamfreeVM.verifyScript(script, expected, crypto, context), true)
  assert.equal(await runtime.StreamfreeVM.verifyScript(script, expected, crypto, context), true)
  assert.equal(await runtime.StreamfreeVM.verifyScript(script, '0'.repeat(64), crypto, context), false)
  assert.equal(digests, 1)
  assert.equal(await runtime.StreamfreeVM.verifyScript(script + ' changed', expected, crypto, context), false)
  assert.equal(digests, 2)
})
test('source matching rejects unrelated, credentialed and insecure URLs', () => {
  const parser = sourceParser(URL)
  assert.equal(parser.isSupported('https://yanhh3d.ee/tu-tien/tien-nghich/tap-168.html'), true)
  for (const input of ['http://yanhh3d.ee/x/tap-168.html', 'https://yanhh3d.ee.evil.test/x/tap-168.html', 'https://user@streamfree.vip/embed/vt/test', 'https://streamfree.vip:8443/embed/v/test']) assert.equal(parser.isSupported(input), false)
})
test('URL adapter supplies a valid base and reads updated guest query snapshots', () => {
  function HostURL(input, base) {
    assert.notEqual(base, undefined)
    const real = new URL(input, base)
    return { href: real.href, search: real.search, searchParams: real.searchParams, toString: () => real.href }
  }
  const BrowserURL = createURLAdapter(HostURL)
  const url = new BrowserURL('https://streamfree.vip/hls/test')
  url.searchParams.set('nonce', 'fresh')
  assert.equal(url.href, 'https://streamfree.vip/hls/test?nonce=fresh')
  assert.equal(url.search, '?nonce=fresh')
  assert.throws(() => new BrowserURL('/relative'), /absolute/)
})
test('unsupported URLs never invoke HTTP, storage or entropy', async () => {
  const fail = () => { throw new Error('Unexpected capability call') }
  const resolver = createResolver({ http: { request: fail }, crypto: { randomBytes: fail }, storage: { get: fail } })
  assert.equal(await resolver.resolve({ url: 'https://example.com/file' }), null)
})
test('supported failures are surfaced rather than returned as a direct download', async () => {
  const resolver = createResolver({ http: { request: async () => ({ status: 403 }) }, crypto: { randomBytes: async () => Array.from(randomBytes(4096)) } })
  await assert.rejects(resolver.resolve({ url: 'https://yanhh3d.ee/x/tap-168.html' }), /HTTP 403/)
})
test('package contains native resolver only, with bounded origins and no downloader APIs', async () => {
  const manifest = JSON.parse(await readFile(new URL('../motrix-plugin.json', import.meta.url), 'utf8'))
  assert.deepEqual(manifest.permissions, ['http', 'storage'])
  assert.equal(manifest.engines.motrix, '>=2.6.0-hls.1 <2.6.0')
  assert.equal(manifest.hostPermissions.some(pattern => pattern.includes('*://*')), false)
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /ffmpeg|blob|mergeStreams|createDownload/)
})
