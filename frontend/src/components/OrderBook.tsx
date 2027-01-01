// src/components/OrderBook.tsx - Clean Retro Order Book Component

import React, { useState, useEffect } from "react";

interface OrderBookProps {
  symbol: string;
  currentPrice: number | null;
  refreshTrigger: number;
}

interface OrderBookEntry {
  price: number;
  size: number;
  total: number;
}

const formatNumber = (n: number, decimals = 2) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export const OrderBook: React.FC<OrderBookProps> = ({
  symbol,
  currentPrice,
  refreshTrigger,
}) => {
  const [bids, setBids] = useState<OrderBookEntry[]>([]);
  const [asks, setAsks] = useState<OrderBookEntry[]>([]);
  const [bookStatus, setBookStatus] = useState<"loading" | "live" | "unavailable">("loading");

  useEffect(() => {
    let cancelled = false;
    let fetching = false;
    let request: AbortController | null = null;
    const load = async () => {
      if (fetching || cancelled) return;
      fetching = true;
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 5000);
      try {
        const res = await fetch(`https://data-api.binance.vision/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=10`, { signal: request.signal });
        if (!res.ok) throw new Error("Depth unavailable");
        const data = await res.json() as { asks: string[][]; bids: string[][] };
        const rows = (levels: string[][]) => {
          let total = 0;
          return levels.slice(0, 8).map(([px, qty]) => {
            const price = Number(px), size = Number(qty);
            if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size < 0) throw new Error("Invalid depth");
            total += size;
            return { price, size, total };
          });
        };
        const nextAsks = rows(data.asks), nextBids = rows(data.bids);
        if (!cancelled) {
          setAsks(nextAsks);
          setBids(nextBids);
          setBookStatus("live");
        }
      } catch {
        if (!cancelled) {
          setAsks([]);
          setBids([]);
          setBookStatus("unavailable");
        }
      } finally {
        window.clearTimeout(timeout);
        fetching = false;
      }
    };
    setBookStatus("loading");
    void load();
    const timer = window.setInterval(load, 10000);
    return () => { cancelled = true; request?.abort(); window.clearInterval(timer); };
  }, [symbol, refreshTrigger]);

  const maxCumulative = Math.max(
    ...asks.map((a) => a.total),
    ...bids.map((b) => b.total),
    0.01
  );

  const midPrice = currentPrice;
  const spread = asks.length && bids.length ? asks[0].price - bids[0].price : null;

  return (
    <div className="order-book-card supercoin-card">
      <div className="card-header">
        <h2 className="card-title">Order Book</h2>
        <span className="live-pill">{bookStatus === "live" ? "BINANCE SPOT" : bookStatus === "loading" ? "LOADING" : "UNAVAILABLE"}</span>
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
          <span className="mid-arrow">↑</span>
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
