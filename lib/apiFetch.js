// Server-side fetch for the external F1 APIs. Jolpica sits behind Cloudflare,
// which intermittently answers bursts / UA-less requests with an empty 403 or
// 429. Identify ourselves with a User-Agent and retry those with backoff
// (honouring Retry-After) so callers get real data instead of an empty body.
const RETRYABLE = new Set([403, 429, 502, 503, 504]);

export async function apiFetch(url, options = {}, retries = 3) {
  let delayMs = 800;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: { 'User-Agent': 'f1-dashboard/1.0', Accept: 'application/json', ...options.headers },
    });
    if (!RETRYABLE.has(res.status) || attempt >= retries) return res;
    const retryAfter = parseInt(res.headers.get('retry-after'), 10);
    const waitMs = retryAfter ? Math.min(retryAfter, 10) * 1000 : delayMs;
    await new Promise(resolve => setTimeout(resolve, waitMs));
    delayMs *= 2;
  }
}
