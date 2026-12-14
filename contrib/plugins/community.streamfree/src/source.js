export function sourceParser(URL) {
  const EPISODE_HOSTS = ["yanhh3d.ee", "www.yanhh3d.ee"];
  const HOATHINH_HOSTS = ["hoathinh3d.ee", "www.hoathinh3d.ee"];
  const PLAYER_HOST = "streamfree.vip";
  const SOURCE_LABELS = {
    tiktik: "Vietsub 1080 V1", pro: "Vietsub 1080 V2",
    vip4k: "Vietsub 4K V1", vip4k_v2: "Vietsub 4K V2",
    tiktm: "Thuyết minh 1080 V1", pro_tm: "Thuyết minh 1080 V2",
    vip4ktm: "Thuyết minh 4K V1", vip4ktm_v2: "Thuyết minh 4K V2"
  };

  function sourceHeight(sourceId) {
    if (typeof sourceId !== "string" || !Object.prototype.hasOwnProperty.call(SOURCE_LABELS, sourceId)) throw new Error("The requested source ID is not supported.");
    return sourceId.indexOf("4k") !== -1 ? 2160 : 1080;
  }

  function unescapeHtml(value) {
    return String(value).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, function (_, code) {
      if (code[0] === "#") {
        const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
      }
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " }[code.toLowerCase()];
    });
  }

  function attributes(tag) {
    const values = {};
    const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match;
    while ((match = pattern.exec(tag))) values[match[1].toLowerCase()] = unescapeHtml(match[2] === undefined ? match[3] === undefined ? match[4] : match[3] : match[2]);
    return values;
  }

  function checkedUrl(value) {
    const url = new URL(String(value));
    if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Only standard HTTPS source URLs are supported.");
    const episode = (EPISODE_HOSTS.indexOf(url.hostname) !== -1 && /\/tap-[\w-]+\.html$/i.test(url.pathname)) || (HOATHINH_HOSTS.indexOf(url.hostname) !== -1 && /^\/xem-phim-[\w-]+\/tap-\d+-sv1\.html$/i.test(url.pathname));
    const player = url.hostname === PLAYER_HOST && /^\/embed\/(?:vt|v)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
    const manifest = url.hostname === PLAYER_HOST && /^\/hls\/[0-9a-f-]{36}\.m3u8$/i.test(url.pathname) && /^[A-Za-z0-9_-]+$/.test(url.searchParams.get('vid') || '') && ['snonce', 'cnonce', 'hash'].every(name => Boolean(url.searchParams.get(name)));
    if (!episode && !player && !manifest) throw new Error("This plugin supports Yanhh3d and Hoathinh3d episodes, Streamfree players and signed HLS manifests only.");
    return { url: url, kind: manifest ? "manifest" : player ? "player" : "episode" };
  }

  function isSupported(value) {
    try { checkedUrl(value); return true; } catch (_) { return false; }
  }

  function episodeInfo(html, sourceUrl) {
    const source = checkedUrl(sourceUrl);
    if (source.kind !== "episode") throw new Error("An episode page URL is required.");
    const hoathinh = HOATHINH_HOSTS.indexOf(source.url.hostname) !== -1;
    const tags = String(html).match(/<a\b[^>]*>/gi) || [];
    let active;
    if (hoathinh) {
      for (const item of String(html).match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || []) {
        const classes = (attributes(item.match(/^<li\b[^>]*>/i)[0]).class || "").split(/\s+/);
        if (classes.indexOf("halim-episode") === -1 || classes.indexOf("active") === -1) continue;
        const link = item.match(/<a\b[^>]*>/i);
        if (link) active = attributes(link[0]);
        break;
      }
    }
    for (let i = 0; !hoathinh && i < tags.length; i++) {
      const attrs = attributes(tags[i]);
      const classes = (attrs.class || "").split(/\s+/);
      if (classes.indexOf("ep-item") !== -1 && classes.indexOf("active") !== -1) {
        active = attrs;
        break;
      }
    }
    if (!active || !/^\d+$/.test(active["data-post-id"] || "") || !(hoathinh ? /^\d+$/ : /^tap-[\w-]+$/).test(active["data-ep"] || "")) throw new Error("The active episode could not be found. The website layout may have changed.");
    const expectedEpisode = source.url.pathname.match(hoathinh ? /\/tap-(\d+)-sv1\.html$/i : /\/(tap-[\w-]+)\.html$/i)[1];
    if (active["data-ep"] !== expectedEpisode) throw new Error("The page selected a different episode from the requested URL.");
    if (hoathinh) {
      const activeUrl = new URL(active.href || "", source.url.href);
      if (active["data-sv"] !== "1" || activeUrl.origin !== source.url.origin || activeUrl.pathname !== source.url.pathname) throw new Error("The page selected a different episode or server from the requested URL.");
    }
    const sourceTypes = (String(html).match(/<(?:span|button)\b[^>]*\bdata-type\s*=[^>]*>/gi) || []).map(attributes);
    const sources = [];
    const seen = {};
    for (const attrs of sourceTypes) {
      const id = hoathinh && attrs["data-type"] === "vip4kv2" ? "vip4k_v2" : attrs["data-type"];
      if (!Object.prototype.hasOwnProperty.call(SOURCE_LABELS, id) || seen[id]) continue;
      seen[id] = true;
      sources.push({ id, label: SOURCE_LABELS[id], url: source.url.href });
    }
    let title = "";
    let thumbnailUrl;
    const metaTags = String(html).match(/<meta\b[^>]*>/gi) || [];
    for (let i = 0; i < metaTags.length; i++) {
      const attrs = attributes(metaTags[i]);
      if (attrs.property === "og:title" && attrs.content) title = attrs.content;
      if (attrs.property === "og:image" && attrs.content) {
        try {
          const image = new URL(attrs.content, source.url.href);
          if (image.protocol === "https:" && !image.username && !image.password && !image.port) thumbnailUrl = image.href;
        } catch (_) { /* Bỏ thumbnail URL không hợp lệ; metadata còn lại vẫn dùng được. */ }
      }
    }
    if (!title) {
      const titleMatch = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      title = titleMatch ? unescapeHtml(titleMatch[1].replace(/<[^>]+>/g, "")) : expectedEpisode;
    }
    return { title: title.trim(), thumbnailUrl, sources, active, source };
  }

  function previewEpisode(html, sourceUrl) {
    const info = episodeInfo(html, sourceUrl);
    const heights = [];
    if (info.sources.some(function (item) { return item.id === "tiktik"; })) heights.push(1080);
    if (info.sources.some(function (item) { return item.id === "vip4k"; })) heights.push(2160);
    return {
      title: info.title,
      ...(info.thumbnailUrl ? { thumbnailUrl: info.thumbnailUrl } : {}),
      heights,
      sources: info.sources.map(function (item) { return { id: item.id, label: item.label, height: sourceHeight(item.id) }; }),
      ...(info.sources.some(function (item) { return item.id === "tiktik"; }) ? { defaultSourceId: "tiktik" } : {}),
      subtitles: [],
      defaultHeight: heights[0] || null,
      defaultAvailable: heights.indexOf(1080) !== -1
    };
  }

  function selectedEpisode(html, sourceUrl, sourceId) {
    const info = episodeInfo(html, sourceUrl);
    const selected = info.sources.find(function (item) { return item.id === sourceId; });
    if (!selected) throw new Error("The requested source is not offered on this episode page.");
    const endpoint = new URL("/player/player.php", info.source.url.origin);
    const type = HOATHINH_HOSTS.indexOf(info.source.url.hostname) !== -1 && selected.id === "vip4k_v2" ? "vip4kv2" : selected.id;
    const params = { action: "dox_ajax_player", post_id: info.active["data-post-id"], chapter_st: info.active["data-ep"], type, sv: "1" };
    const query = Object.keys(params).map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]); }).join('&');
    return { title: info.title, playerRequestUrl: endpoint.origin + endpoint.pathname + '?' + query, quality: selected.id.indexOf("4k") !== -1 ? "4k" : "1080p", sourceId: selected.id, sourceLabel: selected.label };
  }

  function parseEpisode(html, sourceUrl, quality) {
    const requested = String(quality || "1080p").toLowerCase();
    const type = requested === "1080p" ? "tiktik" : requested === "4k" || requested === "2160p" ? "vip4k" : null;
    if (!type) throw new Error("Supported quality settings are 1080p and 4k.");
    return selectedEpisode(html, sourceUrl, type);
  }


return { isSupported, checkedUrl, parseEpisode, previewEpisode, selectedEpisode, sourceHeight, attributes };
}
