// Link-preview images as SVG text, 1200x630, made to stay readable when Discord shows them 400 pixels wide.
// Pure functions: worker/painter.js turns the result into a PNG. Every name goes through say().
import { NAME } from '../site/config.js';
import { teamLook, price, coins, change, percent } from '../site/lib.js';

const W = 1200, H = 630, INK = '#0F1923', PANEL = '#1B2936', BONE = '#ECE8E1', PAPER = '#F3EFE7', RED = '#FF4655', GOLD = '#FFC24B', UP = '#5FE3C0', DOWN = '#FF8D8A', MUTED = '#B4BFBB';
/** Only letters the two fonts can draw: no control characters, emoji or scripts they lack. */
const plain = (s) => String(s ?? '').normalize('NFC').replace(/[^\u0020-\u007E\u00A1-\u024F\u1E00-\u1EFF\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u2212]/g, '').replace(/\s+/g, ' ').trim();
/** The same, safe inside XML. */
export const say = (s) => plain(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// how wide each letter is, in hundredths of the text size (space to ~), read from the font files
const WIDE = {
  disp: '23 23 43 55 46 106 52 21 29 29 45 36 24 31 23 41 49 33 49 49 49 49 49 49 49 49 24 25 32 31 32 49 86 49 48 47 49 41 40 48 50 23 47 47 40 75 50 49 47 49 48 46 40 47 47 71 48 45 41 32 41 32 47 37 32 48 50 49 50 49 28 50 51 24 26 49 25 76 50 50 50 50 35 47 31 50 46 70 46 46 39 34 22 34 49'.split(' ').map(Number),
  sans: '20 31 35 65 51 80 65 17 33 33 38 46 24 37 25 44 51 32 50 49 54 49 49 45 49 48 32 27 46 46 46 48 79 58 55 54 55 51 49 54 55 25 52 56 50 63 59 55 53 53 54 52 53 55 56 78 55 55 49 38 44 38 45 47 23 49 51 49 51 49 34 50 50 24 24 49 23 76 50 50 51 51 35 46 34 50 48 70 49 46 42 36 19 36 51'.split(' ').map(Number),
};
const width = (s, font) => [...s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')].reduce((t, c) => t + (WIDE[font][c.charCodeAt(0) - 32] ?? 60), 0) / 100;
/** One line of text as large as fits: shrinks from `size` to `min`, then cuts with an ellipsis. */
function line(text, x, y, { size, min = size, max = W, font = 'disp', fill = BONE, anchor = 'start' }) {
  let s = font === 'disp' ? plain(plain(text).toUpperCase()) : plain(text);
  const px = Math.max(min, Math.min(size, Math.floor(max / (width(s, font) || 1))));
  while (s.length > 1 && width(s, font) * px > max) s = `${s.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  return `<text x="${x}" y="${y}" font-family="${font === 'disp' ? 'Anton' : 'Barlow Semi Condensed'}" font-weight="${font === 'disp' ? 400 : 700}" font-size="${px}" fill="${fill}" text-anchor="${anchor}">${say(s)}</text>`;
}
const box = (x, y, w, h, fill) => `<path fill="${fill}" d="M${x} ${y}h${w}v${h}h${-w}Z"/>`;
const coin = (x, y, r, a = GOLD, b = '#7A4F00') => `<path fill="${a}" d="M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z"/><path fill="${b}" d="M${x} ${y - r * 0.47}L${x + r * 0.47} ${y}L${x} ${y + r * 0.47}L${x - r * 0.47} ${y}Z"/>`;
const PATTERNS = ['<path d="M-30 60L0 0h12L-18 60ZM0 60L30 0h12L12 60ZM30 60L60 0h12L42 60ZM60 60L90 0h12L72 60Z" fill="#0F1923" fill-opacity=".08"/>', '<circle cx="18" cy="18" r="5" fill="#0F1923" fill-opacity=".13"/><circle cx="48" cy="48" r="5" fill="#0F1923" fill-opacity=".13"/>', '<path d="M0 30L30 0H60L0 60ZM60 30V60H30Z" fill="#0F1923" fill-opacity=".08"/>', '<path d="M0 0h5v60H0ZM30 0h5v60h-5Z" fill="#0F1923" fill-opacity=".1"/>'];
/** The team's coloured block with its pattern and big faint letters. */
function block(id, x, y, w, h, teamName, letters) {
  const l = teamLook(teamName);
  return `<clipPath id="c${id}"><path d="M${x} ${y}h${w}v${h}h${-w}Z"/></clipPath><pattern id="p${id}" width="60" height="60" patternUnits="userSpaceOnUse">${PATTERNS[l.pattern]}</pattern><g clip-path="url(#c${id})">${box(x, y, w, h, l.colour)}${box(x, y, w, h, `url(#p${id})`)}<g opacity=".16">${line(l.mono, x + w + letters * 0.05, y + h + letters * 0.12, { size: letters, fill: l.on, anchor: 'end' })}</g>${l.second ? box(x, y + h - 12, w, 12, l.second) : ''}</g>`;
}
function move(x, y, size, by, after = 'today') {
  const c = change(by), up = c.dir === 'up', t = size * 0.62, n = c.text.slice(2);
  if (c.dir === 'flat') return line(`No change ${after}`, x, y, { size: size * 0.86, font: 'sans', fill: MUTED });
  const d = up ? `M${x} ${y - 2}h${t}L${x + t / 2} ${y - t}Z` : `M${x} ${y - t}h${t}L${x + t / 2} ${y - 2}Z`;
  return `<path fill="${up ? UP : DOWN}" d="${d}"/>${line(n, x + t + 12, y, { size, fill: up ? UP : DOWN })}${after ? line(after, x + t + 26 + width(n, 'disp') * size, y, { size: size * 0.7, font: 'sans', fill: MUTED }) : ''}`;
}
const HOLE = [[0.55,-0.11],[0.56,0.03],[0.95,0.32],[0.47,0.31],[0.37,0.42],[0.25,0.50],[0.11,0.55],[-0.05,0.86],[-0.18,0.53],[-0.31,0.47],[-0.42,0.37],[-0.85,0.42],[-0.55,0.11],[-0.56,-0.03],[-0.53,-0.18],[-0.47,-0.31],[-0.60,-0.67],[-0.25,-0.50],[-0.11,-0.55],[0.03,-0.56],[0.32,-0.95],[0.31,-0.47],[0.42,-0.37],[0.50,-0.25]]; // the bullet hole's jagged edge, as in style.css
/** The name with a bullet hole in its first letter, on a `back` coloured ground. */
function wordmark(x, y, size, { fill, rest = fill, back }) {
  const [first, ...more] = NAME.toUpperCase().split(' '), w = width(first, 'disp') * size, hx = x + size * 0.5, hy = y - size * 0.53, r = size * 0.21;
  return `${line(first, x, y, { size, fill })}${line(more.join(' '), x + w + size * 0.23, y, { size, fill: rest })}<path fill="${back}" d="M${HOLE.map(([a, b]) => `${(hx + a * r).toFixed(1)} ${(hy + b * r).toFixed(1)}`).join('L')}Z"/>`;
}
const frame = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${box(0, 0, W, H, INK)}${body}
${box(0, 556, W, 74, RED)}${wordmark(42, 611, 48, { fill: INK, back: RED })}${line('Play money. Fan project, not affiliated with Riot Games', 1160, 606, { size: 33, font: 'sans', fill: INK, anchor: 'end', max: 730 })}</svg>`;

function graph(points, base, x, y, w, h) {
  const all = points.filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])), step = Math.max(1, Math.ceil(all.length / 80)), pts = all.filter((_, i) => i % step === 0 || i === all.length - 1);
  if (pts.length < 2) return '';
  const v = pts.map((p) => p[1]).concat(base ?? []), hi0 = Math.max(...v), lo0 = Math.min(...v), pad = Math.max((hi0 - lo0) * 0.1, hi0 * 0.01), hi = hi0 + pad, lo = lo0 - pad, t0 = pts[0][0], t1 = pts.at(-1)[0];
  const X = (t) => (x + ((t - t0) / (t1 - t0 || 1)) * w).toFixed(1), Y = (p) => (y + ((hi - p) / (hi - lo)) * h).toFixed(1), d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
  return `${base != null ? `<path d="M${x} ${Y(base)}h${w}" stroke="${MUTED}" stroke-width="3" stroke-dasharray="12 9"/>` : ''}<path d="${d}" fill="none" stroke="${BONE}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(t1)}" cy="${Y(pts.at(-1)[1])}" r="14" fill="${GOLD}" stroke="${INK}" stroke-width="5"/>`;
}

/** A player or a team. */
export function assetImage({ kind, x, teamName, phase, points }) {
  const team = kind === 'team', now = team ? x.level : x.price, ipo = phase === 'soon' || phase === 'ipo' || now == null;
  return frame(`${block('a', 0, 0, W, 300, teamName, 400)}
${line(team ? `Team · ${x.region ?? 'Valorant'}` : [teamName, x.region].filter(Boolean).join(' · ') || 'Valorant pro', 40, 76, { size: 50, min: 40, max: 900, font: 'sans', fill: teamLook(teamName).on })}
${line(plain(x.name) || (team ? 'Team' : 'Player'), 36, 264, { size: 184, min: 96, max: 1120, fill: teamLook(teamName).on })}
${phase === 'soon' ? line('IPO opens soon', 40, 475, { size: 120 })
    : ipo ? `${coin(88, 408, 48)}${line(coins(x.pledged), 156, 460, { size: 140, max: 1000 })}${line('coins invested so far', 42, 530, { size: 50, font: 'sans', fill: MUTED })}`
      : `${team ? '' : coin(88, 408, 48)}${line(price(now), team ? 40 : 156, 460, { size: 140, max: 480 })}${phase === 'live' ? move(42, 532, 54, x.change24h, team ? 'today, from 100' : 'today') : line(phase === 'ended' ? 'final price' : 'opening price', 42, 530, { size: 50, font: 'sans', fill: MUTED })}${graph(points || [], team ? 100 : x.openPrice, 660, 340, 480, 180)}`}`);
}

const DATE = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const inTime = (ms) => { const h = Math.max(1, Math.round(ms / 36e5)); return h >= 48 ? `${Math.round(h / 24)} days` : h === 1 ? '1 hour' : `${h} hours`; };
const banner = (big, small) => `${box(0, 0, W, 300, RED)}${line(big, 40, 172, { size: 150, min: 90, max: 1120, fill: INK })}${line(small, 42, 256, { size: 54, min: 40, max: 1110, font: 'sans', fill: INK })}`;
const paper = (title, big) => `${box(0, 300, W, 256, PAPER)}${line(title, 42, 376, { size: 56, font: 'sans', fill: INK })}${line(big, 38, 516, { size: 124, min: 80, max: 1120, fill: INK })}`;
/** The whole site's front page. */
export const frontImage = () => frame(`${wordmark(60, 292, Math.min(230, Math.floor(1060 / (width(NAME.toUpperCase(), 'disp') + 0.2))), { fill: BONE, rest: RED, back: INK })}${line('Fake coins. Real opinions.', 60, 410, { size: 92 })}${line('The stock market for esports fans. Now playing: Valorant.', 62, 498, { size: 54, min: 40, max: 1110, font: 'sans', fill: MUTED })}`);
/** Valorant's market: a date before trading, the biggest movers while it's on. */
export function homeImage(m) {
  const names = new Map(m.teams.map((t) => [t.id, t.name])), at = (title, when) => paper(title, `${DATE(when)}, in ${inTime(when - m.now)}`);
  if (m.phase === 'soon') return frame(banner('Buy your Valorant pros', 'Get free coins. Short the hype.') + at('The IPO opens', m.dates.ipoStart));
  if (m.phase === 'ipo') return frame(banner('Buy phase is on', 'Put free coins on the Valorant pros you believe in.') + at('The IPO closes', m.dates.ipoEnd));
  if (m.phase === 'closed') return frame(banner('Weapons down', 'The opening prices of Valorant’s pros are in.') + at('Trading opens', m.dates.open));
  if (m.phase === 'ended') return frame(banner('GG. Season over', 'The final prices and leaderboard are in.') + paper('The Valorant market', 'See who won it all'));
  const moved = m.stocks.filter((s) => s.status === 'live' && s.price && Math.abs(s.change24h || 0) >= 0.0005).sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h)).slice(0, 3);
  if (moved.length < 3) return frame(banner('Buy your pros', 'Short the hype.') + paper('Trading is open', 'The Valorant market'));
  return frame(`${box(0, 0, W, 136, RED)}${line('Valorant’s biggest movers today', 40, 104, { size: 92, min: 60, max: 1120, fill: INK })}${moved.map((s, i) => { const x = 40 + i * 380, t = names.get(s.team) ?? ''; return `${block(`m${i}`, x, 166, 360, 200, t, 210)}${line(t || 'No team', x + 20, 214, { size: 38, min: 30, max: 320, font: 'sans', fill: teamLook(t).on })}${line(plain(s.name) || 'Player', x + 18, 338, { size: 90, min: 54, max: 324, fill: teamLook(t).on })}${box(x, 366, 360, 166, PANEL)}${move(x + 22, 464, 88, s.change24h, '')}${line(`now ${price(s.price)} coins`, x + 22, 513, { size: 40, font: 'sans', fill: MUTED })}`; }).join('')}`);
}
/** The top three of the board being played, or of the finished season. */
export function boardsImage(b) {
  const final = b.closed.find((c) => c.season), now = !final && b.checkpoint, rows = (final?.season || now?.rows || []).slice(0, 3), title = final ? 'Season champions' : `Race to win ${now?.name}`;
  if (!rows.length) return frame(banner('The leaderboard', 'Everyone starts with the same free coins.') + paper('Valorant market', 'Who reads the game best?'));
  const place = [{ x: 420, y: 160 }, { x: 40, y: 204 }, { x: 800, y: 224 }], gain = (g) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${percent(Math.abs(Math.round(g * 1000) / 1000))}`;
  return frame(`${line(title, 40, 112, { size: 92, min: 60, max: 1120 })}${rows.map((r, i) => { const { x, y } = place[i], ink = i ? BONE : INK; return `${box(x, y, 360, 532 - y, i ? PANEL : GOLD)}${line(String(r.rank), x + 180, y + 138, { size: 130, fill: ink, anchor: 'middle' })}${line(plain(r.name) || `Player ${r.rank}`, x + 180, y + 206, { size: 52, min: 36, max: 320, font: 'sans', fill: ink, anchor: 'middle' })}${line(r.gain == null ? coins(r.value) : gain(r.gain), x + 180, y + 286, { size: 72, fill: ink, anchor: 'middle' })}`; }).join('')}`);
}
/** A recap someone shares: gain, rank, best and worst trade. `names`: what players and teams are called. */
export function recapImage(r, names) {
  const best = r.picks[0]?.profit > 0.005 ? r.picks[0] : null, last = r.picks.at(-1), worst = last?.profit < -0.005 ? last : null, up = r.gain >= 0;
  const pick = (title, p, x, fill) => `${line(title, x, 392, { size: 46, font: 'sans', fill: MUTED })}${line(p ? names.get(p.id) ?? p.id : 'None', x, 468, { size: 72, min: 44, max: 520 })}${p ? line(`${p.profit > 0 ? '+' : '−'}${coins(Math.abs(p.profit))} coins${p.side === 'short' ? ', short' : ''}`, x, 528, { size: 46, min: 34, max: 520, font: 'sans', fill }) : ''}`;
  return frame(`${box(0, 0, W, 330, up ? GOLD : PAPER)}${line(plain(r.name) || 'Someone', 42, 84, { size: 58, min: 40, max: 760, fill: INK })}${line(`${r.checkpoint.name} recap`, 1160, 82, { size: 48, max: 380, font: 'sans', fill: INK, anchor: 'end' })}${line(`${up ? '+' : '−'}${percent(Math.abs(Math.round(r.gain * 1000) / 1000))}`, 38, 294, { size: 200, max: 640, fill: INK })}${r.rank ? `${line(`#${r.rank}`, 1160, 236, { size: 130, max: 460, fill: INK, anchor: 'end' })}${line(`of ${coins(r.of)}`, 1160, 294, { size: 46, font: 'sans', fill: INK, anchor: 'end' })}` : ''}${pick('Best trade', best, 42, UP)}${pick('Worst trade', worst, 630, DOWN)}`);
}
