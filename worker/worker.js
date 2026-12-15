/**
 * Mangago Backup proxy, a Cloudflare Worker.
 *
 * Browsers can't read mangago.me pages from another website, so the hosted
 * backup page asks this Worker for them instead. It is deliberately narrow:
 *   - GET only, no cookies or logins: it only ever sees public pages
 *   - only the profile, list, album and topic pages the backup needs
 *   - only the ?page=N query parameter is passed through
 *   - successful pages are cached for 5 minutes to keep load on Mangago low
 *
 * Set ALLOWED_ORIGINS (comma-separated) in wrangler.toml or the dashboard to
 * restrict which websites may use it. Leave it unset to allow any.
 */

const UPSTREAM = 'https://www.mangago.me';

const ALLOWED_PATHS = [
  /^\/home\/people\/\d{1,10}\/(home|manga\/[123]|list|album|comment|favorite|followed|fans)\/?$/,
  /^\/home\/mangalist\/\d{1,10}\/?$/,
  /^\/home\/album\/\d{1,10}\/?$/,
];

const CACHE_SECONDS = 300;

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const allow = !allowed.length ? '*' : allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Upstream-Status',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const text = (body, status, headers) =>
  new Response(body, { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return text('Method not allowed', 405, cors);

    const url = new URL(request.url);
    if (url.pathname !== '/' && url.pathname !== '') return text('Not found', 404, cors);

    const raw = url.searchParams.get('path');
    if (!raw) return text('Mangago Backup proxy. Usage: /?path=/home/people/<id>/home/', 200, cors);

    let target;
    try { target = new URL(raw, UPSTREAM); } catch { return text('Bad path', 400, cors); }
    if (target.origin !== UPSTREAM || !ALLOWED_PATHS.some(re => re.test(target.pathname))) {
      return text('This path is not allowed', 403, cors);
    }

    const page = target.searchParams.get('page');
    const search = page && /^\d{1,4}$/.test(page) ? `?page=${page}` : '';
    const upstreamUrl = `${UPSTREAM}${target.pathname}${search}`;

    const cache = caches.default;
    const cacheKey = new Request(`https://mangago-backup-cache.invalid${target.pathname}${search}`);
    let cached = await cache.match(cacheKey);

    if (!cached) {
      let upstream;
      try {
        upstream = await fetch(upstreamUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; MangagoBackup/1.0; +https://github.com/epabafree/mangago-backup)',
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en',
          },
          redirect: 'follow',
        });
      } catch (e) {
        return text('Could not reach Mangago', 502, { ...cors, 'X-Upstream-Status': '0' });
      }
      const body = await upstream.text();
      cached = new Response(body, {
        status: upstream.status,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
          'X-Upstream-Status': String(upstream.status),
        },
      });
      if (upstream.ok) ctx.waitUntil(cache.put(cacheKey, cached.clone()));
    }

    return new Response(cached.body, {
      status: cached.status,
      headers: {
        ...cors,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Upstream-Status': cached.headers.get('X-Upstream-Status') || String(cached.status),
      },
    });
  },
};
