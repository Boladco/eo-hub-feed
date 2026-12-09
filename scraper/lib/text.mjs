// Text helpers shared by the IDEX and news scrapers.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', laquo: '«', raquo: '»', deg: '°', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß' };

export const decode = s => String(s ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);

/** HTML to plain text with paragraph breaks kept. */
export const plain = html => decode(String(html ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|h\d)>/gi, '\n\n')
  .replace(/<[^>]+>/g, ''))
  .replace(/[ \t ]+/g, ' ')
  .replace(/ *\n */g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

/** The same slugs the app was built with: "PBS GROUP, a.s." -> "pbs-group-a-s". */
export const slug = s => String(s ?? '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Legal forms and filler that the app's ids leave out ("Accurision GmbH" -> "accurision").
const LEGAL = new Set(('plc ltd limited llc l-l-c inc incorporated corp corporation co company gmbh ag kg sa s-a sas sarl spa s-p-a srl s-r-l s-r-o sro as a-s ab oy oyj bv b-v nv n-v pjsc jsc ojsc cjsc pte pvt private public fze fzco fz fzc fz-llc wll w-l-l bsc kft doo d-o-o sp z-o-o zoo lda ltda sl s-l est establishment holding holdings group-ltd').split(' '));
const FILL = new Set(['and', 'the', 'of', 'for', 'de', 'des', 'du', 'la', 'le']);

/** The app's exhibitor id for a company name: slug without the trailing legal form. */
export const exSlug = name => {
  let s = slug(String(name ?? '').replace(/\(.*?\)\s*$/, ''));
  for (let changed = true; changed;) {
    changed = false;
    for (const l of LEGAL) if (s.endsWith('-' + l)) { s = s.slice(0, -l.length - 1); changed = true; }
  }
  return s || slug(name);
};

/** A looser key for matching names spelled differently: no legal forms, no filler words, no hyphens. */
export const matchKey = name => exSlug(name).split('-').filter(w => w && !FILL.has(w) && !LEGAL.has(w)).join('');

/** First sentences up to about n characters, for a news summary. */
export const clip = (s, n = 280) => {
  s = plain(s).replace(/\s+/g, ' ');
  if (s.length <= n) return s;
  const cut = s.slice(0, n), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '));
  return end > n * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
};
