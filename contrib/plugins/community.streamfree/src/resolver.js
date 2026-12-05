import { installCrypto } from './crypto.js'
import { installPlayer } from './vm-player.js'
import { sourceParser } from './source.js'
import { Utf8Encoder, Utf8Decoder, decodeBase64, encodeBase64, entropyProvider, createURLAdapter } from './browser.js'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
export const SCRIPT_HASHES = {
  '/public/static/605.a97ada5f.js': '767d8d47c13e0c5da08fd57a21d2ce681250de5f0ac5ea9f63b1c6065447b520',
  '/public/static/app.15de130c.js': 'd501b742dc2d74c81b7382cb65d2c6c51a42e84131b8dd99d289855ea3b7e1a9',
}

export function createResolver(api, platform = globalThis) {
  const BrowserURL = createURLAdapter(platform.URL)
  const parser = sourceParser(BrowserURL)
  const verifiedScripts = new Map()
  const requestAgent = userAgent => {
    if (userAgent !== undefined && (typeof userAgent !== 'string' || !userAgent.trim() || /[\r\n]/.test(userAgent))) throw new Error('A valid User-Agent is required.')
    return userAgent || USER_AGENT
  }
  const preferenceKey = source => `preferred-source:${source.url.hostname.replace(/^www\./, '')}`
  const rememberedSource = async source => {
    if (typeof api.storage?.get !== 'function') return undefined
    try {
      const value = (await api.storage.get(preferenceKey(source)))?.value
      parser.sourceHeight(value)
      return value
    } catch { /* Preference thiếu, lỗi hoặc không hợp lệ thì giữ mặc định hiện tại. */ }
  }
  const rememberSource = async (source, sourceId) => {
    if (typeof api.storage?.set !== 'function') return
    try { await api.storage.set(preferenceKey(source), sourceId) } catch { /* Lỗi lưu preference không làm hỏng kết quả resolve. */ }
  }
  const read = async (url, headers, deadline) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error('Streamfree resolution timed out.')
    const response = await api.http.request({ method: 'GET', url, headers: Object.entries(headers).map(([name, value]) => ({ name, value })), responseType: 'bytes', timeoutMs: remaining, maxBodyBytes: 5 * 1024 * 1024, redirect: 'error', cookies: 'none' })
    if (response.status < 200 || response.status >= 300) {
      const path = new BrowserURL(url).pathname
      const stage = path.startsWith('/embed/') ? 'player metadata' : path.startsWith('/public/static/') ? 'player script' : path.startsWith('/hls/') ? 'HLS manifest' : path.startsWith('/player/') ? 'source frame' : 'episode page'
      throw new Error(`The source website returned HTTP ${response.status} during ${stage}.`)
    }
    const body = new Uint8Array(response.body)
    return { ok: true, status: response.status, text: async () => new Utf8Decoder().decode(body), arrayBuffer: async () => body.buffer }
  }
  async function scripts(html, playerUrl, headers, deadline, crypto, context, previewContext) {
    const paths = []
    for (const tag of html.match(/<script\b[^>]*>/gi) || []) {
      const value = parser.attributes(tag).src
      if (!value) continue
      const url = new BrowserURL(value, playerUrl)
      if (!url.pathname.startsWith('/public/static/')) continue
      if (url.origin !== 'https://streamfree.vip' || !SCRIPT_HASHES[url.pathname]) throw new Error('The player script version has changed. Update this plugin.')
      if (!paths.includes(url.pathname)) paths.push(url.pathname)
    }
    if (paths.length !== Object.keys(SCRIPT_HASHES).length) throw new Error('The supported player scripts were not found.')
    return Promise.all(paths.map(async pathname => {
      const expected = SCRIPT_HASHES[pathname]
      let code = verifiedScripts.get(expected)
      if (!code && typeof api.storage?.get === 'function') {
        try { code = (await api.storage.get(`script-${expected}`)).value } catch { /* Cache không khả dụng thì lấy lại script đã pin. */ }
      }
      const valid = async value => typeof value === 'string' && context.StreamfreeVM.verifyScript(value, expected, crypto, previewContext)
      if (!await valid(code)) {
        code = await (await read(`https://streamfree.vip${pathname}`, headers, deadline)).text()
        if (!await valid(code)) throw new Error('The player script integrity check failed. Update this plugin.')
        if (typeof api.storage?.set === 'function') { try { await api.storage.set(`script-${expected}`, code) } catch { /* Cache không chặn lần resolve hiện tại. */ } }
      }
      verifiedScripts.set(expected, code)
      return { url: `https://streamfree.vip${pathname}`, code }
    }))
  }
  return {
    isSupported: parser.isSupported,
    async preview({ url, userAgent }) {
      if (!parser.isSupported(url)) return null
      const source = parser.checkedUrl(url)
      if (source.kind !== 'episode') return null
      const headers = { 'User-Agent': requestAgent(userAgent) }
      const html = await (await read(source.url.href, headers, Date.now() + 9000)).text()
      const catalog = parser.previewEpisode(html, source.url.href)
      const preferred = await rememberedSource(source)
      const selected = catalog.sources.find(item => item.id === preferred)
      if (selected) {
        catalog.defaultSourceId = selected.id
        catalog.defaultHeight = selected.height
        catalog.defaultAvailable = true
        if (!catalog.heights.includes(selected.height)) catalog.heights.push(selected.height)
        catalog.heights.sort((a, b) => a - b)
      }
      return catalog
    },
    async resolve({ url, userAgent, height, sourceId }) {
      if (!parser.isSupported(url)) return null
      const source = parser.checkedUrl(url)
      const requestUserAgent = requestAgent(userAgent)
      if (height !== undefined && height !== 1080 && height !== 2160) throw new Error('Supported quality heights are 1080 and 2160.')
      if (height !== undefined && source.kind !== 'episode') throw new Error('Quality selection requires an episode URL.')
      if (sourceId !== undefined) {
        const selectedHeight = parser.sourceHeight(sourceId)
        if (source.kind !== 'episode') throw new Error('Source selection requires an episode URL.')
        if (height !== undefined && height !== selectedHeight) throw new Error('The requested source conflicts with the selected quality height.')
      }
      if (source.kind === 'manifest' && !userAgent) throw new Error('Set the Motrix User-Agent to match the browser that captured this manifest.')
      const deadline = Date.now() + 30000
      const entropy = await api.crypto.randomBytes(4096)
      const context = { URL: BrowserURL, URLSearchParams: platform.URLSearchParams, TextEncoder: Utf8Encoder, TextDecoder: Utf8Decoder, atob: decodeBase64, btoa: encodeBase64, setTimeout: platform.setTimeout, clearTimeout: platform.clearTimeout, crypto: entropyProvider(entropy) }
      installCrypto(context)
      installPlayer(context)
      const crypto = context.StreamfreeCrypto.createWebCrypto()
      // Dùng chung cache digest trong một lần resolve để không hash lại script đã pin.
      const previewContext = context.StreamfreeVM.createPreviewContext()
      const requestHeaders = { 'User-Agent': requestUserAgent }
      let playerUrl = source.kind === 'manifest' ? `https://streamfree.vip/embed/vt/${source.url.searchParams.get('vid')}` : source.url.href
      let title = ''
      let selectedSourceId
      if (source.kind === 'episode') {
        const html = await (await read(source.url.href, requestHeaders, deadline)).text()
        let requestedSource = sourceId
        if (sourceId === undefined && height === undefined) {
          const preferred = await rememberedSource(source)
          if (preferred && parser.previewEpisode(html, source.url.href).sources.some(item => item.id === preferred)) requestedSource = preferred
        }
        const selected = requestedSource === undefined
          ? parser.parseEpisode(html, source.url.href, height === 2160 ? '4k' : '1080p')
          : parser.selectedEpisode(html, source.url.href, requestedSource)
        selectedSourceId = selected.sourceId
        title = selected.title
        const frame = await (await read(selected.playerRequestUrl, { ...requestHeaders, Referer: source.url.href }, deadline)).text()
        playerUrl = ''
        for (const tag of frame.match(/<iframe\b[^>]*>/gi) || []) {
          try {
            const candidate = parser.checkedUrl(new BrowserURL(parser.attributes(tag).src, source.url.origin).href)
            if (candidate.kind === 'player') { playerUrl = candidate.url.href; break }
          } catch { /* Bỏ iframe không thuộc player được hỗ trợ. */ }
        }
        if (!playerUrl) throw new Error('The selected source did not return a supported Streamfree player.')
      }
      const headers = { ...requestHeaders, Referer: playerUrl, Origin: 'https://streamfree.vip' }
      const html = await (await read(playerUrl, { ...requestHeaders, Referer: source.url.href }, deadline)).text()
      const playerScripts = await scripts(html, playerUrl, headers, deadline, crypto, context, previewContext)
      const result = await context.StreamfreeVM.resolve({ html, playerUrl, scripts: playerScripts, crypto, previewContext, userAgent: requestUserAgent, ...(source.kind === 'manifest' ? { originalManifestUrl: source.url.href } : {}), timeoutMs: Math.max(1, deadline - Date.now()), fetch: async input => {
        const target = new BrowserURL(String(input), playerUrl)
        if (target.protocol !== 'https:' || target.origin !== 'https://streamfree.vip' || !target.pathname.startsWith('/hls/') || target.username || target.password) throw new Error('The player requested an unsupported manifest location.')
        return read(target.href, headers, deadline)
      } })
      // Chỉ lựa chọn rõ ràng đã resolve thành công mới thay preference; fallback không ghi đè.
      if (source.kind === 'episode' && (sourceId !== undefined || height !== undefined)) await rememberSource(source, selectedSourceId)
      return { kind: 'hls', playlist: result.playlist, baseUrl: result.baseUrl, headers, container: 'mp4', title: title || result.title || 'Streamfree video' }
    },
  }
}
