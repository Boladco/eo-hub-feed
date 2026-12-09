// IDEX official exhibitor portal (ezone.idexuae.ae): the same public JSON the exhibitor list
// on idexuae.ae loads. Every list is paged 40 at a time; "-1" means "all exhibitors".
import { json } from './http.mjs';

const BASE = 'https://ezone.idexuae.ae';
export const EVENT = Number(process.env.IDEX_EVENT_ID || 9); // IDEX 2027

/** Walk every page of a list. A page the server fails on is skipped and reported, not fatal. */
async function pages(path, log) {
  const out = [], failed = [];
  let page = 1, last = null, misses = 0;
  // the page count comes with any page that works: until one does, keep asking (at most 4 failures in a row)
  while (last === null ? misses < 4 : page <= last) {
    const sep = path.includes('?') ? '&' : '?';
    try {
      const j = await json(`${BASE}${path}${sep}page=${page}`);
      out.push(...(j.data || []));
      last = j.meta?.last_page ?? page; misses = 0;
    } catch (e) {
      failed.push(page); misses++;
    }
    page++;
  }
  if (failed.length) log(`  ! ${path}: pages ${failed.join(', ')} failed on the server and were skipped`);
  // failures past the real end were only probes
  return { items: out, failed: last === null ? failed : failed.filter(p => p <= last) };
}

export async function scrapeIdex(log = console.log) {
  log('IDEX: exhibitors');
  const ex = await pages(`/exhibitors-list-json/${EVENT}/?event_id=${EVENT}&orderby=name&tag=_all_&search=&start=`, log);
  log(`  ${ex.items.length} exhibitors`);

  log('IDEX: products');
  const pr = await pages(`/exhibitors-list-ex-products-json/${EVENT}/-1`, log);
  log(`  ${pr.items.length} products`);

  log('IDEX: brochures');
  const br = await pages(`/exhibitors-list-ex-brochures-json/${EVENT}/-1`, log);
  log(`  ${br.items.length} brochures`);

  log('IDEX: press releases');
  const ps = await pages(`/exhibitors-list-ex-press-releases-json/${EVENT}/-1`, log);
  log(`  ${ps.items.length} press releases`);

  return { exhibitors: ex.items, products: pr.items, brochures: br.items, press: ps.items, failed: { exhibitors: ex.failed, products: pr.failed, brochures: br.failed, press: ps.failed } };
}

/** Documents attached to one product (spec sheets): only asked for products that have some. */
export async function productDocs(productId) {
  try { const j = await json(`${BASE}/exhibitors-list-ex-product-docs-json/${productId}`); return j.data || []; } catch { return []; }
}
