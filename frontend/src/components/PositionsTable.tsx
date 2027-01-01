// src/components/PositionsTable.tsx - Clean Retro Tabs for Chart Section

import React, { useState } from "react";
import type { Position, AccountOrder, AccountTrade } from "../lib/paper-types.js";

interface PositionsTableProps {
  balance: number;
  reservedCash: number;
  availableBtc: number;
  positions: Position[];
  currentPrice: number | null;
  openOrders: AccountOrder[];
  autoCancelled: number[];
  trades: AccountTrade[];
  onCancelOrder: (id: number) => Promise<void>;
}

type TabKey =
  | "Balances"
  | "Positions"
  | "Open orders"
  | "Trade history";

export const PositionsTable: React.FC<PositionsTableProps> = ({
  balance, reservedCash, availableBtc, positions, currentPrice, openOrders, trades, autoCancelled, onCancelOrder,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>("Balances");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<number | null>(null);
  const cancelOrder = async (id: number) => {
    if (cancelling !== null) return;
    setCancelling(id);
    setLoadError(null);
    try { await onCancelOrder(id); }
    catch (err) { setLoadError(err instanceof Error ? err.message : "Unable to cancel the order."); }
    finally { setCancelling(null); }
  };

  const tabs: TabKey[] = [
    "Balances",
    "Positions",
    "Open orders",
    "Trade history",
  ];

  return (
    <div className="positions-card supercoin-card">
      <div className="tabs-header-bar" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => setActiveTab(tab)}
            className="tab-pill"
          >
            {tab}
            {tab === "Positions" && positions.length > 0 && (
              <span className="tab-count-badge">{positions.length}</span>
            )}
            {tab === "Open orders" && openOrders.length > 0 && (
              <span className="tab-count-badge">{openOrders.length}</span>
            )}
          </button>
        ))}
      </div>

      <div className="tab-content-area">
        {activeTab === "Balances" && (
          <div className="balances-panel">
            <div className="balance-item-row">
              <div className="asset-meta">
                <span className="asset-code">USDC</span>
                <span className="asset-title">USD Coin</span>
              </div>
              <div className="asset-numbers">
                <span className="asset-amount">
                  {balance.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="asset-usd">
                  ≈ $
                  {balance.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              </div>
            </div>
            {reservedCash > 0 && <div className="balance-item-row">Reserved cash: ${reservedCash.toFixed(2)}</div>}
            <div className="balance-item-row">Available BTC: {availableBtc.toFixed(8)}</div>
          </div>
        )}

        {activeTab === "Positions" &&
          (positions.length === 0 ? (
            <div className="empty-panel">
              <span className="empty-title">No open positions</span>
              <span className="empty-desc">Your active trades will appear here</span>
            </div>
          ) : (
            <div className="responsive-table-wrapper">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Market</th>
                    <th>Side</th>
                    <th>Size</th>
                    <th>Entry</th>
                    <th>Mark</th>
                    <th>PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((pos, i) => {
                    const mark = currentPrice;
                    const pnl =
                      mark === null ? null : (mark - pos.avgCost) * pos.qty;
                    return (
                      <tr key={i}>
                        <td className="font-semibold">{pos.symbol}</td>
                        <td className={pos.side === "LONG" ? "text-up font-semibold" : "text-dn font-semibold"}>
                          {pos.side}
                        </td>
                        <td>{Math.abs(pos.qty).toFixed(8)}</td>
                        <td>${pos.avgCost.toFixed(2)}</td>
                        <td>{mark === null ? "—" : `$${mark.toFixed(2)}`}</td>
                        <td className={pnl === null ? "" : pnl >= 0 ? "text-up font-semibold" : "text-dn font-semibold"}>
                          {pnl === null ? "—" : pnl >= 0 ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}

        {(activeTab === "Open orders" || activeTab === "Trade history") && loadError && <div className="form-alert error-alert" role="alert">{loadError}</div>}
        {activeTab === "Open orders" && autoCancelled.length > 0 && <div role="status" className="form-alert">Limit order{autoCancelled.length === 1 ? "" : "s"} {autoCancelled.map(id => `#${id}`).join(", ")} cancelled because the execution value was below $0.01.</div>}
        {activeTab === "Open orders" &&
          (openOrders.length === 0 ? (
            <div className="empty-panel">
              <span className="empty-title">No open orders</span>
              <span className="empty-desc">Your unfilled limit orders will appear here</span>
            </div>
          ) : (
            <div className="responsive-table-wrapper">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Type</th>
                    <th>Side</th>
                    <th>Price</th>
                    <th>Remaining</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {openOrders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="font-mono">#{ord.id}</td>
                      <td>{ord.type}</td>
                      <td className={ord.side === "BUY" ? "text-up font-semibold" : "text-dn font-semibold"}>
                        {ord.side}
                      </td>
                      <td className="font-mono">{ord.price ? `$${ord.price.toFixed(2)}` : "MKT"}</td>
                      <td className="font-mono">{(ord.qty - ord.filledQty).toFixed(8)}</td>
                      <td><button type="button" className="tab-pill" disabled={cancelling !== null} onClick={() => void cancelOrder(ord.id)}>{cancelling === ord.id ? "Cancelling…" : "Cancel"}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {activeTab === "Trade history" && (trades.length === 0 ? (
          <div className="empty-panel">
            <span className="empty-title">No recent trades</span>
            <span className="empty-desc">Executed orders will be logged here</span>
          </div>
        ) : (
          <div className="responsive-table-wrapper">
            <table className="data-table">
              <thead><tr><th>Market</th><th>Side</th><th>Price</th><th>Size</th><th>Time</th></tr></thead>
              <tbody>{trades.map(trade => (
                <tr key={trade.id}>
                  <td>{trade.asset}</td><td>{trade.side}</td>
                  <td>{trade.price == null ? "—" : `$${trade.price.toFixed(2)}`}</td>
                  <td>{trade.qty.toFixed(8)}</td><td>{new Date(trade.createdAt).toLocaleString()}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );
};
