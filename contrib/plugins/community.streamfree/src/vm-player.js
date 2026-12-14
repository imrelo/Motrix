const CDN_HOSTS = ["p16-ad-site-sign-sg.tiktokcdn.com", "p19-ad-site-sign-sg.tiktokcdn.com", "photos.donghuavip19.com", "photos.donghuavip16.com", "photos.donghuavip11.com", "photos.donghuavip12.com", "photos.donghuavip15.com"];

export function isSupportedSegmentLocation(url) {
  return url.protocol === "https:" && CDN_HOSTS.indexOf(url.hostname) !== -1 && !url.username && !url.password && !url.port;
}

export function installPlayer(root) {
const { URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout } = root;
(function (root) {
  "use strict";

  const MAIN_SHA256 = "d501b742dc2d74c81b7382cb65d2c6c51a42e84131b8dd99d289855ea3b7e1a9";
  const NativeFunction = Function;
  const NativeURL = URL;
  const NativeUint8Array = Uint8Array;
  const NativeSetTimeout = setTimeout;
  const NativeClearTimeout = clearTimeout;
  const previews = new WeakMap();

  function createPreviewContext() {
    const context = Object.freeze({});
    previews.set(context, { digests: new Map(), compiled: new Map() });
    return context;
  }

  async function verifyScript(code, expectedHash, crypto, context) {
    if (typeof code !== 'string') return false;
    const preview = context && previews.get(context);
    let digestResult = preview && preview.digests.get(code);
    if (!digestResult) {
      digestResult = Promise.resolve(crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))).then(function (value) {
        return Array.from(new Uint8Array(value), function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
      });
      if (preview) preview.digests.set(code, digestResult);
    }
    let hash;
    try { hash = await digestResult; }
    catch (error) { if (preview) preview.digests.delete(code); throw error; }
    return hash === expectedHash;
  }

  function textAttribute(value) {
    return String(value).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, function (_, code) {
      if (code[0] === "#") return String.fromCodePoint(code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10));
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[code.toLowerCase()];
    });
  }

  function attributes(tag) {
    const values = {};
    const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match;
    while ((match = pattern.exec(tag))) values[match[1].toLowerCase()] = textAttribute(match[2] === undefined ? match[3] === undefined ? match[4] : match[3] : match[2]);
    return values;
  }

  function readPlayer(html) {
    const elements = String(html).match(/<[^!][^>]*>/g) || [];
    let player;
    let bytecode;
    let title = "Streamfree video";
    for (let i = 0; i < elements.length; i++) {
      const attrs = attributes(elements[i]);
      if (attrs.id === "hrm-player") player = attrs;
      if (/^<meta\b/i.test(elements[i]) && attrs.name === "bytecode") bytecode = attrs.content;
    }
    const titleMatch = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) title = textAttribute(titleMatch[1].replace(/<[^>]+>/g, "")).trim();
    if (!player || !bytecode || !player["data-id"] || !player["data-video-id"] || !player["data-nonce"] || !/^\d{10,16}$/.test(player["data-time"] || "") || !player["data-checksum"]) throw new Error("The Streamfree player session is incomplete or its layout changed.");
    return { attributes: player, bytecode: bytecode, title: title };
  }

  function createEnvironment(options, player, deadline) {
    const preview = options.previewContext && previews.get(options.previewContext);
    const timers = new Set();
    const storage = new Map();
    const quiet = {};
    ["log", "warn", "error", "info", "debug", "table", "clear", "group", "groupCollapsed", "trace", "groupEnd"].forEach(function (name) { quiet[name] = function () {}; });

    function element(tagName) {
      return {
        tagName: String(tagName).toUpperCase(), style: {}, dataset: {}, children: [],
        appendChild: function (child) { this.children.push(child); return child; },
        append: function () { for (let i = 0; i < arguments.length; i++) this.children.push(arguments[i]); },
        setAttribute: function (name, value) { this[name] = String(value); },
        getAttribute: function (name) { return this[name] === undefined ? null : this[name]; },
        addEventListener: function () {}, removeEventListener: function () {}, remove: function () {},
        getContext: function () { return null; }, canPlayType: function () { return ""; },
        getBoundingClientRect: function () { return { width: 960, height: 540, left: 0, top: 0 }; }
      };
    }

    const playerElement = element("div");
    Object.keys(player.attributes).forEach(function (name) {
      playerElement.setAttribute(name, player.attributes[name]);
      if (name.indexOf("data-") === 0) playerElement.dataset[name.slice(5).replace(/-([a-z])/g, function (_, value) { return value.toUpperCase(); })] = player.attributes[name];
    });
    const bytecodeMeta = element("meta");
    bytecodeMeta.setAttribute("content", player.bytecode);
    const document = {
      title: player.title, referrer: "https://yanhh3d.ee/", documentElement: element("html"), body: element("body"), head: element("head"),
      hidden: false, visibilityState: "visible", createElement: element,
      getElementById: function (id) { return id === "hrm-player" ? playerElement : null; },
      querySelector: function (selector) { return selector === 'meta[name="bytecode"]' ? bytecodeMeta : null; },
      addEventListener: function () {}, removeEventListener: function () {}
    };
    // Goja chưa box string trong TypedArray.from; player dùng API browser này để đọc Base64.
    function BrowserUint8Array(value, offset, length) {
      if (arguments.length > 2) return new NativeUint8Array(value, offset, length);
      if (arguments.length > 1) return new NativeUint8Array(value, offset);
      return new NativeUint8Array(value);
    }
    Object.setPrototypeOf(BrowserUint8Array, NativeUint8Array);
    BrowserUint8Array.prototype = NativeUint8Array.prototype;
    BrowserUint8Array.from = function (value, map, thisArg) {
      return NativeUint8Array.from(typeof value === 'string' ? Array.from(value) : value, map, thisArg);
    };
    // URL guest của Motrix giữ snapshot href; đọc chuỗi đã cập nhật sau searchParams.set().
    function BrowserURL(value, base) {
      const target = base === undefined ? new NativeURL(value) : new NativeURL(value, base);
      return new Proxy(target, {
        get: function (url, key) {
          if (key === 'href') return url.toString();
          if (key === 'search') return new NativeURL(url.toString()).search;
          const result = Reflect.get(url, key);
          return typeof result === 'function' ? result.bind(url) : result;
        },
        set: function (url, key, value) { return Reflect.set(url, key, value); }
      });
    }
    BrowserURL.prototype = NativeURL.prototype;
    const env = {
      console: quiet, crypto: options.crypto, TextEncoder: TextEncoder, TextDecoder: TextDecoder,
      URL: BrowserURL, URLSearchParams: root.URLSearchParams, Uint8Array: BrowserUint8Array,
      navigator: { userAgent: options.userAgent, platform: "Win32", languages: ["en-US", "en"], language: "en-US", hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, webdriver: false },
      document: document, location: new NativeURL(options.playerUrl),
      history: { length: 2, pushState: function () {}, replaceState: function () {} },
      CSS: { supports: function () { return true; } },
      performance: { now: function () { return Date.now(); } },
      screen: { width: 1920, height: 1080, colorDepth: 24, pixelDepth: 24 },
      innerWidth: 960, innerHeight: 640, outerWidth: 960, outerHeight: 640, isSecureContext: true,
      localStorage: {
        getItem: function (name) { return storage.has(name) ? storage.get(name) : null; },
        setItem: function (name, value) { storage.set(name, String(value)); },
        removeItem: function (name) { storage.delete(name); }
      },
      atob: function (value) { return root.atob(value); }, btoa: function (value) { return root.btoa(value); },
      addEventListener: function () {}, removeEventListener: function () {},
      setTimeout: function (callback, duration) {
        let timer;
        timer = NativeSetTimeout(function () { timers.delete(timer); if (Date.now() < deadline) callback(); }, Math.max(0, Number(duration) || 0));
        timers.add(timer);
        return timer;
      },
      clearTimeout: function (timer) { NativeClearTimeout(timer); timers.delete(timer); },
      setInterval: function () { throw new Error("The player requested an unsupported repeating timer."); }, clearInterval: function () {},
      fetch: function () { return Promise.reject(new Error("Player-side network calls are disabled; the resolver owns source requests.")); }
    };
    env.window = env;
    env.self = env;
    env.globalThis = env;
    env.global = env;
    env.top = {};
    env.parent = env.top;
    document.defaultView = env;
    // Chỉ code đã pin SHA-256 được chạy. Đây là snapshot tương thích, không phải security sandbox.
    const names = Object.keys(env).concat(["Function", "gopeed", "process", "require", "module", "exports", "Deno", "Bun"]);
    const values = Object.keys(env).map(function (name) { return env[name]; });
    function compile(body, argumentNames) {
      return NativeFunction.apply(null, names.concat(argumentNames || [], body));
    }
    function EnvironmentFunction() {
      const parameters = Array.prototype.slice.call(arguments);
      const body = String(parameters.pop() || "");
      const factory = compile(body, parameters);
      return factory.bind.apply(factory, [env].concat(values, [EnvironmentFunction, undefined, undefined, undefined, undefined, undefined, undefined, undefined]));
    }
    EnvironmentFunction.prototype = NativeFunction.prototype;
    values.push(EnvironmentFunction, undefined, undefined, undefined, undefined, undefined, undefined, undefined);
    return {
      window: env,
      run: function (code) {
        // Chỉ tái dùng factory đã compile; mỗi lần apply vẫn tạo closure và môi trường player mới.
        let factory = preview && preview.compiled.get(code);
        if (!factory) {
          factory = compile(code);
          if (preview) preview.compiled.set(code, factory);
        }
        return factory.apply(env, values);
      },
      close: function () { timers.forEach(function (timer) { NativeClearTimeout(timer); }); timers.clear(); }
    };
  }

  async function loadCore(options, environment) {
    const scripts = options.scripts || [];
    const main = scripts.find(function (script) { return script && typeof script.code === "string" && script.code.indexOf("0x1732:function(_0x577c6e,_0xb2e76e,_0x52cc2d){") !== -1; });
    if (!main) throw new Error("The supported Streamfree player script was not found.");
    if (!await verifyScript(main.code, MAIN_SHA256, options.crypto, options.previewContext)) throw new Error("The Streamfree player script changed. This resolver requires a reviewed player version.");
    const source = main.code;
    const marker = "0x1732:function(_0x577c6e,_0xb2e76e,_0x52cc2d){";
    const start = source.indexOf(marker) + marker.length;
    const end = source.indexOf("var _0x237c03", start);
    const webpack = source.indexOf("!(function()");
    const table = source.lastIndexOf("function a0_0x4eb3(){");
    if (end <= start || webpack < 0 || table <= end) throw new Error("The reviewed player module boundaries could not be located.");
    // Giữ nguyên decoder, parser và URL VM; bỏ webpack polyfill imports và phần UI bootstrap.
    const expose = "return {envKey:_0x50c2d7,original:function(nonce,fingerprint){var transform=_0x2921d3;_0x2921d3=function(vm,ctx,fragment,n,p,vid,cache){return transform(vm,ctx,fragment,nonce,fingerprint,vid,cache)}},make:_0x3db683,decode:_0x8598ba,Parser:_0x46d66c,init:_0x156357,key:function(n){return new _0x24a6b9().update(_0x41cbc3(n)).hex().split('').reverse().join('')}};";
    const code = source.slice(0, webpack) + "0);\nreturn (function(){function _0x52cc2d(){};" + source.slice(start, end) + expose + "})()\n" + source.slice(table);
    return environment.run(code);
  }

  async function resolve(options) {
    options = options || {};
    const url = new NativeURL(String(options.playerUrl));
    if (url.protocol !== "https:" || url.hostname !== "streamfree.vip" || url.username || url.password || url.port || !/^\/embed\/v(?:t)?\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) throw new Error("A standard HTTPS Streamfree embed URL is required.");
    if (!options.crypto || !options.crypto.subtle || typeof options.crypto.subtle.digest !== "function" || typeof options.fetch !== "function") throw new Error("The player resolver requires a Web Crypto adapter and a scoped fetch function.");
    if (typeof options.userAgent !== "string" || !options.userAgent) throw new Error("The player session requires the User-Agent used to fetch its HTML.");
    const player = readPlayer(options.html);
    const deadline = Date.now() + Math.max(1000, Math.min(120000, Number(options.timeoutMs) || 45000));
    const environment = createEnvironment(options, player, deadline);
    let expiration;
    function checkDeadline() { if (Date.now() >= deadline) throw new Error("The Streamfree player resolver timed out."); }
    async function run() {
      const core = await loadCore(options, environment);
      checkDeadline();
      const attrs = player.attributes;
      const original = options.originalManifestUrl ? new NativeURL(options.originalManifestUrl) : null;
      if (original && (original.origin !== url.origin || !/^\/hls\/[0-9a-f-]{36}\.m3u8$/i.test(original.pathname) || original.username || original.password || original.searchParams.get('vid') !== attrs['data-video-id'])) throw new Error('The captured manifest does not match this player.');
      const plan = await core.make(environment.window, attrs["data-id"], attrs["data-video-id"], attrs["data-nonce"], player.bytecode, Number(attrs["data-time"]), attrs["data-uip"] || "", attrs["data-checksum"], null);
      checkDeadline();
      const manifestUrl = original ? original.href : String(plan[0]);
      const manifestSource = new NativeURL(manifestUrl);
      if (manifestSource.protocol !== "https:" || manifestSource.hostname !== "streamfree.vip" || !/^\/hls\//.test(manifestSource.pathname)) throw new Error("The player produced an unsupported manifest location.");
      const headers = { Referer: url.href, Origin: url.origin, "User-Agent": options.userAgent };
      const response = await options.fetch(manifestUrl, { headers: headers });
      if (!response.ok) throw new Error("The Streamfree manifest returned HTTP " + response.status + ".");
      let playlist = await response.text();
      checkDeadline();
      const nonce = original ? original.searchParams.get('snonce') : attrs['data-nonce'];
      if (original) {
        // Fingerprint phải thuộc manifest đã chọn, không thuộc session HTML mới.
        try {
          const packed = NativeUint8Array.from(root.atob(original.searchParams.get('cnonce').replace(/-/g, '+').replace(/_/g, '/')), function (char) { return char.charCodeAt(0); });
          if (packed.length < 60 || !nonce || !original.searchParams.get('hash')) throw new Error('Invalid captured session');
          const secret = new TextEncoder().encode(await core.envKey({ salt: original.searchParams.get('hash'), init: false }));
          const key = await options.crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
          const macKey = await options.crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
          const ciphertext = packed.slice(12, -32);
          if (!await options.crypto.subtle.verify('HMAC', macKey, packed.slice(-32), ciphertext)) throw new Error('Invalid captured session');
          const fingerprint = new NativeUint8Array(await options.crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12) }, key, ciphertext));
          core.original(nonce, fingerprint);
        } catch (_) { throw new Error('The captured session could not be opened. Match the Motrix User-Agent to the browser and capture a new resource.'); }
        checkDeadline();
      }
      if (playlist.indexOf("#ENC-AESGCM") !== -1) {
        const decoded = await core.decode(playlist, core.key(nonce));
        playlist = decoded[0];
        const init = { config: {} };
        if (typeof decoded[1] === "function") decoded[1](init);
        if (init.config.initSegments && init.config.initSegments.default && init.config.initSegments.default.length) throw new Error("Embedded initialization segments are not supported by this resolver version.");
      }
      if (!/^\uFEFF?#EXTM3U(?:\r?\n|$)/.test(playlist)) throw new Error("The player did not return an HLS media playlist.");
      const parser = new core.Parser(playlist.replace(/^\uFEFF/, ""));
      parser.parse();
      if (!parser.segments.length || !parser.endList) throw new Error("Only complete HLS VOD playlists are supported.");
      const context = {};
      core.init(context);
      let transformed = false;
      for (let i = 0; i < parser.segments.length; i++) {
        checkDeadline();
        const fragment = parser.segments[i];
        const originalUrl = fragment.url;
        const result = await plan[1](context, fragment);
        const segmentUrl = new NativeURL(result.url, url.href);
        if (!isSupportedSegmentLocation(segmentUrl)) throw new Error("The player produced an unsupported segment location.");
        if (result.url !== originalUrl) {
          transformed = true;
          fragment.levelkeys = {};
        }
        fragment.url = segmentUrl.href;
      }
      if (transformed) parser.segments.forEach(function (fragment) { fragment.tagList = fragment.tagList.filter(function (tag) { return tag[0] !== "KEY"; }); });
      playlist = parser.build();
      if (/^#EXT-X-KEY:(?![^\n]*METHOD=NONE(?:,|\s|$))/m.test(playlist)) throw new Error("The source still requires an unsupported media encryption method.");
      return {
        title: player.title,
        playlist: playlist,
        baseUrl: url.href,
        headers: headers,
        metadata: { resolver: "player-source-vm", playerScriptSha256: MAIN_SHA256, segmentCount: parser.segments.length, durationSec: parser.totalDuration }
      };
    }
    try {
      return await Promise.race([run(), new Promise(function (_, reject) { expiration = NativeSetTimeout(function () { reject(new Error("The Streamfree player resolver timed out.")); }, Math.max(1, deadline - Date.now())); })]);
    } finally {
      NativeClearTimeout(expiration);
      environment.close();
    }
  }

  root.StreamfreeVM = { resolve: resolve, createPreviewContext: createPreviewContext, verifyScript: verifyScript };
})(root);

}
