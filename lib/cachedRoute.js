import { NextResponse } from 'next/server';

// Last good payload per route key, held in this server instance's memory. If
// upstream (Jolpica/OpenF1) fails after a cache expiry, a warm instance can
// still answer with the previous data instead of an error.
const lastGood = new Map();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Throws unless the upstream response is OK, so a failed fetch can never be
// mistaken for "no data" and cached.
export async function okJson(res, label = 'upstream') {
  if (!res || !res.ok) throw new HttpError(502, `${label} responded ${res?.status ?? 'with no response'}`);
  return res.json();
}

/**
 * Run `compute` and respond with CDN-friendly cache headers.
 *  - success: `s-maxage` (Vercel CDN fresh window) + `stale-while-revalidate`
 *    (serve stale instantly, refresh in the background) + a short browser max-age.
 *  - failure: serve the last good payload if this instance has one (short TTL),
 *    otherwise an uncached error - errors must never be stored by the CDN.
 */
export async function cachedRoute(key, { sMaxAge, swr, browser = 60 }, compute) {
  try {
    const data = await compute();
    lastGood.set(key, data);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': `public, max-age=${browser}, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
      },
    });
  } catch (err) {
    console.error(`[${key}]`, err);
    if (lastGood.has(key)) {
      return NextResponse.json(lastGood.get(key), {
        headers: { 'Cache-Control': 'public, max-age=0, s-maxage=30' },
      });
    }
    return NextResponse.json(
      { error: err.status === 404 ? err.message : 'Failed to fetch data' },
      { status: err.status === 404 ? 404 : 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export const DAY = 86400;
export const WEEK = 7 * DAY;
