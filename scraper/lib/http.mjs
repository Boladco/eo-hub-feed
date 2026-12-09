// Polite HTTP: one identifiable user agent, a pause between requests to the same host,
// retries with backoff, and a hard timeout. Sources are public pages and feeds only.
const UA = 'Mozilla/5.0 (compatible; EOHubSync/1.0)';
const GAP_MS = Number(process.env.SCRAPE_GAP_MS || 700);
const last = new Map();

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pace(url) {
  const host = new URL(url).host, wait = (last.get(host) || 0) + GAP_MS - Date.now();
  last.set(host, Date.now() + Math.max(0, wait));
  if (wait > 0) await sleep(wait);
}

export async function get(url, { accept = 'application/json', tries = 3, method = 'GET', timeout = 30000 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    await pace(url);
    try {
      const res = await fetch(url, { method, headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
      if (res.ok) return res;
      err = new Error(`HTTP ${res.status} ${url}`); err.status = res.status;
      if (res.status < 500 && res.status !== 429) break; // a 4xx will not change on retry
    } catch (e) { err = e; }
    await sleep(1500 * 2 ** i);
  }
  throw err;
}

export const json = async (url, o) => (await get(url, o)).json();
export const text = async (url, o) => (await get(url, { accept: '*/*', ...o })).text();
export async function size(url) {
  try { const r = await get(url, { method: 'HEAD', tries: 2, accept: '*/*' }); return Number(r.headers.get('content-length')) || null; } catch { return null; }
}
