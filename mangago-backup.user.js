// ==UserScript==
// @name         Mangago Backup
// @namespace    https://github.com/epabafree/mangago-backup
// @version      3.0.0
// @description  Back up your Mangago library (Want to Read, Reading, Already Read) and all your custom lists to CSV and JSON, from a clean control panel. No page hopping, no data leaves your browser.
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

  if (window.top !== window.self) return;
  if (window.__mangagoBackupLoaded) return;
  window.__mangagoBackupLoaded = true;

  const VERSION = '3.0.0';
  const REPO_URL = 'https://github.com/epabafree/mangago-backup';
  const UID = location.pathname.match(/^\/home\/people\/(\d+)/)?.[1];
  if (!UID) return;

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

  const MAX_PAGES = 1000; // hard safety cap per shelf/list
  const PREFS_KEY = 'mggb:prefs';
  const LAST_KEY = `mggb:last:${UID}`;

  const DEFAULT_PREFS = {
    want: true, reading: true, read: true, lists: true,
    csv: true, json: true, speed: 'normal',
  };

  const store = {
    get(key, fallback) {
      try {
        const v = JSON.parse(localStorage.getItem(key));
        return v ?? fallback;
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
    },
  };

  let prefs = { ...DEFAULT_PREFS, ...store.get(PREFS_KEY, {}) };
  const savePrefs = () => store.set(PREFS_KEY, prefs);

  /* ==========================================================================
   * Helpers
   * ======================================================================== */

  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });
  const abortError = () => new DOMException('Backup cancelled', 'AbortError');
  const isAbort = e => e?.name === 'AbortError';
  const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  const absUrl = href => {
    if (!href) return '';
    try { return new URL(href, location.origin).href; } catch { return href; }
  };
  const today = () => new Date().toISOString().slice(0, 10);

  const timeAgo = iso => {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [name, secs] of units) {
      const n = Math.floor(s / secs);
      if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
    }
    return 'just now';
  };

  function profileName() {
    const h1 = document.querySelector('.user-profile .info h1');
    if (!h1) return '';
    const text = [...h1.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ');
    return clean(text);
  }

  /* ==========================================================================
   * Fetching & parsing
   * Pages are fetched in the background (same origin, your own session) and
   * parsed with DOMParser, so the tab never navigates away.
   * ======================================================================== */

  async function fetchDoc(path, signal, attempt = 0) {
    let res;
    try {
      res = await fetch(absUrl(path), { credentials: 'include', signal, cache: 'no-store' });
    } catch (e) {
      if (isAbort(e)) throw e;
      if (attempt < 4) { await sleep(1000 * 2 ** attempt, signal); return fetchDoc(path, signal, attempt + 1); }
      throw new Error(`Network error loading ${path}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(1500 * 2 ** attempt, signal);
      return fetchDoc(path, signal, attempt + 1);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${path}`);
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

  function parseRating(el) {
    // The filled star bar's inline width encodes the rating (11px per star).
    const fill = el.querySelector('.stars9 .stars9');
    const style = fill?.getAttribute('style') || '';
    const m = style.match(/width\s*:\s*([\d.]+)\s*(px|%)/i);
    if (!m) return '';
    const n = parseFloat(m[1]);
    if (!Number.isFinite(n) || n <= 0) return ''; // empty bar = not rated
    return m[2] === '%' ? Math.round(n / 20) : Math.round(n / 11);
  }

  function parseItem(el) {
    const a = el.querySelector('.title a');
    if (!a) return null;
    const meta = el.querySelector('.title')?.nextElementSibling?.textContent || '';
    const img = el.querySelector('img');
    return {
      title: clean(a.textContent),
      author: meta.includes('|') ? clean(meta.split('|')[1]) : '',
      rating: parseRating(el),
      date: el.textContent.match(/\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?/)?.[0] || '',
      link: absUrl(a.getAttribute('href')),
      thumbnail: absUrl(img?.getAttribute('data-src') || img?.getAttribute('src') || ''),
    };
  }

  /** Walks every page of a paginated collection and returns its unique items. */
  async function crawlPaged(buildUrl, ctx, label, onPage) {
    const items = [];
    const seen = new Set();
    let total = 1;
    for (let page = 1; page <= total; page++) {
      ctx.check();
      const doc = await fetchDoc(buildUrl(page), ctx.signal);
      if (page === 1) total = totalPages(doc);
      let added = 0;
      doc.querySelectorAll('.manga').forEach(el => {
        const item = parseItem(el);
        if (!item || seen.has(item.link)) return;
        seen.add(item.link);
        items.push(item);
        added++;
      });
      onPage?.(page, total, added);
      ctx.log(`${label}: page ${page}/${total} (+${added})`);
      if (page > 1 && added === 0) break; // ran past the real end
      if (page < total) await sleep(ctx.delay, ctx.signal);
    }
    return items;
  }

  /** Collects every custom list (id, name, url) from the profile's list index. */
  async function collectLists(ctx) {
    const lists = new Map();
    let total = 1;
    for (let page = 1; page <= total; page++) {
      ctx.check();
      const doc = await fetchDoc(`/home/people/${UID}/list/?page=${page}`, ctx.signal);
      if (page === 1) total = totalPages(doc);
      let added = 0;
      doc.querySelectorAll('a[href*="/home/mangalist/"]').forEach(a => {
        const id = (a.getAttribute('href') || '').match(/\/home\/mangalist\/(\d+)/)?.[1];
        if (!id) return;
        const name = clean(a.textContent).replace(/\s*\(\d+\)$/, '');
        const existing = lists.get(id);
        if (!existing) {
          lists.set(id, { id, name, url: absUrl(`/home/mangalist/${id}/`) });
          added++;
        } else if (!existing.name && name) {
          existing.name = name;
        }
      });
      if (page > 1 && added === 0) break;
      if (page < total) await sleep(ctx.delay, ctx.signal);
    }
    return [...lists.values()].map(l => ({ ...l, name: l.name || `List ${l.id}` }));
  }

  /* ==========================================================================
   * Export
   * ======================================================================== */

  const CSV_BOM = '﻿'; // lets Excel open Unicode titles correctly

  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return `"${s.replace(/"/g, '""')}"`;
  }

  function toCsv(columns, rows) {
    const head = columns.map(c => csvCell(c.label)).join(',');
    const body = rows.map(r => columns.map(c => csvCell(r[c.key])).join(','));
    return CSV_BOM + [head, ...body].join('\r\n');
  }

  const LIBRARY_COLUMNS = [
    { key: 'status', label: 'Status' }, { key: 'title', label: 'Title' },
    { key: 'author', label: 'Author' }, { key: 'rating', label: 'Rating' },
    { key: 'date', label: 'Date' }, { key: 'link', label: 'Link' },
    { key: 'thumbnail', label: 'Thumbnail' },
  ];
  const LIST_COLUMNS = [
    { key: 'list', label: 'List' }, { key: 'title', label: 'Title' },
    { key: 'author', label: 'Author' }, { key: 'rating', label: 'Rating' },
    { key: 'date', label: 'Date' }, { key: 'link', label: 'Link' },
    { key: 'thumbnail', label: 'Thumbnail' }, { key: 'listUrl', label: 'List URL' },
  ];

  function buildFiles(data) {
    const files = [];
    const base = `mangago-${UID}-${today()}`;
    const libraryRows = SHELVES.flatMap(s => (data.shelves[s.key] || []).map(i => ({ status: s.status, ...i })));
    const listRows = data.lists.flatMap(l => l.items.map(i => ({ list: l.name, listUrl: l.url, ...i })));

    if (prefs.csv && libraryRows.length) {
      files.push({ name: `${base}-library.csv`, type: 'text/csv;charset=utf-8', text: toCsv(LIBRARY_COLUMNS, libraryRows), count: libraryRows.length });
    }
    if (prefs.csv && listRows.length) {
      files.push({ name: `${base}-lists.csv`, type: 'text/csv;charset=utf-8', text: toCsv(LIST_COLUMNS, listRows), count: listRows.length });
    }
    if (prefs.json && (libraryRows.length || data.lists.length)) {
      files.push({ name: `${base}.json`, type: 'application/json', text: JSON.stringify(data, null, 2), count: libraryRows.length + listRows.length });
    }
    return files;
  }

  function download(file) {
    const url = URL.createObjectURL(new Blob([file.text], { type: file.type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  /* ==========================================================================
   * Backup runner
   * ======================================================================== */

  let running = null; // { controller }

  async function runBackup(ui) {
    if (running) return;
    const controller = new AbortController();
    running = { controller };

    const data = {
      app: 'mangago-backup',
      version: VERSION,
      exportedAt: new Date().toISOString(),
      user: { id: UID, name: profileName(), profileUrl: absUrl(`/home/people/${UID}/home/`) },
      shelves: {},
      lists: [],
    };

    const tasks = [
      ...SHELVES.filter(s => prefs[s.key]).map(s => ({ kind: 'shelf', shelf: s })),
      ...(prefs.lists ? [{ kind: 'lists' }] : []),
    ];

    const ctx = {
      signal: controller.signal,
      delay: (SPEEDS[prefs.speed] || SPEEDS.normal).delay,
      check() { if (controller.signal.aborted) throw abortError(); },
      log: (msg, level) => ui.log(msg, level),
    };

    const progress = (taskIndex, fraction) => ui.setProgress((taskIndex + Math.min(1, fraction)) / tasks.length);
    const errors = [];

    ui.setRunning(true);
    ui.resetStats();
    ui.log(`Starting backup of user #${UID}`);

    try {
      for (let t = 0; t < tasks.length; t++) {
        const task = tasks[t];
        ctx.check();

        if (task.kind === 'shelf') {
          const { shelf } = task;
          ui.setStatus(`Reading “${shelf.label}”…`);
          let count = 0;
          try {
            data.shelves[shelf.key] = await crawlPaged(
              p => `/home/people/${UID}/manga/${shelf.tab}/?page=${p}`,
              ctx, shelf.label,
              (page, total, added) => {
                count += added;
                ui.setStat(shelf.key, count);
                ui.setStatus(`Reading “${shelf.label}” — page ${page} of ${total}`);
                progress(t, page / total);
              },
            );
          } catch (e) {
            if (isAbort(e)) throw e;
            errors.push(`${shelf.label}: ${e.message}`);
            ui.log(`${shelf.label} failed: ${e.message}`, 'error');
            data.shelves[shelf.key] = data.shelves[shelf.key] || [];
          }
        }

        if (task.kind === 'lists') {
          ui.setStatus('Finding your custom lists…');
          let lists = [];
          try {
            lists = await collectLists(ctx);
          } catch (e) {
            if (isAbort(e)) throw e;
            errors.push(`List index: ${e.message}`);
            ui.log(`Could not read list index: ${e.message}`, 'error');
          }
          ui.log(`Found ${lists.length} custom list${lists.length === 1 ? '' : 's'}`);
          ui.setStat('lists', `0/${lists.length}`);

          for (let i = 0; i < lists.length; i++) {
            ctx.check();
            const list = lists[i];
            ui.setStatus(`List ${i + 1} of ${lists.length}: “${list.name}”`);
            try {
              const items = await crawlPaged(
                p => `/home/mangalist/${list.id}/?page=${p}`,
                ctx, list.name,
                (page, total) => progress(t, (i + page / total) / lists.length),
              );
              data.lists.push({ ...list, count: items.length, items });
            } catch (e) {
              if (isAbort(e)) throw e;
              errors.push(`List “${list.name}”: ${e.message}`);
              ui.log(`List “${list.name}” failed: ${e.message}`, 'error');
              data.lists.push({ ...list, count: 0, items: [], error: e.message });
            }
            ui.setStat('lists', `${i + 1}/${lists.length}`);
            if (i < lists.length - 1) await sleep(ctx.delay, ctx.signal);
          }
        }
        progress(t, 1);
      }

      data.errors = errors;
      const files = buildFiles(data);
      const summary = summarize(data);
      store.set(LAST_KEY, { at: data.exportedAt, ...summary });

      if (!files.length) {
        ui.setStatus('Nothing found to back up.');
        ui.log('No items found. If your shelves are private, make sure you are logged in.', 'warn');
      } else {
        ui.setStatus(errors.length
          ? `Done with ${errors.length} problem${errors.length > 1 ? 's' : ''} — ${summary.total} items saved`
          : `Done — ${summary.total} items backed up`);
        ui.showFiles(files, true);
      }
      ui.setProgress(1);
    } catch (e) {
      data.errors = errors;
      data.partial = true;
      const files = buildFiles(data);
      if (isAbort(e)) {
        ui.setStatus('Backup cancelled.');
        ui.log('Cancelled by you.', 'warn');
      } else {
        ui.setStatus('Backup stopped by an error.');
        ui.log(e.message || String(e), 'error');
      }
      if (files.length) {
        ui.log('You can still download what was collected so far.');
        ui.showFiles(files, false);
      }
    } finally {
      running = null;
      ui.setRunning(false);
      ui.refreshLast();
    }
  }

  function summarize(data) {
    const shelves = Object.fromEntries(SHELVES.map(s => [s.key, (data.shelves[s.key] || []).length]));
    const listItems = data.lists.reduce((n, l) => n + l.items.length, 0);
    const shelfTotal = Object.values(shelves).reduce((a, b) => a + b, 0);
    return { shelves, lists: data.lists.length, listItems, total: shelfTotal + listItems };
  }

  /* ==========================================================================
   * UI (Shadow DOM so Mangago's CSS can't touch it, and ours can't leak out)
   * ======================================================================== */

  const STYLES = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .root {
      --bg: #ffffff; --bg2: #f6f5f3; --fg: #1d1b19; --muted: #6f6a64; --line: #e6e2dc;
      --accent: #e8553a; --accent-fg: #fff; --ok: #2f8f5b; --warn: #b7791f; --err: #c53030;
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
    button:focus-visible, input:focus-visible + .chip, select:focus-visible, a:focus-visible {
      outline: 2px solid var(--accent); outline-offset: 2px;
    }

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
      width: 360px; max-width: calc(100vw - 24px); max-height: calc(100vh - 40px);
      display: flex; flex-direction: column; overflow: hidden;
      background: var(--bg); border: 1px solid var(--line); border-radius: 14px; box-shadow: var(--shadow);
      transform-origin: bottom right; transition: transform .18s ease, opacity .18s ease;
    }
    .panel.hidden { opacity: 0; transform: scale(.96) translateY(8px); pointer-events: none; visibility: hidden; }

    header { display: flex; align-items: center; gap: 10px; padding: 14px 14px 12px 16px; border-bottom: 1px solid var(--line); }
    .logo { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: var(--accent-fg);
      display: grid; place-items: center; flex: none; }
    .titles { flex: 1; min-width: 0; }
    .title { font-weight: 700; font-size: 14px; }
    .subtitle { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .icon-btn { border: 0; background: transparent; width: 30px; height: 30px; border-radius: 8px; color: var(--muted);
      display: grid; place-items: center; }
    .icon-btn:hover { background: var(--bg2); color: var(--fg); }

    .body { padding: 14px 16px 16px; overflow-y: auto; display: grid; gap: 14px; }
    .section-label { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 7px; }

    .choices { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .choice { position: relative; }
    .choice input { position: absolute; opacity: 0; pointer-events: none; }
    .chip {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 9px;
      border: 1px solid var(--line); background: var(--bg); cursor: pointer; user-select: none;
      transition: border-color .12s, background .12s;
    }
    .chip:hover { border-color: var(--muted); }
    .box { width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--muted); flex: none;
      display: grid; place-items: center; }
    .box svg { opacity: 0; }
    .choice input:checked + .chip { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 9%, var(--bg)); }
    .choice input:checked + .chip .box { background: var(--accent); border-color: var(--accent); }
    .choice input:checked + .chip .box svg { opacity: 1; }
    .choice input:disabled + .chip { opacity: .55; cursor: default; }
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
    .status { font-size: 12.5px; color: var(--fg); min-height: 18px; }
    .meta { font-size: 12px; color: var(--muted); }

    .files { display: grid; gap: 6px; }
    .file {
      display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px;
      background: var(--bg); text-align: left; width: 100%;
    }
    .file:hover { border-color: var(--accent); }
    .file .ext { font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 5px; background: var(--bg2); color: var(--muted); flex: none; }
    .file .fname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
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
    footer .links { display: flex; align-items: center; gap: 12px; }
    footer a.follow {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      background: #1DA1F2; color: #fff; font-weight: 600; transition: transform .12s ease, background .12s ease;
    }
    footer a.follow:hover { color: #fff; background: #0c8ad6; transform: translateY(-1px); }
    [hidden] { display: none !important; }
  `;

  const ICON_BOX = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>';
  const ICON_CHECK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICON_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const ICON_TWITTER = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.953 4.57a10 10 0 01-2.825.775 4.958 4.958 0 002.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 00-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 00-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 01-2.228-.616v.06a4.923 4.923 0 003.946 4.827 4.996 4.996 0 01-2.212.085 4.936 4.936 0 004.604 3.417 9.867 9.867 0 01-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 007.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0024 4.59z"/></svg>';
  const ICON_DL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16"/></svg>';

  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function choice(key, label) {
    return `
      <label class="choice">
        <input type="checkbox" data-pref="${key}">
        <span class="chip"><span class="box">${ICON_CHECK}</span><span class="name">${label}</span><span class="count" data-stat="${key}"></span></span>
      </label>`;
  }

  function buildUI() {
    const host = document.createElement('div');
    host.id = 'mangago-backup-root';
    const shadow = host.attachShadow({ mode: 'open' });
    const name = profileName();

    shadow.innerHTML = `
      <style>${STYLES}</style>
      <div class="root">
        <button class="launcher" type="button" aria-label="Open Mangago Backup">${ICON_BOX}<span>Backup</span><span class="dot"></span></button>

        <section class="panel hidden" role="dialog" aria-label="Mangago Backup">
          <header>
            <div class="logo">${ICON_BOX}</div>
            <div class="titles">
              <div class="title">Mangago Backup</div>
              <div class="subtitle">${name ? escapeHtml(name) + ' · ' : ''}user #${UID}</div>
            </div>
            <button class="icon-btn close" type="button" aria-label="Close">${ICON_X}</button>
          </header>

          <div class="body">
            <div>
              <div class="section-label">Library</div>
              <div class="choices">
                ${choice('want', 'Want to Read')}
                ${choice('reading', 'Reading')}
                ${choice('read', 'Already Read')}
                ${choice('lists', 'Custom lists')}
              </div>
            </div>

            <div class="row">
              <div class="grow">
                <div class="section-label">Format</div>
                <div class="choices" style="grid-template-columns: 1fr 1fr">
                  ${choice('csv', 'CSV')}
                  ${choice('json', 'JSON')}
                </div>
              </div>
            </div>

            <div class="row">
              <div class="grow">
                <div class="section-label" style="margin:0">Speed</div>
                <div class="meta">Gentle is kinder to Mangago's servers</div>
              </div>
              <div class="seg" role="group" aria-label="Speed">
                ${Object.entries(SPEEDS).map(([k, v]) => `<button type="button" data-speed="${k}">${v.label}</button>`).join('')}
              </div>
            </div>

            <button class="primary start" type="button">${ICON_DL}<span>Start backup</span></button>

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
            <span>v${VERSION} · by <a href="https://twitter.com/epppyyy" target="_blank" rel="noopener">eppy</a></span>
            <span class="links">
              <a class="follow" href="https://twitter.com/epppyyy" target="_blank" rel="noopener" title="Follow eppy (@epppyyy) on Twitter">${ICON_TWITTER}<span>Follow on Twitter</span></a>
              <a href="${REPO_URL}" target="_blank" rel="noopener">GitHub ↗</a>
            </span>
          </footer>
        </section>
      </div>`;

    document.body.appendChild(host);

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

    const open = () => { panel.classList.remove('hidden'); launcher.classList.add('hidden'); startBtn.focus({ preventScroll: true }); };
    const close = () => { panel.classList.add('hidden'); launcher.classList.remove('hidden'); };

    launcher.addEventListener('click', open);
    $('.close').addEventListener('click', close);
    shadow.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

    // Preferences
    const prefInputs = $$('input[data-pref]');
    const syncStartEnabled = () => {
      const anySource = ['want', 'reading', 'read', 'lists'].some(k => prefs[k]);
      const anyFormat = prefs.csv || prefs.json;
      startBtn.disabled = !running && !(anySource && anyFormat);
    };
    prefInputs.forEach(input => {
      input.checked = !!prefs[input.dataset.pref];
      input.addEventListener('change', () => { prefs[input.dataset.pref] = input.checked; savePrefs(); syncStartEnabled(); });
    });
    const speedBtns = $$('[data-speed]');
    const syncSpeed = () => speedBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.speed === prefs.speed)));
    speedBtns.forEach(b => b.addEventListener('click', () => { prefs.speed = b.dataset.speed; savePrefs(); syncSpeed(); }));
    syncSpeed();
    syncStartEnabled();

    const ui = {
      open,
      setRunning(on) {
        launcher.classList.toggle('busy', on);
        startBtn.classList.toggle('cancel', on);
        startLabel.textContent = on ? 'Cancel' : 'Start backup';
        startBtn.querySelector('svg').style.display = on ? 'none' : '';
        prefInputs.forEach(i => { i.disabled = on; });
        speedBtns.forEach(b => { b.disabled = on; });
        if (on) { progressEl.hidden = false; filesEl.hidden = true; filesEl.innerHTML = ''; }
        syncStartEnabled();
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
      showFiles(files, autoDownload) {
        filesEl.innerHTML = '';
        files.forEach(f => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'file';
          btn.title = `Download ${f.name}`;
          btn.innerHTML = `<span class="ext">${escapeHtml(f.name.split('.').pop().toUpperCase())}</span>
            <span class="fname">${escapeHtml(f.name)}</span><span class="fcount">${f.count} rows</span>${ICON_DL}`;
          btn.addEventListener('click', () => download(f));
          filesEl.appendChild(btn);
        });
        filesEl.hidden = false;
        if (autoDownload) files.forEach((f, i) => setTimeout(() => download(f), i * 400));
      },
      refreshLast() {
        const last = store.get(LAST_KEY, null);
        if (!last) { lastEl.textContent = 'No backup made yet on this browser.'; return; }
        lastEl.textContent = `Last backup ${timeAgo(last.at)} · ${last.total} items`;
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
    // Keep the familiar entry point next to the profile name on the Home tab.
    const h1 = document.querySelector('.user-profile .info h1');
    if (!h1 || document.getElementById('mggb-inline')) return;
    const btn = document.createElement('button');
    btn.id = 'mggb-inline';
    btn.type = 'button';
    btn.textContent = '📦 Backup';
    btn.title = 'Back up this library and its lists';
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

  const ui = buildUI();
  injectProfileButton(ui);
})();
