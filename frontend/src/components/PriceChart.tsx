// src/components/PriceChart.tsx - Real-time Candlestick Chart in Clean Retro UI

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createChart, CandlestickSeries } from "lightweight-charts";
import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";

interface PriceChartProps {
  currentPrice: number | null;
  symbol: string;
}

interface CandleData {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
}

type Timeframe = "5m" | "15m" | "1h" | "2h" | "1d";

const intervalSeconds: Record<Timeframe, number> = {
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "2h": 7200,
  "1d": 86400,
};

export const PriceChart: React.FC<PriceChartProps> = ({
  currentPrice,
  symbol,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [historyState, setHistoryState] = useState<"loading" | "live" | "unavailable">("loading");
  const [marketStats, setMarketStats] = useState<{ change: number; volume: number; low: number; high: number } | null>(null);

  // Default to 5m timeframe with 2h support for detailed candle viewing
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>("5m");

  interface CurrentCandle {
    time: UTCTimestamp;
    open: number;
    high: number;
    low: number;
    close: number;
  }
  const currentCandleRef = useRef<CurrentCandle | null>(null);

  // Only display real historical data. An unavailable feed must be visible.
  const fetchHistory = useCallback(
    async (tf: Timeframe, signal: AbortSignal) => {
      if (!seriesRef.current) return;
      const series = seriesRef.current;
      const chart = chartRef.current;
      setHistoryState("loading");
      currentCandleRef.current = null;
      series.setData([]);

      const querySymbol = symbol.toUpperCase().includes("USDT")
        ? symbol.toUpperCase()
        : `${symbol.toUpperCase()}USDT`;

      try {
        const response = await fetch(
          `https://data-api.binance.vision/api/v3/klines?symbol=${querySymbol}&interval=${tf}&limit=80`, { signal }
        );
        if (!response.ok) {
          throw new Error(`Binance API response error: ${response.status}`);
        }
        const rawData: unknown = await response.json();
        if (!Array.isArray(rawData) || rawData.length === 0) {
          throw new Error("Invalid Binance API response format");
        }

        const formattedData: CandleData[] = rawData.map((item: unknown) => {
          if (!Array.isArray(item) || item.length < 5) throw new Error("Invalid candle");
          return {
          time: Math.floor(Number(item[0]) / 1000) as UTCTimestamp,
          open: parseFloat(String(item[1])),
          high: parseFloat(String(item[2])),
          low: parseFloat(String(item[3])),
          close: parseFloat(String(item[4])),
          };
        });

        if (signal.aborted) return;
        if (!formattedData.every(item => [item.time, item.open, item.high, item.low, item.close].every(Number.isFinite))) throw new Error("Invalid candle values");
        series.setData(formattedData);
        setHistoryState("live");
        chart?.timeScale().fitContent();

        const lastCandle = formattedData[formattedData.length - 1];
        currentCandleRef.current = {
          time: lastCandle.time,
          open: lastCandle.open,
          high: lastCandle.high,
          low: lastCandle.low,
          close: lastCandle.close,
        };
      } catch {
        if (!signal.aborted) setHistoryState("unavailable");
      }

    },
    [symbol]
  );

  // 1. Initialize Lightweight Chart ONCE on mount
  useEffect(() => {
    if (!chartContainerRef.current) return;

    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth || 600,
      height: chartContainerRef.current.clientHeight || 280,
      layout: {
        background: { color: "#faf7ee" }, // var(--surface)
        textColor: "#1c1a17", // var(--ink)
        fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace",
      },
      grid: {
        vertLines: { color: "#ded7c2", style: 2 }, // var(--line)
        horzLines: { color: "#ded7c2", style: 2 },
      },
      crosshair: {
        mode: 1,
      },
      rightPriceScale: {
        borderColor: "#ded7c2",
      },
      timeScale: {
        borderColor: "#ded7c2",
        timeVisible: true,
        secondsVisible: false,
      },
    });

    chartRef.current = chart;

    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#2e7d32", // Accessible forest green
      downColor: "#b73234", // Crisp retro red
      borderUpColor: "#2e7d32",
      borderDownColor: "#b73234",
      wickUpColor: "#2e7d32",
      wickDownColor: "#b73234",
    });

    seriesRef.current = series;

    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      if (chartRef.current && width > 0 && height > 0) {
        chartRef.current.resize(width, height);
        chartRef.current.timeScale().fitContent();
      }
    });

    if (chartContainerRef.current) {
      resizeObserver.observe(chartContainerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []); // Run once on mount

  // 2. Fetch history when timeframe or symbol updates
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void fetchHistory(activeTimeframe, controller.signal); });
    return () => controller.abort();
  }, [activeTimeframe, fetchHistory]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Market stats unavailable");
        const result = await response.json();
        const stats = { change: Number(result.priceChangePercent), volume: Number(result.volume), low: Number(result.lowPrice), high: Number(result.highPrice) };
        if (!controller.signal.aborted && Object.values(stats).every(Number.isFinite)) setMarketStats(stats);
      } catch {
        if (!controller.signal.aborted) setMarketStats(null);
      }
    };
    void load();
    const timer = window.setInterval(load, 60000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [symbol]);

  // 3. Stream real-time price updates into active candle
  useEffect(() => {
    if (!currentPrice || !seriesRef.current || historyState === "loading") return;
    const series = seriesRef.current;
    const now = Math.floor(Date.now() / 1000);
    const interval = intervalSeconds[activeTimeframe];

    const candleTime = (Math.floor(now / interval) * interval) as UTCTimestamp;
    let currentCandle = currentCandleRef.current;
    if (currentCandle && candleTime < currentCandle.time) return;

    if (!currentCandle || currentCandle.time !== candleTime) {
      currentCandle = {
        time: candleTime,
        open: currentPrice,
        high: currentPrice,
        low: currentPrice,
        close: currentPrice,
      };
    } else {
      currentCandle.high = Math.max(currentCandle.high, currentPrice);
      currentCandle.low = Math.min(currentCandle.low, currentPrice);
      currentCandle.close = currentPrice;
    }

    currentCandleRef.current = currentCandle;
    series.update(currentCandle);
  }, [currentPrice, activeTimeframe, historyState]);

  const displayPrice = currentPrice
    ? currentPrice.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "—";

  return (
    <div className="chart-card supercoin-card">
      <div className="pair-bar">
        <div className="pair-primary">
          <div className="symbol-badge">
            <span className="symbol-bullet">•</span>
            <h1 className="symbol-title">{symbol === "BTCUSDT" ? "BTC/USDT" : symbol}</h1>
            <span className="market-tag">PAPER</span>
          </div>

          <div className="price-group">
            <strong className="market-price" id="last">
              {displayPrice}
            </strong>
            <span className={marketStats && marketStats.change >= 0 ? "price-change-up" : "price-change-dn"}>{marketStats ? `${marketStats.change.toFixed(2)}%` : "—"}</span>
          </div>
        </div>

        <div className="pair-stats">
          <div className="stat-pill">
            <span className="stat-label">24h Vol</span>
            <span className="stat-value">{marketStats ? `${marketStats.volume.toLocaleString(undefined, { maximumFractionDigits: 0 })} BTC` : "—"}</span>
          </div>
          <div className="stat-pill">
            <span className="stat-label">24h Range</span>
            <span className="stat-value">{marketStats ? `${marketStats.low.toLocaleString()} – ${marketStats.high.toLocaleString()}` : "—"}</span>
          </div>
        </div>
      </div>

      <div className="chart-controls-bar">
        <div className="timeframe-group" role="group" aria-label="Chart Interval">
          {(["5m", "15m", "1h", "2h", "1d"] as const).map((tf) => (
            <button
              key={tf}
              aria-pressed={activeTimeframe === tf}
              onClick={() => { if (tf !== activeTimeframe) { setHistoryState("loading"); setActiveTimeframe(tf); } }}
              className="tf-button"
            >
              {tf}
            </button>
          ))}
        </div>

        <span className="chart-feed-badge">{historyState === "unavailable" ? "HISTORY UNAVAILABLE · LIVE TICKS ONLY" : historyState === "loading" ? "LOADING HISTORY" : "BINANCE SPOT FEED"}</span>
      </div>

      <div className="chart-canvas-container">
        <div
          ref={chartContainerRef}
          style={{ width: "100%", height: "100%", minHeight: "260px" }}
        />
      </div>
    </div>
  );
};
