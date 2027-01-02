// The questions on /how. The page shows them and the server describes them to search engines, from this one list.
import { NAME } from './config.js';
import { coins, percent, price, ipoPrices, ownGain } from './lib.js';

export const RESULTS = [['Popped off', 'star'], ['Normal game', 'quiet'], ['Flop', 'flop'], ['Disaster', 'disaster']];
// the match every example is about, winners and losers: 1 pop-off, 4 normal games, 4 flops and 1 disaster between them
export const USUAL = [['star', 'quiet', 'quiet', 'flop', 'flop'], ['quiet', 'quiet', 'flop', 'flop', 'disaster']];
/** What each player gets out of the pot, as a part of it: [{ k, won }] -> [part]. The winners share `potWin`, the rest goes by level. */
function parts(players, { levels, potWin }) {
  const all = players.reduce((t, p) => t + levels[p.k].weight, 0), winners = players.filter((p) => p.won).length, win = winners && winners < players.length ? potWin : 0;
  return players.map((p) => (1 - win) * (all ? levels[p.k].weight / all : 1 / players.length) + (p.won && win ? win / winners : 0));
}
/**
 * A whole match, with the same sums as the trading code: players [{ k, won, put }], `put` being the coins people have in them; their own come
 * on top and everyone bought at the price of now. Gives for each what goes into the pot and comes back, the change in price, and the winnings.
 */
export function playOut(players, { depth, rules }) {
  const { floor, pot, ownCoins, levels } = rules, part = parts(players, rules), R = players.map((p) => p.put + ownCoins);
  return players.map((p, i) => {
    // everyone takes from those who did worse, and pays those who did better out of their own coins
    const net = R.reduce((sum, r, j) => { const more = part[i] - part[j]; return sum + pot * more * (more > 0 ? r : R[i]); }, 0);
    const was = floor + R[i] / depth, to = was + net / depth, held = Math.log(was / floor); // the coins buy back shares, or sell some when below 0; an empty pool has none
    return { puts: pot * R[i], back: pot * R[i] + net, move: (to * (held ? 1 + Math.log(to / was) / held : 1)) / was - 1, pays: levels[p.k][p.won ? 'won' : 'lost'] };
  });
}
/** What a match does to one player's price in each team, for each game they could have: [[name, team A, team B]]. `put` is split evenly over each
 *  team's five, and the ten games are always the USUAL ones: a game the other team had is swapped with theirs. */
export function priceAfter(put, aWon, market) {
  const won = (t) => (t === 0) === aWon, games = (t, k) => { const own = [...USUAL[won(t) ? 0 : 1]], other = [...USUAL[won(t) ? 1 : 0]]; if (!own.includes(k)) { const give = k === 'star' ? 'quiet' : 'flop'; own[own.indexOf(give)] = k; other[other.indexOf(k)] = give; } return [[t, own], [1 - t, other]]; };
  return RESULTS.map(([name, k]) => [name, ...[0, 1].map((t) => {
    const all = games(t, k).flatMap(([team, ks]) => ks.map((g) => ({ t: team, k: g, won: won(team), put: put[team] / 5 })));
    return playOut(all, market)[all.findIndex((p) => p.t === t && p.k === k)].move;
  })]);
}
export const signed = (v) => (Math.abs(v) < 0.005 ? '0%' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100).toLocaleString('en-US')}%`);
export const NOT_FIXED = 'Not fixed rates. They change with the coins behind both teams and how all ten players did. Here: 1 pop-off, 4 normal games, 4 flops and 1 disaster.';
const utc = (t) => `${new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
export function questions({ rules: r, depth, dates: d, checkpoints, season, google }) {
  const start = coins(r.startCash);
  return [
    { id: 'what', q: `What is ${NAME}?`, a: [`${NAME} is a free fan game: a stock market for Valorant esports, played with play money. You get ${start} coins, buy the pros and teams you believe in, and short the ones you don’t.`, 'It’s a fan project, not affiliated with Riot Games.'] },
    { id: 'money', q: 'Is any real money involved?', a: ['No. The coins are play money: you can’t buy them, cash them out or win prizes with them.'] },
    { id: 'earn', q: 'How do I earn coins?', a: [`Everyone gets ${coins(r.salary)} coins every week.`, 'Every match also pays one side: the people holding the player, or the people shorting them.'],
      tables: [{ title: 'Match winnings', head: ['', 'Team won', 'Team lost'], rows: RESULTS.map(([name, k]) => [name, ...[r.levels[k].won, r.levels[k].lost].map((x) => `${x > 0 ? 'Holders' : 'Shorts'} +${percent(Math.abs(x))}`)]),
        notes: [`Paid to your wallet, as a part of the coins you put into that player. With ${coins(1500)} in, +10% is ${coins(150)}.`, 'The other side gets nothing and pays nothing.'] }] },
    { id: 'price', q: 'What makes a player’s price go up or down?', a: ['Buying and closing a short push it up. Selling and opening a short push it down.', 'Matches move it too.'] },
    { id: 'results', q: 'How does a match move prices?', a: ['Good games and team wins send the price up. Bad games and losses send it down.'],
      // the page shows a simulator in place of these
      tables: [[[10000, 10000], true], [[40000, 10000], false]].map(([put, won]) => ({ title: `Example: ${coins(put[0])} coins against ${coins(put[1])}, Team ${won ? 'A' : 'B'} won`, head: ['', 'Team A', 'Team B'], rows: priceAfter(put, won, { depth: depth || 150, rules: r }).map(([name, ...v]) => [name, ...v.map(signed)]), notes: [NOT_FIXED] })), },
    r.marks && { id: 'levels', q: 'What counts as popping off?', a: ['Their K/D and ACS, against others in the same role.'],
      tables: [{ title: 'K/D and ACS it takes', head: ['', 'Popped off', 'Flop', 'Disaster'],
        rows: Object.entries(r.marks).map(([role, m]) => [role[0].toUpperCase() + role.slice(1), ...['star', 'flop', 'disaster'].map((k) => `${m[k][0].toFixed(2)} / ${m[k][1]}`)]),
        notes: ['Popped off: both or higher. Flop and Disaster: both or lower. Anything between is a normal game.'] }],
      detail: { title: 'The exact rules', a: ['Counted over the whole match, for the role they played most. If one number misses, the other can make up for it.', 'About 10% of games are a pop-off, 40% normal, 40% a flop and 10% a disaster.'] } },

    { id: 'locks', q: 'Can I trade during a match?', a: ['Yes, but not the two teams playing or their players. They lock at the scheduled start and open again when the result is in.'] },
    { id: 'ipo', q: 'What is the IPO?', a: ['Before trading opens, everyone invests coins in players. Every player has already put ' + coins(r.ownCoins) + ' of their own into themselves. From there, every coin pushes their price up.', 'You pay the average price on the way up, the same for everyone, first or last. The player lists at the final price. The gap is your listing gain. Alone in a player you have none: selling your shares pushes the price back down.', 'In the last hours, you can only add coins.', `For ${season} it runs from ${utc(d.ipoStart)} to ${utc(d.ipoEnd)}, and trading opens ${utc(d.open)}.`],
      detail: depth && { title: 'The exact numbers', a: [], tables: [{ title: 'Listing gain', head: ['Invested', 'IPO', 'Listing', 'Alone', '2 fans', '10 fans'], rows: [500, 2000, 5000, 15000].map((c) => { const m = { depth, rules: r }, { pay, lists } = ipoPrices(c, m); return [coins(c), price(pay), price(lists), '0%', ...[2, 10].map((n) => `+${percent(ownGain([[c, c / n]], m))}`)]; }), notes: ['Invested: all the coins in one player. IPO: the price everyone pays. Listing: the price when trading opens.', 'Alone, 2 fans, 10 fans: what each one gains if they all put in the same.'] }] } },
    { id: 'team', q: 'Can I buy a whole team?', a: ['Yes. Your coins are split equally over the team’s players, and if the roster changes you’re moved to the new player automatically.', 'A team’s level starts at 100 and follows its players’ prices.'] },
    { id: 'underdogs', q: 'Who are the Underdogs?', a: ['Teams that played in their region’s VCT qualifiers but aren’t in the main events. If they qualify later, they move up to VCT and your shares stay yours.', 'New teams join the market as new qualifiers come up. Each starts with a one-day IPO.'] },
    { id: 'against', q: 'What does shorting a player mean?', a: ['Shorting is the opposite of buying: you win if their price drops.', 'If the price climbs instead, you lose. Around double the price you shorted at, your coins are gone and the short closes. You see that price before you confirm.', 'You can never lose more than you put in. Nothing is taken from your wallet.', 'Bad matches pay you: see the match winnings above.'] },
    { id: 'win', q: 'How do I win?', a: [`The season has ${checkpoints.length} checkpoints: ${checkpoints.map((c) => c.name).join(', ')}. The biggest gain wins each one and a trophy next to your name, and whoever is up the most at the end wins the season.`, 'Your score is how far you’re up or down, in percent. Scores and ranks update every hour.', 'What counts is your average over the last three days.', 'When the season ends, everything you still hold is sold for you at the final price, with no fee.'] },
    { id: 'fair', q: 'What keeps it fair?', a: [`One buy or short can move a price by at most ${percent(r.maxMove)}, and nobody can hold more than ${percent(r.maxShares)} of a player’s shares once they have over 1,000 coins of them. Each order costs a ${percent(r.fee)} fee.`] },
    { id: 'login', q: 'What do you see when I log in?', a: ['From Discord, only your name and picture. No email, no messages, no servers.', ...(google ? ['From Google, neither your name nor your email. You pick a name for the game.'] : []), 'Your name, picture, score and rank are public in the game once you join. What you’re worth, hold and trade is not.'] },
    { id: 'public', q: 'Can others see my trades?', a: ['Not during the season. Trades show up without your name, and nobody can see what you hold.', 'When the season ends, every trade goes public with names. Until then, each checkpoint gives you a private recap that you can share if you want.'] },
    { id: 'data', q: 'Where does the data come from?', a: ['Rosters, matches and stats come from Liquipedia, under the CC-BY-SA 3.0 license, by way of the VCT season calendar at vct.sxm.li.'] },
  ].filter(Boolean);
}
