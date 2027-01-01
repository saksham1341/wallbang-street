// Price maths. A stock's pool holds R coins; its price is F + R / k. Buying along that line gives k * ln(q / p) shares.
// R, coins and shares are whole millionths (U); k and F are plain numbers. Every result is rounded against the user.
import { ln1p, expm1 } from './math.mjs';

export const U = 1_000_000;

export const price = (R, k, F) => F + R / U / k;
/** A player's own curve: `scale` (1 until their first good or bad match, see company.mjs) multiplies every price on it. */
export const lineOf = (m, s) => { const scale = s.scale ?? 1; return { k: (m.k || m.params.leastDepth) / scale, F: m.params.floor * scale }; };
/** What a share of this player costs now. */
export const priceOf = (m, s) => { const { k, F } = lineOf(m, s); return price(s.R, k, F); };

/** Rounds down, and one further unit past any floating-point error in x. */
const down = (x) => Math.max(0, Math.floor(x - 1 - x * 1e-14));
const up = (x) => Math.ceil(x + 1 + x * 1e-14);

export function buyQuote(R, k, F, coins) {
  const p = price(R, k, F);
  return { n: down(U * k * ln1p(coins / U / k / p)), R: R + coins, price: price(R + coins, k, F) };
}

export function sellQuote(R, k, F, n) {
  const p = price(R, k, F);
  const coins = Math.min(R, down(-U * k * p * expm1(-n / U / k)));
  return { coins, R: R - coins, price: price(R - coins, k, F) };
}

/** Coins to buy back exactly n shares. */
export const coverCost = (R, k, F, n) => (n > 0 ? up(U * k * price(R, k, F) * expm1(n / U / k)) : 0);

/** Coins that move the price up by `fraction` (down by it, when taken out). */
export const coinsToMove = (R, k, F, fraction) => Math.floor(price(R, k, F) * fraction * k * U);
/** Shares whose sale takes `coins` out of the pool. */
export const sharesFor = (R, k, F, coins) => down(-U * k * ln1p(-coins / U / k / price(R, k, F)));
