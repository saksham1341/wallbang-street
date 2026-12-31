// The questions on /how. The page shows them and the server describes them to search engines, from this one list.
import { NAME } from './config.js';
import { coins, percent } from './lib.js';

const utc = (t) => `${new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
export function questions({ rules: r, dates: d, checkpoints, season }) {
  const start = coins(r.startCash);
  return [
    { id: 'what', q: `What is ${NAME}?`, a: [`${NAME} is a free fan game: a stock market for Valorant esports, played with play money. You get ${start} coins, buy the pros and teams you believe in, and short the ones you don’t.`, 'It’s a fan project, not affiliated with Riot Games.'] },
    { id: 'money', q: 'Is any real money involved?', a: ['No. The coins are play money: you can’t buy them, cash them out or win prizes with them.'] },
    { id: 'price', q: 'What makes a player’s price go up or down?', a: ['Only fans do. A price goes up when fans buy and down when they sell.', 'An ace doesn’t raise the price. People buying because of the ace does.'] },
    { id: 'ipo', q: 'What is the IPO?', a: ['The IPO is the opening sale: before trading opens, everyone invests coins in players. When it ends, each player’s price is set by how many coins they got, and your coins become shares.', 'Everyone pays the same opening price, first or last, so take your time. In the last hours, you can only add coins.', `For ${season} it runs from ${utc(d.ipoStart)} to ${utc(d.ipoEnd)}, and trading opens ${utc(d.open)}.`] },
    { id: 'team', q: 'Can I buy a whole team?', a: ['Yes. Your coins are split equally over the team’s players, and if the roster changes you’re moved to the new player automatically.', 'A team’s level starts at 100 and follows its players’ prices.'] },
    { id: 'underdogs', q: 'Who are the Underdogs?', a: ['Teams that played in their region’s VCT qualifiers but aren’t in the main events. If they qualify later, they move up to VCT and your shares stay yours.', 'New teams join the market as new qualifiers come up. Each starts with a one-day IPO.'] },
    { id: 'against', q: 'What does shorting a player mean?', a: ['Shorting is the opposite of buying: you win if their price drops.', 'If the price climbs instead, you can lose everything you put in.', 'Your short closes by itself if the price climbs too far, and you see that price before you confirm. It can also close early if too many holders sell.'] },
    { id: 'win', q: 'How do I win?', a: [`The season has ${checkpoints.length} checkpoints: ${checkpoints.map((c) => c.name).join(', ')}. The biggest gain wins each one and a trophy next to your name, and whoever is up the most at the end wins the season.`, 'Your score is how far you’re up or down, in percent. Scores and ranks update every hour.', 'What counts is your average over the last three days, so pumping a price at the last second does nothing.'] },
    { id: 'fair', q: 'What keeps it fair?', a: [`One order can move a price by at most ${percent(r.maxMove)}, and you can’t put more than ${percent(r.maxOnePlayer)} of your account into one player once you hold over 1,000 coins of them. Each order costs a ${percent(r.fee)} fee.`, 'If you join after the IPO, you can put 200 coins a day into each player for your first week.'] },
    { id: 'thin', q: 'What does “Thinly held: easy to pump” mean?', a: ['It means fewer than 10 fans hold shares. One big buyer can shove that price around, so be careful.'] },
    { id: 'login', q: 'What do you see when I log in with Discord?', a: ['We only see your Discord name and picture. No email, no messages, no servers.', 'Your name, picture, score and rank are public in the game once you join. What you’re worth, hold and trade is not.'] },
    { id: 'public', q: 'Can others see my trades?', a: ['Not during the season. Trades show up without your name, and nobody can see what you hold.', 'When the season ends, every trade goes public with names. Until then, each checkpoint gives you a private recap that you can share if you want.'] },
    { id: 'data', q: 'Where does the roster data come from?', a: ['Rosters come from Liquipedia, under the CC-BY-SA 3.0 license, by way of the VCT season calendar at vct.sxm.li.'] },
  ];
}
