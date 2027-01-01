// The questions on /how. The page shows them and the server describes them to search engines, from this one list.
import { NAME } from './config.js';
import { coins, percent, price, ipoPrices, ownGain } from './lib.js';

const utc = (t) => `${new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
export function questions({ rules: r, depth, dates: d, checkpoints, season, google }) {
  const start = coins(r.startCash);
  const up = (x) => `+${coins(x / 2)} coins, price +${coins(x / 2)}`, down = (x) => `Price −${percent(x)} or worse`;
  return [
    { id: 'what', q: `What is ${NAME}?`, a: [`${NAME} is a free fan game: a stock market for Valorant esports, played with play money. You get ${start} coins, buy the pros and teams you believe in, and short the ones you don’t.`, 'It’s a fan project, not affiliated with Riot Games.'] },
    { id: 'money', q: 'Is any real money involved?', a: ['No. The coins are play money: you can’t buy them, cash them out or win prizes with them.'] },
    { id: 'price', q: 'What makes a player’s price go up or down?', a: ['Buying pushes it up. Selling and shorting push it down.', 'Match results move it too: wins and big games send it up, a bad game in a loss crashes it.'] },
    { id: 'results', q: 'What do match results do?', a: ['Team wins: you get paid for every share of its players.', 'Player pops off: you get paid big, even if the team loses.', 'Bad game in a loss: the price crashes.'],
      tables: [
        { title: 'What you get per share', head: ['', 'Team won', 'Team lost'], rows: [
          ['Popped off', up(r.earnStar + r.earnWin), up(r.earnStar)], ['Normal game', up(r.earnWin), 'Nothing'], ['Flop', up(r.earnWin), down(r.sellFlop)], ['Disaster', up(r.earnWin), down(r.sellDisaster)]],
        notes: ['Flops and disasters hit expensive players harder.'] },
        r.marks && { title: 'K/D and ACS it takes', head: ['', 'Popped off', 'Flop', 'Disaster'],
          rows: Object.entries(r.marks).map(([role, m]) => [role[0].toUpperCase() + role.slice(1), ...['star', 'flop', 'disaster'].map((k) => `${m[k][0].toFixed(2)} / ${m[k][1]}`)]),
          notes: ['Popped off: both or higher. Flop and Disaster: both or lower. If one misses, the other can make up for it.', 'Counted over the whole match, for the role they played most. No stats on Liquipedia: only the win counts.'] },
      ].filter(Boolean) },
    { id: 'locks', q: 'Can I trade during a match?', a: ['Yes, but not the two teams playing or their players. They lock at the scheduled start and open again when the result is in.'] },
    { id: 'ipo', q: 'What is the IPO?', a: ['Before trading opens, everyone invests coins in players. Every coin pushes that player’s price up from ' + coins(r.floor ?? 10) + '.', 'You pay the average price on the way up, the same for everyone, first or last. The player lists at the final price. The gap is your listing gain. Alone in a player you have none: selling your shares pushes the price back down.', 'In the last hours, you can only add coins.', `For ${season} it runs from ${utc(d.ipoStart)} to ${utc(d.ipoEnd)}, and trading opens ${utc(d.open)}.`],
      tables: depth ? [{ title: 'Listing gain', head: ['Invested in a player', 'IPO', 'Listing', 'Alone', '2 investors', '10 investors'], rows: [500, 2000, 5000, 15000].map((c) => { const m = { depth, rules: { floor: r.floor ?? 10 } }, { pay, lists } = ipoPrices(c, m); return [coins(c), price(pay), price(lists), '0', ...[2, 10].map((n) => `+${percent(ownGain([[c, c / n]], m))}`)]; }), notes: [] }] : [] },
    { id: 'team', q: 'Can I buy a whole team?', a: ['Yes. Your coins are split equally over the team’s players, and if the roster changes you’re moved to the new player automatically.', 'A team’s level starts at 100 and follows its players’ prices.'] },
    { id: 'underdogs', q: 'Who are the Underdogs?', a: ['Teams that played in their region’s VCT qualifiers but aren’t in the main events. If they qualify later, they move up to VCT and your shares stay yours.', 'New teams join the market as new qualifiers come up. Each starts with a one-day IPO.'] },
    { id: 'against', q: 'What does shorting a player mean?', a: ['Shorting is the opposite of buying: you win if their price drops.', 'If the price climbs instead, you can lose everything you put in.', 'Match payouts only go to people who hold the player, not to shorts.', 'Your short closes by itself if the price climbs too far, and you see that price before you confirm. It can also close early if too many holders sell.'] },
    { id: 'win', q: 'How do I win?', a: [`The season has ${checkpoints.length} checkpoints: ${checkpoints.map((c) => c.name).join(', ')}. The biggest gain wins each one and a trophy next to your name, and whoever is up the most at the end wins the season.`, 'Your score is how far you’re up or down, in percent. Scores and ranks update every hour.', 'What counts is your average over the last three days.', 'When the season ends, everything you still hold is sold for you at the final price, with no fee.'] },
    { id: 'fair', q: 'What keeps it fair?', a: [`One buy or short can move a price by at most ${percent(r.maxMove)}, and nobody can hold more than ${percent(r.maxShares)} of a player’s shares once they have over 1,000 coins of them. Each order costs a ${percent(r.fee)} fee.`] },
    { id: 'login', q: 'What do you see when I log in?', a: ['From Discord, only your name and picture. No email, no messages, no servers.', ...(google ? ['From Google, neither your name nor your email. You pick a name for the game.'] : []), 'Your name, picture, score and rank are public in the game once you join. What you’re worth, hold and trade is not.'] },
    { id: 'public', q: 'Can others see my trades?', a: ['Not during the season. Trades show up without your name, and nobody can see what you hold.', 'When the season ends, every trade goes public with names. Until then, each checkpoint gives you a private recap that you can share if you want.'] },
    { id: 'data', q: 'Where does the data come from?', a: ['Rosters, matches and stats come from Liquipedia, under the CC-BY-SA 3.0 license, by way of the VCT season calendar at vct.sxm.li.'] },
  ];
}
