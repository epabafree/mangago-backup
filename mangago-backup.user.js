// ==UserScript==
// @name         Mangago Backup
// @namespace    https://github.com/epabafree/mangago-backup
// @version      3.1.0
// @description  Back up your whole Mangago profile (shelves, custom lists, albums and photos, topics and comments, favorites, following and followers) into one Excel workbook. Nothing leaves your browser.
// @author       eppy
// @license      MIT
// @match        https://www.mangago.me/home/people/*
// @match        https://mangago.me/home/people/*
// @icon         https://www.mangago.me/favicon.ico
// @homepageURL  https://github.com/epabafree/mangago-backup
// @supportURL   https://github.com/epabafree/mangago-backup/issues
// @downloadURL  https://github.com/epabafree/mangago-backup/raw/main/mangago-backup.user.js
// @updateURL    https://github.com/epabafree/mangago-backup/raw/main/mangago-backup.user.js
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  // Website mode: the hosted page sets window.__MGGB_SITE__ = { proxy, mount } before loading this file.
  const SITE = (typeof window.__MGGB_SITE__ === 'object' && window.__MGGB_SITE__) || null;

  if (!SITE && window.top !== window.self) return;
  if (window.__mangagoBackupLoaded) return;
  window.__mangagoBackupLoaded = true;

  const VERSION = '3.1.0';
  const REPO_URL = 'https://github.com/epabafree/mangago-backup';
  const TWITTER_URL = 'https://x.com/epppyyy';
  const SITE_URL = 'https://epabafree.github.io/mangago-backup/';
  const ORIGIN = SITE ? 'https://www.mangago.me' : location.origin;
  let UID = SITE ? '' : location.pathname.match(/^\/home\/people\/(\d+)/)?.[1];
  if (!SITE && !UID) return;

  /* ==========================================================================
   * Config & persistence
   * ======================================================================== */

  const SHELVES = [
    { key: 'want',    tab: 1, label: 'Want to Read', status: 'Want to Read' },
    { key: 'reading', tab: 2, label: 'Reading',      status: 'Reading' },
    { key: 'read',    tab: 3, label: 'Already Read', status: 'Already Read' },
  ];

  const SPEEDS = {
    gentle: { label: 'Gentle', delay: 1500 },
    normal: { label: 'Normal', delay: 700 },
    fast:   { label: 'Fast',   delay: 250 },
  };

  const MAX_PAGES = 2000; // hard safety cap per collection
  const PREFS_KEY = 'mggb:prefs';
  const lastKey = () => `mggb:last:${UID}`;

  const DEFAULT_PREFS = {
    want: true, reading: true, read: true, lists: true,
    albums: true, photos: true, topics: true, favorites: true, people: true,
    speed: 'normal',
  };

  const store = {
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
    },
  };

  const prefs = { ...DEFAULT_PREFS, ...store.get(PREFS_KEY, {}) };
  const savePrefs = () => store.set(PREFS_KEY, prefs);

  /* ==========================================================================
   * Helpers
   * ======================================================================== */

  const abortError = () => new DOMException('Backup cancelled', 'AbortError');
  const isAbort = e => e?.name === 'AbortError';
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });
  const clean = s => String(s ?? '').replace(/[\s ]+/g, ' ').trim();
  const toInt = s => { const n = parseInt(String(s ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : ''; };
  const absUrl = href => {
    if (!href || /^(javascript:|data:)/i.test(href)) return '';
    try { return new URL(href, ORIGIN).href; } catch { return href; }
  };
  const pad = n => String(n).padStart(2, '0');
  const localStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const today = () => localStamp().slice(0, 10);

  const timeAgo = iso => {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [name, secs] of units) {
      const n = Math.floor(s / secs);
      if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
    }
    return 'just now';
  };

  /** Converts Mangago's emoji sprites (<span class="emoji emoji1f62d">) back into real emoji. */
  function emojiFromClass(cls) {
    const code = String(cls).match(/emoji([0-9a-f]{4,}(?:[-_][0-9a-f]{4,})*)/i)?.[1];
    if (!code) return '';
    try { return String.fromCodePoint(...code.split(/[-_]/).map(h => parseInt(h, 16))); } catch { return ''; }
  }

  /** Readable text of an element: emoji restored, line breaks kept, whitespace tidied. */
  function richText(el) {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll('script, style').forEach(n => n.remove());
    c.querySelectorAll('[class*="emoji"]').forEach(n => n.replaceWith(emojiFromClass(n.className)));
    c.querySelectorAll('br').forEach(n => n.replaceWith('\n'));
    c.querySelectorAll('p, div, li').forEach(n => n.append('\n'));
    return c.textContent
      .replace(/[ \t ]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  /** Normalises Mangago's many date styles to "YYYY-MM-DD" or "YYYY-MM-DD HH:MM" (sortable in Excel). */
  function normDate(raw) {
    const s = clean(raw);
    if (!s) return '';
    let m = s.match(/(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/);
    if (m) return m[4] ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/\b(\d{1,2})\s+(\d{1,2}),\s*(\d{4})\b/); // "22 12,2021" = day month,year
    if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    m = s.match(/\b([A-Za-z]{3,})\.?\s+(\d{1,2}),\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?)?/i);
    if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
      const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
      let out = `${m[3]}-${pad(mon)}-${pad(m[2])}`;
      if (m[4]) {
        let h = parseInt(m[4], 10);
        const ap = (m[6] || '').toLowerCase();
        if (ap.startsWith('p') && h < 12) h += 12;
        if (ap.startsWith('a') && h === 12) h = 0;
        out += ` ${pad(h)}:${m[5]}`;
      }
      return out;
    }
    return s;
  }

  const imgUrl = img => {
    if (!img) return '';
    const src = img.getAttribute('data-src') || img.getAttribute('src') || '';
    return /^data:/i.test(src) ? '' : absUrl(src);
  };

  const linkType = url => {
    if (/\/read-manga\//.test(url)) return 'Manga';
    if (/\/home\/album\//.test(url)) return 'Album';
    if (/\/home\/photo\//.test(url)) return 'Photo';
    if (/\/home\/mangalist\//.test(url)) return 'List';
    if (/\/(mangatopic|topic)\//.test(url)) return 'Topic';
    if (/\/home\/people\//.test(url)) return 'User';
    return 'Other';
  };

  /* ==========================================================================
   * Fetching
   * Pages are fetched in the background (same origin, your own session) and
   * parsed with DOMParser, so the tab never navigates away.
   * ======================================================================== */

  /** Where to request a Mangago page: directly (userscript) or through the website's proxy. */
  function requestUrl(path) {
    const u = new URL(path, ORIGIN);
    if (!SITE) return u.href;
    return `${String(SITE.proxy).replace(/\/+$/, '')}/?path=${encodeURIComponent(u.pathname + u.search)}`;
  }

  async function fetchDoc(path, signal, attempt = 0) {
    let res;
    try {
      res = await fetch(requestUrl(path), SITE ? { signal, cache: 'no-store' } : { credentials: 'include', signal, cache: 'no-store' });
    } catch (e) {
      if (isAbort(e)) throw e;
      if (attempt < 4) { await sleep(1000 * 2 ** attempt, signal); return fetchDoc(path, signal, attempt + 1); }
      throw new Error(`Network error loading ${path}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(1500 * 2 ** attempt, signal);
      return fetchDoc(path, signal, attempt + 1);
    }
    if (!res.ok) {
      if (SITE && (res.status === 403 || res.status === 503) && res.headers.get('X-Upstream-Status')) {
        throw new Error(`Mangago refused the website's request (HTTP ${res.status}). Try again later, or use the userscript.`);
      }
      throw new Error(`HTTP ${res.status} loading ${path}`);
    }
    return new DOMParser().parseFromString(await res.text(), 'text/html');
  }

  function totalPages(doc) {
    let max = 1;
    const attr = parseInt(doc.querySelector('.pagination')?.getAttribute('total'), 10);
    if (Number.isFinite(attr) && attr > 0) max = attr;
    doc.querySelectorAll('.pagination a[href*="page="]').forEach(a => {
      const m = (a.getAttribute('href') || '').match(/[?&]page=(\d+)/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return Math.min(max, MAX_PAGES);
  }

  /**
   * Walks every page of a paginated collection.
   * parse(doc) returns items; keyOf(item) dedupes; onFirst(doc) can read page-1 metadata.
   */
  async function crawl(ctx, { url, parse, keyOf, label, onPage, onFirst }) {
    const items = [];
    const seen = new Set();
    let total = 1;
    for (let page = 1; page <= total; page++) {
      ctx.check();
      const doc = await fetchDoc(url(page), ctx.signal);
      if (page === 1) { total = totalPages(doc); onFirst?.(doc); }
      let added = 0;
      for (const item of parse(doc)) {
        const k = keyOf(item);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        items.push(item);
        added++;
      }
      onPage?.(page, total, items.length);
      ctx.log(`${label}: page ${page}/${total} (+${added})`);
      if (page > 1 && added === 0) break; // ran past the real end
      if (page < total) await sleep(ctx.delay, ctx.signal);
    }
    return items;
  }

  /** True when an element is in the page's main column, not a sidebar widget. */
  const inMain = el => !el.closest('.rightside, .aside');

  const withPage = (base, page) => `${base}${base.includes('?') ? '&' : '?'}page=${page}`;

  /* ==========================================================================
   * Parsers (matched to Mangago's markup, December 2026)
   * ======================================================================== */

  /** Profile Home: name and the "All N" counts shown for each section. */
  function parseProfile(doc) {
    const h1 = doc.querySelector('.user-profile .info h1');
    const name = h1 ? clean([...h1.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ')) : '';
    const counts = {};
    doc.querySelectorAll(`a[href*="/home/people/${UID}/"]`).forEach(a => {
      const href = a.getAttribute('href') || '';
      const text = clean(a.textContent);
      const all = text.match(/^All\s+(\d+)/i);
      if (all) {
        const sec = href.match(/\/home\/people\/\d+\/(manga\/\d|album|list|comment|favorite|followed)\b/)?.[1];
        if (sec) counts[sec.replace('/', '')] = parseInt(all[1], 10);
      }
      const fans = /\/fans\/?/.test(href) && text.match(/(\d+)\s+people/i);
      if (fans) counts.fans = parseInt(fans[1], 10);
    });
    return { name, counts };
  }

  function parseShelfItem(el, status) {
    const a = el.querySelector('.title a');
    if (!a) return null;
    const metaBox = el.querySelector('.title')?.nextElementSibling;
    const metaText = richText(metaBox?.querySelector('div') || metaBox);
    const parts = metaText.split('|').map(clean);
    const fill = el.querySelector('.stars9 .stars9');
    const width = (fill?.getAttribute('style') || '').match(/width\s*:\s*([\d.]+)\s*px/i);
    const px = width ? parseFloat(width[1]) : 0;
    const rateBox = el.querySelector('.status-rate');
    const tagsBox = rateBox && [...rateBox.querySelectorAll('div')].find(d => /^\s*Tags\s*:/i.test(d.textContent));
    const tagLinks = tagsBox ? [...tagsBox.querySelectorAll('a')].map(x => clean(x.textContent)).filter(Boolean) : [];
    const tagText = tagsBox ? clean(tagsBox.textContent.replace(/^\s*Tags\s*:/i, '')) : '';
    return {
      status,
      title: richText(a),
      author: parts[1] || '',
      pubStatus: clean(el.querySelector('span[style*="manga_"]')?.textContent) || (parts[0] || ''),
      released: (parts[2] || '').replace(/\s*released\s*$/i, ''),
      rating: px > 0 ? Math.round(px / 11) : '',
      ratingLabel: px > 0 ? clean(el.querySelector('.stars9')?.getAttribute('title')) : '',
      marked: normDate(rateBox?.textContent.match(/(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)\s*marked/i)?.[1]),
      tags: tagLinks.length ? tagLinks.join(', ') : tagText,
      note: richText(el.querySelector('.short-note')),
      link: absUrl(a.getAttribute('href')),
      cover: imgUrl(el.querySelector('.cover img, img')),
    };
  }

  function parseListIndex(doc) {
    const out = [];
    doc.querySelectorAll('.article a[href*="/home/mangalist/"], .content a[href*="/home/mangalist/"]').forEach(a => {
      if (!inMain(a)) return;
      const id = (a.getAttribute('href') || '').match(/\/home\/mangalist\/(\d+)/)?.[1];
      if (!id) return;
      const c = a.cloneNode(true);
      const countFont = c.querySelector('font');
      const count = countFont ? toInt(countFont.textContent) : '';
      countFont?.remove();
      const row = a.parentElement;
      const rights = row ? [...row.querySelectorAll(':scope > span.right')] : [];
      out.push({
        id,
        name: richText(c).replace(/\s*\(\d+\)$/, '') || `List ${id}`,
        itemCount: count,
        updated: normDate(rights[0]?.textContent),
        recommends: rights[1] ? toInt(rights[1].textContent) : '',
        link: absUrl(`/home/mangalist/${id}/`),
      });
    });
    return out;
  }

  function parseListMeta(doc) {
    const info = clean(doc.querySelector('.user-profile .info')?.textContent);
    return {
      description: richText(doc.querySelector('.content.description')),
      created: normDate(info.match(/Create:\s*([\d-]+)/i)?.[1]),
      updated: normDate(info.match(/Last update:\s*([\d-]+)/i)?.[1]) ,
      recommends: toInt(doc.querySelector('.mark_hot font')?.textContent),
    };
  }

  function parseListItem(el) {
    const a = el.querySelector('.title a');
    if (!a) return null;
    const link = absUrl(a.getAttribute('href'));
    const infos = [...el.querySelectorAll('.mangalist_item .info')].map(richText);
    const pick = label => clean(infos.find(t => t.toLowerCase().startsWith(label))?.slice(label.length).replace(/^\s*:/, ''));
    const scoreText = clean(el.querySelector('.mangalist_item .info span[style*="FBFA7C"]')?.textContent);
    const votes = infos.join(' ').match(/\((\d[\d,]*)\s+voted\)/i)?.[1];
    return {
      position: toInt(el.getAttribute('_index')),
      type: linkType(link),
      title: richText(a),
      author: pick('author(s)'),
      genres: pick('genre(s)'),
      pubStatus: clean(el.querySelector('.mangalist_item span[style*="manga_"]')?.textContent),
      score: scoreText ? parseFloat(scoreText) || scoreText : '',
      votes: votes ? toInt(votes) : '',
      description: richText(el.querySelector('.abstract')),
      note: richText(el.querySelector('.mangalist_item_ft .summary')),
      added: normDate(el.querySelector('.mangalist_item_ft .clear .left')?.textContent),
      link,
      cover: imgUrl(el.querySelector('.cover img, .album-photos img')),
    };
  }

  function parseAlbumIndex(doc) {
    return [...doc.querySelectorAll('.albumlst')].filter(inMain).map(el => {
      const a = el.querySelector('.pl2 a') || el.querySelector('a[href*="/home/album/"]');
      const id = (a?.getAttribute('href') || '').match(/\/home\/album\/(\d+)/)?.[1];
      if (!id) return null;
      const meta = clean(el.querySelector('.ass_text')?.textContent);
      return {
        id,
        name: richText(a),
        description: richText(el.querySelector('.albumlst_descri')),
        photoCount: toInt(meta.match(/(\d[\d,]*)\s*photo/i)?.[1]),
        created: normDate(meta.match(/(\d{1,2}\s+\d{1,2},\s*\d{4})\s*created/i)?.[1]),
        link: absUrl(`/home/album/${id}/`),
        cover: imgUrl(el.querySelector('.album_photo img')),
      };
    }).filter(Boolean);
  }

  function parseAlbumPhotos(doc) {
    return [...doc.querySelectorAll('.photolst .photo_wrap, .photo_wrap')].filter(inMain).map(el => {
      const a = el.querySelector('a[href*="/home/photo/"]');
      if (!a) return null;
      return {
        photoId: (a.getAttribute('href') || '').match(/\/home\/photo\/(\d+)/)?.[1] || '',
        caption: richText(el.querySelector('.albumlst_descri')),
        link: absUrl(a.getAttribute('href')),
        image: imgUrl(el.querySelector('img')),
      };
    }).filter(Boolean);
  }

  function parseCommentNode(node) {
    const own = node.querySelector(':scope > .comment, :scope > div') || node;
    const likeText = clean(own.querySelector('font.ok')?.textContent);
    return {
      id: (node.id || own.id || '').match(/(\d+)/)?.[1] || '',
      author: clean(own.querySelector('.comment-author cite')?.textContent),
      date: normDate(own.querySelector('.comment-author .says')?.textContent),
      body: richText(own.querySelector('.comment-body')),
      likes: /^\d+$/.test(likeText) ? parseInt(likeText, 10) : '',
    };
  }

  function parseTopics(doc) {
    return [...doc.querySelectorAll('[id^="post_area_"]')].filter(inMain).map(area => {
      const top = area.querySelector('.comment.depth-1');
      if (!top) return null;
      const c = parseCommentNode(top);
      const titleA = top.querySelector('.comment-title a');
      const coverA = area.querySelector('.cover a');
      const onLink = absUrl(coverA?.getAttribute('href'));
      const replies = [...top.querySelectorAll('ul.children .comment.depth-2, ul.children .comment[class*="depth-"]')]
        .filter((n, i, arr) => arr.indexOf(n) === i)
        .map(n => {
          const r = parseCommentNode(n);
          const wrapper = n.querySelector('[id^="comment-wrapper-"]');
          return { ...r, id: r.id || (wrapper?.id || '').match(/(\d+)/)?.[1] || '' };
        });
      return {
        ...c,
        title: richText(titleA),
        link: absUrl(titleA?.getAttribute('href')),
        onType: linkType(onLink),
        onSlug: area.id.replace(/^post_area_/, ''),
        onLink,
        onCover: imgUrl(area.querySelector('.cover img')),
        replies,
      };
    }).filter(Boolean);
  }

  function parseFavorites(doc) {
    return [...doc.querySelectorAll('.favorite_item')].filter(inMain).map(el => {
      const a = el.querySelector('.comment-title a') || el.querySelector('h3 a');
      if (!a) return null;
      const link = absUrl(a.getAttribute('href'));
      const markedText = [...el.querySelectorAll('div')].map(d => d.textContent).find(t => /marked\s*$/i.test(clean(t))) || '';
      return {
        id: (el.id || '').match(/(\d+)/)?.[1] || '',
        type: linkType(link),
        title: richText(a),
        excerpt: richText(el.querySelector('.abstract') || el.querySelector('.comment-body')),
        marked: normDate(markedText),
        link,
        image: imgUrl(el.querySelector('.bd img')),
      };
    }).filter(Boolean);
  }

  function parsePeople(doc, relation) {
    return [...doc.querySelectorAll('ul.headlist li')].filter(inMain).map(li => {
      const a = li.querySelector('a.head-name') || li.querySelector('a[href*="/home/people/"]');
      if (!a) return null;
      const link = absUrl(a.getAttribute('href'));
      return {
        relation,
        name: clean(a.getAttribute('title') || a.textContent),
        userId: link.match(/\/people\/(\d+)/)?.[1] || '',
        link,
        avatar: imgUrl(li.querySelector('img')),
      };
    }).filter(Boolean);
  }

  /* ==========================================================================
   * Minimal XLSX writer (no dependencies)
   * ======================================================================== */

  const Xlsx = (() => {
    const enc = new TextEncoder();
    const CRC = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
      }
      return t;
    })();
    const crc32 = u8 => {
      let c = 0xFFFFFFFF;
      for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    };

    async function deflate(u8) {
      if (typeof CompressionStream === 'undefined') return null;
      try {
        const stream = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      } catch { return null; }
    }

    async function zip(files) {
      const d = new Date();
      const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const parts = [];
      const central = [];
      let offset = 0;
      for (const f of files) {
        const name = enc.encode(f.name);
        const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
        const crc = crc32(data);
        let body = await deflate(data);
        let method = 8;
        if (!body || body.length >= data.length) { body = data; method = 0; }

        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
        lh.setUint16(8, method, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
        lh.setUint32(14, crc, true); lh.setUint32(18, body.length, true); lh.setUint32(22, data.length, true);
        lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
        parts.push(lh.buffer, name, body);

        const ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
        ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, dosTime, true);
        ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true);
        ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
        ch.setUint32(42, offset, true);
        central.push(ch.buffer, name);

        offset += 30 + name.length + body.length;
      }
      const cdSize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
      end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
      return new Blob([...parts, ...central, end.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }

    const esc = s => String(s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const MAX_CELL = 32000;   // Excel's limit is 32,767 characters
    const MAX_LINKS = 60000;  // Excel's limit is 65,530 hyperlinks per sheet

    // Style ids: 0 normal, 1 header, 2 link, 3 wrapped text, 4 number, 5 title, 6 label
    const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="16"/><color rgb="FFE8553A"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8553A"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

    function cell(ref, value, kind, style) {
      if (value === '' || value === null || value === undefined) return '';
      if (kind === 'number' && typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${ref}" s="${style ?? 4}"><v>${value}</v></c>`;
      }
      let s = String(value);
      if (s.length > MAX_CELL) s = s.slice(0, MAX_CELL) + ' …[truncated]';
      return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${esc(s)}</t></is></c>`;
    }

    /** sheet: { name, columns:[{key,label,width,kind}], rows:[{...}], plain?:true (no header styling) } */
    function sheetXml(sheet) {
      const { columns, rows } = sheet;
      const links = [];
      const out = [];
      out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
      out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
      out.push(sheet.plain
        ? '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>'
        : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
      out.push('<sheetFormatPr defaultRowHeight="15"/>');
      out.push('<cols>' + columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 16}" customWidth="1"/>`).join('') + '</cols>');
      out.push('<sheetData>');
      let r = 1;
      if (!sheet.plain) {
        out.push(`<row r="1" ht="22" customHeight="1">` + columns.map((c, i) => cell(`${col(i)}1`, c.label, 'text', 1)).join('') + '</row>');
        r = 2;
      }
      for (const row of rows) {
        const cells = [];
        columns.forEach((c, i) => {
          const ref = `${col(i)}${r}`;
          let v = row[c.key];
          const style = row.__style?.[c.key];
          if (c.kind === 'link' && v) {
            const url = String(v);
            if (links.length < MAX_LINKS && /^https?:\/\//i.test(url) && url.length < 2000) {
              links.push({ ref, url });
              cells.push(cell(ref, url, 'text', 2));
            } else cells.push(cell(ref, url, 'text', 0));
          } else if (c.kind === 'number') {
            cells.push(cell(ref, typeof v === 'number' ? v : (v ?? ''), typeof v === 'number' ? 'number' : 'text', style ?? 4));
          } else {
            cells.push(cell(ref, v, 'text', style ?? (c.kind === 'long' ? 3 : 0)));
          }
        });
        out.push(`<row r="${r}">${cells.join('')}</row>`);
        r++;
      }
      out.push('</sheetData>');
      if (!sheet.plain && columns.length) out.push(`<autoFilter ref="A1:${col(columns.length - 1)}${Math.max(1, r - 1)}"/>`);
      if (links.length) out.push('<hyperlinks>' + links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rId${i + 1}"/>`).join('') + '</hyperlinks>');
      out.push('<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>');
      out.push('</worksheet>');
      const rels = links.length
        ? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          links.map((l, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.url)}" TargetMode="External"/>`).join('') +
          '</Relationships>'
        : null;
      return { xml: out.join(''), rels };
    }

    const safeName = (n, used) => {
      let s = String(n).replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
      let base = s, i = 2;
      while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)} ${i++}`;
      used.add(s.toLowerCase());
      return s;
    };

    async function build(sheets, meta = {}) {
      const used = new Set();
      const files = [];
      const names = sheets.map(s => safeName(s.name, used));
      sheets.forEach((s, i) => {
        const { xml, rels } = sheetXml(s);
        files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml });
        if (rels) files.push({ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: rels });
      });
      const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      files.unshift(
        { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
        { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
        { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title || 'Mangago Backup')}</dc:title><dc:creator>Mangago Backup ${VERSION}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
        { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>' + names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
        { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: 'xl/styles.xml', data: STYLES },
      );
      return zip(files);
    }

    return { build };
  })();

  /* ==========================================================================
   * Workbook layout
   * ======================================================================== */

  const C = (key, label, width, kind = 'text') => ({ key, label, width, kind });

  const SHEETS = {
    library: [
      C('status', 'Shelf', 14), C('title', 'Title', 42), C('author', 'Author', 22), C('rating', 'My rating (0-5)', 15, 'number'),
      C('ratingLabel', 'Rating label', 16), C('marked', 'Marked', 17), C('tags', 'My tags', 22), C('note', 'My note', 40, 'long'),
      C('pubStatus', 'Status', 11), C('released', 'Released', 10), C('link', 'Link', 50, 'link'), C('cover', 'Cover image', 50, 'link'),
    ],
    lists: [
      C('name', 'List', 36), C('description', 'Description', 50, 'long'), C('itemCount', 'Items', 8, 'number'), C('saved', 'Saved', 8, 'number'),
      C('created', 'Created', 12), C('updated', 'Updated', 12), C('recommends', 'Recommends', 12, 'number'), C('link', 'Link', 48, 'link'), C('error', 'Problem', 30),
    ],
    listItems: [
      C('list', 'List', 30), C('position', '#', 6, 'number'), C('type', 'Type', 8), C('title', 'Title', 42), C('author', 'Author', 22),
      C('genres', 'Genres', 26), C('pubStatus', 'Status', 11), C('score', 'Site score', 10, 'number'), C('votes', 'Votes', 9, 'number'),
      C('note', 'List note', 40, 'long'), C('description', 'Description', 40, 'long'), C('added', 'Added', 12),
      C('link', 'Link', 50, 'link'), C('cover', 'Cover image', 50, 'link'), C('listLink', 'List link', 45, 'link'),
    ],
    albums: [
      C('name', 'Album', 32), C('description', 'Description', 50, 'long'), C('photoCount', 'Photos', 9, 'number'), C('saved', 'Saved', 8, 'number'),
      C('created', 'Created', 12), C('link', 'Link', 45, 'link'), C('cover', 'Cover image', 55, 'link'), C('error', 'Problem', 30),
    ],
    photos: [
      C('album', 'Album', 30), C('index', '#', 7, 'number'), C('caption', 'Caption', 36, 'long'), C('photoId', 'Photo ID', 11),
      C('link', 'Photo page', 46, 'link'), C('image', 'Image (large)', 64, 'link'), C('albumLink', 'Album link', 42, 'link'),
    ],
    topics: [
      C('date', 'Posted', 17), C('title', 'Title', 36), C('body', 'Text', 60, 'long'), C('likes', 'Likes', 7, 'number'),
      C('replyCount', 'Replies', 8, 'number'), C('onType', 'On', 8), C('onSlug', 'Manga / item', 30), C('link', 'Topic link', 46, 'link'),
      C('onLink', 'Item link', 46, 'link'), C('id', 'Topic ID', 11),
    ],
    replies: [
      C('topicTitle', 'Topic', 34), C('date', 'Posted', 17), C('author', 'Author', 18), C('body', 'Reply', 60, 'long'),
      C('likes', 'Likes', 7, 'number'), C('topicLink', 'Topic link', 46, 'link'), C('id', 'Reply ID', 11), C('topicId', 'Topic ID', 11),
    ],
    favorites: [
      C('marked', 'Marked', 17), C('type', 'Type', 8), C('title', 'Title', 44), C('excerpt', 'Excerpt', 56, 'long'),
      C('link', 'Link', 48, 'link'), C('image', 'Image', 50, 'link'),
    ],
    people: [
      C('relation', 'Relation', 12), C('name', 'Name', 26), C('userId', 'User ID', 11), C('link', 'Profile', 46, 'link'), C('avatar', 'Avatar', 52, 'link'),
    ],
  };

  function buildSheets(data) {
    const sheets = [];
    const s = data.sections;
    const has = k => s[k] !== undefined;

    // Summary sheet
    const sum = [];
    const kv = (field, value, styles) => sum.push({ a: field, b: value, c: '', d: '', __style: styles });
    sum.push({ a: 'Mangago Backup', __style: { a: 5 } });
    sum.push({});
    kv('User', data.user.name || `#${data.user.id}`, { a: 6 });
    kv('User ID', data.user.id, { a: 6 });
    kv('Profile', data.user.profileUrl, { a: 6, b: 0 });
    kv('Backed up', data.exportedAtLocal, { a: 6 });
    kv('Backed up via', data.source, { a: 6 });
    kv('Made with', `Mangago Backup ${VERSION} by eppy · ${TWITTER_URL}`, { a: 6 });
    if (data.partial) kv('Note', 'This backup was stopped early and is incomplete.', { a: 6 });
    sum.push({});
    sum.push({ a: 'Section', b: 'Saved', c: 'Profile shows', d: 'Check', __style: { a: 6, b: 6, c: 6, d: 6 } });
    for (const row of data.checks) {
      const check = row.expected === '' ? '' : row.saved >= row.expected ? '✓ complete' : `${row.expected - row.saved} missing`;
      sum.push({ a: row.label, b: row.saved, c: row.expected, d: check });
    }
    if (data.errors.length) {
      sum.push({});
      sum.push({ a: 'Problems', __style: { a: 6 } });
      data.errors.forEach(e => sum.push({ a: e, __style: { a: 0 } }));
    }
    sheets.push({
      name: 'Summary', plain: true, rows: sum,
      columns: [C('a', '', 30), C('b', '', 54, 'number'), C('c', '', 14, 'number'), C('d', '', 16)],
    });

    if (SHELVES.some(sh => has(sh.key))) {
      sheets.push({ name: 'Library', columns: SHEETS.library, rows: SHELVES.flatMap(sh => s[sh.key] || []) });
    }
    if (has('lists')) {
      sheets.push({ name: 'Lists', columns: SHEETS.lists, rows: s.lists.map(l => ({ ...l, saved: l.items.length })) });
      sheets.push({ name: 'List Items', columns: SHEETS.listItems, rows: s.lists.flatMap(l => l.items.map(i => ({ ...i, list: l.name, listLink: l.link }))) });
    }
    if (has('albums')) {
      sheets.push({ name: 'Albums', columns: SHEETS.albums, rows: s.albums.map(a => ({ ...a, saved: a.photos ? a.photos.length : '' })) });
      if (prefs.photos) {
        sheets.push({ name: 'Album Photos', columns: SHEETS.photos, rows: s.albums.flatMap(a => (a.photos || []).map((p, i) => ({ ...p, index: i + 1, album: a.name, albumLink: a.link }))) });
      }
    }
    if (has('topics')) {
      sheets.push({ name: 'Topics', columns: SHEETS.topics, rows: s.topics.map(t => ({ ...t, replyCount: t.replies.length })) });
      sheets.push({ name: 'Topic Replies', columns: SHEETS.replies, rows: s.topics.flatMap(t => t.replies.map(r => ({ ...r, topicTitle: t.title, topicLink: t.link, topicId: t.id }))) });
    }
    if (has('favorites')) sheets.push({ name: 'Favorites', columns: SHEETS.favorites, rows: s.favorites });
    if (has('people')) sheets.push({ name: 'People', columns: SHEETS.people, rows: s.people });
    return sheets;
  }

  function buildChecks(data) {
    const s = data.sections;
    const e = data.expected;
    const rows = [];
    const add = (label, saved, expected) => rows.push({ label, saved, expected: Number.isFinite(expected) ? expected : '' });
    SHELVES.forEach(sh => { if (s[sh.key]) add(sh.label, s[sh.key].length, e[`manga${sh.tab}`]); });
    if (s.lists) {
      add('Custom lists', s.lists.length, e.list);
      const exp = s.lists.reduce((n, l) => n + (Number.isFinite(l.itemCount) ? l.itemCount : 0), 0);
      add('List items', s.lists.reduce((n, l) => n + l.items.length, 0), s.lists.every(l => Number.isFinite(l.itemCount)) ? exp : undefined);
    }
    if (s.albums) {
      add('Albums', s.albums.length, e.album);
      if (prefs.photos) {
        add('Album photos', s.albums.reduce((n, a) => n + (a.photos?.length || 0), 0),
          s.albums.reduce((n, a) => n + (Number.isFinite(a.photoCount) ? a.photoCount : 0), 0));
      }
    }
    if (s.topics) {
      add('Topics', s.topics.length, e.comment);
      add('Topic replies', s.topics.reduce((n, t) => n + t.replies.length, 0), undefined);
    }
    if (s.favorites) add('Favorites', s.favorites.length, e.favorite);
    if (s.people) {
      add('Following', s.people.filter(p => p.relation === 'Following').length, e.followed);
      add('Followers', s.people.filter(p => p.relation === 'Follower').length, e.fans);
    }
    return rows;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ==========================================================================
   * Backup runner
   * ======================================================================== */

  let running = null;

  async function runBackup(ui) {
    if (running) return;
    if (SITE) UID = ui.getProfileId();
    if (!UID) return;
    const controller = new AbortController();
    running = { controller };

    const data = {
      user: { id: UID, name: '', profileUrl: absUrl(`/home/people/${UID}/home/`) },
      source: SITE ? 'website (public data only)' : 'userscript',
      exportedAt: new Date().toISOString(),
      exportedAtLocal: localStamp(),
      sections: {},
      expected: {},
      errors: [],
      partial: false,
    };

    const ctx = {
      signal: controller.signal,
      delay: (SPEEDS[prefs.speed] || SPEEDS.normal).delay,
      check() { if (controller.signal.aborted) throw abortError(); },
      log: (msg, level) => ui.log(msg, level),
    };

    const fail = (what, e) => {
      if (isAbort(e)) throw e;
      data.errors.push(`${what}: ${e.message}`);
      ui.log(`${what} failed: ${e.message}`, 'error');
    };

    const tasks = [];
    for (const sh of SHELVES) if (prefs[sh.key]) tasks.push({ key: sh.key, run: p => runShelf(sh, p) });
    if (prefs.lists) tasks.push({ key: 'lists', run: runLists });
    if (prefs.albums) tasks.push({ key: 'albums', run: runAlbums });
    if (prefs.topics) tasks.push({ key: 'topics', run: runTopics });
    if (prefs.favorites) tasks.push({ key: 'favorites', run: runFavorites });
    if (prefs.people) tasks.push({ key: 'people', run: runPeople });

    async function runShelf(sh, progress) {
      ui.setStatus(`Reading “${sh.label}”…`);
      try {
        data.sections[sh.key] = await crawl(ctx, {
          url: p => `/home/people/${UID}/manga/${sh.tab}/?page=${p}`,
          parse: doc => [...doc.querySelectorAll('.manga')].filter(inMain).map(el => parseShelfItem(el, sh.status)).filter(Boolean),
          keyOf: i => i.link,
          label: sh.label,
          onPage: (page, total, n) => { ui.setStat(sh.key, n); ui.setStatus(`Reading “${sh.label}” — page ${page} of ${total}`); progress(page / total); },
        });
      } catch (e) { fail(sh.label, e); data.sections[sh.key] = data.sections[sh.key] || []; }
    }

    async function runLists(progress) {
      ui.setStatus('Finding your custom lists…');
      let lists = [];
      try {
        lists = await crawl(ctx, { url: p => `/home/people/${UID}/list/?page=${p}`, parse: parseListIndex, keyOf: l => l.id, label: 'List index' });
      } catch (e) { fail('List index', e); }
      data.sections.lists = lists;
      ui.setStat('lists', `0/${lists.length}`);
      for (let i = 0; i < lists.length; i++) {
        ctx.check();
        const list = lists[i];
        list.items = [];
        ui.setStatus(`List ${i + 1} of ${lists.length}: “${list.name}”`);
        try {
          list.items = await crawl(ctx, {
            url: p => withPage(list.link, p),
            parse: doc => [...doc.querySelectorAll('.manga')].filter(inMain).map(parseListItem).filter(Boolean),
            keyOf: it => it.link,
            label: list.name,
            onFirst: doc => Object.entries(parseListMeta(doc)).forEach(([k, v]) => { if (v !== '' && v !== undefined) list[k] = v; }),
            onPage: (page, total) => progress((i + page / total) / lists.length),
          });
        } catch (e) { fail(`List “${list.name}”`, e); list.error = e.message; }
        ui.setStat('lists', `${i + 1}/${lists.length}`);
        if (i < lists.length - 1) await sleep(ctx.delay, ctx.signal);
      }
    }

    async function runAlbums(progress) {
      ui.setStatus('Finding your albums…');
      let albums = [];
      try {
        albums = await crawl(ctx, { url: p => `/home/people/${UID}/album/?page=${p}`, parse: parseAlbumIndex, keyOf: a => a.id, label: 'Albums' });
      } catch (e) { fail('Album index', e); }
      data.sections.albums = albums;
      ui.setStat('albums', albums.length);
      if (!prefs.photos) { progress(1); return; }
      const totalPhotos = albums.reduce((n, a) => n + (Number.isFinite(a.photoCount) ? a.photoCount : 0), 0) || 1;
      let donePhotos = 0;
      for (let i = 0; i < albums.length; i++) {
        ctx.check();
        const album = albums[i];
        album.photos = [];
        if (album.photoCount === 0) continue;
        ui.setStatus(`Album ${i + 1} of ${albums.length}: “${album.name}”`);
        try {
          album.photos = await crawl(ctx, {
            url: p => withPage(album.link, p),
            parse: parseAlbumPhotos,
            keyOf: ph => ph.link,
            label: album.name,
            onPage: (page, total, n) => {
              ui.setStat('photos', donePhotos + n);
              ui.setStatus(`Album ${i + 1} of ${albums.length}: “${album.name}” — page ${page} of ${total}`);
              progress(Math.min(1, (donePhotos + n) / totalPhotos));
            },
          });
        } catch (e) { fail(`Album “${album.name}”`, e); album.error = e.message; }
        donePhotos += album.photos.length;
        ui.setStat('photos', donePhotos);
        if (i < albums.length - 1) await sleep(ctx.delay, ctx.signal);
      }
    }

    async function runTopics(progress) {
      ui.setStatus('Reading your topics and comments…');
      try {
        data.sections.topics = await crawl(ctx, {
          url: p => `/home/people/${UID}/comment/?page=${p}`,
          parse: parseTopics,
          keyOf: t => t.id || t.link,
          label: 'Topics',
          onPage: (page, total, n) => { ui.setStat('topics', n); ui.setStatus(`Reading topics — page ${page} of ${total}`); progress(page / total); },
        });
      } catch (e) { fail('Topics', e); data.sections.topics = data.sections.topics || []; }
    }

    async function runFavorites(progress) {
      ui.setStatus('Reading your favorites…');
      try {
        data.sections.favorites = await crawl(ctx, {
          url: p => `/home/people/${UID}/favorite/?page=${p}`,
          parse: parseFavorites,
          keyOf: f => f.id || f.link,
          label: 'Favorites',
          onPage: (page, total, n) => { ui.setStat('favorites', n); ui.setStatus(`Reading favorites — page ${page} of ${total}`); progress(page / total); },
        });
      } catch (e) { fail('Favorites', e); data.sections.favorites = data.sections.favorites || []; }
    }

    async function runPeople(progress) {
      const people = [];
      const groups = [['followed', 'Following'], ['fans', 'Follower']];
      for (let g = 0; g < groups.length; g++) {
        const [path, relation] = groups[g];
        ui.setStatus(`Reading ${relation === 'Following' ? 'who you follow' : 'your followers'}…`);
        try {
          const found = await crawl(ctx, {
            url: p => `/home/people/${UID}/${path}/?page=${p}`,
            parse: doc => parsePeople(doc, relation),
            keyOf: x => x.link,
            label: relation === 'Following' ? 'Following' : 'Followers',
            onPage: (page, total) => progress((g + page / total) / groups.length),
          });
          people.push(...found);
        } catch (e) { fail(relation === 'Following' ? 'Following' : 'Followers', e); }
        ui.setStat('people', people.length);
      }
      data.sections.people = people;
    }

    ui.setRunning(true);
    ui.resetStats();
    ui.log(`Starting backup of user #${UID}`);

    let finished = false;
    try {
      // Profile name + the counts the site shows, used for the completeness check.
      try {
        const home = await fetchDoc(`/home/people/${UID}/home/`, ctx.signal);
        const prof = parseProfile(home);
        data.user.name = prof.name;
        data.expected = prof.counts;
        ui.setUser(prof.name);
        if (SITE && !prof.name && !Object.keys(prof.counts).length) {
          throw new Error(`No public profile found for #${UID}. Check the link or ID.`);
        }
      } catch (e) {
        if (isAbort(e) || (SITE && /No public profile|refused/.test(e.message))) throw e;
        if (SITE && /HTTP 404/.test(e.message)) throw new Error(`No public profile found for #${UID}. Check the link or ID.`);
        ui.log('Could not read profile summary; skipping completeness check.', 'warn');
      }

      for (let t = 0; t < tasks.length; t++) {
        ctx.check();
        const progress = f => ui.setProgress((t + Math.max(0, Math.min(1, f))) / tasks.length);
        await tasks[t].run(progress);
        progress(1);
      }
      finished = true;
    } catch (e) {
      data.partial = true;
      if (isAbort(e)) { ui.log('Cancelled by you.', 'warn'); }
      else { data.errors.push(e.message || String(e)); ui.log(e.message || String(e), 'error'); }
    }

    try {
      data.checks = buildChecks(data);
      const total = data.checks.reduce((n, r) => n + (Number.isFinite(r.saved) ? r.saved : 0), 0);
      if (!total) {
        ui.setStatus(finished ? 'Nothing found to back up.' : (data.errors[data.errors.length - 1] || 'Backup stopped before anything was saved.'));
        if (finished) ui.log('No items found. If your shelves are private, make sure you are logged in.', 'warn');
      } else {
        ui.setStatus('Building your Excel workbook…');
        const blob = await Xlsx.build(buildSheets(data), { title: `Mangago backup of ${data.user.name || UID}` });
        const who = (data.user.name || UID).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40);
        const file = { blob, name: `mangago-backup-${who}-${today()}${data.partial ? '-partial' : ''}.xlsx`, count: total };
        const missing = data.checks.filter(r => r.expected !== '' && r.saved < r.expected).length;
        if (finished) {
          store.set(lastKey(), { at: data.exportedAt, total });
          ui.setStatus(data.errors.length
            ? `Done with ${data.errors.length} problem${data.errors.length > 1 ? 's' : ''} — ${total} items saved`
            : missing ? `Done — ${total} items saved (see Summary sheet: ${missing} section${missing > 1 ? 's' : ''} short)` : `Done — ${total} items backed up`);
        } else {
          ui.setStatus(controller.signal.aborted ? 'Backup cancelled — partial file ready.' : 'Backup stopped by an error — partial file ready.');
        }
        ui.showFile(file, finished);
      }
      if (finished) ui.setProgress(1);
    } catch (e) {
      ui.setStatus('Could not build the Excel file.');
      ui.log(`Excel export failed: ${e.message}`, 'error');
    } finally {
      running = null;
      ui.setRunning(false);
      ui.refreshLast();
    }
  }

  /* ==========================================================================
   * UI (Shadow DOM so Mangago's CSS can't touch it, and ours can't leak out)
   * ======================================================================== */

  const STYLES = `
    :host { all: initial; display: block; }
    * { box-sizing: border-box; }
    .root {
      --bg: #ffffff; --bg2: #f6f5f3; --fg: #1d1b19; --muted: #6f6a64; --line: #e6e2dc;
      --accent: #e8553a; --accent-fg: #fff; --warn: #b7791f; --err: #c53030;
      --shadow: 0 18px 50px rgba(20, 16, 12, .22), 0 2px 8px rgba(20, 16, 12, .08);
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      color: var(--fg);
    }
    @media (prefers-color-scheme: dark) {
      .root {
        --bg: #1b1a19; --bg2: #252321; --fg: #f1eee9; --muted: #a39d95; --line: #34312e;
        --accent: #ff6e4f; --shadow: 0 18px 50px rgba(0,0,0,.55), 0 2px 8px rgba(0,0,0,.3);
      }
    }
    button { font: inherit; color: inherit; cursor: pointer; }
    button:focus-visible, input:focus-visible + .chip, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .launcher {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483646;
      display: inline-flex; align-items: center; gap: 8px;
      padding: 10px 16px 10px 13px; border: 0; border-radius: 999px;
      background: var(--accent); color: var(--accent-fg); font-weight: 600;
      box-shadow: var(--shadow); transition: transform .15s ease, opacity .15s ease;
    }
    .launcher:hover { transform: translateY(-2px); }
    .launcher.hidden { opacity: 0; pointer-events: none; transform: translateY(8px); }
    .launcher .dot { width: 8px; height: 8px; border-radius: 50%; background: #fff; display: none; animation: pulse 1s infinite; }
    .launcher.busy .dot { display: inline-block; }
    @keyframes pulse { 50% { opacity: .3; } }

    .panel {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
      width: 372px; max-width: calc(100vw - 24px); max-height: calc(100vh - 40px);
      display: flex; flex-direction: column; overflow: hidden;
      background: var(--bg); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow);
      transform-origin: bottom right; transition: transform .18s ease, opacity .18s ease;
    }
    .panel.hidden { opacity: 0; transform: scale(.96) translateY(8px); pointer-events: none; visibility: hidden; }

    header { display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px 16px; border-bottom: 1px solid var(--line); }
    .logo { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: var(--accent-fg); display: grid; place-items: center; flex: none; }
    .titles { flex: 1; min-width: 0; }
    .title { font-weight: 700; font-size: 14px; }
    .subtitle { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .icon-btn { border: 0; background: transparent; width: 30px; height: 30px; border-radius: 8px; color: var(--muted); display: grid; place-items: center; }
    .icon-btn:hover { background: var(--bg2); color: var(--fg); }

    .body { padding: 14px 16px 16px; overflow-y: auto; overflow-x: hidden; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 7px; }
    .section-label { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
    .link-btn { border: 0; background: none; padding: 0; font-size: 11.5px; color: var(--muted); }
    .link-btn:hover { color: var(--accent); }

    .choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
    .choice { position: relative; }
    .choice input { position: absolute; opacity: 0; pointer-events: none; }
    .chip {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 9px;
      border: 1px solid var(--line); background: var(--bg); cursor: pointer; user-select: none;
      transition: border-color .12s, background .12s;
    }
    .chip:hover { border-color: var(--muted); }
    .box { width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--muted); flex: none; display: grid; place-items: center; }
    .box svg { opacity: 0; }
    .choice input:checked + .chip { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 9%, var(--bg)); }
    .choice input:checked + .chip .box { background: var(--accent); border-color: var(--accent); }
    .choice input:checked + .chip .box svg { opacity: 1; }
    .choice input:disabled + .chip { opacity: .5; cursor: default; }
    .chip .name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chip .count { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; }

    .row { display: flex; gap: 10px; align-items: center; }
    .row .grow { flex: 1; }
    .seg { display: inline-flex; padding: 2px; background: var(--bg2); border-radius: 9px; border: 1px solid var(--line); }
    .seg button { border: 0; background: transparent; padding: 5px 10px; border-radius: 7px; color: var(--muted); font-size: 12px; }
    .seg button[aria-pressed="true"] { background: var(--bg); color: var(--fg); box-shadow: 0 1px 2px rgba(0,0,0,.12); font-weight: 600; }

    .primary {
      width: 100%; border: 0; border-radius: 10px; padding: 11px 14px; font-weight: 700; font-size: 14px;
      background: var(--accent); color: var(--accent-fg); display: flex; align-items: center; justify-content: center; gap: 8px;
    }
    .primary:hover { filter: brightness(1.05); }
    .primary:disabled { opacity: .5; cursor: not-allowed; }
    .primary.cancel { background: var(--bg2); color: var(--fg); border: 1px solid var(--line); }

    .progress { display: grid; gap: 7px; }
    .bar { height: 6px; background: var(--bg2); border-radius: 99px; overflow: hidden; }
    .bar > div { height: 100%; width: 0; background: var(--accent); border-radius: 99px; transition: width .3s ease; }
    .status { font-size: 12.5px; min-height: 18px; }
    .meta { font-size: 12px; color: var(--muted); }

    .files { display: grid; gap: 8px; }
    .file {
      display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--accent); border-radius: 10px;
      background: color-mix(in srgb, var(--accent) 7%, var(--bg)); text-align: left; width: 100%;
    }
    .file:hover { background: color-mix(in srgb, var(--accent) 13%, var(--bg)); }
    .file .ext { font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 5px; background: #1d6f42; color: #fff; flex: none; }
    .file .fname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
    .file .fcount { font-size: 11px; color: var(--muted); flex: none; }

    details { border-top: 1px solid var(--line); padding-top: 10px; }
    summary { cursor: pointer; color: var(--muted); font-size: 12px; list-style: none; display: flex; align-items: center; gap: 6px; }
    summary::-webkit-details-marker { display: none; }
    summary::before { content: '▸'; transition: transform .15s; }
    details[open] summary::before { transform: rotate(90deg); }
    .log { margin-top: 8px; max-height: 140px; overflow-y: auto; font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: var(--bg2); border-radius: 8px; padding: 8px 10px; color: var(--muted); }
    .log .error { color: var(--err); } .log .warn { color: var(--warn); }

    footer { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px; border-top: 1px solid var(--line);
      font-size: 11.5px; color: var(--muted); background: var(--bg2); }
    footer a { color: var(--muted); text-decoration: none; }
    footer a:hover { color: var(--accent); }
    footer .links { display: flex; align-items: center; gap: 10px; }
    footer a.follow {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      background: #1DA1F2; color: #fff; font-weight: 600; transition: transform .12s ease, background .12s ease;
    }
    footer a.follow:hover { color: #fff; background: #0c8ad6; transform: translateY(-1px); }
    .profile-field { display: grid; gap: 6px; }
    .profile-field input {
      width: 100%; font: inherit; font-size: 14px; color: var(--fg); background: var(--bg);
      border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; outline: none;
    }
    .profile-field input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
    .profile-field .hint { font-size: 12px; color: var(--muted); }
    .profile-field .hint.ok { color: #2f8f5b; }
    .profile-field .hint.bad { color: var(--err); }

    .thanks {
      display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px;
      background: color-mix(in srgb, #1DA1F2 10%, var(--bg)); border: 1px solid color-mix(in srgb, #1DA1F2 35%, var(--line));
      font-size: 12.5px;
    }
    .thanks .grow { flex: 1; min-width: 0; }
    .thanks b { display: block; font-size: 13px; }
    .thanks a.follow-lg {
      display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 999px; flex: none;
      background: #1DA1F2; color: #fff; font-weight: 700; text-decoration: none;
    }
    .thanks a.follow-lg:hover { background: #0c8ad6; }

    .panel.embedded {
      position: relative; right: auto; bottom: auto; width: 100%; max-width: none; max-height: none;
      transform: none; z-index: auto;
    }
    [hidden] { display: none !important; }
  `;

  const ICON_BOX = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>';
  const ICON_CHECK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICON_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const ICON_TWITTER = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.953 4.57a10 10 0 01-2.825.775 4.958 4.958 0 002.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 00-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 00-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 01-2.228-.616v.06a4.923 4.923 0 003.946 4.827 4.996 4.996 0 01-2.212.085 4.936 4.936 0 004.604 3.417 9.867 9.867 0 01-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 007.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0024 4.59z"/></svg>';
  const ICON_DL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16"/></svg>';

  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const choice = (key, label, title = '') => `
      <label class="choice"${title ? ` title="${escapeHtml(title)}"` : ''}>
        <input type="checkbox" data-pref="${key}">
        <span class="chip"><span class="box">${ICON_CHECK}</span><span class="name">${label}</span><span class="count" data-stat="${key}"></span></span>
      </label>`;

  const SOURCE_KEYS = ['want', 'reading', 'read', 'lists', 'albums', 'photos', 'topics', 'favorites', 'people'];

  function buildUI() {
    const host = document.createElement('div');
    host.id = 'mangago-backup-root';
    const shadow = host.attachShadow({ mode: 'open' });
    const name = SITE ? '' : parseProfile(document).name;
    const subtitle = SITE ? 'Public profiles only · runs in your browser' : `${name ? escapeHtml(name) + ' · ' : ''}user #${UID}`;

    shadow.innerHTML = `
      <style>${STYLES}</style>
      <div class="root">
        <button class="launcher" type="button" aria-label="Open Mangago Backup"${SITE ? ' hidden' : ''}>${ICON_BOX}<span>Backup</span><span class="dot"></span></button>

        <section class="panel ${SITE ? 'embedded' : 'hidden'}" role="${SITE ? 'region' : 'dialog'}" aria-label="Mangago Backup">
          <header>
            <div class="logo">${ICON_BOX}</div>
            <div class="titles">
              <div class="title">Mangago Backup</div>
              <div class="subtitle">${subtitle}</div>
            </div>
            <button class="icon-btn close" type="button" aria-label="Close"${SITE ? ' hidden' : ''}>${ICON_X}</button>
          </header>

          <div class="body">
            ${SITE ? `
            <div class="profile-field">
              <label class="section-label" for="mggb-profile">Mangago profile</label>
              <input id="mggb-profile" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="Paste a profile link or user ID">
              <div class="hint" aria-live="polite">Like https://www.mangago.me/home/people/1234567/home/</div>
            </div>` : ''}
            <div>
              <div class="section-head">
                <span class="section-label">Manga</span>
                <button class="link-btn toggle-all" type="button">Select none</button>
              </div>
              <div class="choices">
                ${choice('want', 'Want to Read')}
                ${choice('reading', 'Reading')}
                ${choice('read', 'Already Read')}
                ${choice('lists', 'Custom lists')}
              </div>
            </div>

            <div>
              <div class="section-head"><span class="section-label">Community</span></div>
              <div class="choices">
                ${choice('albums', 'Albums')}
                ${choice('photos', 'Album photos', 'Every photo in every album. Big albums take a while.')}
                ${choice('topics', 'Topics & replies')}
                ${choice('favorites', 'Favorites')}
                ${choice('people', 'Following & fans')}
              </div>
            </div>

            <div class="row">
              <div class="grow">
                <div class="section-label">Speed</div>
                <div class="meta">Gentle is kinder to Mangago</div>
              </div>
              <div class="seg" role="group" aria-label="Speed">
                ${Object.entries(SPEEDS).map(([k, v]) => `<button type="button" data-speed="${k}">${v.label}</button>`).join('')}
              </div>
            </div>

            <button class="primary start" type="button">${ICON_DL}<span>Back up to Excel</span></button>

            <div class="progress" hidden>
              <div class="bar"><div></div></div>
              <div class="status" aria-live="polite"></div>
            </div>

            <div class="files" hidden></div>

            <div class="meta last"></div>

            <details>
              <summary>Activity log</summary>
              <div class="log" role="log"></div>
            </details>
          </div>

          <footer>
            <span>v${VERSION} · by <a href="${TWITTER_URL}" target="_blank" rel="noopener">eppy</a></span>
            <span class="links">
              <a class="follow" href="${TWITTER_URL}" target="_blank" rel="noopener" title="Follow eppy (@epppyyy) on Twitter">${ICON_TWITTER}<span>Follow on Twitter</span></a>
              <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub ↗</a>
            </span>
          </footer>
        </section>
      </div>`;

    (SITE?.mount || document.body).appendChild(host);

    const $ = sel => shadow.querySelector(sel);
    const $$ = sel => [...shadow.querySelectorAll(sel)];
    const launcher = $('.launcher');
    const panel = $('.panel');
    const startBtn = $('.start');
    const startLabel = startBtn.querySelector('span');
    const progressEl = $('.progress');
    const barFill = $('.bar > div');
    const statusEl = $('.status');
    const filesEl = $('.files');
    const logEl = $('.log');
    const lastEl = $('.last');
    const toggleAll = $('.toggle-all');

    const open = () => { panel.classList.remove('hidden'); launcher.classList.add('hidden'); startBtn.focus({ preventScroll: true }); };
    const close = () => { if (SITE) return; panel.classList.add('hidden'); launcher.classList.remove('hidden'); };
    launcher.addEventListener('click', open);
    $('.close').addEventListener('click', close);
    shadow.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

    const profileInput = $('#mggb-profile');
    const profileHint = $('.profile-field .hint');
    const parseId = v => {
      const t = String(v || '').trim();
      return t.match(/\/home\/people\/(\d+)/)?.[1] || (/^\d{1,10}$/.test(t) ? t : '');
    };
    let lastName = '';
    if (profileInput) {
      profileInput.value = SITE.initialProfile || '';
      profileInput.addEventListener('input', () => { lastName = ''; sync(); });
      profileInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !startBtn.disabled && !running) runBackup(ui); });
    }

    const prefInputs = $$('input[data-pref]');
    const sync = () => {
      if (profileInput) {
        const id = parseId(profileInput.value);
        profileInput.disabled = !!running;
        profileHint.className = 'hint' + (profileInput.value.trim() ? (id ? ' ok' : ' bad') : '');
        profileHint.textContent = !profileInput.value.trim()
          ? 'Like https://www.mangago.me/home/people/1234567/home/'
          : id ? (lastName ? `✓ ${lastName} · user #${id}` : `✓ User #${id}`) : 'That doesn’t look like a Mangago profile link.';
      }
      prefInputs.forEach(i => {
        i.checked = !!prefs[i.dataset.pref];
        if (i.dataset.pref === 'photos') i.disabled = !!running || !prefs.albums;
        else i.disabled = !!running;
      });
      const any = SOURCE_KEYS.some(k => prefs[k] && (k !== 'photos' || prefs.albums));
      const hasUser = !SITE || !!parseId(profileInput?.value);
      startBtn.disabled = !running && !(any && hasUser);
      toggleAll.textContent = SOURCE_KEYS.every(k => prefs[k]) ? 'Select none' : 'Select all';
      toggleAll.disabled = !!running;
    };
    prefInputs.forEach(input => input.addEventListener('change', () => { prefs[input.dataset.pref] = input.checked; savePrefs(); sync(); }));
    toggleAll.addEventListener('click', () => {
      const all = SOURCE_KEYS.every(k => prefs[k]);
      SOURCE_KEYS.forEach(k => { prefs[k] = !all; });
      savePrefs(); sync();
    });

    const speedBtns = $$('[data-speed]');
    const syncSpeed = () => speedBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.speed === prefs.speed)));
    speedBtns.forEach(b => b.addEventListener('click', () => { prefs.speed = b.dataset.speed; savePrefs(); syncSpeed(); }));
    syncSpeed();
    sync();

    const ui = {
      open,
      getProfileId: () => parseId(profileInput?.value),
      setUser(n) {
        if (!SITE) return;
        lastName = n || '';
        $('.subtitle').textContent = n ? `${n} · user #${UID}` : `user #${UID}`;
        sync();
      },
      setRunning(on) {
        launcher.classList.toggle('busy', on);
        startBtn.classList.toggle('cancel', on);
        startLabel.textContent = on ? 'Cancel' : 'Back up to Excel';
        startBtn.querySelector('svg').style.display = on ? 'none' : '';
        speedBtns.forEach(b => { b.disabled = on; });
        if (on) { progressEl.hidden = false; filesEl.hidden = true; filesEl.innerHTML = ''; }
        sync();
      },
      setStatus(text) { statusEl.textContent = text; },
      setProgress(f) { barFill.style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`; },
      resetStats() {
        $$('[data-stat]').forEach(el => { el.textContent = ''; });
        logEl.innerHTML = '';
        ui.setProgress(0);
      },
      setStat(key, value) {
        const el = shadow.querySelector(`[data-stat="${key}"]`);
        if (el) el.textContent = String(value);
      },
      log(msg, level = 'info') {
        const line = document.createElement('div');
        line.className = level;
        line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
        logEl.appendChild(line);
        logEl.scrollTop = logEl.scrollHeight;
        if (level === 'error') console.warn('[Mangago Backup]', msg);
      },
      showFile(file, autoDownload) {
        filesEl.innerHTML = '';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'file';
        btn.title = `Download ${file.name}`;
        btn.innerHTML = `<span class="ext">XLSX</span><span class="fname">${escapeHtml(file.name)}</span><span class="fcount">${file.count.toLocaleString()} items</span>${ICON_DL}`;
        btn.addEventListener('click', () => download(file.blob, file.name));
        filesEl.appendChild(btn);
        const thanks = document.createElement('div');
        thanks.className = 'thanks';
        thanks.innerHTML = `<div class="grow"><b>Made by eppy</b>Follow for updates and new features</div>
          <a class="follow-lg" href="${TWITTER_URL}" target="_blank" rel="noopener">${ICON_TWITTER}<span>Follow @epppyyy</span></a>`;
        filesEl.appendChild(thanks);
        filesEl.hidden = false;
        if (autoDownload) download(file.blob, file.name);
      },
      refreshLast() {
        const last = UID ? store.get(lastKey(), null) : null;
        if (!last) { lastEl.textContent = 'No backup made yet on this browser.'; return; }
        lastEl.textContent = `Last backup ${timeAgo(last.at)} · ${Number(last.total).toLocaleString()} items`;
        lastEl.title = new Date(last.at).toLocaleString();
      },
    };

    startBtn.addEventListener('click', () => {
      if (running) { running.controller.abort(); return; }
      runBackup(ui);
    });

    ui.refreshLast();
    return ui;
  }

  function injectProfileButton(ui) {
    const h1 = document.querySelector('.user-profile .info h1');
    if (!h1 || document.getElementById('mggb-inline')) return;
    const btn = document.createElement('button');
    btn.id = 'mggb-inline';
    btn.type = 'button';
    btn.textContent = '📦 Backup';
    btn.title = 'Back up this profile to Excel';
    Object.assign(btn.style, {
      marginLeft: '12px', padding: '4px 10px', border: '0', borderRadius: '999px',
      background: '#e8553a', color: '#fff', font: '600 12px system-ui, sans-serif',
      cursor: 'pointer', verticalAlign: 'middle',
    });
    btn.addEventListener('click', e => { e.preventDefault(); ui.open(); });
    h1.appendChild(btn);
  }

  window.addEventListener('beforeunload', e => {
    if (running) { e.preventDefault(); e.returnValue = ''; }
  });

  const parseProfileId = v => {
    const t = String(v || '').trim();
    return t.match(/\/home\/people\/(\d+)/)?.[1] || (/^\d{1,10}$/.test(t) ? t : '');
  };

  if (SITE && SITE.headless) {
    // Website mode with its own interface: expose a small API instead of the floating panel.
    const perPage = { manga1: 10, manga2: 10, manga3: 10, comment: 10, favorite: 20, followed: 60, fans: 60, photos: 18 };
    window.MangagoBackup = {
      version: VERSION,
      parseId: parseProfileId,
      /** Reads the profile's Home page (and album list) and reports what can be backed up. */
      async analyze(id, signal) {
        UID = parseProfileId(id);
        if (!UID) throw new Error('That doesn’t look like a Mangago profile link.');
        let home;
        try { home = await fetchDoc(`/home/people/${UID}/home/`, signal); } catch (e) {
          if (/HTTP 404/.test(e.message)) throw new Error('No public profile found at that link.');
          throw e;
        }
        const prof = parseProfile(home);
        if (!prof.name && !Object.keys(prof.counts).length) throw new Error('No public profile found at that link.');
        const avatar = imgUrl(home.querySelector('.user-profile .pic img, .user-profile img'));
        let photos = 0;
        if (prof.counts.album) {
          try {
            const albumDoc = await fetchDoc(`/home/people/${UID}/album/?page=1`, signal);
            photos = parseAlbumIndex(albumDoc).reduce((n, a) => n + (Number.isFinite(a.photoCount) ? a.photoCount : 0), 0);
          } catch (e) { if (isAbort(e)) throw e; }
        }
        const c = { ...prof.counts, photos };
        const pages = Object.entries(perPage).reduce((n, [k, per]) => n + Math.ceil((c[k] || 0) / per), 0) + (c.list || 0) + (c.album || 0) + 4;
        return { id: UID, name: prof.name, avatar, counts: c, estimatedPages: pages };
      },
      /** Runs a backup. selection = { want, reading, read, lists, albums, photos, topics, favorites, people, speed }. */
      run(id, selection, ui) {
        UID = parseProfileId(id);
        Object.assign(prefs, DEFAULT_PREFS, selection || {});
        return runBackup({ getProfileId: () => UID, ...ui });
      },
      cancel() { running?.controller.abort(); },
      isRunning: () => !!running,
      download,
      speeds: SPEEDS,
    };
    window.dispatchEvent(new Event('mangago-backup-ready'));
    return;
  }

  const ui = buildUI();
  if (!SITE) injectProfileButton(ui);
  if (window.__MGGB_AUTO_OPEN__) ui.open(); // opened from the website's bookmarklet

})();
