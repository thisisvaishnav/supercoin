// src/components/PortfolioPage.tsx - Portfolio overview page

import React from "react";
import type { Position } from "../lib/paper-types.js";
import { TrendingUp, TrendingDown, Wallet, BarChart2, PieChart, Activity } from "lucide-react";

interface PortfolioPageProps {
  balance: number;
  positions: Position[];
  reservedCash: number;
  currentPrice: number | null;
  markObservedAt: number | null;
  realizedPnl: number;
  equityHistory: { day: string; equity: number }[];
}

// Donut chart via SVG
const DonutChart: React.FC<{ slices: { pct: number; color: string; label: string }[] }> = ({ slices }) => {
  const r = 60;
  const cx = 80;
  const cy = 80;
  let cursor = -90;
  const paths: React.ReactNode[] = [];
  slices.forEach((s, i) => {
    const angle = (s.pct / 100) * 360;
    const start = (cursor * Math.PI) / 180;
    const end = ((cursor + angle) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(start);
    const y1 = cy + r * Math.sin(start);
    const x2 = cx + r * Math.cos(end);
    const y2 = cy + r * Math.sin(end);
    const lg = angle > 180 ? 1 : 0;
    paths.push(
      <path
        key={i}
        d={`M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${lg} 1 ${x2} ${y2} Z`}
        fill={s.color}
        stroke="#ffffff"
        strokeWidth="2"
      />
    );
    cursor += angle;
  });
  return (
    <svg width="160" height="160" viewBox="0 0 160 160">
      {slices.length === 1 && slices[0].pct === 100 ? <circle cx={cx} cy={cy} r={r} fill={slices[0].color} /> : paths}
      <circle cx={cx} cy={cy} r={r * 0.52} fill="var(--surface)" />
    </svg>
  );
};

export const PortfolioPage: React.FC<PortfolioPageProps> = ({ balance, positions, reservedCash, currentPrice, markObservedAt, realizedPnl, equityHistory }) => {
  const marked = positions.map(pos => ({ ...pos, mark: pos.symbol === "BTCUSDT" ? currentPrice : null }));
  const complete = marked.every(pos => pos.mark != null && Number.isFinite(pos.mark));
  const totalUnrPnL = complete ? marked.reduce((acc, pos) => acc + (pos.mark! - pos.avgCost) * pos.qty, 0) : null;
  // Cash has already been debited/credited for filled orders. Add signed mark
  // value rather than only unrealised profit; reserved cash remains part of equity.
  const netMarkedValue = complete ? balance + reservedCash + marked.reduce((acc, pos) => acc + pos.mark! * pos.qty, 0) : null;
  const money = (n: number | null) => n === null ? "—" : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const slices = [{ label: "USDC cash", value: Math.max(0, balance + reservedCash), color: "#2196f3" },
    ...marked.filter(pos => pos.mark != null && pos.qty > 0).map(pos => ({ label: pos.symbol, value: pos.qty * pos.mark!, color: "var(--gold)" }))];
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const allocation = total > 0 ? slices.filter(slice => slice.value > 0).map(slice => ({ ...slice, pct: slice.value / total * 100 })) : [];
  const assets = [{ coin: "USDC", icon: "💵", balance: (balance + reservedCash).toFixed(2), price: "$1.00", value: money(balance + reservedCash) },
    ...marked.map(pos => ({ coin: pos.symbol, icon: "₿", balance: pos.qty.toFixed(8), price: money(pos.mark), value: money(pos.mark === null ? null : pos.qty * pos.mark) }))];
  const [openedAt] = React.useState(()=>Date.now());
  const asOf = markObservedAt ?? openedAt;
  const today = new Date(asOf).toISOString().slice(0, 10);
  const cutoff = new Date(asOf - 7 * 86400000).toISOString().slice(0, 10);
  const recent = equityHistory.filter(sample => sample.day >= cutoff && sample.day < today);
  const points = netMarkedValue === null ? equityHistory.filter(sample => sample.day >= cutoff) : [...recent, { day: today, equity: netMarkedValue }];
  const baseline = equityHistory.find(sample => sample.day === cutoff);
  const sevenDayReturn = baseline && baseline.equity > 0 && netMarkedValue !== null ? `${((netMarkedValue / baseline.equity - 1) * 100).toFixed(2)}%` : "—";
  const min = Math.min(...points.map(p=>p.equity));
  const max = Math.max(...points.map(p=>p.equity));
  const low = min - Math.max((max-min)*0.1, 1);
  const high = max + Math.max((max-min)*0.1, 1);
  const coords = points.map(p=>({x: 12 + (Date.parse(p.day) - Date.parse(cutoff)) / (7*86400000)*376, y: 148-(p.equity-low)/(high-low)*136}));
  return (
    <div className="account-content" style={{ background: "var(--bg)", minHeight: "calc(100vh - 120px)", maxWidth: "1500px", margin: "0 auto" }}>

      {/* Page Header */}
      <div className="portfolio-heading" style={{ marginBottom: "24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <h1 style={{ fontFamily: "var(--font-sans)", fontSize: "20px", fontWeight: 700, letterSpacing: "-0.01em", marginBottom: "4px" }}>
            MY PORTFOLIO
          </h1>
          <p style={{ fontFamily: "var(--font-mono)", fontSize: "13px", color: "var(--mute)" }}>
            Current local paper account including reserved cash and marked positions
          </p>
        </div>
        <div
          style={{
            background: "var(--red)",
            border: "1px solid var(--ink)",
            borderRadius: "2px",
            padding: "6px 12px",
            fontFamily: "var(--font-sans)",
            fontSize: "11px",
            fontWeight: 700,
            letterSpacing: "0.04em",
            color: "#fff",
            cursor: "default",
          }}
        >
          PAPER ACCOUNT
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="portfolio-metrics" style={{ display: "grid", gap: "16px", marginBottom: "24px" }}>
        {[
          {
            icon: <Wallet size={18} />,
            label: "MARKED VALUE",
            value: money(netMarkedValue),
            sub: "Cash, reserves and marked positions",
            color: "var(--ink)",
          },
          {
            icon: <BarChart2 size={18} />,
            label: "CASH BALANCE",
            value: `$${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            sub: "Available to trade",
            color: "var(--up)",
          },
          {
            icon: (totalUnrPnL ?? 0) >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />,
            label: "UNREALISED P&L",
            value: money(totalUnrPnL),
            sub: `Across ${positions.length} open position${positions.length !== 1 ? "s" : ""}`,
            color: (totalUnrPnL ?? 0) >= 0 ? "var(--up)" : "var(--down)",
          },
          {
            icon: <Activity size={18} />,
            label: "7-DAY RETURN",
            value: sevenDayReturn,
            sub: baseline ? "Compared with the sample seven days ago" : "Collecting daily local samples",
            color: "var(--mute)",
          },
          { icon: <Activity size={18} />, label: "REALISED P&L", value: money(realizedPnl), sub: "Profit and loss on closed quantities", color: realizedPnl >= 0 ? "var(--up)" : "var(--down)" },
          { icon: <TrendingUp size={18} />, label: "TOTAL RETURN", value: netMarkedValue === null ? "—" : `${((netMarkedValue / 50000 - 1) * 100).toFixed(2)}%`, sub: "Since the $50,000 starting balance", color: "var(--ink)" },
        ].map((card, i) => (
          <div
            key={i}
            style={{
              padding: "16px",
              background: "var(--surface)",
              border: "1px solid var(--ink)",
              borderRadius: "2px",
              display: "flex",
              flexDirection: "column",
              gap: "4px",
            }}
          >
            <div style={{ color: card.color, marginBottom: "4px" }}>{card.icon}</div>
            <div style={{ fontFamily: "var(--font-sans)", fontSize: "11px", fontWeight: 600, color: "var(--mute)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              {card.label}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "20px", fontWeight: 700, color: card.color, letterSpacing: "-0.01em" }}>
              {card.value}
            </div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "11.5px", color: "var(--mute)" }}>{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Middle Section: Chart + Pie */}
      <div className="portfolio-charts" style={{ display: "grid", gap: "16px", marginBottom: "24px" }}>

        {/* Equity Chart */}
        <div style={{ padding: "20px", background: "var(--surface)", border: "1px solid var(--ink)", borderRadius: "2px" }}>
          <div style={{ fontFamily: "var(--font-sans)", fontSize: "12px", fontWeight: 700, letterSpacing: "0.04em", marginBottom: "16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>EQUITY OVER TIME (7D)</span>
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--mute)" }}>Actual local daily samples + current live value; no invented history.</div>
          {points.length > 0 ? <>
            <svg role="img" aria-label={`Equity chart with ${points.length} observed days`} viewBox="0 0 400 165" style={{width:"100%", height:180}}>
              <path d={`M 12 148 H 388 M 12 12 H 388`} fill="none" stroke="var(--line)" />
              {coords.length > 1 && <polyline points={coords.map(p=>`${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--up)" strokeWidth="2" />}
              {coords.map((p,i)=><circle key={points[i].day} cx={p.x} cy={p.y} r="3" fill="var(--up)"><title>{points[i].day}: {money(points[i].equity)}</title></circle>)}
            </svg>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:12}}><span>{points[0].day}: {money(points[0].equity)}</span><span>{points.at(-1)?.day}: {money(points.at(-1)?.equity ?? null)}</span></div>
            {points.length < 2 && <p style={{marginTop:8,fontSize:12}}>More days will appear as you use Supercoin.</p>}
          </> : <div className="empty-panel">Waiting for a fresh market quote.</div>}
        </div>

        {/* Allocation Pie */}
        <div style={{ padding: "20px", background: "var(--surface)", border: "1px solid var(--ink)", borderRadius: "2px", minWidth: "220px", display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div style={{ fontFamily: "var(--font-sans)", fontSize: "12px", fontWeight: 700, letterSpacing: "0.04em", marginBottom: "12px", textAlign: "center" }}>CASH & LONG ALLOCATION</div>
          {complete && allocation.length ? <DonutChart slices={allocation} /> : <div className="empty-panel">No positive holdings</div>}
          <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "6px", width: "100%" }}>
            {complete && allocation.map((s, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: "8px", fontFamily: "var(--font-mono)", fontSize: "12px" }}>
                <div style={{ width: "10px", height: "10px", background: s.color, border: "1px solid var(--ink)", borderRadius: "1px", flexShrink: 0 }} />
                <span>{s.label}</span>
                <span style={{ marginLeft: "auto", fontWeight: 600 }}>{s.pct.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Assets Table */}
      <div style={{ padding: "0", background: "var(--surface)", border: "1px solid var(--ink)", borderRadius: "2px", overflow: "hidden" }}>
        <div style={{ fontFamily: "var(--font-sans)", fontSize: "12px", fontWeight: 700, letterSpacing: "0.04em", padding: "14px 20px", borderBottom: "1px solid var(--line)", background: "var(--bg)", display: "flex", alignItems: "center", gap: "8px" }}>
          <PieChart size={15} /> MY ASSETS
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--line)", color: "var(--mute)", fontFamily: "var(--font-sans)", fontSize: "11px", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase" }}>
                <th style={{ padding: "10px 16px" }}>ASSET</th>
                <th style={{ padding: "10px 16px" }}>BALANCE</th>
                <th style={{ padding: "10px 16px" }}>PRICE</th>
                <th style={{ padding: "10px 16px" }}>VALUE</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.coin} style={{ borderBottom: "1px solid var(--line)", fontFamily: "var(--font-mono)", fontSize: "13px" }}>
                  <td style={{ padding: "10px 16px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontSize: "16px" }}>{a.icon}</span>
                      <span style={{ fontWeight: 600, fontFamily: "var(--font-sans)", fontSize: "13px" }}>{a.coin}</span>
                    </div>
                  </td>
                  <td style={{ padding: "10px 16px" }}>{a.balance}</td>
                  <td style={{ padding: "10px 16px" }}>{a.price}</td>
                  <td style={{ padding: "10px 16px", fontWeight: 600 }}>{a.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {assets.length === 0 && (
          <div style={{ padding: "48px", textAlign: "center", fontFamily: "var(--font-sans)", fontSize: "13px", color: "var(--mute)" }}>
            NO ASSETS YET. GO TO TRADE TO GET STARTED!
          </div>
        )}
      </div>
    </div>
  );
};
