// Read-only UI record types for the browser-local paper account.
export interface Position {
  symbol: string;
  qty: number;
  avgCost: number;
  side: "LONG" | "SHORT";
}
export interface AccountOrder {
  id: number;
  market: string;
  price: number | null;
  qty: number;
  type: "MARKET" | "LIMIT";
  side: "BUY" | "SELL";
  filledQty: number;
  status: "OPEN" | "PARTIALLY_FILLED" | "FILLED" | "CANCELLED";
  createdAt: string;
}
export interface AccountTrade {
  id: number;
  asset: string;
  price: number | null;
  qty: number;
  type: string;
  side: "BUY" | "SELL";
  createdAt: string;
}
