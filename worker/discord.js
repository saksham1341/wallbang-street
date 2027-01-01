// The bot in the community's Discord server (docs/admin.md). It is told what to do by the market; people can't talk to it.
import { joiners } from '../src/roles.mjs';

const API = 'https://discord.com/api/v10', QUIET = 4; // no link previews under a message
/** Ids of the server, its channels and its roles, or null when there is no bot. Never on a local copy: its made-up market would talk to the real server. */
export const server = (env) => (env.DISCORD_BOT_TOKEN && env.DISCORD && !env.DEV_LOGIN ? env.DISCORD : null);

/** One request to Discord: { status, code, body }. Never throws. */
export async function ask(env, method, path, body) {
  try {
    const res = await fetch(API + path, { method, signal: AbortSignal.timeout(8000), headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'user-agent': 'DiscordBot (https://wallbang.sxm.li, 1)', ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    const said = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, code: said?.code ?? null, body: said };
  } catch (e) { return { status: 599, code: null, body: e.message }; }
}
export async function post(env, text) {
  const { status, body } = await ask(env, 'POST', `/channels/${server(env).market}/messages`, { content: text.slice(0, 1990), flags: QUIET, allowed_mentions: { parse: [] } });
  if (status >= 300) console.error('discord post', status, JSON.stringify(body));
  return status < 300;
}
/** Ids of people who joined the server in the last few minutes. */
export async function arrivals(env, now = Date.now()) { const { body } = await ask(env, 'GET', `/channels/${server(env).lobby}/messages?limit=50`); return joiners(body, now - 150_000); }
