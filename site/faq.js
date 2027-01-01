// The questions on /how. The page shows them and the server describes them to search engines, from this one list.
import { NAME } from './config.js';
import { coins, percent } from './lib.js';

const utc = (t) => `${new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
export function questions({ rules: r, dates: d, checkpoints, season, google }) {
  const start = coins(r.startCash);
  const half = (x) => coins(x / 2);
  return [
    { id: 'what', q: `What is ${NAME}?`, a: [`${NAME} is a free fan game: a stock market for Valorant esports, played with play money. You get ${start} coins, buy the pros and teams you believe in, and short the ones you don’t.`, 'It’s a fan project, not affiliated with Riot Games.'] },
    { id: 'money', q: 'Is any real money involved?', a: ['No. The coins are play money: you can’t buy them, cash them out or win prizes with them.'] },
    { id: 'price', q: 'What makes a player’s price go up or down?', a: ['Buying pushes it up. Selling and shorting push it down.', 'Match results move it too: a big game sends it up, a bad loss crashes it.'] },
    { id: 'results', q: 'What do match results do?', a: ['After a match, every player in it gets one of five results.',
      `Popped off: they won and played far above their role’s average. You get ${half(r.earnStar)} coins for each share you hold, and the price goes up by ${half(r.earnStar)}.`,
      `Good: they won and played above average, or lost but put up Popped off numbers. You get ${half(r.earnGood)} coins a share, and the price goes up by ${half(r.earnGood)}.`,
      `Flop: they lost and played below average. The price drops by at least ${percent(r.sellFlop)}.`,
      `Disaster: they lost and played far below average. The price drops by at least ${percent(r.sellDisaster)}.`,
      'Quiet: anything else. Nothing happens. A win never drops the price.',
      'The pricier the player, the harder a flop or disaster hits.'],
      table: r.marks && { title: 'K/D and ACS needed', head: ['Role', 'Popped off', 'Good', 'Flop', 'Disaster'], under: ['', 'win', 'win', 'loss', 'loss'],
        rows: Object.entries(r.marks).map(([role, m]) => [role[0].toUpperCase() + role.slice(1), ...['star', 'good', 'flop', 'disaster'].map((k) => `${m[k][0].toFixed(2)} / ${m[k][1]}`)]),
        notes: ['Popped off and Good: these numbers or higher. Flop and Disaster: these or lower. If one misses, the other can make up for it.', 'Stats are for the whole match, role is the one they played most. No stats on Liquipedia means Quiet.'] } },
    { id: 'locks', q: 'Can I trade during a match?', a: ['Yes, but not the two teams playing or their players. They lock at the scheduled start and open again when the result is in.'] },
    { id: 'ipo', q: 'What is the IPO?', a: ['The IPO is the opening sale: before trading opens, everyone invests coins in players. When it ends, each player’s price is set by how many coins they got, and your coins become shares.', 'Everyone pays the same opening price, first or last, so take your time. In the last hours, you can only add coins.', `For ${season} it runs from ${utc(d.ipoStart)} to ${utc(d.ipoEnd)}, and trading opens ${utc(d.open)}.`] },
    { id: 'team', q: 'Can I buy a whole team?', a: ['Yes. Your coins are split equally over the team’s players, and if the roster changes you’re moved to the new player automatically.', 'A team’s level starts at 100 and follows its players’ prices.'] },
    { id: 'underdogs', q: 'Who are the Underdogs?', a: ['Teams that played in their region’s VCT qualifiers but aren’t in the main events. If they qualify later, they move up to VCT and your shares stay yours.', 'New teams join the market as new qualifiers come up. Each starts with a one-day IPO.'] },
    { id: 'against', q: 'What does shorting a player mean?', a: ['Shorting is the opposite of buying: you win if their price drops.', 'If the price climbs instead, you can lose everything you put in.', 'Match payouts only go to people who hold the player, not to shorts.', 'Your short closes by itself if the price climbs too far, and you see that price before you confirm. It can also close early if too many holders sell.'] },
    { id: 'win', q: 'How do I win?', a: [`The season has ${checkpoints.length} checkpoints: ${checkpoints.map((c) => c.name).join(', ')}. The biggest gain wins each one and a trophy next to your name, and whoever is up the most at the end wins the season.`, 'Your score is how far you’re up or down, in percent. Scores and ranks update every hour.', 'What counts is your average over the last three days.'] },
    { id: 'fair', q: 'What keeps it fair?', a: [`One order can move a price by at most ${percent(r.maxMove)}, and nobody can hold more than ${percent(r.maxShares)} of a player’s shares once they have over 1,000 coins of them. Each order costs a ${percent(r.fee)} fee.`] },
    { id: 'login', q: 'What do you see when I log in?', a: ['From Discord, only your name and picture. No email, no messages, no servers.', ...(google ? ['From Google, neither your name nor your email. You pick a name for the game.'] : []), 'Your name, picture, score and rank are public in the game once you join. What you’re worth, hold and trade is not.'] },
    { id: 'public', q: 'Can others see my trades?', a: ['Not during the season. Trades show up without your name, and nobody can see what you hold.', 'When the season ends, every trade goes public with names. Until then, each checkpoint gives you a private recap that you can share if you want.'] },
    { id: 'data', q: 'Where does the data come from?', a: ['Rosters, matches and stats come from Liquipedia, under the CC-BY-SA 3.0 license, by way of the VCT season calendar at vct.sxm.li.'] },
  ];
}
