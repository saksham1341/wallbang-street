// Everyone's wallet history: each time coins went in or out, why, and what was left. Worked out from the events: whatever an event
// did to someone's coins ends up in a line, so the lines always add up to the wallet.
const to = (teamId, stockId) => (teamId ? { target: 'team', id: teamId } : { target: 'stock', id: stockId });
/** The lines one event adds to one wallet that changed by `c` millionths; `left` is what is in it now. */
export function walletLines(e, account, c, left) {
  const lines = new Map(), out = e.out || {}, d = e.data;
  const add = (kind, what, n, more) => { const key = `${kind}:${what.target}:${what.id}`, l = lines.get(key); if (l) l.c += n; else lines.set(key, { kind, ...what, ...more, c: n }); };
  for (const [id, stock, team, n] of out.income || []) if (id === account) add('match', to(team, stock), n, { teams: e.data.teams });
  if (e.type === 'account-copied' && d.to === account) {
    for (const [target, id, n] of out.copied) add('invest', { target, id }, -n);
    for (const f of out.fills) add(f.side, to(f.teamId, f.stockId), -f.coins);
  }
  for (const f of out.forced || []) if (!f.paidTo && f.accountId === account && f.back) add('closed', to(f.teamId, f.stockId), f.back);
  const rest = c - [...lines.values()].reduce((t, l) => t + l.c, 0), mine = e.by === account;
  if (rest) {
    if (e.type === 'joined') add('start', {}, rest);
    else if (e.type === 'salary-paid') add('salary', {}, rest);
    else if (e.type === 'pledged' && mine) add(rest < 0 ? 'invest' : 'back', { target: d.target, id: d.id }, rest);
    else if (e.type === 'order' && mine) add(d.side, { target: d.target, id: d.id }, rest, out.fee && { fee: out.fee });
    else if (/^(swap|roster|team)-/.test(e.type)) add('roster', d.teamId ? { target: 'team', id: d.teamId } : {}, rest);
    else add('correction', {}, rest);
  }
  let after = left; // the last line leaves what is there now
  return [...lines.values()].reverse().map((l) => { const line = { at: e.at, ...l, left: after }; after -= l.c; return line; }).reverse();
}
