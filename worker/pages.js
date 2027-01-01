// What a page says before any JavaScript runs: its head (title, link preview, structured data) and a short readable
// summary, which the app then replaces. Pure functions; worker/index.js fetches the data and caches the result.
import { NAME, GAME, REPOSITORY, DISCORD } from '../site/config.js';
import { link, pathOf, parseRoute, coins, price, change, count, percent, isThin } from '../site/lib.js';
import { questions } from '../site/faq.js';

const HONEST = 'Play money, fan project, not affiliated with Riot Games.';
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Names come from strangers: safe as text and inside quoted attributes, control characters dropped. */
export const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '').replace(/[&<>"']/g, (c) => ESC[c]);
/** Data inside a <script>: no '<' at all, so nothing can close the tag. */
export const inScript = (v) => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const a = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;
const list = (items) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const today = (x) => (x.change24h == null ? '' : `, ${change(x.change24h).words} today`);

const PHASE = {
  soon: (m) => `The IPO opens on ${date(m.dates.ipoStart)}.`,
  ipo: (m) => `The IPO is on: invest coins in players until ${date(m.dates.ipoEnd)}.`,
  closed: (m) => `The IPO is over. Trading opens on ${date(m.dates.open)}.`,
  live: (m) => { const c = m.checkpoints.find((x) => !x.closed); return c ? `Trading is open. ${c.name} closes on ${date(c.closesAt)}.` : 'Trading is open.'; },
  ended: () => 'The season is over. The final prices and leaderboard are in.',
};
const movers = (m) => { const top = m.phase === 'live' ? m.stocks.filter((s) => s.price && s.change24h).sort((x, y) => Math.abs(y.change24h) - Math.abs(x.change24h)).slice(0, 5) : []; return top.length ? `<h2>Biggest movers today</h2>${list(top.map((s) => `${a(link('player', s.id), s.name)}: ${price(s.price)} coins${today(s)}`))}` : ''; };
const IMAGE = `/og${GAME}.png`, HOW = a(link('how'), 'How it works');

/** { status, title, description, body, crumbs, image, noindex, faq, site } for one address. `data` is what the route needs. */
export function describe(route, { market: m, boards: b, profile: p, recap: r }) {
  const start = coins(m.rules.startCash), stocks = new Map(m.stocks.map((s) => [s.id, s])), teams = new Map(m.teams.map((t) => [t.id, t]));
  if (route.page === 'front') {
    const line = 'The stock market for esports fans: buy the pros you believe in, short the ones you don’t, all with free fake coins.';
    return { title: `${NAME}: the play-money stock market for esports fans`, description: `${line} Now playing: Valorant. ${HONEST}`, image: '/og/front.png', site: true,
      body: `<h1>Fake coins. Real opinions.</h1><p>${line}</p><h2>${a(link(), 'Valorant')}</h2><p>${esc(PHASE[m.phase](m))} Everyone starts with ${start} coins.</p>${movers(m)}<h2>CS2</h2><p>Coming soon.</p><p>${HONEST} ${HOW}</p>` };
  }
  if (route.page === 'home') return { title: `Valorant stock market: buy pros and teams with fake coins · ${NAME}`, description: `Get ${start} free coins, buy Valorant pros and teams, and short the hype. ${PHASE[m.phase](m)} ${HONEST}`, image: IMAGE, crumbs: [],
    body: `<h1>Buy your pros. Short the hype.</h1><p>A free stock market for Valorant esports, played with ${start} fake coins. Prices move only when fans buy and sell.</p><p>${esc(PHASE[m.phase](m))} ${HONEST}</p>${movers(m)}<h2>Teams</h2>${list(m.teams.map((t) => a(link('team', t.id), t.name)))}<p>${HOW} · ${a(link('boards'), 'Leaderboard')}</p>` };
  if (route.page === 'player' && stocks.has(route.id)) {
    const s = stocks.get(route.id), t = teams.get(s.team), who = t ? `${s.name} plays Valorant for ${t.name}${t.region ? ` (${t.region})` : ''}.` : `${s.name} is a Valorant pro without a team right now.`;
    const at = m.phase === 'soon' ? PHASE.soon(m) : s.price == null ? `Fans have invested ${coins(s.pledged)} coins in the IPO so far.` : m.phase === 'live' ? `Price now: ${price(s.price)} coins${today(s)}.` : `${m.phase === 'ended' ? 'Final' : 'Opening'} price: ${price(s.price)} coins.`;
    const more = m.phase !== 'live' || s.price == null ? '' : `<p>${count(s.holders, 'fan holds', 'fans hold')} shares${s.shorted > 0.0005 ? `, and ${percent(s.shorted)} of shares are shorted` : ''}.${s.openPrice ? ` The season opened at ${price(s.openPrice)}.` : ''}${isThin(s) ? ' Thinly held.' : ''}</p>`;
    return { title: `${s.name} stock · ${NAME}`, description: `${who} ${at} Buy or short ${s.name} with free coins. ${HONEST}`, image: `/og${link('player', s.id)}.png`, crumbs: [...(t ? [[t.name, link('team', t.id)]] : []), [s.name, link('player', s.id)]],
      body: `<h1>${esc(s.name)}</h1><p>${esc(who)}</p><p>${esc(at)}</p>${more}${t ? `<p>Team: ${a(link('team', t.id), t.name)}</p>` : ''}<p>${HONEST} ${HOW}</p>` };
  }
  if (route.page === 'team' && teams.has(route.id)) {
    const t = teams.get(route.id), five = t.players.map((id) => stocks.get(id)).filter(Boolean);
    const at = m.phase === 'soon' ? PHASE.soon(m) : t.level == null || m.phase === 'ipo' ? `Fans have invested ${coins(t.pledged)} coins in its players so far.` : `Team level: ${price(t.level)}${m.phase === 'live' ? today(t) : ''}. It started at 100 and follows its players’ prices.`;
    return { title: `${t.name} stock and roster · ${NAME}`, description: `Buy all of ${t.name} at once${five.length ? `: ${five.map((s) => s.name).join(', ')}` : ''}. ${at} ${HONEST}`, image: `/og${link('team', t.id)}.png`, crumbs: [[t.name, link('team', t.id)]],
      body: `<h1>${esc(t.name)}</h1><p>${esc([t.region && `Region: ${t.region}.`, at].filter(Boolean).join(' '))}</p>${five.length ? `<h2>Players</h2>${list(five.map((s) => `${a(link('player', s.id), s.name)}${s.price != null ? `: ${price(s.price)} coins` : ''}`))}` : '<p>No players confirmed yet.</p>'}<p>Buying a team splits your coins equally over its players. ${HONEST} ${HOW}</p>` };
  }
  if (route.page === 'boards') {
    // no names here: these are people's Discord names, and this page is meant for search engines
    const c = b?.checkpoint, best = c?.rows[0], done = (b?.closed || []).map((x) => x.name), say = m.phase === 'ended' ? 'The season is over and the final leaderboard is in.' : c ? `${c.name} is being played now and closes on ${date(c.closesAt)}. The biggest gain wins it.${best?.score > 0 ? ` The leader is ${change(best.score).words}.` : ''}` : 'The leaderboard starts when trading opens.';
    return { title: `Valorant market leaderboard: who reads the game best? · ${NAME}`, description: `${say} Everyone starts with ${start} free coins. ${HONEST}`, image: `/og${link('boards')}.png`, crumbs: [['Leaderboard', link('boards')]],
      body: `<h1>Leaderboard</h1><p>${esc(say)}</p>${done.length ? `<p>Finished: ${esc(done.join(', '))}.</p>` : ''}<p>What counts is each player’s average over the last three days. ${HONEST} ${HOW}</p>` };
  }
  if (route.page === 'how') {
    const faq = questions(m);
    return { title: `How it works: prices, the IPO, shorting players · ${NAME}`, description: `How a play-money stock market for Valorant esports works: what moves prices, the IPO, buying teams, and shorting players. ${HONEST}`, image: IMAGE, crumbs: [['How it works', link('how')]], faq,
      body: `<h1>How it works</h1>${faq.map((x) => `<h2 id="${x.id}">${esc(x.q)}</h2>${x.a.map((t) => `<p>${esc(t)}</p>`).join('')}${x.table ? `<h3>${esc(x.table.title)}</h3><table><tr>${x.table.head.map((t, i) => `<th>${esc(x.table.under[i] ? `${t} (${x.table.under[i]})` : t)}</th>`).join('')}</tr>${x.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>${x.table.notes.map((t) => `<p>${esc(t)}</p>`).join('')}` : ''}`).join('')}<p>${a(link(), 'To the players')}</p>` };
  }
  if (route.page === 'portfolio') return { title: `Portfolio · ${NAME}`, description: `Your coins, your players and your shorts. ${HONEST}`, noindex: true, image: IMAGE, body: `<h1>Portfolio</h1><p>Log in to see your coins and players. You can look around without logging in.</p><p>${a(link(), 'To the market')}</p>` };
  if (route.page === 'profile' && p) return { title: `${p.name} · ${NAME}`, description: `Plays the Valorant market with play money${p.rank && ['live', 'ended'].includes(m.phase) ? `: #${p.rank} this season, ${change(p.score).words}` : ''}. ${HONEST}`, noindex: true, image: IMAGE, body: `<h1>${esc(p.name)}</h1><p>Plays the Valorant market with play money.</p>` };
  if (route.page === 'recap') return r // a private one says nothing, not even whether it exists
    ? { title: `${r.name}’s ${r.checkpoint.name} recap · ${NAME}`, description: `${r.gain < 0 ? '−' : '+'}${percent(Math.abs(r.gain))}${r.rank ? `, #${r.rank} of ${coins(r.of)}` : ''} in the Valorant market. ${HONEST}`, noindex: true, image: `/og${link('recap', route.id)}.png`, body: `<h1>${esc(r.name)}: ${esc(r.checkpoint.name)} recap</h1><p>Finished ${change(r.gain).words}${r.rank ? `, #${r.rank} of ${coins(r.of)}` : ''}.</p>` }
    : { title: `Recap · ${NAME}`, description: `A checkpoint recap from the Valorant market. ${HONEST}`, noindex: true, image: IMAGE, body: '<h1>Recap</h1><p>This one is private, or it doesn’t exist.</p>' };
  return { status: 404, title: `Page not found · ${NAME}`, description: HONEST, noindex: true, image: '/og/front.png', body: `<h1>Wrong site</h1><p>Nothing here. The link may be old, or the name changed.</p><p>${a(link(), 'Back to the market')}</p>` };
}

/** The app's HTML (site/index.html) with the site's name and the game's address filled in. */
const MARK = NAME.replace(/^(\S+)\s*(.*)$/, (_, first, rest) => `<span class="wordmark"><b>${esc(first)}</b> <span>${esc(rest)}</span></span>`);
export const dress = (shell) => shell.replaceAll('%MARK%', () => MARK).replaceAll('%NAME%', () => esc(NAME)).replaceAll('%GAME%', () => esc(GAME)).replaceAll('%DISCORD%', () => esc(DISCORD));
/** Put a described page into the app's HTML. */
export function render(shell, route, page, origin, now) {
  const canonical = origin + (page.status === 404 ? '/' : pathOf(route)), image = `${origin}${page.image}?v=${Math.floor(now / 6e5)}`; // chat apps keep an image by its address: a new one every ten minutes
  const ld = (type, rest) => ({ '@context': 'https://schema.org', '@type': type, ...rest });
  const data = [
    page.site && ld('WebSite', { name: NAME, url: `${origin}/`, description: `The play-money stock market for esports fans. ${HONEST}`, inLanguage: 'en' }),
    page.crumbs && ld('BreadcrumbList', { itemListElement: [[NAME, '/'], ['Valorant', link()], ...page.crumbs].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin + path })) }),
    page.faq && ld('FAQPage', { mainEntity: page.faq.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a.join(' ') } })) }),
  ].filter(Boolean);
  const meta = (key, name, v) => `<meta ${key}="${name}" content="${esc(v)}">`;
  const head = [`<title>${esc(page.title)}</title>`, meta('name', 'description', page.description), page.noindex ? meta('name', 'robots', 'noindex') : `<link rel="canonical" href="${esc(canonical)}">`,
    meta('property', 'og:site_name', NAME), meta('property', 'og:type', 'website'), meta('property', 'og:title', page.title), meta('property', 'og:description', page.description), meta('property', 'og:url', canonical),
    meta('property', 'og:image', image), meta('property', 'og:image:type', 'image/png'), meta('property', 'og:image:width', '1200'), meta('property', 'og:image:height', '630'), meta('property', 'og:image:alt', page.title),
    meta('name', 'twitter:card', 'summary_large_image'), meta('name', 'twitter:title', page.title), meta('name', 'twitter:description', page.description), meta('name', 'twitter:image', image),
    ...data.map((d) => `<script type="application/ld+json">${inScript(d)}</script>`)].join('\n');
  return dress(shell).replace('<body>', () => (route.page === 'front' ? '<body class="front">' : '<body>')).replace(/<!--head-->[\s\S]*?<!--\/head-->/, () => head).replace(/<!--main-->[\s\S]*?<!--\/main-->/, () => `<div class="summary">${page.body}</div>`);
}

export const robots = (origin) => `# Everyone may read the public pages, search and answer engines included.
# Portfolios, profiles, recaps and /api/ say "noindex" themselves; blocking them here would hide that from crawlers.
User-agent: *
Disallow: /auth/
Allow: /

Sitemap: ${origin}/sitemap.xml
`;
export const sitemap = (origin, m) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['/', link(), link('how'), link('boards'), ...m.teams.map((t) => link('team', t.id)), ...m.stocks.map((s) => link('player', s.id))].map((p) => `<url><loc>${esc(origin + p)}</loc></url>`).join('\n')}
</urlset>
`;
const md = (s) => String(s).replace(/[\u0000-\u001F]/g, ' ').replace(/[\\[\]<>]/g, '\\$&');
export const llms = (origin, m) => `# ${NAME}

> A free fan game: the stock market for esports fans, played with fake coins. Now playing: Valorant. ${HONEST}

${PHASE[m.phase](m)} Season ${m.season}. Everything can be read without logging in. Prices change as fans trade, so say when you read them.

## Pages

- [Front page](${origin}/): the games
- [Valorant market](${origin}${link()}): every player and team with its current price
- [How it works](${origin}${link('how')}): the rules as questions and answers
- [Ranks](${origin}${link('boards')}): the current checkpoint and the season
- [Sitemap](${origin}/sitemap.xml): every player and team page
- [Discord server](${DISCORD}): news, talk and feedback
${REPOSITORY ? `- [Source code](${REPOSITORY})\n` : ''}
## Questions and answers

${questions(m).map((x) => `### ${x.q}\n\n${x.a.join(' ')}`).join('\n\n')}

## Teams

${m.teams.map((t) => `- [${md(t.name)}](${origin}${link('team', t.id)})`).join('\n')}

Roster data from Liquipedia, CC-BY-SA 3.0.
`;
/** '/og/valorant/player/x.png' -> { page: 'player', id: 'x' }, or null. */
export function imageRoute(path) {
  if (!path.startsWith('/og/') || !path.endsWith('.png')) return null;
  const r = path === '/og/front.png' ? parseRoute('/') : parseRoute(path.slice(3, -4));
  return ['front', 'home', 'boards', 'player', 'team', 'recap'].includes(r.page) ? r : null;
}
