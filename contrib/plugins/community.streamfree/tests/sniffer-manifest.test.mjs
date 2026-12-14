import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { createResolver } from '../src/resolver.js'
import { sourceParser } from '../src/source.js'

const manifest = 'https://streamfree.vip/hls/11111111-2222-4333-8444-555555555555.m3u8?vid=selectedVideo&snonce=test-server-nonce&cnonce=test-client-nonce&hash=test-hash'
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0.0.0'
const noCapabilities = () => { throw new Error('Unexpected capability use') }

test('signed Sniffer manifests preserve the selected URL and video identity', () => {
  const parser = sourceParser(URL)
  const selected = parser.checkedUrl(manifest)
  assert.equal(selected.kind, 'manifest')
  assert.equal(selected.url.href, manifest)
  assert.equal(selected.url.searchParams.get('vid'), 'selectedVideo')
})

test('unrelated and incomplete HLS URLs are declined before capability use', async () => {
  const resolver = createResolver({ http: { request: noCapabilities }, crypto: { randomBytes: noCapabilities } })
  for (const input of [
    manifest.replace('https:', 'http:'),
    manifest.replace('streamfree.vip/', 'streamfree.vip.evil.test/'),
    manifest.replace('https://', 'https://user:pass@'),
    manifest.replace('streamfree.vip/', 'streamfree.vip:8443/'),
    manifest.replace('cnonce=test-client-nonce&', ''),
    manifest.replace('snonce=test-server-nonce&', ''),
    manifest.replace('&hash=test-hash', ''),
    manifest.replace('vid=selectedVideo', 'vid=..%2Fother'),
    'https://example.com/video.m3u8',
  ]) assert.equal(await resolver.resolve({ url: input, userAgent }), null)
})

test('captured manifests require a configured User-Agent before any capability use', async () => {
  const resolver = createResolver({ http: { request: noCapabilities }, crypto: { randomBytes: noCapabilities } })
  await assert.rejects(resolver.resolve({ url: manifest }), /User-Agent.*browser/)
  for (const invalid of ['', ' ', '\r\nInjected: value', null, 158]) {
    await assert.rejects(resolver.resolve({ url: manifest, userAgent: invalid }), /valid User-Agent/)
  }
})

test('captured manifest resolution uses the configured UA and selected video for metadata', async () => {
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async request => { requests.push(request); return { status: 403 } } },
  })
  await assert.rejects(resolver.resolve({ url: manifest, userAgent }), /HTTP 403/)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://streamfree.vip/embed/vt/selectedVideo')
  assert.equal(requests[0].headers.find(header => header.name === 'User-Agent').value, userAgent)
  assert.equal(requests[0].redirect, 'error')
  assert.equal(requests[0].cookies, 'none')
})

test('HTTP errors do not echo signed manifest credentials', async () => {
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async () => ({ status: 404 }) },
  })
  await assert.rejects(resolver.resolve({ url: manifest, userAgent }), error => {
    assert.match(error.message, /HTTP 404 during player metadata/)
    assert.doesNotMatch(error.message, /test-server-nonce|test-client-nonce|test-hash|https:/)
    return true
  })
})
