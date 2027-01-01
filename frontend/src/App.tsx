// src/App.tsx - Supercoin Exchange App Component

import React, { useState, useEffect, useCallback, useRef } from "react";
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
import { useWebSocket } from "./hooks/useWebSocket.js";
import type { PnLSnapshot } from "./hooks/useWebSocket.js";
import { api } from "./lib/api.js";
import type { Position } from "./lib/api.js";

interface TradingDashboardProps {
  currentPrice: number | null;
  balance: number;
  accountReady: boolean;
  accountMessage: string;
  positions: Position[];
  pnlUpdates: Record<string, PnLSnapshot>;
  refreshTrigger: number;
  onOrderSuccess: () => void;
  onDepositSuccess: () => void;
}

type MobileTab = "all" | "chart" | "ticket" | "book" | "positions";

const TradingDashboard: React.FC<TradingDashboardProps> = ({
  currentPrice,
  balance,
  accountReady,
  accountMessage,
  positions,
  pnlUpdates,
  refreshTrigger,
  onOrderSuccess,
  onDepositSuccess,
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
            {accountReady ? <PositionsTable
              balance={balance}
              positions={positions}
              pnlUpdates={pnlUpdates}
              refreshTrigger={refreshTrigger}
              onRefreshNeeded={onOrderSuccess}
              onDepositSuccess={onDepositSuccess}
            /> : <div className="positions-card supercoin-card empty-panel" role="status">{accountMessage}</div>}
          </div>
        </div>
        <div className="col-book">
          <OrderBook
            symbol="BTCUSDT"
            currentPrice={currentPrice}
            refreshTrigger={refreshTrigger}
          />
        </div>
        <div className="col-ticket">
          <OrderForm
            balance={balance}
            accountReady={accountReady}
            accountMessage={accountMessage}
            currentPrice={currentPrice}
            onOrderSuccess={onOrderSuccess}
            onDepositSuccess={onDepositSuccess}
          />
        </div>
      </main>
    </>
  );
};

/* ─── App with Clerk Authentication ─── */
function AppWithClerk() {
  const { isSignedIn, isLoaded, getToken, signOut } = useAuth();
  const { user } = useUser();

  const [balance, setBalance] = useState<number>(0);
  const [positions, setPositions] = useState<Position[]>([]);
  const [accountReady, setAccountReady] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [activePage, setActivePage] = useState<Page>("trade");
  const [unauthView, setUnauthView] = useState<"trade" | "auth">("trade");
  const [jwtToken, setJwtToken] = useState<string | null>(null);

  // Sync Clerk session token to CXE API
  useEffect(() => {
    let isMounted = true;
    api.logout();
    api.setSessionTokenProvider(() => isSignedIn ? getToken() : Promise.resolve(null));
    setAccountReady(false);
    setAccountError(false);
    async function syncToken() {
      if (isSignedIn) {
        try {
          const t = await getToken();
          if (isMounted) {
            setJwtToken(t);
            if (!t) setAccountError(true);
          }
        } catch (e) {
          console.error("Failed to acquire Clerk token:", e);
          if (isMounted) setAccountError(true);
        }
      } else {
        if (isMounted) {
          setJwtToken(null);
          api.logout();
        }
      }
    }
    syncToken();
    return () => {
      isMounted = false;
      api.setSessionTokenProvider(null);
    };
  }, [isSignedIn, getToken]);

  const { status: wsStatus, pnlUpdates, lastUpdate, prices } = useWebSocket(jwtToken);

  const fetchData = useCallback(async () => {
    if (!isSignedIn || !jwtToken) return;
    try {
      const [balanceData, positionsData] = await Promise.all([api.getBalance(), api.getPositions()]);
      if (!Number.isFinite(balanceData.balance) || !Array.isArray(positionsData.positions)) throw new Error("Invalid account response");
      setBalance(balanceData.balance);
      setPositions(positionsData.positions);
      setAccountReady(true);
      setAccountError(false);
    } catch (err) {
      console.error("Failed to load user account data:", err);
      setAccountReady(false);
      setAccountError(true);
    }
  }, [isSignedIn, jwtToken]);

  useEffect(() => {
    if (isSignedIn && jwtToken) {
      fetchData();
      const interval = setInterval(fetchData, 4000);
      return () => clearInterval(interval);
    }
  }, [isSignedIn, jwtToken, fetchData, refreshTrigger]);

  const handleLogout = async () => {
    await signOut();
    setJwtToken(null);
    api.logout();
    setPositions([]);
    setBalance(0);
    setAccountReady(false);
    setAccountError(false);
    setActivePage("trade");
    setUnauthView("trade");
  };

  const handleOrderSuccess = () => {
    setRefreshTrigger((prev) => prev + 1);
    fetchData();
  };

  const handleDepositSuccess = () => {
    fetchData();
    setRefreshTrigger((prev) => prev + 1);
  };

  const btcUpdate = pnlUpdates["BTCUSDT"];
  const currentPrice = wsStatus === "connected" ? prices["BTCUSDT"] ?? (btcUpdate ? btcUpdate.currentPrice : null) : null;

  if (isLoaded && !isSignedIn && unauthView === "auth") {
    return (
      <div className="relative" style={{ background: "var(--bg)", minHeight: "100vh" }}>
        <div style={{ position: "fixed", top: "16px", left: "16px", zIndex: 9999 }}>
          <button
            onClick={() => setUnauthView("trade")}
            className="px"
            style={{
              fontSize: "11px",
              padding: "8px 14px",
              background: "var(--surface)",
              border: "2px solid var(--ink)",
              cursor: "pointer",
            }}
          >
            ← BACK TO TRADE
          </button>
        </div>
        <AuthScreen onAuthSuccess={() => setUnauthView("trade")} hasClerk={true} />
      </div>
    );
  }

  const accountMessage = !isSignedIn ? "Sign in to view your paper account." : accountError ? "Account data unavailable. Trading is paused while we reconnect." : "Loading your paper account…";
  const ready = Boolean(isSignedIn && jwtToken && accountReady);

  const username =
    user?.username ||
    user?.firstName ||
    user?.primaryEmailAddress?.emailAddress?.split("@")[0] ||
    "Trader";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: "100vh",
        background: "var(--bg)",
      }}
    >
      <Header
        username={username}
        onLogout={handleLogout}
        onSignIn={() => setUnauthView("auth")}
        isSignedIn={Boolean(isSignedIn)}
        wsStatus={wsStatus}
        balance={balance}
        balanceAvailable={ready}
        activePage={activePage}
        onNavigate={(page) => setActivePage(page)}
      />

      {/* Page: Trade */}
      {activePage === "trade" && (
        <TradingDashboard
          currentPrice={currentPrice}
          balance={balance}
          accountReady={ready}
          accountMessage={accountMessage}
          positions={positions}
          pnlUpdates={pnlUpdates}
          refreshTrigger={refreshTrigger}
          onOrderSuccess={handleOrderSuccess}
          onDepositSuccess={handleDepositSuccess}
        />
      )}

      {/* Page: Portfolio */}
      {activePage === "portfolio" && (
        <main className="account-page">
          {ready ? <PortfolioPage balance={balance} positions={positions} pnlUpdates={pnlUpdates} currentPrice={currentPrice} /> : <div className="account-content empty-panel" role="status">{accountMessage}</div>}
        </main>
      )}

      {/* Page: Earn */}
      {activePage === "earn" && (
        <main className="account-page">
          {ready ? <EarnPage balance={balance} onDepositSuccess={handleDepositSuccess} /> : <div className="account-content empty-panel" role="status">{accountMessage}</div>}
        </main>
      )}

      {/* Page: Showcase */}
      {activePage === "landing" && (
        <main style={{ background: "#101010" }}>
          <Landing01Demo onGetStarted={() => setActivePage("trade")} />
        </main>
      )}

      <Footer wsStatus={wsStatus} lastUpdate={lastUpdate} />
    </div>
  );
}

/* ─── Legacy App (Fallback if no Clerk keys) ─── */
function AppLegacy() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("cxe_token"));
  const [username, setUsername] = useState<string | null>(() => localStorage.getItem("cxe_username"));
  const [balance, setBalance] = useState<number>(0);
  const [positions, setPositions] = useState<Position[]>([]);
  const [accountReady, setAccountReady] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [activePage, setActivePage] = useState<Page>("trade");
  const [unauthView, setUnauthView] = useState<"trade" | "auth">("trade");

  useEffect(() => {
    if (token) {
      api.setToken(token);
    }
  }, [token]);

  const { status: wsStatus, pnlUpdates, lastUpdate, prices } = useWebSocket(token);

  const fetchData = useCallback(async () => {
    if (!token) return;
    try {
      const [balanceData, positionsData] = await Promise.all([api.getBalance(), api.getPositions()]);
      if (!Number.isFinite(balanceData.balance) || !Array.isArray(positionsData.positions)) throw new Error("Invalid account response");
      setBalance(balanceData.balance);
      setPositions(positionsData.positions);
      setAccountReady(true);
      setAccountError(false);
    } catch (err) {
      console.error("Failed to load user account data:", err);
      setAccountReady(false);
      setAccountError(true);
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      fetchData();
      const interval = setInterval(fetchData, 4000);
      return () => clearInterval(interval);
    }
  }, [token, fetchData, refreshTrigger]);

  const handleAuthSuccess = (newToken: string, newUsername: string) => {
    setToken(newToken);
    setUsername(newUsername);
    localStorage.setItem("cxe_token", newToken);
    localStorage.setItem("cxe_username", newUsername);
    api.setToken(newToken);
    setUnauthView("trade");
  };

  const handleLogout = () => {
    setToken(null);
    setUsername(null);
    localStorage.removeItem("cxe_token");
    localStorage.removeItem("cxe_username");
    api.logout();
    setPositions([]);
    setBalance(0);
    setAccountReady(false);
    setAccountError(false);
    setActivePage("trade");
    setUnauthView("trade");
  };

  const handleOrderSuccess = () => {
    setRefreshTrigger((prev) => prev + 1);
    fetchData();
  };

  const handleDepositSuccess = () => {
    fetchData();
    setRefreshTrigger((prev) => prev + 1);
  };

  const btcUpdate = pnlUpdates["BTCUSDT"];
  const currentPrice = wsStatus === "connected" ? prices["BTCUSDT"] ?? (btcUpdate ? btcUpdate.currentPrice : null) : null;

  if (!token && unauthView === "auth") {
    return (
      <div className="relative" style={{ background: "var(--bg)", minHeight: "100vh" }}>
        <div style={{ position: "fixed", top: "16px", left: "16px", zIndex: 9999 }}>
          <button
            onClick={() => setUnauthView("trade")}
            className="px"
            style={{
              fontSize: "11px",
              padding: "8px 14px",
              background: "var(--surface)",
              border: "2px solid var(--ink)",
              cursor: "pointer",
            }}
          >
            ← BACK TO TRADE
          </button>
        </div>
        <AuthScreen onAuthSuccess={handleAuthSuccess} hasClerk={false} />
      </div>
    );
  }

  const accountMessage = !token ? "Sign in to view your paper account." : accountError ? "Account data unavailable. Trading is paused while we reconnect." : "Loading your paper account…";
  const ready = Boolean(token && accountReady);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: "100vh",
        background: "var(--bg)",
      }}
    >
      <Header
        username={username || "Vaishnav"}
        onLogout={handleLogout}
        onSignIn={() => setUnauthView("auth")}
        isSignedIn={Boolean(token)}
        wsStatus={wsStatus}
        balance={balance}
        balanceAvailable={ready}
        activePage={activePage}
        onNavigate={(page) => setActivePage(page)}
      />

      {activePage === "trade" && (
        <TradingDashboard
          currentPrice={currentPrice}
          balance={balance}
          accountReady={ready}
          accountMessage={accountMessage}
          positions={positions}
          pnlUpdates={pnlUpdates}
          refreshTrigger={refreshTrigger}
          onOrderSuccess={handleOrderSuccess}
          onDepositSuccess={handleDepositSuccess}
        />
      )}

      {activePage === "portfolio" && (
        <main className="account-page">
          {ready ? <PortfolioPage balance={balance} positions={positions} pnlUpdates={pnlUpdates} currentPrice={currentPrice} /> : <div className="account-content empty-panel" role="status">{accountMessage}</div>}
        </main>
      )}

      {activePage === "earn" && (
        <main className="account-page">
          {ready ? <EarnPage balance={balance} onDepositSuccess={handleDepositSuccess} /> : <div className="account-content empty-panel" role="status">{accountMessage}</div>}
        </main>
      )}

      {activePage === "landing" && (
        <main style={{ background: "#101010" }}>
          <Landing01Demo onGetStarted={() => setActivePage("trade")} />
        </main>
      )}

      <Footer wsStatus={wsStatus} lastUpdate={lastUpdate} />
    </div>
  );
}

/* ─── Root App Component ─── */
export default function App({ hasClerk }: { hasClerk?: boolean } = {}) {
  const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

  if (
    (hasClerk || (clerkPubKey && clerkPubKey.startsWith("pk_") && !clerkPubKey.includes("your_"))) &&
    Boolean(clerkPubKey)
  ) {
    return <AppWithClerk />;
  }

  return <AppLegacy />;
}
