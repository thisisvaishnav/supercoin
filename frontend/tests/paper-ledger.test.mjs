import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makePaperAccount, marketQuote, paperKey, accountView } from '../src/lib/paper-ledger.ts';

function fixture() {
  const data = new Map();
  let queue = Promise.resolve();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const lock = (_key, action) => { const next = queue.then(action); queue = next.catch(() => {}); return next; };
  return { data, storage, lock, account: id => makePaperAccount(id, storage, lock) };
}
test('market buys, sells and reload preserve local account cash and BTC cost basis', async () => {
  const f = fixture(), a = f.account('a');
  await a.place('market','buy',0.002,null,marketQuote(50000));
  assert.equal(accountView(a.read()).balance, 49900);
  assert.equal(accountView(f.account('a').read()).positions[0].qty, 0.002);
  await a.place('market','sell',0.001,null,marketQuote(60000));
  const view = accountView(f.account('a').read());
  assert.equal(view.balance, 49960);
  assert.deepEqual(view.positions,[{symbol:'BTCUSDT',qty:0.001,avgCost:50000,side:'LONG'}]);
  assert.equal(view.trades.length,2);
  assert.equal(accountView(f.account('b').read()).balance,50000);
  assert.deepEqual(accountView(f.account('b').read()).positions,[]);
});
test('limit buy cash and limit sell BTC are reserved, matched at real quotes, or released on cancel', async () => {
  const a=fixture().account('a');
  const buy=await a.place('limit','buy',0.01,40000,marketQuote(50000));
  assert.equal(buy.status,'OPEN');assert.equal(accountView(a.read()).balance,49600);
  await a.match(marketQuote(39000));
  assert.equal(accountView(a.read()).balance,49610);
  assert.equal(accountView(a.read()).positions[0].qty,0.01);
  const sell=await a.place('limit','sell',0.01,60000,marketQuote(50000));
  assert.equal(accountView(a.read()).availableBtc,0);
  await assert.rejects(a.place('market','sell',0.001,null,marketQuote(50000)),/holdings/i);
  await a.cancel(sell.orderId);
  assert.equal(accountView(a.read()).availableBtc,0.01);
  await a.place('limit','sell',0.01,60000,marketQuote(50000));
  await a.match(marketQuote(61000));
  assert.equal(accountView(a.read()).balance,50220);
  assert.deepEqual(accountView(a.read()).positions,[]);
});
test('quote outage, invalid order and insufficient funds do not create ledger entries', async () => {
  const a=fixture().account('a');
  await assert.rejects(a.place('market','buy',1,null,null),/live quote/i);
  await assert.rejects(a.place('market','buy',1,null,{price:50000,observedAt:Date.now()-60000}),/live quote/i);
  await assert.rejects(a.place('market','buy',2,null,marketQuote(50000)),/funds/i);
  await assert.rejects(a.place('market','buy',NaN,null,marketQuote(50000)),/quantity/i);
  await assert.rejects(a.place('market','sell',0.01,null,marketQuote(50000)),/holdings/i);
  assert.equal(accountView(a.read()).balance,50000);
  assert.equal(accountView(a.read()).trades.length,0);
});
test('concurrent local writes cannot spend the same cash twice', async () => {
  const f=fixture(), a=f.account('a'), b=f.account('a');
  const outcomes=await Promise.allSettled([a.place('market','buy',0.6,null,marketQuote(50000)),b.place('market','buy',0.6,null,marketQuote(50000))]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(accountView(a.read()).balance,20000);
  assert.equal(accountView(a.read()).trades.length,1);
});
test('corrupted or unwriteable storage fails closed instead of resetting or claiming purchase', async () => {
  const f=fixture(), a=f.account('a');
  f.data.set(paperKey('a'),'{broken');
  assert.throws(()=>a.read(),/storage/i);
  await assert.rejects(a.place('market','buy',0.01,null,marketQuote(50000)),/storage/i);
  assert.equal(f.data.get(paperKey('a')),'{broken');
  const bad=makePaperAccount('b',{getItem:()=>null,setItem:()=>{throw Error('quota')}},f.lock);
  await assert.rejects(bad.place('market','buy',0.01,null,marketQuote(50000)),/storage/i);
  assert.equal(accountView(bad.read()).balance,50000);
});

test('a sub-cent crossed limit is cancelled without blocking a valid crossed order', async () => {
  const a=fixture().account('tiny');
  const small=await a.place('limit','buy',0.00000010,50000,marketQuote(60000));
  const regular=await a.place('limit','buy',0.001,50000,marketQuote(60000));
  assert.equal(await a.match(marketQuote(49999)),true);
  const s=a.read();
  assert.equal(s.orders.find(o=>o.id===small.orderId).status,'CANCELLED');
  assert.equal(s.orders.find(o=>o.id===regular.orderId).status,'FILLED');
  assert.equal(s.fills.length,1);
  assert.equal(accountView(s).reservedCash,0);
  assert.equal(accountView(s).balance,49950);
});

test('realised profit and equity use purchase cost rather than live price and persist across reload', async () => {
  const f=fixture(),a=f.account('portfolio');
  await a.place('market','buy',0.002,null,marketQuote(50000));
  await a.place('market','sell',0.001,null,marketQuote(60000));
  const v=accountView(f.account('portfolio').read());
  assert.equal(v.realizedPnl,10);
  assert.equal(v.positions[0].avgCost,50000);
});

test('equity sampling keeps one local sample per UTC day, at most eight, never writes per tick', async () => {
  const f=fixture(),a=f.account('samples');
  const now=Date.UTC(2027,0,10,12);
  for(let i=9;i>=0;i--) await a.sampleEquity(50000,now-i*86400000);
  const before=f.data.get(paperKey('samples'));
  assert.equal(await a.sampleEquity(51000,now+1000),false);
  assert.equal(f.data.get(paperKey('samples')),before);
  const v=accountView(f.account('samples').read());
  assert.equal(v.equityHistory.length,8);
  assert.equal(v.equityHistory[0].day,'2027-01-03');
  assert.equal(v.equityHistory.at(-1).equity,50000);
});

test('old localStorage v1 ledger still loads and daily samples include reserved cash', async () => {
  const f=fixture(),a=f.account('existing');
  await a.place('market','buy',0.01,null,marketQuote(50000));
  await a.place('limit','buy',0.01,40000,marketQuote(50000));
  assert.equal(a.read().equityHistory,undefined);
  assert.equal(await a.sampleEquity(60000,Date.UTC(2027,0,1,12)),true);
  const v=accountView(f.account('existing').read());
  assert.equal(v.equityHistory[0].equity,50100);
  assert.equal(v.positions[0].avgCost,50000);
  assert.equal(v.reservedCash,400);
  assert.equal(v.trades.length,1);
});
