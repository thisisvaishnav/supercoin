import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountView, browserPaperAccount, paperKey } from "../lib/paper-ledger.js";
import type { PaperLedger, Quote } from "../lib/paper-ledger.js";

type AccountState = { accountId: string; ledger: PaperLedger | null; error: string | null };

/**
 * Scope snapshots by authenticated account ID, and read the latest snapshot
 * after every successful transaction or storage event from another tab.
 */
export function usePaperAccount(accountId: string | null, quote: Quote | null) {
  const [state, setState] = useState<AccountState | null>(null);
  const activeAccount = useRef(accountId);
  activeAccount.current = accountId;
  const latestQuote = useRef(quote);
  latestQuote.current = quote;
  const account = useMemo(() => accountId ? browserPaperAccount(accountId) : null, [accountId]);
  const refresh = useCallback(() => {
    if (!accountId || !account || activeAccount.current !== accountId) return;
    try {
      setState({ accountId, ledger: account.read(), error: null });
    } catch (err) {
      setState({ accountId, ledger: null, error: err instanceof Error ? err.message : "Paper account unavailable." });
    }
  }, [account, accountId]);

  useEffect(() => {
    if (!accountId || !account) { setState(null); return; }
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === paperKey(accountId) || event.key === null) refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [account, accountId, refresh]);

  const ledger = state?.accountId === accountId ? state?.ledger ?? null : null;
  const view = useMemo(() => ledger ? accountView(ledger) : null, [ledger]);
  const quoteRef = useRef<Quote | null>(quote);
  quoteRef.current = quote;
  const matching = useRef(false);
  useEffect(() => {
    if (!accountId || !account || !view?.orders.length) return;
    const matchPending = async () => {
      if (matching.current || activeAccount.current !== accountId || !quoteRef.current) return;
      matching.current = true;
      try { if (await account.match(quoteRef.current)) refresh(); }
      catch { /* No current quote or storage write failed; leave pending order intact. */ }
      finally { matching.current = false; }
    };
    void matchPending();
    const interval = window.setInterval(matchPending, 1000);
    return () => window.clearInterval(interval);
  }, [account, accountId, refresh, view?.orders.length]);

  const place = useCallback(async (type: "market" | "limit", side: "buy" | "sell", qty: number, price: number | null) => {
    if (!account || !accountId || activeAccount.current !== accountId) throw new Error("Sign in to use your paper account.");
    const result = await account.place(type, side, qty, price, latestQuote.current);
    refresh();
    return result;
  }, [account, accountId, refresh]);
  const cancel = useCallback(async (id: number) => {
    if (!account || !accountId || activeAccount.current !== accountId) throw new Error("Sign in to use your paper account.");
    await account.cancel(id);
    refresh();
  }, [account, accountId, refresh]);

  return {
    view,
    error: state?.accountId === accountId ? state?.error ?? null : null,
    place, cancel,
  };
}
