import { test, expect, mock } from "bun:test";

process.env.REDIS_URL = "redis://127.0.0.1:6379";
process.env.ENGINE_TIMEOUT_MS = "20";

const deposit = mock(async () => ({ usd: 50100 }));
mock.module("../db.js", () => ({ prisma: { balance: { upsert: deposit } } }));

let publishError = false;
let acknowledge = false;
let onPublished: (message: string) => void = () => {};
const publish = mock(async (_queue: string, message: string) => {
  if (publishError) throw new Error("connection lost after send");
  if (acknowledge) onPublished(message);
  return 1;
});
mock.module("redis", () => ({
  createClient: () => ({
    on() { return this; },
    async connect() {},
    lPush: publish,
  }),
}));

const { sendToEngine, connectRedis } = await import("./engine-client.js");
const { resolveEngineResponse } = await import("../store/pending-responses.js");
onPublished = (message) => {
  const { correlationId } = JSON.parse(message);
  resolveEngineResponse({ correlationId, ok: true, data: { balance: 50100 } });
};

test("configured Redis never falls back to direct mutations", async () => {
  const payload = { userId: "paper-test-user", amount: 100 };

  expect((await sendToEngine("deposit", payload)).ok).toBe(false);
  expect(deposit).not.toHaveBeenCalled();

  await connectRedis();
  expect((await sendToEngine("deposit", payload)).ok).toBe(false);
  expect(deposit).not.toHaveBeenCalled();

  publishError = true;
  expect((await sendToEngine("deposit", payload)).ok).toBe(false);
  expect(deposit).not.toHaveBeenCalled();

  publishError = false;
  acknowledge = true;
  expect((await sendToEngine("deposit", payload)).ok).toBe(true);
  expect(deposit).not.toHaveBeenCalled();
});
