// src/components/OrderBook.tsx - Clean Retro Order Book Component

import React, { useState, useEffect } from "react";
import { parseBook, acceptBook } from "../lib/market-depth.js";
import type { BookSnapshot } from "../lib/market-depth.js";

interface OrderBookProps {
  symbol: string;
}

const formatNumber = (n: number, decimals = 2) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export const OrderBook: React.FC<OrderBookProps> = ({ symbol }) => {
  const [book, setBook] = useState<BookSnapshot | null>(null);
  const [bookStatus, setBookStatus] = useState<"loading" | "live" | "snapshot" | "unavailable">("loading");
  useEffect(() => {
    let stopped = false, fetching = false, receivedAt = 0;
    let latest: BookSnapshot | null = null;
    let request: AbortController | null = null, socket: WebSocket | null = null;
    let reconnect: number | null = null;
    const accept = (value: unknown, source: "live" | "snapshot") => {
      if (stopped) return;
      const next = parseBook(value);
      const accepted = acceptBook(latest, next);
      if (accepted !== next) return;
      latest = next;
      receivedAt = Date.now();
      setBook(next); setBookStatus(source);
    };
    const load = async () => {
      if (fetching || stopped || Date.now() - receivedAt < 3000) return;
      fetching = true;
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 5000);
      const started = Date.now();
      try {
        const res = await fetch(`https://data-api.binance.vision/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=10`, { signal: request.signal });
        if (!res.ok) throw new Error("Depth unavailable");
        const data: unknown = await res.json();
        if (receivedAt <= started) accept(data, "snapshot");
      } catch {
        if (!stopped && Date.now() - receivedAt > 10000) { setBook(null); setBookStatus("unavailable"); }
      } finally { window.clearTimeout(timeout); fetching = false; }
    };
    const connect = () => {
      if (stopped) return;
      try {
        socket = new WebSocket(`wss://data-stream.binance.vision:443/ws/${symbol.toLowerCase()}@depth10`);
        socket.onmessage = event => { try { accept(JSON.parse(event.data), "live"); } catch { /* ignore malformed market frame */ } };
        socket.onerror = () => { void load(); };
        socket.onclose = () => { if (!stopped) { void load(); reconnect = window.setTimeout(connect, 3000); } };
      } catch { void load(); }
    };
    connect(); void load();
    const timer = window.setInterval(()=>{ if (receivedAt && Date.now()-receivedAt>10000) {setBook(null);setBookStatus("unavailable");} void load(); },3000);
    return () => { stopped = true; request?.abort(); socket?.close(); window.clearInterval(timer); if (reconnect !== null) window.clearTimeout(reconnect); };
  }, [symbol]);
  const bids = book?.bids ?? [], asks = book?.asks ?? [];

  const maxCumulative = Math.max(
    ...asks.map((a) => a.total),
    ...bids.map((b) => b.total),
    0.01
  );

  const midPrice = book?.midpoint ?? null;
  const spread = book?.spread ?? null;

  return (
    <div className="order-book-card supercoin-card">
      <div className="card-header">
        <h2 className="card-title">Order Book</h2>
        <span className="live-pill">{bookStatus === "live" ? "BINANCE LIVE DEPTH" : bookStatus === "snapshot" ? "BINANCE SNAPSHOT" : bookStatus === "loading" ? "LOADING" : "UNAVAILABLE"}</span>
      </div>

      <div className="book-columns-header">
        <span className="col-price">Price (USDT)</span>
        <span className="col-size">Size (BTC)</span>
        <span className="col-total">Total</span>
      </div>

      <div id="asks" className="book-rows-container">
        {asks.map((x, idx) => {
          const widthPct = Math.min(100, Math.max(4, (x.total / maxCumulative) * 100));
          return (
            <div key={`ask-${idx}`} className="book-row ask-row">
              <div
                className="depth-bar ask-depth"
                style={{ width: `${widthPct}%` }}
              />
              <span className="row-val price-val text-dn">{formatNumber(x.price)}</span>
              <span className="row-val size-val">{formatNumber(x.size, 4)}</span>
              <span className="row-val total-val">{formatNumber(x.total, 4)}</span>
            </div>
          );
        })}
      </div>

      <div className="book-mid-bar">
        <div className="mid-price-group">
          <strong id="mid" className="mid-price text-up">
            {midPrice === null ? "—" : formatNumber(midPrice)}
          </strong>
          <span className="mid-arrow">MID</span>
        </div>
        <span className="spread-label">Spread {spread === null ? "—" : spread.toFixed(2)}</span>
      </div>

      <div id="bids" className="book-rows-container">
        {bids.map((x, idx) => {
          const widthPct = Math.min(100, Math.max(4, (x.total / maxCumulative) * 100));
          return (
            <div key={`bid-${idx}`} className="book-row bid-row">
              <div
                className="depth-bar bid-depth"
                style={{ width: `${widthPct}%` }}
              />
              <span className="row-val price-val text-up">{formatNumber(x.price)}</span>
              <span className="row-val size-val">{formatNumber(x.size, 4)}</span>
              <span className="row-val total-val">{formatNumber(x.total, 4)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
