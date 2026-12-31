// Turns preview-image drawings (worker/og.js) into PNGs. An object of its own, because drawing takes longer than the
// 10 ms of CPU a free plan's Worker request gets, and must never run inside the Market object. It stores nothing.
import { DurableObject } from 'cloudflare:workers';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import anton from './fonts/Anton-Regular.ttf';
import barlow from './fonts/BarlowSemiCondensed-Bold.ttf';

const KEEP = 40; // finished images remembered, so data centres asking for the same one share a single drawing
let ready;
export class Painter extends DurableObject {
  done = new Map();
  async paint(svg) {
    await (ready ??= initWasm(wasm).catch((e) => { ready = null; throw e; }));
    const hit = this.done.get(svg); if (hit) return hit;
    const drawing = new Resvg(svg, { font: { fontBuffers: [new Uint8Array(anton), new Uint8Array(barlow)], defaultFontFamily: 'Barlow Semi Condensed', loadSystemFonts: false } });
    let image;
    try {
      image = drawing.render(); const png = image.asPng();
      this.done.set(svg, png); if (this.done.size > KEEP) this.done.delete(this.done.keys().next().value);
      return png;
    } finally { image?.free(); drawing.free(); }
  }
}
