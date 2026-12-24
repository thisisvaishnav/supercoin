import assert from "node:assert/strict";
import { after, test } from "node:test";

// This integration test must never use the application's configured database.
const url = new URL(process.env.PAPER_TEST_DATABASE_URL ?? "postgresql://paper:paper@127.0.0.1:55432/paper_test");
assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
assert.equal(url.pathname, "/paper_test");
process.env.DATABASE_URL = url.toString();
process.env.REDIS_URL = "";

const { prisma } = await import("../db.js");
const { sendToEngine } = await import("./engine-client.js");
const owner = "paper-test-" + crypto.randomUUID();
const stranger = "paper-test-" + crypto.randomUUID();

after(async () => {
  const userId = { in: [owner, stranger] };
  await prisma.fill.deleteMany({ where: { userId } });
  await prisma.order.deleteMany({ where: { userId } });
  await prisma.balance.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

test("direct paper orders are private and cancellation refunds only once", async () => {
  for (const id of [owner, stranger]) {
    await prisma.user.create({ data: { id, balance: { create: { usd: 50000 } } } });
  }
  const order = await prisma.order.create({
    data: { userId: owner, market: "BTCUSDT", price: 100, qty: 2,
      type: "LIMIT", side: "BUY" },
  });
  await prisma.balance.update({ where: { userId: owner }, data: { usd: 49800 } });
  const original = { userId: owner, orderId: order.id };

  assert.equal((await sendToEngine("get_order", original)).ok, true);
  assert.equal((await sendToEngine("get_order", { ...original, userId: stranger })).ok, false);
  assert.equal((await sendToEngine("cancel_order", { ...original, userId: stranger })).ok, false);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status, "OPEN");

  const results = await Promise.all([
    sendToEngine("cancel_order", original),
    sendToEngine("cancel_order", original),
  ]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal((await prisma.balance.findUniqueOrThrow({ where: { userId: owner } })).usd, 50000);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status, "CANCELLED");
});
