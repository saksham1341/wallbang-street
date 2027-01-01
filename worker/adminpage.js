// The owner's page (docs/admin.md). Its files are part of the Worker and not of the public site: they only leave through the
// admin check in worker/index.js, so for anyone else no address of it exists.
import { dress } from './pages.js';
import html from './admin/index.html';
import css from './admin/admin.css';
import app from './admin/app.js';
import kit from './admin/kit.js';
import words from './admin/words.js';
import views from './admin/views.js';
import market from './admin/market.js';

const FILES = { '/admin': ['text/html', dress(html)], '/admin/admin.css': ['text/css', css], ...Object.fromEntries(Object.entries({ app, kit, words, views, market }).map(([k, v]) => [`/admin/${k}.js`, ['text/javascript', v]])) };
/** One of its files, or null. */
export function adminFile(path, headers) {
  const [type, body] = (Object.hasOwn(FILES, path) && FILES[path]) || [];
  return type ? new Response(body, { headers: { ...headers, 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } }) : null;
}
