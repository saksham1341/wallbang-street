// `node sim/season-page.mjs out.html [fans] [seed,seed,...]`: plays made-up seasons and writes one page to watch them.
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { playSeason } from './season.mjs';

if (!isMainThread) parentPort.postMessage(playSeason(workerData));
else {
  const [out, fans = '500', seeds = '7,8,9'] = process.argv.slice(2); if (!out) throw new Error('usage: node sim/season-page.mjs out.html [fans] [seeds]');
  const runs = await Promise.all(seeds.split(',').map((seed) => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { fans: Number(fans), seed: Number(seed) } }).on('message', ok).on('error', no))));
  const font = (family, weight, file) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(new URL(`../site/fonts/${file}`, import.meta.url)).toString('base64')}) format('woff2')}`;
  const fonts = [font('Anton', 400, 'anton-400-latin.woff2'), font('Barlow', 400, 'barlow-400-latin.woff2'), font('Barlow', 600, 'barlow-600-latin.woff2')].join('\n');
  const page = fs.readFileSync(new URL('./season-page.html', import.meta.url), 'utf8');
  fs.writeFileSync(out, page.replace('/*FONTS*/', () => fonts).replace('"DATA"', () => JSON.stringify(runs).replaceAll('<', '\\u003c')));
}
