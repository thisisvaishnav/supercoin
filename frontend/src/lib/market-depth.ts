type Entry = { price: number; size: number; total: number };
export type BookSnapshot = { id: number; bids: Entry[]; asks: Entry[]; midpoint: number; spread: number };
export function parseBook(raw: unknown): BookSnapshot {
  if (typeof raw !== "object" || raw === null || !("lastUpdateId" in raw) || !("bids" in raw) || !("asks" in raw) || typeof raw.lastUpdateId !== "number" || !Number.isSafeInteger(raw.lastUpdateId) || raw.lastUpdateId < 0) throw new Error("Invalid order book");
  const rows = (input: unknown, descending: boolean) => {
    if (!Array.isArray(input) || input.length === 0) throw new Error("Invalid order book");
    const parsed = input.map(row => {
      if (!Array.isArray(row) || row.length < 2) throw new Error("Invalid order book level");
      const price = Number(row[0]), size = Number(row[1]);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size < 0) throw new Error("Invalid order book level");
      return { price, size };
    }).filter(row=>row.size > 0).sort((a,b)=>descending ? b.price-a.price : a.price-b.price).slice(0, 8);
    let total = 0;
    return parsed.map(row => ({...row, total: total += row.size}));
  };
  const bids = rows(raw.bids, true), asks = rows(raw.asks, false);
  if (!bids.length || !asks.length || bids[0].price >= asks[0].price) throw new Error("Invalid crossed order book");
  return { id:raw.lastUpdateId, bids, asks, midpoint:(bids[0].price+asks[0].price)/2, spread:asks[0].price-bids[0].price };
}
export function acceptBook(previous: BookSnapshot | null, next: BookSnapshot): BookSnapshot {
  return previous && next.id < previous.id ? previous : next;
}
