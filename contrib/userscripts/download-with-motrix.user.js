// ==UserScript==
// @name         Download with Motrix — YouTube & Yanhh3d
// @namespace    local.motrix
// @version      1.1.1
// @description  Open the current video URL in Motrix's New Task form.
// @match        https://www.youtube.com/*
// @match        https://youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://yanhh3d.ee/*
// @match        https://www.yanhh3d.ee/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const hostId = 'download-with-motrix';
  if (document.getElementById(hostId)) return;

  const host = document.createElement('div');
  host.id = hostId;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host {
      display: block; position: absolute; inset: 0; z-index: 10000;
      overflow: hidden; pointer-events: none;
    }
    :host([hidden]) { display: none !important; }
    .hotspot {
      position: absolute; top: -28px; right: -28px;
      padding: 40px; pointer-events: auto;
    }
    a {
      display: inline-flex; align-items: center; justify-content: center;
      box-sizing: border-box; min-height: 44px; max-width: 100%;
      padding: 10px 16px; border-radius: 8px; border: 1px solid #dfe2ec;
      background: linear-gradient(125deg, #7650a1, #3e45b7 65%, #273da1);
      color: #f6f7fb; font: 600 14px/20px system-ui, sans-serif;
      text-decoration: none; text-align: center;
      opacity: 0; transition: opacity 140ms ease-out;
    }
    .hotspot:hover a, .hotspot:focus-within a { opacity: 0.9; }
    a:hover { background: linear-gradient(125deg, #6e469b, #353da5 65%, #23358f); }
    a:active { background: linear-gradient(125deg, #593583, #293488); }
    a:focus-visible { outline: 3px solid #d3b3ed; outline-offset: 3px; }
    a::selection { background: #dfe2ec; color: #35265b; }
    @media (prefers-reduced-motion: reduce) {
      a { transition: none; }
    }
  `;
  const link = document.createElement('a');
  link.textContent = 'Download with Motrix';
  link.title = 'Open New Task in Motrix, then review and start the download';
  const hotspot = document.createElement('div');
  hotspot.className = 'hotspot';
  hotspot.append(link);
  shadow.append(style, hotspot);

  function videoUrl() {
    const url = new URL(location.href);
    if (url.hostname === 'yanhh3d.ee' || url.hostname === 'www.yanhh3d.ee') {
      return /\/tap-[^/]+\.html$/.test(url.pathname) ? url.href : null;
    }
    if (url.pathname === '/watch' && url.searchParams.get('v')) return url.href;
    return /^\/(shorts|live)\/[^/]+\/?$/.test(url.pathname) ? url.href : null;
  }

  function placement() {
    return document.querySelector('#video-player')
      ?? document.querySelector('ytd-reel-video-renderer[is-active] #movie_player')
      ?? document.querySelector('#movie_player')
      ?? document.querySelector('#player-container-id');
  }

  function refresh() {
    const url = videoUrl();
    const player = placement();
    host.hidden = !url || !player;
    if (host.hidden) return;
    // Chỉ mã hóa một lần để Motrix giữ nguyên query của URL video.
    const href = `motrix://new-task?uri=${encodeURIComponent(url)}`;
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    // Tạo mốc cho overlay khi player chưa có positioning riêng.
    if (getComputedStyle(player).position === 'static') player.style.position = 'relative';
    if (host.parentElement !== player) {
      player.append(host);
    }
  }

  let scheduled = false;
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      refresh();
    });
  }

  // Theo dõi SPA và player được dựng lại, không sửa history của website.
  new MutationObserver(scheduleRefresh).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  document.addEventListener('yt-navigate-start', () => { host.hidden = true; });
  document.addEventListener('yt-navigate-finish', scheduleRefresh);
  document.addEventListener('yt-page-data-updated', scheduleRefresh);
  window.addEventListener('popstate', scheduleRefresh);
  window.addEventListener('hashchange', scheduleRefresh);
  // Bắt cả thay đổi URL không phát event và không thay DOM.
  window.setInterval(scheduleRefresh, 1000);
  // Tính lại ngay trước khi mở app để tránh gửi video trước đó.
  link.addEventListener('click', (event) => {
    refresh();
    if (host.hidden) event.preventDefault();
  });
  refresh();
})();
