import assert from "node:assert/strict";
import { after, test } from "node:test";

const url = new URL(process.env.PAPER_TEST_DATABASE_URL ?? "postgresql://paper:paper@127.0.0.1:55432/paper_test");
assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
assert.equal(url.pathname, "/paper_test");
process.env.DATABASE_URL = url.toString();
process.env.REDIS_URL = "";
process.env.JWT_SECRET = crypto.randomUUID() + crypto.randomUUID();
process.env.CLERK_SECRET_KEY = "";

const { prisma } = await import("../db.js");
const { exchangeRouter } = await import("../routes/exchange-routes.js");
const { createToken } = await import("./auth.js");
const express = (await import("express")).default;
const app = express();
app.use(express.json());
app.use(exchangeRouter);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const base = `http://127.0.0.1:${address.port}`;
const userId = "paper-flow-" + crypto.randomUUID();
const limitUserId = "paper-limit-" + crypto.randomUUID();

let mark: number | null = 100;
const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  if (String(input).startsWith("https://data-api.binance.vision/api/v3/ticker/price")) {
    return mark === null ? new Response("Unavailable", { status: 503 }) : new Response(JSON.stringify({ price: String(mark) }));
  }
  return originalFetch(input, init);
}, { preconnect: originalFetch.preconnect });

after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>(resolve => server.close(() => resolve()));
  const testUsers = { in: [userId, limitUserId] };
  await prisma.fill.deleteMany({ where: { userId: testUsers } });
  await prisma.order.deleteMany({ where: { userId: testUsers } });
  await prisma.balance.deleteMany({ where: { userId: testUsers } });
  await prisma.user.deleteMany({ where: { id: testUsers } });
  await prisma.$disconnect();
});

test("authenticated paper market buy and partial sell preserve average entry cost", async () => {
  await prisma.user.create({ data: { id: userId, balance: { create: { usd: 50000 } } } });
  const headers = { Authorization: `Bearer ${createToken({ userId })}`, "Content-Type": "application/json" };
  async function order(side: string, qty: number) {
    const response = await fetch(base + "/order", {
      method: "POST", headers, body: JSON.stringify({ type: "market", side, symbol: "BTCUSDT", qty }),
    });
    assert.equal(response.status, 200);
  }
  await order("buy", 2);
  mark = 150;
  await order("sell", 1);
  const positionsResponse = await fetch(base + "/positions", { headers });
  assert.equal(positionsResponse.status, 200);
  assert.deepEqual((await positionsResponse.json() as any).positions, [
    { symbol: "BTCUSDT", qty: 1, avgCost: 100, side: "LONG" },
  ]);
  const balanceResponse = await fetch(base + "/balance", { headers });
  assert.equal(balanceResponse.status, 200);
  assert.equal((await balanceResponse.json() as any).balance, 49950);
  assert.equal(await prisma.fill.count({ where: { userId } }), 2);
  const history = await fetch(base + "/trades", { headers });
  assert.equal(history.status, 200);
  const historyBody = await history.json() as { trades: Array<{ side: string; qty: number }> };
  assert.deepEqual(historyBody.trades.map(t => [t.side, t.qty]), [["SELL", 1], ["BUY", 2]]);
  assert.equal((await fetch(base + "/trades")).status, 401);
});

test("authenticated BTC limit buy reserves funds and insufficient funds leaves no order", async () => {
  mark = 100;
  await prisma.user.create({ data: { id: limitUserId, balance: { create: { usd: 50000 } } } });
  const headers = { Authorization: `Bearer ${createToken({ userId: limitUserId })}`, "Content-Type": "application/json" };
  const order = await fetch(base + "/order", {
    method: "POST", headers, body: JSON.stringify({ type: "limit", side: "buy", symbol: "BTCUSDT", price: 90, qty: 2 }),
  });
  assert.equal(order.status, 200);
  const orderBody: unknown = await order.json();
  assert.ok(typeof orderBody === "object" && orderBody !== null && "status" in orderBody);
  assert.equal(orderBody.status, "OPEN");
  assert.equal((await prisma.balance.findUniqueOrThrow({ where: { userId: limitUserId } })).usd, 49820);
  assert.equal(await prisma.fill.count({ where: { userId: limitUserId } }), 0);
  const rejected = await fetch(base + "/order", {
    method: "POST", headers, body: JSON.stringify({ type: "market", side: "buy", symbol: "BTCUSDT", qty: 1000 }),
  });
  assert.equal(rejected.status, 400);
  const rejectedBody: unknown = await rejected.json();
  assert.ok(typeof rejectedBody === "object" && rejectedBody !== null && "error" in rejectedBody);
  assert.equal(rejectedBody.error, "INSUFFICIENT_FUNDS");
  assert.equal(await prisma.order.count({ where: { userId: limitUserId } }), 1);
  const open = await fetch(base + "/orders", { headers });
  assert.equal(open.status, 200);
  const openBody = await open.json() as { orders: Array<{ id: number; status: string; qty: number }> };
  assert.deepEqual(openBody.orders.map(o => [o.status, o.qty]), [["OPEN", 2]]);
  const history = await fetch(base + "/trades", { headers });
  assert.deepEqual(await history.json(), { trades: [] });
  const otherHeaders = { Authorization: `Bearer ${createToken({ userId })}` };
  assert.deepEqual(await (await fetch(base + "/orders", { headers: otherHeaders })).json(), { orders: [] });
  assert.equal((await fetch(base + "/orders")).status, 401);
  assert.equal((await prisma.balance.findUniqueOrThrow({ where: { userId: limitUserId } })).usd, 49820);
});

test("quote outage never creates a paper fill or debits cash", async () => {
  mark = null;
  const headers = { Authorization: `Bearer ${createToken({ userId })}`, "Content-Type": "application/json" };
  const before = await prisma.balance.findUniqueOrThrow({ where: { userId } });
  const count = await prisma.order.count({ where: { userId } });
  const response = await fetch(base + "/order", { method: "POST", headers, body: JSON.stringify({ type: "market", side: "buy", symbol: "BTCUSDT", qty: 1 }) });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "MARKET_PRICE_UNAVAILABLE" });
  assert.equal(await prisma.order.count({ where: { userId } }), count);
  assert.equal((await prisma.balance.findUniqueOrThrow({ where: { userId } })).usd, before.usd);
});

test("concurrent buys reserve available funds only once", async () => {
  mark = 100;
  const headers = { Authorization: `Bearer ${createToken({ userId: limitUserId })}`, "Content-Type": "application/json" };
  const before = (await prisma.balance.findUniqueOrThrow({ where: { userId: limitUserId } })).usd;
  const count = await prisma.order.count({ where: { userId: limitUserId } });
  const submit = () => fetch(base + "/order", { method: "POST", headers, body: JSON.stringify({ type: "market", side: "buy", symbol: "BTCUSDT", qty: 300 }) });
  const results = await Promise.all([submit(), submit()]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 400]);
  assert.equal(await prisma.order.count({ where: { userId: limitUserId } }), count + 1);
  assert.equal((await prisma.balance.findUniqueOrThrow({ where: { userId: limitUserId } })).usd, before - 30000);
});
