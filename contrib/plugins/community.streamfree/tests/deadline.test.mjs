import assert from 'node:assert/strict'
import test from 'node:test'
import { createResolver } from '../src/resolver.js'

const episode = 'https://yanhh3d.ee/tu-tien/pham-nhan-tu-tien/tap-202.html'
const episodeHtml = '<a class="ep-item active" data-post-id="1234" data-ep="tap-202"></a><button data-type="vip4k_v2"></button>'
const frameHtml = '<iframe src="https://streamfree.vip/embed/vt/selectedVideo"></iframe>'
const bytes = value => new TextEncoder().encode(value)

test('resolve can cross nine seconds while requests share the remaining thirty-second budget', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => new Uint8Array(size) },
    http: { request: async request => {
      requests.push(request)
      if (requests.length === 1) {
        now += 12_000
        return { status: 200, body: bytes(episodeHtml) }
      }
      if (requests.length === 2) {
        now += 11_000
        return { status: 200, body: bytes(frameHtml) }
      }
      return { status: 403 }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'vip4k_v2' }), /HTTP 403/)
  assert.deepEqual(requests.map(request => request.timeoutMs), [30_000, 18_000, 7_000])
  assert.equal(new URL(requests[1].url).searchParams.get('type'), 'vip4k_v2')
  assert.equal(requests[2].url, 'https://streamfree.vip/embed/vt/selectedVideo')
})

test('resolve stops before the next HTTP request when the total thirty-second budget is exhausted', async t => {
  let now = 100_000
  t.mock.method(Date, 'now', () => now)
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => new Uint8Array(size) },
    http: { request: async request => {
      requests.push(request)
      now += requests.length === 1 ? 20_000 : 10_000
      return { status: 200, body: bytes(requests.length === 1 ? episodeHtml : frameHtml) }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'vip4k_v2' }), /Streamfree resolution timed out/)
  assert.deepEqual(requests.map(request => request.timeoutMs), [30_000, 10_000])
  assert.equal(requests.some(request => request.url.startsWith('https://streamfree.vip/embed/')), false)
})

test('metadata preview retains the nine-second HTTP budget without opening a player session', async t => {
  t.mock.method(Date, 'now', () => 100_000)
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: () => { throw new Error('Unexpected session creation') } },
    http: { request: async request => {
      requests.push(request)
      return { status: 200, body: bytes(episodeHtml) }
    } },
  })
  const catalog = await resolver.preview({ url: episode })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].timeoutMs, 9_000)
  assert.deepEqual(catalog.sources.map(source => source.id), ['vip4k_v2'])
})
