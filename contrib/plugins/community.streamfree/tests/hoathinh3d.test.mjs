import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { sourceParser } from '../src/source.js'
import { createResolver } from '../src/resolver.js'
import { createURLAdapter } from '../src/browser.js'

const episode = 'https://hoathinh3d.ee/xem-phim-tien-nghich/tap-169-sv1.html'
const player = 'https://streamfree.vip/embed/vt/o5zPE1af'
// Trích cấu trúc metadata và danh sách tập từ HTML thật của URL được yêu cầu.
const html = `<meta property="og:title" content="Tiên Nghịch Tập 169 VietSub | HOATHINH3D">
<meta property="og:image" content="https://hoathinh3d.ee/wp-content/uploads/2024/11/tien-nghich-300x450.webp">
<span class="btn-viptik get-eps play-listsv box-shadow" data-type="tiktik">1080P V1</span>
<span class="btn-vippro get-eps play-listsv box-shadow" data-type="pro">1080P V2</span>
<span class="btn-vip4k get-eps play-listsv box-shadow" data-type="vip4k">4K V1</span>
<span class="btn-vip4kv2 get-eps play-listsv box-shadow" data-type="vip4kv2">4K V2</span>
<ul id="listsv-1" class="halim-list-eps">
<li class="halim-episode halim-episode-1-tap-12 col-xs-3 col-sm-2 col-lg-1 active">
<a data-post-id="13" data-ep="169" data-sv="1" href="${episode}" title="Tập 169">
<span class="box-shadow halim-btn active">Tập 169</span></a></li>
<li class="halim-episode"><a data-post-id="13" data-ep="168" data-sv="1" href="/xem-phim-tien-nghich/tap-168-sv1.html">Tập 168</a></li>
</ul>`

test('Hoathinh3d episode URLs match in both native and guest URL adapters', () => {
  for (const URLType of [URL, createURLAdapter(URL)]) {
    const parser = sourceParser(URLType)
    for (const url of [episode, episode.replace('://', '://www.')]) assert.equal(parser.isSupported(url), true)
    for (const url of [
      episode.replace('https:', 'http:'), episode.replace('.ee/', '.ee.evil.test/'),
      episode.replace('://', '://user@'), episode.replace('.ee/', '.ee:8443/'),
      episode.replace('-sv1', '-sv2'), episode.replace('tap-169-sv1', 'tap-169'),
      'https://hoathinh3d.ee/', 'https://hoathinh3d.ee/other/tap-169-sv1.html',
    ]) assert.equal(parser.isSupported(url), false, url)
  }
})

test('Hoathinh3d preview reads metadata once and offers all four exact source choices', async () => {
  const requests = []
  const unexpected = () => { throw new Error('Unexpected capability use') }
  const resolver = createResolver({
    http: { request: async request => {
      requests.push(request)
      return { status: 200, body: new TextEncoder().encode(html) }
    } },
    crypto: { randomBytes: unexpected }, storage: { get: unexpected, set: unexpected },
  })
  const result = await resolver.preview({ url: episode })
  assert.equal(result.title, 'Tiên Nghịch Tập 169 VietSub | HOATHINH3D')
  assert.match(result.thumbnailUrl, /^https:\/\/hoathinh3d\.ee\/wp-content\/uploads\//)
  assert.deepEqual(result.sources, [
    { id: 'tiktik', label: 'Vietsub 1080 V1', height: 1080 },
    { id: 'pro', label: 'Vietsub 1080 V2', height: 1080 },
    { id: 'vip4k', label: 'Vietsub 4K V1', height: 2160 },
    { id: 'vip4k_v2', label: 'Vietsub 4K V2', height: 2160 },
  ])
  assert.deepEqual(result.heights, [1080, 2160])
  assert.equal(result.defaultSourceId, 'tiktik')
  assert.equal(result.defaultAvailable, true)
  assert.deepEqual(requests.map(request => request.url), [episode])
})

test('Hoathinh3d source requests preserve numeric episode and translate the 4K V2 ID', () => {
  const parser = sourceParser(URL)
  for (const [id, type] of [['tiktik', 'tiktik'], ['pro', 'pro'], ['vip4k', 'vip4k'], ['vip4k_v2', 'vip4kv2']]) {
    const result = parser.selectedEpisode(html, episode, id)
    const request = new URL(result.playerRequestUrl)
    assert.equal(request.origin + request.pathname, 'https://hoathinh3d.ee/player/player.php')
    assert.deepEqual(Object.fromEntries(request.searchParams), {
      action: 'dox_ajax_player', post_id: '13', chapter_st: '169', type, sv: '1',
    })
    assert.equal(result.sourceId, id)
  }
  assert.equal(new URL(parser.parseEpisode(html, episode).playerRequestUrl).searchParams.get('type'), 'tiktik')
  assert.equal(new URL(parser.parseEpisode(html, episode, '4k').playerRequestUrl).searchParams.get('type'), 'vip4k')
})

test('Hoathinh3d parser rejects a changed active episode, server, film or origin', () => {
  const parser = sourceParser(URL)
  for (const changed of [
    html.replace('data-ep="169"', 'data-ep="168"'),
    html.replace('data-sv="1"', 'data-sv="2"'),
    html.replace(`href="${episode}"`, `href="${episode.replace('tien-nghich', 'other-film')}"`),
    html.replace(`href="${episode}"`, `href="${episode.replace('hoathinh3d.ee', 'example.com')}"`),
  ]) assert.throws(() => parser.previewEpisode(changed, episode), /different episode/)
  assert.throws(() => parser.previewEpisode(html.replace(' col-lg-1 active', ' col-lg-1'), episode), /active episode could not be found/)
})

test('Hoathinh3d parser refuses unavailable sources and leaves Yanhh3d alias handling unchanged', () => {
  const parser = sourceParser(URL)
  assert.throws(() => parser.selectedEpisode(html, episode, 'pro_tm'), /not offered/)
  const yanhh = html.replace('class="box-shadow halim-btn active"', 'class="box-shadow halim-btn"')
    + '<a class="ep-item active" data-post-id="13" data-ep="tap-169"></a>'
  assert.deepEqual(parser.previewEpisode(yanhh, 'https://yanhh3d.ee/tu-tien/tien-nghich/tap-169.html').sources.map(source => source.id), ['tiktik', 'pro', 'vip4k'])
})

test('Hoathinh3d resolve follows the selected iframe with the episode Referer', async () => {
  const requests = []
  const userAgent = 'Motrix-Hoathinh3d-Test/1'
  const resolver = createResolver({
    crypto: { randomBytes: async size => randomBytes(size) },
    http: { request: async request => {
      requests.push(request)
      if (requests.length === 1) return { status: 200, body: new TextEncoder().encode(html) }
      if (requests.length === 2) return { status: 200, body: new TextEncoder().encode(`<iframe src="https://example.com/ad"></iframe><iframe src="${player}"></iframe>`) }
      return { status: 403 }
    } },
  })
  await assert.rejects(resolver.resolve({ url: episode, sourceId: 'vip4k_v2', height: 2160, userAgent }), /HTTP 403 during player metadata/)
  assert.equal(requests.length, 3)
  assert.equal(new URL(requests[1].url).searchParams.get('type'), 'vip4kv2')
  assert.equal(requests[2].url, player)
  for (const request of requests.slice(1)) {
    assert.equal(request.headers.find(header => header.name === 'Referer').value, episode)
    assert.equal(request.headers.find(header => header.name === 'User-Agent').value, userAgent)
  }
})
