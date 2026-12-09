// Tiny client-side cache for this app's own /api routes. Keeps successful
// responses in memory (and sessionStorage, so a reload is instant too) so
// navigating between pages doesn't refetch and flash "Loading...". Concurrent
// callers share one request, and if a refetch fails a stale copy is used.
const memory = new Map(); // url -> { data, at }
const inflight = new Map(); // url -> Promise

const read = (url) => {
  if (memory.has(url)) return memory.get(url);
  try {
    const raw = typeof window !== 'undefined' && window.sessionStorage.getItem(`api:${url}`);
    if (raw) {
      const entry = JSON.parse(raw);
      memory.set(url, entry);
      return entry;
    }
  } catch {}
  return null;
};

const write = (url, data) => {
  const entry = { data, at: Date.now() };
  memory.set(url, entry);
  try {
    window.sessionStorage.setItem(`api:${url}`, JSON.stringify(entry));
  } catch {} // quota exceeded / unavailable - memory copy is enough
};

export function fetchJson(url, ttlMs = 5 * 60 * 1000) {
  const cached = read(url);
  if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.data);
  if (inflight.has(url)) return inflight.get(url);

  const request = fetch(url)
    .then(async (res) => {
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = await res.json();
      write(url, data);
      return data;
    })
    .catch((err) => {
      if (cached) return cached.data; // stale beats an error screen
      throw err;
    })
    .finally(() => inflight.delete(url));

  inflight.set(url, request);
  return request;
}
