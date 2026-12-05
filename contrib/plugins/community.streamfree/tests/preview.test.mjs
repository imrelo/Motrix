import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { createResolver } from '../src/resolver.js'

const episode = 'https://yanhh3d.ee/tu-tien/pham-nhan-tu-tien/tap-202.html'
const userAgent = 'Browser/158'
const noCapabilities = () => { throw new Error('Unexpected capability use') }

function html(types = ['tiktik', 'vip4k'], image = '/uploads/poster.jpg') {
  return `<meta property="og:title" content="Phàm Nhân &amp; Tu Tiên Tập 202">
    <meta property="og:image" content="${image}">
    <a class="ep-item active" data-post-id="1234" data-ep="tap-202"></a>
    ${types.map(type => `<button data-type="${type}"></button>`).join('')}
    <script src="https://streamfree.vip/public/static/unreviewed.js"></script>`
}

function previewResolver(body) {
  const requests = []
  return {
    requests,
    resolver: createResolver({
      crypto: { randomBytes: noCapabilities },
      storage: { get: noCapabilities, set: noCapabilities },
      http: { request: async request => {
        requests.push(request)
        return { status: 200, body: new TextEncoder().encode(body) }
      } },
    }),
  }
}

test('preview loads episode metadata once without player, crypto or image requests when preference storage is unavailable', async () => {
  const { resolver, requests } = previewResolver(html(['tiktik', 'pro', 'vip4k', 'vip4k_v2', 'tiktm', 'vip4ktm']))
  const catalog = await resolver.preview({ url: episode, userAgent })
  assert.deepEqual(catalog, {
    title: 'Phàm Nhân & Tu Tiên Tập 202',
    thumbnailUrl: 'https://yanhh3d.ee/uploads/poster.jpg',
    heights: [1080, 2160],
    sources: [
      { id: 'tiktik', label: 'Vietsub 1080 V1', height: 1080 },
      { id: 'pro', label: 'Vietsub 1080 V2', height: 1080 },
      { id: 'vip4k', label: 'Vietsub 4K V1', height: 2160 },
      { id: 'vip4k_v2', label: 'Vietsub 4K V2', height: 2160 },
      { id: 'tiktm', label: 'Thuyết minh 1080 V1', height: 1080 },
      { id: 'vip4ktm', label: 'Thuyết minh 4K V1', height: 2160 },
    ],
    defaultSourceId: 'tiktik',
    subtitles: [],
    defaultHeight: 1080,
    defaultAvailable: true,
  })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, episode)
  assert.equal(requests[0].headers.find(header => header.name === 'User-Agent').value, userAgent)
  assert.equal(requests[0].cookies, 'none')
  assert.equal(requests[0].redirect, 'error')
  assert.ok(requests[0].timeoutMs > 0 && requests[0].timeoutMs <= 9000)
  assert.equal(Object.hasOwn(catalog, 'duration'), false)
})

test('preview only advertises qualities offered by the default subtitled source variants', async () => {
  for (const [types, heights, defaultAvailable] of [
    [['tiktik'], [1080], true],
    [['vip4k'], [2160], false],
    [['pro', 'vip4k_v2', 'tiktm', 'vip4ktm'], [], false],
  ]) {
    const { resolver } = previewResolver(html(types))
    const result = await resolver.preview({ url: episode })
    assert.deepEqual(result.heights, heights)
    assert.equal(result.defaultHeight, heights[0] || null)
    assert.equal(result.defaultAvailable, defaultAvailable)
  }
})

test('preview declines non-episode URLs without invoking capabilities', async () => {
  const resolver = createResolver({ http: { request: noCapabilities }, crypto: { randomBytes: noCapabilities } })
  for (const url of [
    'https://example.com/file',
    'http://yanhh3d.ee/x/tap-202.html',
    'https://yanhh3d.ee/',
    'https://streamfree.vip/embed/vt/test',
    'https://streamfree.vip/hls/11111111-2222-4333-8444-555555555555.m3u8?vid=test&snonce=test&cnonce=test&hash=test',
  ]) assert.equal(await resolver.preview({ url }), null)
})

test('preview refuses a different active episode rather than presenting the wrong video', async () => {
  const { resolver, requests } = previewResolver(html().replace('data-ep="tap-202"', 'data-ep="tap-201"'))
  await assert.rejects(resolver.preview({ url: episode }), /different episode/)
  assert.equal(requests.length, 1)
})

test('invalid thumbnail URLs are omitted while valid episode metadata remains usable', async () => {
  for (const image of ['http://yanhh3d.ee/poster.jpg', 'https://user:pass@yanhh3d.ee/poster.jpg', 'https://yanhh3d.ee:8443/poster.jpg']) {
    const { resolver } = previewResolver(html(['tiktik'], image))
    const catalog = await resolver.preview({ url: episode })
    assert.equal(Object.hasOwn(catalog, 'thumbnailUrl'), false)
    assert.equal(catalog.title, 'Phàm Nhân & Tu Tiên Tập 202')
  }
})

test('preview validates the configured User-Agent before requesting episode HTML', async () => {
  const resolver = createResolver({ http: { request: noCapabilities } })
  for (const invalid of ['', ' ', '\r\nInjected: value', null, 158]) {
    await assert.rejects(resolver.preview({ url: episode, userAgent: invalid }), /valid User-Agent/)
  }
})

test('selected quality and default resolution request the matching episode player source', async () => {
  for (const [height, expected] of [[undefined, 'tiktik'], [1080, 'tiktik'], [2160, 'vip4k']]) {
    const requests = []
    const resolver = createResolver({
      crypto: { randomBytes: async size => randomBytes(size) },
      http: { request: async request => {
        requests.push(request)
        return requests.length === 1
          ? { status: 200, body: new TextEncoder().encode(html()) }
          : { status: 403 }
      } },
    })
    await assert.rejects(resolver.resolve({ url: episode, userAgent, ...(height ? { height } : {}) }), /HTTP 403/)
    assert.equal(requests.length, 2)
    const selected = new URL(requests[1].url)
    assert.equal(selected.pathname, '/player/player.php')
    assert.equal(selected.searchParams.get('type'), expected)
    assert.equal(selected.searchParams.get('chapter_st'), 'tap-202')
    assert.equal(selected.searchParams.get('post_id'), '1234')
  }
})

test('unavailable selected quality fails after inspecting the episode without requesting another source', async () => {
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async request => {
      requests.push(request)
      return { status: 200, body: new TextEncoder().encode(html(['tiktik'])) }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, height: 2160 }), /requested source is not offered/)
  assert.deepEqual(requests.map(request => request.url), [episode])
})

test('invalid or inapplicable quality requests fail before requesting a player or opening a session', async () => {
  const resolver = createResolver({ http: { request: noCapabilities }, crypto: { randomBytes: noCapabilities } })
  for (const height of [720, 0, null, '2160']) {
    await assert.rejects(resolver.resolve({ url: episode, height }), /quality heights/)
  }
  await assert.rejects(resolver.resolve({ url: 'https://streamfree.vip/embed/vt/test', height: 2160 }), /episode URL/)
})

const namedSources = [
  { id: 'tiktik', label: 'Vietsub 1080 V1', height: 1080 },
  { id: 'pro', label: 'Vietsub 1080 V2', height: 1080 },
  { id: 'vip4k', label: 'Vietsub 4K V1', height: 2160 },
  { id: 'vip4k_v2', label: 'Vietsub 4K V2', height: 2160 },
  { id: 'tiktm', label: 'Thuyết minh 1080 V1', height: 1080 },
  { id: 'pro_tm', label: 'Thuyết minh 1080 V2', height: 1080 },
  { id: 'vip4ktm', label: 'Thuyết minh 4K V1', height: 2160 },
  { id: 'vip4ktm_v2', label: 'Thuyết minh 4K V2', height: 2160 },
]

test('preview returns all eight named sources without duplicate or unknown choices', async () => {
  const { resolver, requests } = previewResolver(html([...namedSources.map(source => source.id), 'pro_tm', 'unknown']))
  const catalog = await resolver.preview({ url: episode })
  assert.deepEqual(catalog.sources, namedSources)
  assert.equal(catalog.defaultSourceId, 'tiktik')
  assert.equal(requests.length, 1)
  for (const source of catalog.sources) assert.deepEqual(Object.keys(source).sort(), ['height', 'id', 'label'])
})

test('preview returns only offered named sources and preserves no-default behavior', async () => {
  const { resolver } = previewResolver(html(['pro_tm', 'vip4ktm_v2']))
  const catalog = await resolver.preview({ url: episode })
  assert.deepEqual(catalog.sources, [namedSources[5], namedSources[7]])
  assert.equal(Object.hasOwn(catalog, 'defaultSourceId'), false)
  assert.equal(catalog.defaultAvailable, false)
})

test('each named source selects its exact player endpoint type', async () => {
  for (const source of namedSources) {
    const requests = []
    const resolver = createResolver({
      crypto: { randomBytes: async size => randomBytes(size) },
      http: { request: async request => {
        requests.push(request)
        return requests.length === 1
          ? { status: 200, body: new TextEncoder().encode(html(namedSources.map(item => item.id))) }
          : { status: 403 }
      } },
    })
    await assert.rejects(resolver.resolve({ url: episode, sourceId: source.id }), /HTTP 403/)
    assert.equal(requests.length, 2)
    const selected = new URL(requests[1].url)
    assert.equal(selected.searchParams.get('type'), source.id)
    assert.equal(selected.searchParams.get('chapter_st'), 'tap-202')
    assert.equal(selected.searchParams.get('post_id'), '1234')
  }
})

test('source selection rejects unknown IDs and conflicting quality before capability use', async () => {
  const resolver = createResolver({ http: { request: noCapabilities }, crypto: { randomBytes: noCapabilities } })
  for (const sourceId of ['', 'unknown', '__proto__', null, 42]) {
    await assert.rejects(resolver.resolve({ url: episode, sourceId }), /source ID is not supported/)
  }
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'vip4ktm_v2', height: 1080 }), /conflicts/)
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'pro_tm', height: 2160 }), /conflicts/)
  await assert.rejects(resolver.resolve({ url: 'https://streamfree.vip/embed/vt/test', sourceId: 'pro_tm' }), /episode URL/)
})

test('an unavailable named source fails without requesting the default source', async () => {
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async request => {
      requests.push(request)
      return { status: 200, body: new TextEncoder().encode(html(['tiktik'])) }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'pro_tm' }), /requested source is not offered/)
  assert.deepEqual(requests.map(request => request.url), [episode])
})

test('a matching height and named source are accepted without switching server', async () => {
  const requests = []
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async request => {
      requests.push(request)
      return requests.length === 1
        ? { status: 200, body: new TextEncoder().encode(html(['tiktik', 'pro_tm'])) }
        : { status: 403 }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'pro_tm', height: 1080 }), /HTTP 403/)
  assert.equal(new URL(requests[1].url).searchParams.get('type'), 'pro_tm')
})
