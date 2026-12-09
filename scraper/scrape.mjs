#!/usr/bin/env node
// EO Hub content scraper.
//   node scraper/scrape.mjs [--out feed] [--prev <feed url or folder>] [--cache <raw.json>]
// Scrapes IDEX (exhibitors, products, brochures, press releases) and defence news, converts
// them to the app's own data format, and writes feed/patch.json: only what is new or changed
// compared with the data built into the app (web/data). The app downloads it in the background.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scrapeIdex, productDocs, EVENT } from './lib/idex.mjs';
import { scrapeNews, pressNews } from './lib/news.mjs';
import { plain, exSlug, matchKey } from './lib/text.mjs';
import { json, size } from './lib/http.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.resolve(arg('--out', path.join(ROOT, 'feed')));
const PREV = arg('--prev', process.env.EO_FEED_URL || OUT);
const CACHE = arg('--cache');
const log = (...a) => console.log(...a);
const NEWS_DAYS = 120;

/* ---------- what the app already ships with ---------- */
function baseline() {
  const W = { window: {} }; W.window.window = W.window; vm.createContext(W);
  for (const f of ['idex.js', 'idex-products.js', 'brochures.js', 'logos.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'web/data', f), 'utf8'), W);
  const w = W.window;
  return { show: w.SHOWS.idex, products: w.IDEX_PRODUCTS, brochures: w.BROCHURES, logos: w.LOGOS };
}

/* ---------- the last published feed: brochures and news are kept across runs ---------- */
async function previous() {
  const local = dir => { const r = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } }; return { patch: r('patch.json'), state: r('state.json') || {} }; };
  if (!/^https?:/.test(PREV)) return local(PREV);
  try {
    const base = PREV.replace(/[^/]*$/, '');
    const m = await json(base + 'manifest.json'), [patch, state] = await Promise.all([json(base + m.patch), json(base + 'state.json').catch(() => ({}))]);
    return { patch, state };
  } catch { return local(OUT); } // nothing published yet (first run): start from the feed kept in the repository
}

// IDEX tag groups -> the app's eight capability areas
const AREA = {
  'Air Vehicles and Systems': 'air-air-defence', 'C4ISR': 'c4isr-ew', 'ISTAR': 'c4isr-ew', 'Electronic Warfare Systems': 'c4isr-ew', 'Radar Systems': 'c4isr-ew',
  'Electro-Optic Systems': 'c4isr-ew', 'Space': 'c4isr-ew', 'Emerging and Disruptive Technologies': 'cyber-ai-data', 'Land Vehicles and Systems': 'land-systems',
  'Ships, Vessels and Naval Systems': 'naval-maritime', 'Unmanned systems': 'unmanned-autonomous', 'Weapons and Ordnance': 'weapons-fire-control',
  'NBC/CBRN Defence Systems': 'cbrne-force-protection', 'Homeland/Internal Security Equipment': 'cbrne-force-protection', 'Personal Equipment': 'cbrne-force-protection',
};

const img = m => m && (m.webp_full || m.url || m.fullpath) || null;
const day = s => s ? String(s).slice(0, 10) : null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const t0 = Date.now(), base = baseline(), prev = await previous();
  log(`Baseline: ${base.show.exhibitors.length} exhibitors, ${base.products.length} products, ${base.brochures.length} brochures, ${base.show.news.length} news`);

  const raw = CACHE && fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : await scrapeIdex(log);
  if (CACHE && !fs.existsSync(CACHE)) fs.writeFileSync(CACHE, JSON.stringify(raw));
  const tags = await json(`https://ezone.idexuae.ae/exhibitors-list-json/${EVENT}/tags`).catch(() => prev.state.tags || null);
  const tagById = new Map(); if (tags) for (const t of [...(tags.parents || []), ...(tags.children || []), ...(tags.under_others || [])]) tagById.set(t.id, t);
  const parentOf = t => t?.parent_tag_id ? tagById.get(t.parent_tag_id)?.title : t?.title;

  /* ---------- exhibitors: IDEX id -> the app's id ---------- */
  const baseEx = new Map(base.show.exhibitors.map(e => [e.id, e]));
  const learned = new Map(Object.entries(prev.state.exIds || {}).map(([k, v]) => [+k, v]));
  const baseProdC = new Map(base.products.map(p => [p.id, p.c]));
  for (const p of raw.products) if (baseProdC.has(p.id)) learned.set(p.event_exhibitor_id, baseProdC.get(p.id));
  const byKey = new Map(); for (const e of base.show.exhibitors) { byKey.set(matchKey(e.id), e.id); byKey.set(matchKey(e.name), e.id); }
  const taken = new Set(learned.values());
  const exIdOf = (id, name) => {
    if (learned.has(id)) return learned.get(id);
    let v = exSlug(name);
    if (!baseEx.has(v)) {
      const k = matchKey(name);
      v = byKey.get(k) || (() => { // "Airbus" -> "airbus-defence-space": one unclaimed app exhibitor whose name starts the same way
        if (k.length < 5) return null;
        const c = base.show.exhibitors.filter(e => !taken.has(e.id) && (matchKey(e.id).startsWith(k) || k.startsWith(matchKey(e.id))));
        return c.length === 1 ? c[0].id : null;
      })() || exSlug(name);
    }
    learned.set(id, v); taken.add(v); return v;
  };

  const exAdd = [], exUpd = [];
  for (const e of raw.exhibitors) {
    const id = exIdOf(e.id, e.name), b = baseEx.get(id);
    const stands = [e.stand, e.stand_outdoor].filter(Boolean).map(String);
    const pavilion = e.event_classification_name && !/^individual$/i.test(e.event_classification_name) ? e.event_classification_name : null;
    const logoUrl = base.logos[id] ? null : img(e.logo);
    if (b) {
      const u = { id };
      if (stands.length && !same(stands, b.stands)) u.stands = stands;
      if (pavilion && pavilion !== b.pavilion) u.pavilion = pavilion;
      if (logoUrl) u.logoUrl = logoUrl;
      if (Object.keys(u).length > 1) exUpd.push(u);
      continue;
    }
    const caps = new Map();
    for (const t of e.exhibitor_tags || []) { const tg = tagById.get(t.tag_id); if (!tg) continue; const a = AREA[parentOf(tg)] || 'other'; (caps.get(a) || caps.set(a, []).get(a)).push(tg.title.trim()); }
    exAdd.push({
      id, name: e.name.trim(), adexName: null, countryCode: e.country?.code || null, city: null, stands, pavilion,
      categories: [...caps.keys()].filter(a => a !== 'other'), capabilities: [...caps].map(([category, items]) => ({ category, items: [...new Set(items)] })),
      description: plain(e.description_online || e.description) || null, website: e.website || null, logoUrl, official: true,
    });
  }
  log(`Exhibitors: ${exAdd.length} new, ${exUpd.length} with new stand/pavilion/logo`);

  /* ---------- products ---------- */
  const exName = new Map(raw.exhibitors.map(e => [e.id, e.name]));
  const baseProd = new Map(base.products.map(p => [p.id, p]));
  // the app's own product texts were edited by hand: an existing product is only replaced once its
  // exhibitor changes it on IDEX after the first run (fingerprints of the official text, run to run)
  const hash = s => crypto.createHash('sha1').update(s).digest('base64').slice(0, 12);
  const fp = prev.state.fp || {}, fpNext = {}, edited = new Set(prev.patch?.products?.upsert?.filter(o => baseProd.has(o.id)).map(o => o.id) || []);
  const prodAdd = [];
  for (const p of raw.products) {
    if (p.is_published === 0 || p.is_approved === 0) continue;
    const c = exIdOf(p.event_exhibitor_id, p.event_exhibitor_name || exName.get(p.event_exhibitor_id) || ''), tagT = (p.tags || []).map(t => t.title.trim());
    const o = { id: p.id, c, t: plain(p.title), d: plain(p.description), tags: tagT, g: [...new Set((p.tags || []).map(t => t.parent_name || parentOf(tagById.get(t.id))).filter(Boolean))], n: p.is_new_launch ? 1 : 0, y: p.production_year || null };
    const b = baseProd.get(p.id), h = hash(JSON.stringify([o.t, o.d, o.tags]));
    fpNext[p.id] = h;
    if (b && !edited.has(p.id) && (fp[p.id] ?? h) === h) continue; // unchanged since we first saw it
    if (b) { o.t = o.t || b.t; edited.add(p.id); }
    if (!b || !b.ph) o.img = img(p.photo); else o.ph = b.ph;
    if (b?.im) o.im = b.im;
    prodAdd.push(o);
  }
  const prodIds = new Set(raw.products.map(p => p.id));
  const prodGone = raw.failed.products.length ? [] : base.products.filter(p => !prodIds.has(p.id)).map(p => p.id);
  log(`Products: ${prodAdd.length} new or changed, ${prodGone.length} withdrawn`);

  /* ---------- brochures: product documents + exhibitor brochures ---------- */
  const baseBro = new Set(base.brochures.map(b => b.id)), docs = prev.state.docs || {};
  const prodById = new Map(raw.products.map(p => [p.id, p]));
  const want = raw.products.filter(p => p.product_documents_count > 0 && docs[p.id]?.u !== p.updated_at);
  log(`Brochures: reading documents of ${want.length} products`);
  for (const p of want) docs[p.id] = { u: p.updated_at, d: (await productDocs(p.id)).map(d => ({ id: d.id, mime: d.mime_type, url: d.url || d.fullpath, title: d.title, at: d.created_at })) };
  const broMap = new Map((prev.patch?.brochures || []).map(b => [b.id, b]));
  const sizes = prev.state.sizes || {};
  const addBro = async (id, c, p, t, url, who, at) => {
    if (baseBro.has(id) || !url) return;
    sizes[id] ??= await size(url);
    broMap.set(id, { id, c, p, t, f: url, dn: `${who} - ${t}.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), b: sizes[id], n: null, th: null, s: 'idex', d: day(at), remote: 1 });
  };
  for (const [pid, { d }] of Object.entries(docs)) {
    const p = prodById.get(+pid); if (!p) continue;
    const c = exIdOf(p.event_exhibitor_id, p.event_exhibitor_name);
    for (const x of d) if (/pdf/i.test(x.mime)) await addBro('x' + x.id, c, p.id, plain(p.title), x.url, p.event_exhibitor_name, x.at);
  }
  for (const b of raw.brochures) {
    if (b.is_published === 0) continue;
    const doc = b.document || {}; if (doc.mime_type && !/pdf/i.test(doc.mime_type)) continue;
    await addBro('x' + doc.id, exIdOf(b.event_exhibitor_id, b.event_exhibitor_name), null, plain(b.title).replace(/^Brochure:\s*/i, ''), doc.url || b.document_fullpath, b.event_exhibitor_name, b.created_at);
  }
  // extra product pictures from the documents
  const pics = new Map(); for (const [pid, { d }] of Object.entries(docs)) { const u = d.filter(x => /^image\//.test(x.mime)).map(x => x.url); if (u.length) pics.set(+pid, u); }
  for (const o of prodAdd) if (pics.has(o.id) && !o.im) o.imgs = pics.get(o.id);
  const brochures = [...broMap.values()];
  log(`Brochures: ${brochures.length} not in the app${raw.failed.brochures.length ? ` (IDEX brochure list pages ${raw.failed.brochures.join(', ')} failed; earlier runs' brochures kept)` : ''}`);

  /* ---------- news ---------- */
  const allEx = [...base.show.exhibitors, ...exAdd];
  log('News:');
  const fresh = [...pressNews(raw.press, exIdOf), ...await scrapeNews(allEx, log)];
  const baseNews = new Set(base.show.news.map(n => n.url)), cutoff = Date.now() - NEWS_DAYS * 864e5;
  const newsMap = new Map((prev.patch?.news || []).map(n => [n.url, n]));
  for (const n of fresh) if (!baseNews.has(n.url)) newsMap.set(n.url, n);
  const news = [...newsMap.values()].filter(n => !n.publishedAt || Date.parse(n.publishedAt) > cutoff).sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
  log(`News: ${news.length} stories about exhibitors (last ${NEWS_DAYS} days)`);

  /* ---------- write ---------- */
  const patch = { schema: 1, show: 'idex', exhibitors: { add: exAdd, update: exUpd }, products: { upsert: prodAdd, remove: prodGone }, brochures, news };
  const body = JSON.stringify(patch), sha256 = crypto.createHash('sha256').update(body).digest('hex');
  fs.mkdirSync(OUT, { recursive: true });
  const old = fs.existsSync(path.join(OUT, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')) : null;
  const changed = !old || old.sha256 !== sha256;
  const manifest = {
    schema: 1, version: changed ? new Date().toISOString() : old.version, checkedAt: new Date().toISOString(), patch: 'patch.json', sha256, bytes: Buffer.byteLength(body),
    counts: { newExhibitors: exAdd.length, updatedExhibitors: exUpd.length, products: prodAdd.length, removedProducts: prodGone.length, brochures: brochures.length, news: news.length },
    sources: { idexEvent: EVENT, failedPages: raw.failed },
  };
  fs.writeFileSync(path.join(OUT, 'patch.json'), body);
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify({ exIds: Object.fromEntries(learned), docs, sizes, tags, fp: fpNext }));
  log(`\n${changed ? 'New version' : 'No changes'}: ${(manifest.bytes / 1024).toFixed(0)} KB patch in ${path.relative(process.cwd(), OUT) || '.'} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}

main().catch(e => { console.error(e); process.exit(1); });
