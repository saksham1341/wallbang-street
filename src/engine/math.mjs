// ln(1 + x) and e^x - 1 from + - * / alone, which every JavaScript engine computes identically. The built-in versions may
// differ in the last digit between engine releases, and replaying the event log must give the same coins forever.
const LN2_HI = 0.6931471803691238, LN2_LO = 1.9082149292705877e-10;

/** 2 * atanh(s), s = y / (2 + y): ln(1 + y) for |y| up to about 0.42. */
function small(y) {
  const s = y / (2 + y), z = s * s;
  let t = 0;
  for (let k = 25; k >= 3; k -= 2) t = (t + 1 / k) * z;
  return y - s * (y - 2 * t);
}
export function ln1p(x) {
  if (x > -0.29 && x < 0.42) return small(x);
  let v = 1 + x, m = 0;
  while (v > 1.4142135623730951) { v /= 2; m++; }
  while (v < 0.7071067811865476) { v *= 2; m--; }
  return m * LN2_HI + (small(v - 1) + m * LN2_LO);
}
export function expm1(x) {
  const k = Math.abs(x) < 0.35 ? 0 : Math.round(x / 0.6931471805599453), r = k ? x - k * LN2_HI - k * LN2_LO : x;
  let t = 0;
  for (let i = 18; i >= 2; i--) t = ((t + 1) * r) / i;
  const e = r + r * t; // e^r - 1
  let p = 1;
  for (let i = Math.abs(k); i > 0; i--) p *= k > 0 ? 2 : 0.5;
  return k ? p * e + (p - 1) : e;
}
