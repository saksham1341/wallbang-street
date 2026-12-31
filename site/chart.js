// One line over time, with a value you can read by pointing, touching or using the arrow keys.
import { h, fill, price, change, dayTime, day } from './lib.js';

const H = 220, TOP = 18, BOTTOM = 26, RIGHT = 10;
export function chart({ points, base, baseLabel, label, empty = 'The line starts once trading does.' }) {
  const box = h('figure.chart'), read = h('p.read', { 'aria-live': 'polite' });
  let pts = points.filter((p) => Number.isFinite(p[1])), at = null, geo = null;
  const svg = h('svg:svg', { tabindex: '0', role: 'img', height: H });
  const cross = h('svg:g.cross');
  const key = () => (base == null ? null : h('span.key', `${baseLabel} ${price(base)}`));

  function draw() {
    if (pts.length < 2) { fill(box, h('p.quiet.nochart', empty)); return; }
    if (!svg.isConnected) fill(box, read, svg);
    const w = Math.max(240, box.clientWidth || 600), values = pts.map((p) => p[1]).concat(base ?? []), lo0 = Math.min(...values), hi0 = Math.max(...values);
    const pad = Math.max((hi0 - lo0) * 0.12, hi0 * 0.012), lo = lo0 - pad, hi = hi0 + pad, t0 = pts[0][0], t1 = pts.at(-1)[0];
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * (w - RIGHT), y = (v) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - BOTTOM);
    geo = { x, y, w };
    const line = pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join(''), last = pts.at(-1), floor = H - BOTTOM;
    svg.setAttribute('viewBox', `0 0 ${w} ${H}`); svg.setAttribute('width', w);
    svg.setAttribute('aria-label', `${label}: now ${price(last[1])}, ${change(last[1] / (base || pts[0][1]) - 1).words} since the start, between ${price(Math.min(...pts.map((p) => p[1])))} and ${price(Math.max(...pts.map((p) => p[1])))}. Use the arrow keys to read values.`);
    const by = base == null ? 0 : y(base);
    fill(svg,
      h('svg:line.axis', { x1: 0, x2: w, y1: floor, y2: floor }),
      h('svg:path.area', { d: `${line}L${x(t1).toFixed(1)} ${floor}L0 ${floor}Z` }),
      base != null && h('svg:line.base', { x1: 0, x2: w, y1: by, y2: by }),
      h('svg:path.line', { d: line }),
      h('svg:circle.dot', { cx: x(last[0]), cy: y(last[1]), r: 5 }),
      h('svg:text.lab', { x: 0, y: H - 8 }, day(t0)), h('svg:text.lab', { x: w, y: H - 8, 'text-anchor': 'end' }, 'now'), cross);
    point(at);
  }
  function point(i) {
    at = i == null ? null : Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[at ?? pts.length - 1];
    if (at == null) { fill(cross); fill(read, h('span.quiet', matchMedia('(hover: hover)').matches ? 'Point at the line to look back' : 'Touch the line to look back'), key()); return; }
    fill(cross, h('svg:line', { x1: geo.x(p[0]), x2: geo.x(p[0]), y1: 4, y2: H - BOTTOM }), h('svg:circle', { cx: geo.x(p[0]), cy: geo.y(p[1]), r: 5 }));
    fill(read, h('span', h('b', price(p[1])), ` ${dayTime(p[0])}`), key());
  }
  const find = (e) => { const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * geo.w; let best = 0; pts.forEach((p, i) => { if (Math.abs(geo.x(p[0]) - px) < Math.abs(geo.x(pts[best][0]) - px)) best = i; }); point(best); };
  svg.addEventListener('pointermove', find); svg.addEventListener('pointerdown', find);
  svg.addEventListener('pointerleave', () => point(null)); svg.addEventListener('blur', () => point(null));
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -24, PageDown: 24 }[e.key];
    if (step) { e.preventDefault(); point((at ?? pts.length - 1) + step); } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); point(e.key === 'Home' ? 0 : pts.length - 1); }
  });
  let width = 0;
  new ResizeObserver(() => { if (box.clientWidth !== width) { width = box.clientWidth; draw(); } }).observe(box);
  draw();
  return { el: box, push(t, v) { if (!Number.isFinite(v)) return; if (pts.length && t <= pts.at(-1)[0]) return; pts.push([t, v]); draw(); } };
}
