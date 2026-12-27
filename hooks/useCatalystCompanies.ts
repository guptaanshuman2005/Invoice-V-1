import { useState, useEffect, useCallback, useRef } from 'react';
import type { Company } from '../types';
import { getFirebaseIdToken, auth } from '../utils/firebaseAuth';
import { toast } from 'sonner';

const getStorageKey = (userId?: string) =>
  userId ? `invoicepro_companies_${userId}` : 'invoicepro_companies_guest';

const WORKSPACE_API_BASE = (
  (import.meta.env.VITE_CASHFREE_FUNCTION_URL as string) ||
  'https://invoicepro-60091577554.catalystserverless.in/server/cashfree_api'
).replace(/\/$/, '');

const parseJSON = <T,>(str: any, fallback: T): T => {
  if (!str) return fallback;
  if (typeof str === 'object') return str as T;
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
};

function normalizeCompany(c: Company, fallbackOwnerId?: string): Company {
  return {
    ...c,
    ownerId: !c.ownerId || c.ownerId === 'default' || c.ownerId === 'guest' ? (fallbackOwnerId || c.ownerId) : c.ownerId,
    bankAccounts: Array.isArray(c.bankAccounts) ? c.bankAccounts : [],
    clients: Array.isArray(c.clients) ? c.clients : [],
    items: Array.isArray(c.items) ? c.items : [],
    transporters: Array.isArray(c.transporters) ? c.transporters : [],
    invoices: Array.isArray(c.invoices) ? c.invoices : [],
    quotations: Array.isArray(c.quotations) ? c.quotations : [],
    recurringInvoices: Array.isArray(c.recurringInvoices) ? c.recurringInvoices : [],
    stockHistory: Array.isArray(c.stockHistory) ? c.stockHistory : [],
    expenses: Array.isArray(c.expenses) ? c.expenses : [],
  };
}

function loadCachedCompanies(storageKey: string, userId?: string): Company[] {
  if (!userId) return [];
  try {
    const cached = localStorage.getItem(storageKey);
    let parsed: Company[] = cached ? parseJSON<Company[]>(cached, []) : [];

    // One-time adoption strictly scoped to THIS user's own legacy key (never adopt unscoped/guest keys on shared browsers)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const legacySingle = localStorage.getItem(`invoicepro_saved_company_${userId}`);
      if (legacySingle) {
        const single = parseJSON<Company | null>(legacySingle, null);
        if (single && single.id && single.details && (!single.ownerId || single.ownerId === userId)) {
          parsed = [{ ...single, ownerId: userId }];
          localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      }
    }

    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((c) => normalizeCompany(c, userId));
    }
    return [];
  } catch {
    return [];
  }
}

function persistLocalCache(storageKey: string, userId: string | undefined, companies: Company[]) {
  if (!userId) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(companies));
    if (companies.length > 0) {
      localStorage.setItem(`invoicepro_saved_company_${userId}`, JSON.stringify(companies[0]));
      localStorage.setItem(`invoicepro_active_company_${userId}`, companies[0].id);
    }
  } catch {}
}

/**
 * Waits briefly for Firebase auth.currentUser to finish hydrating on initial load.
 */
async function waitForFirebaseToken(maxWaitMs = 4000): Promise<string | null> {
  if (auth.currentUser) {
    return getFirebaseIdToken();
  }
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 150));
    if (auth.currentUser) {
      return getFirebaseIdToken();
    }
  }
  return null;
}

/**
 * Manages companies and all nested GST billing records backed by Zoho Catalyst Production Data Store.
 * Every cloud read/write is authenticated with the user's verified Firebase ID Token so data syncs
 * identically across www.invoiceproin.com, invoicein.onslate.in, phones, and any browser.
 */
export function useCatalystCompanies(
  userId: string | undefined
): [Company[], (value: any) => void, boolean] {
  const storageKey = getStorageKey(userId);
  const [companies, setCompaniesState] = useState<Company[]>(() =>
    loadCachedCompanies(storageKey, userId)
  );
  const [loading, setLoading] = useState<boolean>(Boolean(userId));
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCompaniesRef = useRef<Company[] | null>(null);
  const lastLoadedUserRef = useRef<string | undefined>(undefined);
  const isSyncingRef = useRef<boolean>(false);

  const pushToCloud = useCallback(
    async (listToSave: Company[], explicitUserId?: string): Promise<boolean> => {
      const targetUid = explicitUserId || userId;
      if (!targetUid || !Array.isArray(listToSave) || listToSave.length === 0) return false;

      // Serialize overlapping saves so older payloads never overwrite newer snapshots
      if (isSyncingRef.current) {
        pendingCompaniesRef.current = listToSave;
        return false;
      }

      const token = await waitForFirebaseToken(2500);
      if (!token) return false;

      isSyncingRef.current = true;
      try {
        const res = await fetch(`${WORKSPACE_API_BASE}/workspace/save`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Token': token,
          },
          body: JSON.stringify({ companies: listToSave }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 409 && data?.code === 'GSTIN_ALREADY_EXISTS') {
            toast.error(data.error || 'This GSTIN is already registered to another account.');
          } else if (res.status === 403 && data?.code === 'QUOTA_EXCEEDED') {
            toast.error(data.error || 'Invoice limit reached. Please upgrade your plan.');
          } else if (res.status === 413) {
            toast.error('Cloud save failed: data is too large. Try re-uploading smaller logo/signature images.');
          } else if (res.status !== 404) {
            console.warn('[Cloud Sync] Save failed:', res.status, data?.error);
            toast.error('Could not sync changes to cloud. Please check your connection and try again.');
          }
          return false;
        }

        // Apply server-authoritative subscriptions returned by /workspace/save
        if (data?.subscriptions && typeof data.subscriptions === 'object') {
          setCompaniesState((prev) =>
            prev.map((c) => {
              const authSub = data.subscriptions[c.id];
              return authSub ? { ...c, subscription: authSub } : c;
            })
          );
        }
        return true;
      } catch (err: any) {
        console.warn('[Cloud Sync] Network save error:', err?.message || err);
        return false;
      } finally {
        isSyncingRef.current = false;
        // Drain any snapshot queued while this save was in flight
        if (pendingCompaniesRef.current && pendingCompaniesRef.current.length > 0 && targetUid) {
          const next = pendingCompaniesRef.current;
          pendingCompaniesRef.current = null;
          void pushToCloud(next, targetUid);
        }
      }
    },
    [userId]
  );

  // Flush any queued debounced save on tab hide/close
  useEffect(() => {
    const flush = () => {
      if (pendingCompaniesRef.current && userId) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        const toFlush = pendingCompaniesRef.current;
        pendingCompaniesRef.current = null;
        void pushToCloud(toFlush, userId);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [pushToCloud, userId]);

  // Load workspace from Catalyst Cloud on sign-in / domain load
  const fetchCompanies = useCallback(async () => {
    if (!userId) {
      setCompaniesState([]);
      setLoading(false);
      lastLoadedUserRef.current = undefined;
      return;
    }

    const cached = loadCachedCompanies(storageKey, userId);
    setCompaniesState(cached);
    setLoading(true);

    try {
      const token = await waitForFirebaseToken(4500);
      if (!token) {
        setLoading(false);
        return;
      }

      const res = await fetch(`${WORKSPACE_API_BASE}/workspace/load`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Token': token,
        },
        body: JSON.stringify({}),
      });

      if (!res.ok) {
        console.warn('[Cloud Sync] Load returned HTTP', res.status);
        setLoading(false);
        return;
      }

      const data = await res.json().catch(() => ({}));
      const cloudCompanies: Company[] = Array.isArray(data?.companies) ? data.companies : [];

      if (cloudCompanies.length > 0) {
        // Authoritative Cloud state wins across all domains & devices!
        const normalizedCloud = cloudCompanies.map((c) => normalizeCompany(c, userId));
        setCompaniesState(normalizedCloud);
        persistLocalCache(storageKey, userId, normalizedCloud);
      } else if (cached.length > 0) {
        // Cloud has no records yet for this user -> auto-migrate local cache to Catalyst Cloud once!
        const migrated = await pushToCloud(cached, userId);
        if (migrated) {
          toast.success('Your business data is now synced to Zoho Catalyst Cloud!');
        }
      }

      lastLoadedUserRef.current = userId;
    } catch (err: any) {
      console.warn('[Cloud Sync] Offline fallback to local cache:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, [userId, storageKey, pushToCloud]);

  useEffect(() => {
    fetchCompanies();
  }, [fetchCompanies]);

  // Update local state immediately and debounce cloud persistence
  const setCompanies = useCallback(
    (value: any) => {
      setCompaniesState((prev) => {
        const nextCompanies: Company[] = typeof value === 'function' ? value(prev) : value;
        const normalized = Array.isArray(nextCompanies)
          ? nextCompanies.map((c) => ({ ...c, ownerId: userId || c.ownerId }))
          : [];

        if (userId) {
          persistLocalCache(storageKey, userId, normalized);
          pendingCompaniesRef.current = normalized;
          if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
          saveTimerRef.current = setTimeout(() => {
            const payload = pendingCompaniesRef.current;
            pendingCompaniesRef.current = null;
            if (payload && payload.length > 0) {
              void pushToCloud(payload, userId);
            }
          }, 500);
        }

        return normalized;
      });
    },
    [storageKey, userId, pushToCloud]
  );

  return [companies, setCompanies, loading];
}
