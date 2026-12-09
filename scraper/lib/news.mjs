// Defence news: public RSS feeds, kept only when a story names an IDEX exhibitor.
// Each item keeps the headline, a short summary and the link to the original article.
import { text } from './http.mjs';
import { plain, clip, slug } from './text.mjs';

export const FEEDS = [
  ['Naval News', 'https://www.navalnews.com/feed/'],
  ['Breaking Defense', 'https://breakingdefense.com/feed/'],
  ['Defense News', 'https://www.defensenews.com/arc/outboundfeeds/rss/'],
  ['EDR Magazine', 'https://www.edrmagazine.eu/feed'],
  ['European Defence Industry', 'https://defence-industry.eu/feed/'],
  ['Army Technology', 'https://www.army-technology.com/feed/'],
  ['Airforce Technology', 'https://www.airforce-technology.com/feed/'],
  ['Naval Technology', 'https://www.naval-technology.com/feed/'],
  ['The Aviationist', 'https://theaviationist.com/feed/'],
];

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim() : '';
};

export function parseRss(xml) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([it]) => ({
    title: plain(tag(it, 'title')),
    url: plain(tag(it, 'link')) || (it.match(/<guid[^>]*>([^<]+)</i) || [])[1] || '',
    date: tag(it, 'pubDate') || tag(it, 'dc:date'),
    body: tag(it, 'description') || tag(it, 'content:encoded'),
  })).filter(i => i.title && /^https?:\/\//.test(i.url));
}

// Single words that are company names but also ordinary words in a headline.
const COMMON = new Set(('Global Defence Defense Systems Security Technologies Technology Solutions Group International Industries Engineering Aerospace Dynamics Marine Naval Army Navy Air Force Space Systems Electronics Advanced Integrated Strategic Tactical Digital Vision Shield Falcon Eagle Phoenix Titan Atlas Delta Alpha Apex Summit Vector Orbit Horizon Sentinel Guardian Venture Unity Fusion Nexus Prime Elite Pioneer Precision Quantum Spectrum Matrix Edge Insight Endurance Patriot Liberty Victory Spirit Ministry Council Agency Authority').split(' '));

/** Name patterns for each exhibitor: the name without its legal form, matched as whole words, case as written. */
export function matcher(exhibitors) {
  const pats = [];
  for (const e of exhibitors) {
    const names = new Set([e.name, e.nm].filter(Boolean).map(n => n.replace(/\s*\(.*?\)\s*$/, '').replace(/[,.]?\s+(PLC|Plc|plc|Ltd\.?|LTD|Limited|LIMITED|LLC|L\.L\.C\.?|Inc\.?|Corp\.?|Corporation|GmbH|Gmbh|GMBH|AG|S\.?A\.?S?|S\.p\.A\.?|SpA|S\.r\.l\.?|s\.r\.o\.?|a\.s\.|A\/S|AB|Oy|B\.V\.|N\.V\.|PJSC|JSC|FZE|FZCO|FZ-LLC|Pte\.? Ltd\.?|Pvt\.? Ltd\.?|Co\.,? Ltd\.?|Company)$/, '').trim()));
    for (const n of names) {
      const words = n.split(/\s+/);
      if (n.length < 4 || (words.length === 1 && (n.length < 5 && n !== n.toUpperCase() || COMMON.has(n)))) continue;
      pats.push([e.id, new RegExp(`(^|[^\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'u')]);
    }
  }
  return text => [...new Set(pats.filter(([, re]) => re.test(text)).map(([id]) => id))];
}

export async function scrapeNews(exhibitors, log = console.log) {
  const find = matcher(exhibitors), out = [];
  for (const [source, url] of FEEDS) {
    try {
      const items = parseRss(await text(url, { timeout: 20000 }));
      let kept = 0;
      for (const i of items) {
        const summary = clip(i.body), ids = find(`${i.title} ${summary}`);
        if (!ids.length) continue;
        const when = new Date(i.date);
        out.push({ id: `${slug(source)}-${slug(i.title).slice(0, 60)}`, headline: i.title, summary, source, url: i.url, publishedAt: isNaN(when) ? null : when.toISOString(), exhibitorIds: ids });
        kept++;
      }
      log(`  ${source}: ${items.length} stories, ${kept} name an exhibitor`);
    } catch (e) { log(`  ! ${source}: ${e.message}`); }
  }
  return out;
}

/** IDEX press releases from the exhibitors themselves, as news items. */
export function pressNews(press, exIdOf) {
  return press.filter(p => p.is_published !== 0).map(p => {
    const link = (String(p.description || '').match(/href="(https?:\/\/[^"]+)"/) || [])[1];
    const when = new Date(String(p.press_release_date || p.publish_date || p.created_at).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(p.created_at) ? '' : 'Z'));
    return {
      id: `idex-press-${p.id}`, headline: plain(p.title), summary: clip(p.excerpt || p.description), source: `${p.event_exhibitor_name} (IDEX press release)`,
      url: link || 'https://www.idexuae.ae/en/why-exhibit/exhibitor-list', publishedAt: isNaN(when) ? null : when.toISOString(),
      exhibitorIds: [exIdOf(p.event_exhibitor_id, p.event_exhibitor_name)],
    };
  });
}
