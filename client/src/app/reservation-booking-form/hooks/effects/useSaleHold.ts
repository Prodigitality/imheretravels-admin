import { useCallback, useEffect, useRef, useState } from "react";
import type { SaleHoldView } from "@/types/sale-events";
import { SALE_HOLD_STORAGE_KEY } from "../../utils/formQueryParams";

/**
 * Black Friday slot hold behind a `?hold=<holdId>.<token>` link from the www
 * sale page. The hold lives on the server; this hook only reads it, shows the
 * countdown and tells the server when the customer presses Pay.
 *
 * The params are also kept in sessionStorage because the form rewrites its URL
 * to `?paymentid=` once a payment doc exists.
 */

const STORAGE_KEY = SALE_HOLD_STORAGE_KEY;
const FROM_STORAGE_KEY = "iht_sale_hold_from";
const RECLAIM_RETRY_MS = 6_000;

/** The www page the customer held from (sale or tour page), to send them back to. */
function readReturnPath(): string | null {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("from");
    if (fromUrl && /^\/(?!\/)/.test(fromUrl)) {
      sessionStorage.setItem(FROM_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return sessionStorage.getItem(FROM_STORAGE_KEY);
  } catch {
    return null;
  }
}

function readHoldParam(): string | null {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("hold");
    if (fromUrl) {
      sessionStorage.setItem(STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function splitHoldParam(param: string | null) {
  if (!param) return null;
  const dot = param.indexOf(".");
  return dot > 0 ? { holdId: param.slice(0, dot), token: param.slice(dot + 1) } : null;
}

export type SaleHoldPhase = "none" | "loading" | "active" | "secured" | "expired" | "invalid";

export function useSaleHold() {
  const [holdParam, setHoldParam] = useState<string | null>(null);
  const [hold, setHold] = useState<SaleHoldView | null>(null);
  const [phase, setPhase] = useState<SaleHoldPhase>("none");
  const [returnPath, setReturnPath] = useState<string | null>(null);
  const offsetRef = useRef(0);
  // Set when the page gives the slots back itself, so leaving doesn't warn.
  const leavingRef = useRef(false);

  const applyView = useCallback((view: SaleHoldView) => {
    // Server clock offset, so a wrong device clock can't skew the countdown.
    offsetRef.current = Date.parse(view.serverNow) - Date.now();
    setHold(view);
    if (view.status === "converted") setPhase("secured");
    else if (view.status === "active") setPhase("active");
    else setPhase("expired");
  }, []);

  useEffect(() => {
    const param = readHoldParam();
    const parts = splitHoldParam(param);
    if (!param || !parts) return;
    setHoldParam(param);
    setReturnPath(readReturnPath());
    setPhase("loading");
    let cancelled = false;
    // Only a 404 means the link is bad. A network blip or a 5xx during a busy
    // sale is retried (about 7s in all) instead of sending the customer away.
    const loadHold = async (): Promise<Response> => {
      const delays = [0, 1_000, 2_000, 4_000];
      let last: unknown = null;
      for (const delay of delays) {
        if (delay) await new Promise((r) => window.setTimeout(r, delay));
        if (cancelled) throw new Error("cancelled");
        try {
          const res = await fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}`, {
            headers: { "X-Hold-Token": parts.token },
            cache: "no-store",
          });
          if (res.ok || res.status === 404) return res;
          last = new Error(`status ${res.status}`);
        } catch (err) {
          last = err;
        }
      }
      throw last ?? new Error("hold_load_failed");
    };
    loadHold()
      .then(async (res) => {
        if (!res.ok) throw new Error("invalid");
        if (cancelled) return;
        applyView((await res.json()).hold);
        // Back from a refresh: reclaim the hold. Repeated once in case the old
        // page's "leaving" call reaches the server after this one.
        const reclaim = () =>
          fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/leave`, {
            method: "DELETE",
            headers: { "X-Hold-Token": parts.token },
          }).catch(() => {});
        void reclaim();
        window.setTimeout(reclaim, RECLAIM_RETRY_MS);
      })
      .catch(() => {
        if (!cancelled) setPhase("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [applyView]);

  // When the hold's displayed time runs out, on this device's clock (corrected
  // by the server's). No per-second state here: a tick in this hook re-rendered
  // the whole form every second; the banner keeps its own clock instead.
  const expiresAtMs = hold ? Date.parse(hold.displayExpiresAt) - offsetRef.current : 0;

  // Closing, leaving or refreshing warns, in the browser's own wording. Going
  // ahead starts a short countdown on the server, which a refresh cancels when
  // it loads, so only really leaving gives the slots back. Not during a payment:
  // 3-D Secure and wallets may redirect.
  useEffect(() => {
    if (phase !== "active" || !hold || hold.paying) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const giveBack = (e: PageTransitionEvent) => {
      const parts = splitHoldParam(holdParam);
      if (leavingRef.current || e.persisted || !parts) return;
      void fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/leave`, {
        method: "POST",
        headers: { "X-Hold-Token": parts.token },
        keepalive: true,
      }).catch(() => {});
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", giveBack);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", giveBack);
    };
  }, [phase, hold, holdParam]);

  useEffect(() => {
    // A hold mid-payment is protected on the server; don't show it as ended.
    if (phase !== "active" || !hold || hold.paying) return;
    let done = false;
    const expire = () => {
      if (done) return;
      done = true;
      setPhase("expired");
      // Give the slots back right away instead of after the server's grace
      // period, so the next customer can take them. (The server refuses this
      // for a hold whose payment has started.)
      const parts = splitHoldParam(holdParam);
      if (parts) {
        // keepalive: the customer is redirected moments after this.
        void fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/release`, {
          method: "POST",
          headers: { "X-Hold-Token": parts.token },
          keepalive: true,
        }).catch(() => {});
      }
    };
    // iOS Safari pauses timers in background tabs: check again on return.
    const check = () => {
      if (Date.now() >= expiresAtMs) expire();
    };
    const wait = expiresAtMs - Date.now();
    if (wait <= 0) {
      expire();
      return;
    }
    const id = window.setTimeout(check, wait + 50);
    document.addEventListener("visibilitychange", check);
    return () => {
      done = true;
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [phase, hold, expiresAtMs, holdParam]);

  /** Pressing Pay: locks the slots for payment. Returns false when the hold has ended. */
  const markPaying = useCallback(async (): Promise<boolean> => {
    const parts = splitHoldParam(holdParam);
    if (!parts) return true;
    try {
      const res = await fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/paying`, {
        method: "POST",
        headers: { "X-Hold-Token": parts.token },
      });
      if (res.ok) {
        applyView((await res.json()).hold);
        return true;
      }
      if (res.status === 410 || res.status === 404) {
        setPhase("expired");
        return false;
      }
      return true; // transient error: the server still re-checks the hold on payment
    } catch {
      return true;
    }
  }, [holdParam, applyView]);

  /** The payment failed: the hold goes back to its timer, which never stopped. */
  const clearPaying = useCallback(async () => {
    const parts = splitHoldParam(holdParam);
    if (!parts) return;
    try {
      const res = await fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/paying`, {
        method: "DELETE",
        headers: { "X-Hold-Token": parts.token },
      });
      if (res.ok) applyView((await res.json()).hold);
    } catch {
      // The server's protection runs out by itself.
    }
  }, [holdParam, applyView]);

  const clear = useCallback(() => {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(FROM_STORAGE_KEY);
    } catch {}
  }, []);

  const markSecured = useCallback(() => {
    setPhase("secured");
    clear();
  }, [clear]);

  /** "Change party": gives the slots back. */
  const release = useCallback(async () => {
    leavingRef.current = true;
    const parts = splitHoldParam(holdParam);
    if (parts) {
      await fetch(`/api/public/sale/holds/${encodeURIComponent(parts.holdId)}/release`, {
        method: "POST",
        headers: { "X-Hold-Token": parts.token },
      }).catch(() => {});
    }
    clear();
  }, [holdParam, clear]);

  return {
    holdParam,
    hold,
    phase,
    returnPath,
    isSaleHold: phase !== "none",
    /** When the hold ends, on this device's clock. The banner counts down to it. */
    expiresAtMs,
    markPaying,
    clearPaying,
    markSecured,
    release,
    clear,
  };
}

export type UseSaleHoldResult = ReturnType<typeof useSaleHold>;
