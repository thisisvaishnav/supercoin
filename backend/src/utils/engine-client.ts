import { createClient } from "redis";
import { env } from "./env.js";
import { prisma } from "../db.js";
import {
  resolveEngineResponse,
  waitForEngineResponse,
} from "../store/pending-responses.js";
import type {
  EngineCommandType,
  EngineRequest,
  EngineResponse,
} from "../types/engine.js";

type RedisClient = ReturnType<typeof createClient>;

let publisher: RedisClient | null = null;
let subscriber: RedisClient | null = null;
let redisAvailable = false;

if (env.redisUrl) {
  try {
    publisher = createClient({ url: env.redisUrl }).on("error", (error) => {
      console.warn("[Redis] Publisher error:", error?.message || error);
      redisAvailable = false;
    });

    subscriber = createClient({ url: env.redisUrl }).on("error", (error) => {
      console.warn("[Redis] Subscriber error:", error?.message || error);
      redisAvailable = false;
    });
  } catch (err) {
    console.warn("[Redis] Initialization skipped:", err);
  }
}

export async function connectRedis(): Promise<void> {
  if (!publisher || !subscriber) {
    console.log("[EngineClient] No REDIS_URL provided; running in direct serverless mode.");
    redisAvailable = false;
    return;
  }
  try {
    await Promise.all([publisher.connect(), subscriber.connect()]);
    redisAvailable = true;
    console.log("[EngineClient] Connected to Redis successfully.");
  } catch (err) {
    console.warn("[EngineClient] Redis connection failed; engine commands unavailable:", (err as Error).message);
    redisAvailable = false;
  }
}

export async function pingRedis(): Promise<string> {
  if (redisAvailable && publisher) {
    return String(await publisher.ping());
  }
  return "PONG (serverless-direct)";
}

export async function updateRedisBalance(userId: string, amount: number): Promise<void> {
  if (redisAvailable && publisher) {
    await publisher.hSet("balances", userId, amount.toString());
  }
  await prisma.balance.upsert({
    where: { userId },
    update: { usd: amount },
    create: { userId, usd: amount },
  });
}

// Direct serverless execution of engine commands
async function executeDirect(
  type: EngineCommandType,
  payload: Record<string, unknown>,
  correlationId: string = crypto.randomUUID()
): Promise<EngineResponse> {
  try {
    const userId = payload.userId ? String(payload.userId) : "";

    switch (type) {
      case "get_user_balance": {
        let userBalance = await prisma.balance.findUnique({ where: { userId } });
        if (!userBalance) {
          userBalance = await prisma.balance.create({
            data: { userId, usd: 50000 },
          });
        }
        return { correlationId, ok: true, data: { balance: userBalance.usd } };
      }

      case "deposit": {
        const amount = Number(payload.amount);
        const updated = await prisma.balance.upsert({
          where: { userId },
          update: { usd: { increment: amount } },
          create: { userId, usd: amount + 50000 },
        });
        return { correlationId, ok: true, data: { balance: updated.usd } };
      }

      case "get_positions": {
        const fills = await prisma.fill.findMany({
          where: { userId },
          orderBy: { id: "asc" },
        });

        const positionsMap = new Map<string, { qty: number; avgCost: number }>();

        for (const fill of fills) {
          const current = positionsMap.get(fill.asset) ?? { qty: 0, avgCost: 0 };
          const delta = fill.side === "BUY" ? fill.qty : -fill.qty;
          const price = fill.price ?? 0;
          const qty = current.qty + delta;
          if (qty === 0) {
            positionsMap.delete(fill.asset);
            continue;
          }

          let avgCost = current.avgCost;
          if (current.qty === 0 || Math.sign(qty) !== Math.sign(current.qty)) {
            avgCost = price;
          } else if (Math.sign(current.qty) === Math.sign(delta)) {
            avgCost = (Math.abs(current.qty) * current.avgCost + fill.qty * price) /
              Math.abs(qty);
          }
          // A partial close realizes P&L without changing the remaining entry cost.
          positionsMap.set(fill.asset, { qty, avgCost });
        }

        const positions = Array.from(positionsMap.entries()).map(([symbol, pos]) => ({
          symbol,
          ...pos,
          side: pos.qty > 0 ? "LONG" : "SHORT",
        }));

        return { correlationId, ok: true, data: { positions } };
      }

      case "get_depth": {
        const symbol = String(payload.symbol || "BTCUSDT");
        const openOrders = await prisma.order.findMany({
          where: { market: symbol, status: "OPEN" },
          orderBy: { createdAt: "desc" },
          take: 50,
        });
        return { correlationId, ok: true, data: { orders: openOrders } };
      }

      case "get_order": {
        const orderId = Number(payload.orderId);
        const order = await prisma.order.findFirst({ where: { id: orderId, userId } });
        if (!order) {
          return { correlationId, ok: false, error: "Order not found" };
        }
        return { correlationId, ok: true, data: order };
      }

      case "cancel_order": {
        const orderId = Number(payload.orderId);
        const cancelled = await prisma.$transaction(async (tx) => {
          const order = await tx.order.findFirst({
            where: { id: orderId, userId, status: "OPEN" },
          });
          if (!order) return false;
          const updated = await tx.order.updateMany({
            where: { id: orderId, userId, status: "OPEN" },
            data: { status: "CANCELLED" },
          });
          if (updated.count !== 1) return false;
          if (order.side === "BUY" && order.price != null) {
            const refund = (order.qty - order.filledQty) * order.price;
            await tx.balance.update({
              where: { userId },
              data: { usd: { increment: refund } },
            });
          }
          return true;
        });
        if (!cancelled) {
          return { correlationId, ok: false, error: "Order not found or not open" };
        }
        return {
          correlationId,
          ok: true,
          data: { message: "Order cancelled successfully", orderId },
        };
      }

      case "create_order": {
        const orderType = (payload.type as string).toUpperCase() as
          | "MARKET"
          | "LIMIT";
        const orderSide = (payload.side as string).toUpperCase() as
          | "BUY"
          | "SELL";
        const symbol = String(payload.symbol || "BTCUSDT");
        const qty = Number(payload.qty);
        let price = payload.price != null ? Number(payload.price) : null;

        // Paper executions still need a genuine quote. Never execute at a
        // hardcoded price after an upstream failure.
        let mark: number | null = null;
        try {
          const cleanSymbol = symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
          const tickerRes = await fetch(
            `https://data-api.binance.vision/api/v3/ticker/price?symbol=${cleanSymbol}`,
            { signal: AbortSignal.timeout(5000) },
          );
          if (tickerRes.ok) {
            const tickerData = (await tickerRes.json()) as { price?: string };
            const parsed = Number(tickerData.price);
            if (Number.isFinite(parsed) && parsed > 0) mark = parsed;
          }
        } catch {
          // Report a quote outage instead of inventing an execution price.
        }
        if (mark === null) return { correlationId, ok: false, error: "MARKET_PRICE_UNAVAILABLE" };

        const shouldFillImmediately =
          orderType === "MARKET" ||
          (orderType === "LIMIT" && price !== null &&
            ((orderSide === "BUY" && price >= mark) ||
              (orderSide === "SELL" && price <= mark)));
        const execPrice = shouldFillImmediately ? mark : price!;
        const totalCost = execPrice * qty;
        if (!Number.isFinite(totalCost) || totalCost <= 0) {
          return { correlationId, ok: false, error: "INVALID_ORDER_VALUE" };
        }

        // Reserve/debit cash before creating a buy. This conditional update
        // prevents concurrent orders from consuming the same available cash.
        return await prisma.$transaction(async tx => {
          await tx.balance.upsert({
            where: { userId },
            create: { userId, usd: 50000 },
            update: {},
          });
          if (orderSide === "BUY") {
            const debit = await tx.balance.updateMany({
              where: { userId, usd: { gte: totalCost } },
              data: { usd: { decrement: totalCost } },
            });
            if (debit.count !== 1) return { correlationId, ok: false, error: "INSUFFICIENT_FUNDS" };
          }
          const order = await tx.order.create({
            data: {
              userId, market: symbol, price, qty, type: orderType, side: orderSide,
              filledQty: shouldFillImmediately ? qty : 0,
              status: shouldFillImmediately ? "FILLED" : "OPEN",
            },
          });
          if (shouldFillImmediately) {
            await tx.fill.create({
              data: { userId, asset: symbol, qty, price: execPrice, side: orderSide, type: orderType, originalOrderId: order.id },
            });
            if (orderSide === "SELL") {
              await tx.balance.update({
                where: { userId },
                data: { usd: { increment: totalCost } },
              });
            }
            return {
              correlationId, ok: true,
              data: { message: "Order executed successfully", orderId: order.id, status: "FILLED", executedPrice: execPrice, executedQty: qty },
            };
          }
          return {
            correlationId, ok: true,
            data: { message: "Limit order placed successfully", orderId: order.id, status: "OPEN" },
          };
        });
      }

      default:
        return { correlationId, ok: false, error: `Unsupported command: ${type}` };
    }
  } catch (error) {
    console.error(`[EngineClient] Error in executeDirect (${type}):`, error);
    return {
      correlationId,
      ok: false,
      error: "ENGINE_UNAVAILABLE",
    };
  }
}

export async function sendToEngine(
  type: EngineCommandType,
  payload: Record<string, unknown>
): Promise<EngineResponse> {
  if (!env.redisUrl) {
    return executeDirect(type, payload);
  }

  const correlationId = crypto.randomUUID();
  if (!redisAvailable || !publisher) {
    return { correlationId, ok: false, error: "ENGINE_UNAVAILABLE" };
  }

  const responsePromise = waitForEngineResponse(correlationId, env.engineTimeoutMs);
  const message: EngineRequest = {
    correlationId,
    responseQueue: env.responseQueue,
    type,
    payload,
  };

  try {
    const [, response] = await Promise.all([
      publisher.lPush(env.incomingQueue, JSON.stringify(message)),
      responsePromise,
    ]);
    return response;
  } catch (err) {
    // A failed acknowledgement does not prove the engine failed to execute.
    // Replaying directly can double-debit a balance or create duplicate orders.
    const response: EngineResponse = {
      correlationId,
      ok: false,
      error: "ENGINE_OUTCOME_UNKNOWN",
    };
    resolveEngineResponse(response);
    console.warn("[EngineClient] Queue outcome unknown:", (err as Error).message);
    return response;
  }
}

export async function listenForEngineResponses(): Promise<void> {
  if (!redisAvailable || !subscriber) {
    return;
  }
  console.log(`Listening for engine responses on ${env.responseQueue}`);

  while (redisAvailable) {
    try {
      const response = await subscriber.brPop(env.responseQueue, 0);
      if (!response) continue;

      const parsedResponse = JSON.parse(String(response.element)) as EngineResponse;
      resolveEngineResponse(parsedResponse);
    } catch (error) {
      if (!redisAvailable) break;
      console.error("Invalid engine response", error);
    }
  }
}
