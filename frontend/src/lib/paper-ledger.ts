import type { AccountOrder, AccountTrade, Position } from "./paper-types.js";

const SATOSHIS = 100_000_000;
const INITIAL_CASH = 5_000_000; // $50,000.00 in virtual cash
const QUOTE_MAX_AGE_MS = 30_000;
type PaperSide = "BUY" | "SELL";
type PaperType = "MARKET" | "LIMIT";
type PaperStatus = "OPEN" | "FILLED" | "CANCELLED";
type PaperOrder = {
  id: number; side: PaperSide; type: PaperType; status: PaperStatus;
  qtySats: number; limitCents: number | null; createdAt: string;
  cancelReason?: "below-minimum";
};
type PaperFill = {
  id: number; side: PaperSide; type: PaperType; qtySats: number;
  priceCents: number; createdAt: string;
};
type EquitySample = { day: string; cents: number };
export type PaperLedger = {
  version: 1; cashCents: number; btcSats: number; basisCents: number;
  nextId: number; orders: PaperOrder[]; fills: PaperFill[];
  equityHistory?: EquitySample[];
};
export type Quote = { price: number; observedAt: number };
export type PaperStorage = Pick<Storage, "getItem" | "setItem">;
export type ExclusiveLock = <T>(key: string, action: () => T) => Promise<T>;

export function marketQuote(price: number, observedAt = Date.now()): Quote {
  return { price, observedAt };
}
export function paperKey(accountId: string): string {
  if (!accountId) throw new Error("Sign in to use your paper account.");
  return `supercoin:paper:v1:${encodeURIComponent(accountId)}`;
}
function initialLedger(): PaperLedger {
  return { version: 1, cashCents: INITIAL_CASH, btcSats: 0, basisCents: 0, nextId: 1, orders: [], fills: [] };
}
const int = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const positive = (v: unknown): v is number => int(v) && v > 0;
const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const sideValid = (v: unknown) => v === "BUY" || v === "SELL";
const typeValid = (v: unknown) => v === "MARKET" || v === "LIMIT";
const dateValid = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));

/** Round one execution/reservation to the nearest cent with integer arithmetic. */
function roundedCashValue(priceCents: number, qtySats: number): number {
  return Number((BigInt(priceCents) * BigInt(qtySats) + 50_000_000n) / 100_000_000n);
}
function cashValue(priceCents: number, qtySats: number): number {
  const value = roundedCashValue(priceCents, qtySats);
  if (!positive(value)) throw new Error("Order value must be at least one cent.");
  return value;
}
function reserves(s: PaperLedger): { cash: number; btc: number } {
  let cash = 0, btc = 0;
  for (const order of s.orders) {
    if (order.status !== "OPEN") continue;
    if (order.side === "BUY") cash += cashValue(order.limitCents!, order.qtySats);
    else btc += order.qtySats;
  }
  if (!int(cash) || !int(btc)) throw new Error("Invalid paper account reservations.");
  return { cash, btc };
}
function decode(raw: string): PaperLedger {
  try {
    const v: unknown = JSON.parse(raw);
    if (!obj(v) || v.version !== 1 || !int(v.cashCents) || !int(v.btcSats) || !int(v.basisCents) ||
        !positive(v.nextId) || !Array.isArray(v.orders) || !Array.isArray(v.fills)) throw new Error("Invalid ledger");
    if (v.btcSats === 0 && v.basisCents !== 0) throw new Error("Invalid cost basis");
    const ids = new Map<number, Record<string, unknown>>();
    for (const order of v.orders) {
      if (!obj(order) || !positive(order.id) || order.id >= v.nextId || ids.has(order.id) ||
          !sideValid(order.side) || !typeValid(order.type) || !positive(order.qtySats) ||
          !dateValid(order.createdAt) || !["OPEN","FILLED","CANCELLED"].includes(String(order.status)) ||
          (order.type === "LIMIT" ? !positive(order.limitCents) : order.limitCents !== null) ||
          (order.status === "OPEN" && order.type !== "LIMIT")) throw new Error("Invalid order");
      if (order.cancelReason !== undefined && (order.cancelReason !== "below-minimum" || order.status !== "CANCELLED")) throw new Error("Invalid cancellation");
      ids.set(order.id, order);
    }
    const fillIds = new Set<number>();
    for (const fill of v.fills) {
      if (!obj(fill) || !positive(fill.id) || !ids.has(fill.id) || fillIds.has(fill.id) ||
          !sideValid(fill.side) || !typeValid(fill.type) || !positive(fill.qtySats) ||
          !positive(fill.priceCents) || !dateValid(fill.createdAt)) throw new Error("Invalid fill");
      const original = ids.get(fill.id);
      if (!original || original.status !== "FILLED" || original.side !== fill.side ||
          original.type !== fill.type || original.qtySats !== fill.qtySats) throw new Error("Inconsistent fill");
      fillIds.add(fill.id);
    }
    if (v.orders.some(o => o.status === "FILLED" && !fillIds.has(o.id))) throw new Error("Missing fill");
    if (v.equityHistory !== undefined && (!Array.isArray(v.equityHistory) || v.equityHistory.length > 8 ||
      v.equityHistory.some((sample, i, all) => !obj(sample) || typeof sample.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(sample.day) || !dateValid(sample.day) || !int(sample.cents) ||
        (i > 0 && all[i-1].day >= sample.day)))) throw new Error("Invalid equity history");
    const ledger = v as unknown as PaperLedger;
    realizedProfit(ledger);
    const locked = reserves(ledger);
    if (locked.cash > ledger.cashCents || locked.btc > ledger.btcSats) throw new Error("Invalid balances");
    return ledger;
  } catch {
    throw new Error("Paper account storage is invalid. Your records have not been reset.");
  }
}

function quoteCents(quote: Quote | null): number {
  if (!quote || !Number.isFinite(quote.price) || quote.price <= 0 ||
      !Number.isFinite(quote.observedAt) || quote.observedAt > Date.now() + 1000 ||
      Date.now() - quote.observedAt > QUOTE_MAX_AGE_MS) {
    throw new Error("Live quote is unavailable or stale. No order was placed.");
  }
  const cents = Math.round(quote.price * 100);
  if (!positive(cents)) throw new Error("Live quote is invalid.");
  return cents;
}
function quantitySats(qty: number): number {
  const sats = Math.round(qty * SATOSHIS);
  if (!positive(sats) || Math.abs(qty * SATOSHIS - sats) > 0.000001) throw new Error("Enter a positive BTC quantity with up to eight decimals.");
  return sats;
}
function limitPriceCents(limit: number | null): number {
  const cents = Math.round((limit ?? 0) * 100);
  if (!positive(cents) || Math.abs((limit ?? 0) * 100 - cents) > 0.000001) throw new Error("Enter a positive limit price with up to two decimals.");
  return cents;
}
function crosses(order: PaperOrder, price: number): boolean {
  return order.type === "MARKET" || (order.side === "BUY" ? price <= order.limitCents! : price >= order.limitCents!);
}

function fill(s: PaperLedger, order: PaperOrder, price: number): void {
  const spend = cashValue(price, order.qtySats);
  if (order.side === "BUY") {
    s.cashCents -= spend;
    s.btcSats += order.qtySats;
    s.basisCents += spend;
  } else {
    const soldBasis = Number(BigInt(s.basisCents) * BigInt(order.qtySats) / BigInt(s.btcSats));
    s.cashCents += spend;
    s.btcSats -= order.qtySats;
    s.basisCents = s.btcSats === 0 ? 0 : s.basisCents - soldBasis;
  }
  if (!int(s.cashCents) || !int(s.btcSats) || !int(s.basisCents)) throw new Error("Paper account value is out of range.");
  order.status = "FILLED";
  s.fills.push({ id: order.id, side: order.side, type: order.type, qtySats: order.qtySats, priceCents: price, createdAt: new Date().toISOString() });
}

function realizedProfit(s: PaperLedger): number {
  let qty = 0n, basis = 0n, profit = 0n;
  for (const f of s.fills) {
    const sats = BigInt(f.qtySats);
    const value = BigInt(cashValue(f.priceCents, f.qtySats));
    if (f.side === "BUY") { qty += sats; basis += value; }
    else {
      if (qty < sats) throw new Error("Invalid trade history");
      const soldBasis = basis * sats / qty;
      profit += value - soldBasis; qty -= sats; basis -= soldBasis;
    }
  }
  return Number(profit) / 100;
}

export function accountView(s: PaperLedger): {
  balance: number; reservedCash: number; availableBtc: number;
  positions: Position[]; orders: AccountOrder[]; trades: AccountTrade[];
  realizedPnl: number; equityHistory: { day: string; equity: number }[];
  autoCancelled: number[];
} {
  const locked = reserves(s);
  return {
    balance: (s.cashCents - locked.cash) / 100,
    realizedPnl: realizedProfit(s),
    equityHistory: (s.equityHistory ?? []).map(sample => ({ day: sample.day, equity: sample.cents / 100 })),
    autoCancelled: s.orders.filter(o => o.cancelReason === "below-minimum").slice(-5).map(o=>o.id),
    reservedCash: locked.cash / 100,
    availableBtc: (s.btcSats - locked.btc) / SATOSHIS,
    positions: s.btcSats > 0 ? [{
      symbol: "BTCUSDT", qty: s.btcSats / SATOSHIS,
      avgCost: s.basisCents * SATOSHIS / s.btcSats / 100, side: "LONG",
    }] : [],
    orders: s.orders.filter(o => o.status === "OPEN").reverse().map(o => ({
      id: o.id, market: "BTCUSDT", qty: o.qtySats / SATOSHIS, filledQty: 0,
      price: o.limitCents === null ? null : o.limitCents / 100,
      side: o.side, type: o.type, status: "OPEN", createdAt: o.createdAt,
    })),
    trades: [...s.fills].reverse().map(f => ({
      id: f.id, asset: "BTCUSDT", qty: f.qtySats / SATOSHIS, price: f.priceCents / 100,
      side: f.side, type: f.type, createdAt: f.createdAt,
    })),
  };
}

/** Single localStorage snapshot is committed only under a per-account exclusive lock. */
export function makePaperAccount(accountId: string, storage: PaperStorage, lock: ExclusiveLock) {
  const key = paperKey(accountId);
  const read = (): PaperLedger => {
    let raw: string | null;
    try { raw = storage.getItem(key); } catch { throw new Error("Paper account storage is unavailable."); }
    return raw === null ? initialLedger() : decode(raw);
  };
  const update = <T>(action: (s: PaperLedger) => { changed: boolean; result: T }): Promise<T> =>
    lock(key, () => {
      const s = read();
      const { changed, result } = action(s);
      if (changed) {
        try { storage.setItem(key, JSON.stringify(s)); } catch { throw new Error("Could not save paper account storage. No change was committed."); }
      }
      return result;
    });
  return {
    read,
    place(type: "market" | "limit", side: "buy" | "sell", qty: number, limit: number | null, quote: Quote | null) {
      return update(s => {
        if (type !== "limit" && type !== "market" || side !== "buy" && side !== "sell") throw new Error("Invalid order.");
        const mark = quoteCents(quote);
        const qtySats = quantitySats(qty);
        const limitCents = type === "limit" ? limitPriceCents(limit) : null;
        const order: PaperOrder = {
          id: s.nextId++, side: side === "buy" ? "BUY" : "SELL",
          type: type === "market" ? "MARKET" : "LIMIT", status: "OPEN",
          qtySats, limitCents, createdAt: new Date().toISOString(),
        };
        const price = crosses(order, mark) ? mark : limitCents!;
        const cost = cashValue(price, qtySats);
        const locked = reserves(s);
        if (order.side === "BUY" && s.cashCents - locked.cash < cost) throw new Error("Insufficient virtual funds.");
        if (order.side === "SELL" && s.btcSats - locked.btc < qtySats) throw new Error("Insufficient BTC holdings.");
        s.orders.push(order);
        if (crosses(order, mark)) fill(s, order, mark);
        return { changed: true, result: { orderId: order.id, status: order.status, message: order.status === "FILLED" ? "Paper order filled" : "Paper limit order open" } };
      });
    },
    cancel(id: number) {
      return update(s => {
        const order = s.orders.find(o => o.id === id && o.status === "OPEN");
        if (!order) throw new Error("This order is no longer open.");
        order.status = "CANCELLED";
        return { changed: true, result: undefined };
      });
    },
    sampleEquity(price: number, at: number) {
      return update(s => {
        const cents = Math.round(price * 100);
        if (!positive(cents) || !Number.isFinite(at)) return { changed: false, result: false };
        const day = new Date(at).toISOString().slice(0, 10);
        const history = s.equityHistory ?? [];
        if (history.some(sample => sample.day >= day)) return { changed: false, result: false };
        const equityCents = s.cashCents + roundedCashValue(cents, s.btcSats);
        if (!int(equityCents)) return { changed: false, result: false };
        const cutoff = new Date(at - 7 * 86400000).toISOString().slice(0, 10);
        s.equityHistory = [...history.filter(sample => sample.day >= cutoff), { day, cents: equityCents }].slice(-8);
        return { changed: true, result: true };
      });
    },
    match(quote: Quote | null) {
      return update(s => {
        const mark = quoteCents(quote);
        let changed = false;
        for (const order of s.orders) {
          if (order.status === "OPEN" && crosses(order, mark)) {
            if (roundedCashValue(mark, order.qtySats) === 0) {
              order.status = "CANCELLED";
              order.cancelReason = "below-minimum";
            } else {
              fill(s, order, mark);
            }
            changed = true;
          }
        }
        return { changed, result: changed };
      });
    },
  };
}
export type PaperAccount = ReturnType<typeof makePaperAccount>;

export function browserPaperAccount(accountId: string): PaperAccount {
  return makePaperAccount(accountId, {
    getItem: key => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  }, async (key, action) => {
    // Without same-origin locks we cannot safely prevent two tabs spending
    // the same virtual balance. Fail closed rather than risk lost writes.
    if (!navigator.locks) throw new Error("This browser cannot safely write the local paper account. Try a current browser.");
    return navigator.locks.request(key, { mode: "exclusive" }, action);
  });
}
