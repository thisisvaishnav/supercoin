// src/App.tsx - Supercoin Exchange App Component

import React, { useState, useRef } from "react";
import { useAuth, useUser } from "@clerk/react";
import { Header, Footer } from "./components/Layout.js";
import type { Page } from "./components/Layout.js";
import { PriceChart } from "./components/PriceChart.js";
import { OrderBook } from "./components/OrderBook.js";
import { OrderForm } from "./components/OrderForm.js";
import { PositionsTable } from "./components/PositionsTable.js";
import { PortfolioPage } from "./components/PortfolioPage.js";
import { EarnPage } from "./components/EarnPage.js";
import { AuthScreen } from "./components/AuthScreen.js";
import Landing01Demo from "./components/demo.js";
import { useMarketQuote } from "./hooks/useMarketQuote.js";
import { usePaperAccount } from "./hooks/usePaperAccount.js";
import type { accountView } from "./lib/paper-ledger.js";

type PaperView = ReturnType<typeof accountView>;
interface TradingDashboardProps {
  currentPrice: number | null;
  account: PaperView | null;
  accountMessage: string;
  onPlaceOrder: (type: "market" | "limit", side: "buy" | "sell", qty: number, price: number | null) => Promise<{ orderId: number; status: string }>;
  onCancelOrder: (id: number) => Promise<void>;
}

type MobileTab = "all" | "chart" | "ticket" | "book" | "positions";

const TradingDashboard: React.FC<TradingDashboardProps> = ({
  currentPrice, account, accountMessage, onPlaceOrder, onCancelOrder,
}) => {
  const [mobileTab, setMobileTab] = useState<MobileTab>("all");
  const dashboard = useRef<HTMLElement>(null);

  function selectMobileView(view: MobileTab) {
    if (view === mobileTab) return;
    setMobileTab(view);
    const panel = dashboard.current;
    if (panel && panel.getBoundingClientRect().top < 56) {
      panel.scrollIntoView({ block: "start" });
    }
  }

  return (
    <>
      <nav className="mobile-view-tabs" aria-label="Trading views">
        {(
          [
            { id: "all", label: "All" },
            { id: "chart", label: "Chart" },
            { id: "ticket", label: "Ticket" },
            { id: "book", label: "Book" },
            { id: "positions", label: "Positions" },
          ] as const
        ).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mobileTab === id}
            aria-controls="trading-dashboard"
            onClick={() => selectMobileView(id)}
            className="mobile-tab-btn"
          >
            {label}
          </button>
        ))}
      </nav>

      <main id="trading-dashboard" ref={dashboard} className="supercoin-dashboard" data-mobile-view={mobileTab}>
        <div className="col-chart">
          <div className="trade-chart-panel">
            <PriceChart currentPrice={currentPrice} symbol="BTCUSDT" />
          </div>
          <div className="trade-positions-panel">
            {account ? <PositionsTable
              balance={account.balance}
              reservedCash={account.reservedCash}
              availableBtc={account.availableBtc}
              positions={account.positions}
              currentPrice={currentPrice}
              openOrders={account.orders}
              autoCancelled={account.autoCancelled}
              trades={account.trades}
              onCancelOrder={onCancelOrder}
            /> : <div className="positions-card supercoin-card empty-panel" role="status">{accountMessage}</div>}
          </div>
        </div>
        <div className="col-book">
          <OrderBook
            symbol="BTCUSDT"
          />
        </div>
        <div className="col-ticket">
          <OrderForm
            balance={account?.balance ?? 0}
            availableBtc={account?.availableBtc ?? 0}
            accountReady={Boolean(account)}
            accountMessage={accountMessage}
            currentPrice={currentPrice}
            onPlaceOrder={onPlaceOrder}
          />
        </div>
      </main>
    </>
  );
};

interface AppShellProps {
  accountId: string | null;
  username: string;
  signedIn: boolean;
  authLoaded: boolean;
  hasClerk: boolean;
  onLogout: () => void;
}

/** The shell uses a browser-local ledger; it never calls exchange/account APIs. */
export function AppShell({ accountId, username, signedIn, authLoaded, hasClerk, onLogout }: AppShellProps) {
  const [activePage, setActivePage] = useState<Page>("trade");
  const [unauthView, setUnauthView] = useState<"trade" | "auth">("trade");
  const { quote, status: wsStatus, lastUpdate } = useMarketQuote();
  const account = usePaperAccount(signedIn ? accountId : null, quote);
  const currentPrice = quote?.price ?? null;
  const accountMessage = !authLoaded ? "Loading authentication…" :
    !signedIn ? (hasClerk ? "Sign in to use your local paper account." : "Sign-in is not configured. Market data is available to browse.") :
    account.error ?? "Loading your local paper account…";

  if (authLoaded && !signedIn && unauthView === "auth" && hasClerk) {
    return (
      <div className="relative" style={{ background: "var(--bg)", minHeight: "100vh" }}>
        <div style={{ position: "fixed", top: "16px", left: "16px", zIndex: 9999 }}>
          <button onClick={() => setUnauthView("trade")} className="px" style={{ fontSize: "11px", padding: "8px 14px", cursor: "pointer" }}>
            ← BACK TO TRADE
          </button>
        </div>
        <AuthScreen />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100dvh", background: "var(--bg)" }}>
      <Header
        username={username}
        onLogout={() => { setActivePage("trade"); setUnauthView("trade"); onLogout(); }}
        onSignIn={hasClerk ? () => setUnauthView("auth") : undefined}
        isSignedIn={signedIn}
        wsStatus={wsStatus}
        balance={account.view?.balance ?? 0}
        balanceAvailable={Boolean(account.view)}
        activePage={activePage}
        onNavigate={setActivePage}
      />
      <div role="note" className="paper-account-note" style={{fontSize:"12px", padding:"8px 16px", background:"var(--surface)", borderBottom:"1px solid var(--line)"}}>
        PAPER TRADING · Trades and balances are saved on this browser for this account, not on a server. No real crypto. A new browser starts at $50,000; previous server trades are not imported. Clearing site data removes local records.
      </div>
      {activePage === "trade" && <TradingDashboard
        key={accountId ?? "guest"}
        currentPrice={currentPrice}
        account={account.view}
        accountMessage={accountMessage}
        onPlaceOrder={account.place}
        onCancelOrder={account.cancel}
      />}
      {activePage === "portfolio" && <main className="account-page">
        {account.view ? <PortfolioPage balance={account.view.balance} reservedCash={account.view.reservedCash}
          positions={account.view.positions} currentPrice={currentPrice} markObservedAt={quote?.observedAt ?? null} realizedPnl={account.view.realizedPnl} equityHistory={account.view.equityHistory} /> :
          <div className="account-content empty-panel" role="status">{accountMessage}</div>}
      </main>}
      {activePage === "earn" && <main className="account-page">
        {account.view ? <EarnPage balance={account.view.balance} onDepositSuccess={() => {}} /> :
          <div className="account-content empty-panel" role="status">{accountMessage}</div>}
      </main>}
      {activePage === "landing" && <main style={{ background: "#101010" }}><Landing01Demo onGetStarted={() => setActivePage("trade")} /></main>}
      <Footer wsStatus={wsStatus} lastUpdate={lastUpdate} />
    </div>
  );
}

function AppWithClerk() {
  const { isSignedIn, isLoaded, signOut } = useAuth();
  const { user } = useUser();
  const username = user?.username || user?.firstName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || "Trader";
  return <AppShell accountId={user?.id ?? null} signedIn={Boolean(isSignedIn)} authLoaded={isLoaded} hasClerk={true}
    username={username} onLogout={() => { void signOut(); }} />;
}

export default function App({ hasClerk = false }: { hasClerk?: boolean } = {}) {
  if (hasClerk) return <AppWithClerk />;
  return <AppShell accountId={null} signedIn={false} authLoaded={true} hasClerk={false} username="Guest" onLogout={() => {}} />;
}
