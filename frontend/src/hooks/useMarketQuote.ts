import { useEffect, useState } from "react";
import { marketQuote } from "../lib/paper-ledger.js";
import type { Quote } from "../lib/paper-ledger.js";

type Status = "disconnected" | "connecting" | "connected" | "error";
const TICKER = "https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT";
const STREAM = "wss://data-stream.binance.vision:443/ws/btcusdt@trade";

/** Public market data only. No user ID, token, account API, or backend socket. */
export function useMarketQuote() {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [status, setStatus] = useState<Status>("connecting");
  const [lastUpdate, setLastUpdate] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: number | null = null;
    let lastReceived = 0;
    let activeRequest = false;
    let request: AbortController | null = null;

    const accept = (value: unknown) => {
      const price = Number(value);
      if (stopped || !Number.isFinite(price) || price <= 0) return;
      const at = Date.now();
      lastReceived = at;
      setQuote(marketQuote(price, at));
      setLastUpdate(new Date(at).toLocaleTimeString());
      setStatus("connected");
    };
    const poll = async () => {
      if (stopped || activeRequest || Date.now() - lastReceived < 10_000) return;
      activeRequest = true;
      const startedAt = Date.now();
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 5000);
      try {
        const response = await fetch(TICKER, { signal: request.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Quote unavailable");
        const data: unknown = await response.json();
        if (lastReceived <= startedAt && typeof data === "object" && data !== null && "price" in data) accept(data.price);
      } catch {
        if (!stopped && Date.now() - lastReceived > 30_000) {
          setQuote(null);
          setStatus("error");
        }
      } finally {
        activeRequest = false;
        window.clearTimeout(timeout);
      }
    };
    const connect = () => {
      if (stopped) return;
      try {
        socket = new WebSocket(STREAM);
        socket.onmessage = event => {
          try { const data = JSON.parse(event.data); if (data.s === "BTCUSDT") accept(data.p); } catch { /* invalid tick */ }
        };
        socket.onerror = () => { void poll(); };
        socket.onclose = () => {
          if (stopped) return;
          void poll();
          retry = window.setTimeout(connect, 3000);
        };
      } catch { void poll(); }
    };
    connect();
    void poll();
    const timer = window.setInterval(() => {
      if (lastReceived && Date.now() - lastReceived > 30_000) {
        setQuote(null);
        setStatus("error");
      }
      void poll();
    }, 3000);
    return () => {
      stopped = true;
      request?.abort();
      socket?.close();
      if (retry !== null) window.clearTimeout(retry);
      window.clearInterval(timer);
    };
  }, []);
  return { quote, status, lastUpdate };
}
