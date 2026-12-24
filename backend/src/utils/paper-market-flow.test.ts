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

let mark = 100;
const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  if (String(input).startsWith("https://api.binance.com/api/v3/ticker/price")) {
    return new Response(JSON.stringify({ price: String(mark) }));
  }
  return originalFetch(input, init);
}, { preconnect: originalFetch.preconnect });

after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>(resolve => server.close(() => resolve()));
  await prisma.fill.deleteMany({ where: { userId } });
  await prisma.order.deleteMany({ where: { userId } });
  await prisma.balance.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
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
});
