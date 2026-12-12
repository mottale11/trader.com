import React, { useCallback, useEffect, useState } from "react";
import { Activity, ArrowLeft, Database, RefreshCw, Save, ShieldAlert } from "lucide-react";
import { BackendApiError, backendRequest } from "../../lib/backendApi";

interface RuntimeSettings {
  market_data_enabled: boolean;
  orders_enabled: boolean;
  tick_stale_threshold_ms: number;
  minimum_stake: number;
  maximum_stake: number;
}

interface MarketControl {
  symbol: string;
  name?: string;
  category?: string;
  decimals?: number;
  enabled: boolean;
  available: boolean;
  updated_at: string;
  latestTick: { price: number; digit: number; received_at: string } | null;
}

interface RedisHealth {
  configured: boolean;
  enabled: boolean;
  connected: boolean;
  status: string;
  mode: "redis" | "memory";
  lastError: string | null;
}

interface AuditEntry {
  id: number;
  action: string;
  symbol: string | null;
  created_at: string;
}

interface AdminMarketData {
  settings: RuntimeSettings;
  worker: { owner_id: string; expires_at: string; heartbeat_at: string } | null;
  redis?: RedisHealth;
  openPositionsCount?: number;
  recentAudit?: AuditEntry[];
  markets: MarketControl[];
}

function errorText(error: unknown) {
  if (error instanceof BackendApiError && error.status === 403) {
    return "Finance administrator access is required to manage markets.";
  }
  return error instanceof Error ? error.message : "Market controls could not be loaded.";
}

export const AdminMarketControlsPage: React.FC = () => {
  const [data, setData] = useState<AdminMarketData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingSymbol, setSavingSymbol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await backendRequest<AdminMarketData>("/api/v1/admin/markets");
    setData(result);
    setError(null);
  }, []);

  useEffect(() => {
    let active = true;
    void load()
      .catch((loadError: unknown) => {
        if (active) setError(errorText(loadError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void load().catch((loadError: unknown) => setError(errorText(loadError)));
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const updateSettings = async () => {
    if (!data) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const result = await backendRequest<{ settings: RuntimeSettings }>(
        "/api/v1/admin/markets/runtime",
        {
          method: "PATCH",
          body: JSON.stringify({
            marketDataEnabled: data.settings.market_data_enabled,
            ordersEnabled: data.settings.orders_enabled,
            tickStaleThresholdMs: Number(data.settings.tick_stale_threshold_ms),
            minimumStake: Number(data.settings.minimum_stake),
            maximumStake: Number(data.settings.maximum_stake),
          }),
        },
      );
      setData((current) => current ? { ...current, settings: result.settings } : current);
      setNotice("Runtime settings saved.");
    } catch (saveError: unknown) {
      setError(errorText(saveError));
    } finally {
      setSaving(false);
    }
  };

  const updateMarket = async (market: MarketControl, enabled: boolean) => {
    setSavingSymbol(market.symbol);
    setNotice(null);
    setError(null);
    try {
      await backendRequest(`/api/v1/admin/markets/${encodeURIComponent(market.symbol)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      setData((current) => current ? {
        ...current,
        markets: current.markets.map((item) =>
          item.symbol === market.symbol ? { ...item, enabled } : item,
        ),
      } : current);
      setNotice(`${market.symbol} market setting saved.`);
    } catch (saveError: unknown) {
      setError(errorText(saveError));
    } finally {
      setSavingSymbol(null);
    }
  };

  const workerReady = Boolean(
    data?.worker && Date.parse(data.worker.expires_at) > Date.now(),
  );

  return (
    <section className="min-h-full flex-1 overflow-y-auto bg-[var(--bg-main)] p-4 text-[var(--text-primary)] md:p-8">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="mb-2 inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to trading app
            </button>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--gold-primary)]">
              Operations
            </p>
            <h1 className="mt-1 text-2xl font-bold">Market controls</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Persistent provider, Redis pub/sub, risk and order-entry settings.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.assign("/admin/deposits")}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-main)] px-3 py-2 text-sm hover:border-[var(--gold-primary)]"
            >
              M-Pesa Deposits
            </button>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void load().catch((loadError: unknown) => setError(errorText(loadError)))
                  .finally(() => setLoading(false));
              }}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-main)] px-3 py-2 text-sm disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
          </div>
        </header>

        {error && (
          <div role="alert" className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-sm text-[var(--success)]">
            {notice}
          </div>
        )}

        {loading && !data ? (
          <div className="rounded-xl border border-[var(--border-main)] p-6 text-sm text-[var(--text-secondary)]">
            Loading persistent market settings…
          </div>
        ) : data ? (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-secondary)] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Activity className="h-4 w-4 text-[var(--gold-primary)]" />
                  Settlement worker
                </div>
                <p className={`mt-2 text-sm font-semibold ${workerReady ? "text-[var(--success)]" : "text-[var(--warning)]"}`}>
                  {workerReady ? `Lease active (${data.openPositionsCount ?? 0} open)` : "Not running"}
                </p>
                <p className="mt-1 break-all text-xs text-[var(--text-muted)]">
                  {data.worker ? `Lease expires ${new Date(data.worker.expires_at).toLocaleString()}` : "Order entry remains unavailable until a persistent worker acquires the lease."}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-secondary)] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Database className="h-4 w-4 text-[var(--gold-primary)]" />
                  Redis bus & cache
                </div>
                <p className={`mt-2 text-sm font-semibold ${data.redis?.connected ? "text-[var(--success)]" : "text-[var(--text-secondary)]"}`}>
                  {data.redis?.connected
                    ? "Connected (redis_pubsub)"
                    : data.redis?.configured
                      ? `Fallback (${data.redis.status})`
                      : "Single-node memory mode"}
                </p>
                <p className="mt-1 break-all text-xs text-[var(--text-muted)]">
                  {data.redis?.lastError
                    ? data.redis.lastError
                    : data.redis?.connected
                      ? "Live tick pub/sub and instant control invalidation active."
                      : "Set REDIS_URL in backend environment to enable multi-instance pub/sub."}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-4 text-sm">
                <div className="flex items-center gap-2 font-semibold text-[var(--warning)]">
                  <ShieldAlert className="h-4 w-4" />
                  Safe launch gate
                </div>
                <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                  Orders can only be accepted when explicitly enabled here and a live settlement worker has a valid lease and fresh quote. The database enforces both conditions.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-secondary)] p-4">
              <h2 className="font-semibold">Runtime settings</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--border-subtle)] p-3 text-sm">
                  <span>Market data enabled</span>
                  <input
                    type="checkbox"
                    checked={data.settings.market_data_enabled}
                    onChange={(event) => setData({
                      ...data,
                      settings: { ...data.settings, market_data_enabled: event.target.checked },
                    })}
                  />
                </label>
                <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--border-subtle)] p-3 text-sm">
                  <span>Order entry enabled</span>
                  <input
                    type="checkbox"
                    checked={data.settings.orders_enabled}
                    onChange={(event) => setData({
                      ...data,
                      settings: { ...data.settings, orders_enabled: event.target.checked },
                    })}
                  />
                </label>
                <label className="text-sm">
                  Tick stale threshold (ms)
                  <input
                    type="number"
                    min="1000"
                    max="30000"
                    step="1000"
                    value={data.settings.tick_stale_threshold_ms}
                    onChange={(event) => setData({
                      ...data,
                      settings: { ...data.settings, tick_stale_threshold_ms: Number(event.target.value) },
                    })}
                    className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  Minimum stake (USD)
                  <input
                    type="number"
                    min="0.35"
                    max="5000"
                    step="0.01"
                    value={data.settings.minimum_stake}
                    onChange={(event) => setData({
                      ...data,
                      settings: { ...data.settings, minimum_stake: Number(event.target.value) },
                    })}
                    className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 py-2"
                  />
                </label>
                <label className="text-sm">
                  Maximum stake (USD)
                  <input
                    type="number"
                    min={data.settings.minimum_stake}
                    max="5000"
                    step="1"
                    value={data.settings.maximum_stake}
                    onChange={(event) => setData({
                      ...data,
                      settings: { ...data.settings, maximum_stake: Number(event.target.value) },
                    })}
                    className="mt-1 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 py-2"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => void updateSettings()}
                disabled={saving}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--gold-primary)] px-4 py-2 text-sm font-semibold text-[#111318] disabled:opacity-50"
              >
                <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save runtime settings"}
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-secondary)]">
              <div className="border-b border-[var(--border-main)] p-4">
                <h2 className="font-semibold">Instrument controls</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Newly discovered instruments stay disabled until explicitly enabled.
                </p>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {data.markets.map((market) => (
                  <div key={market.symbol} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div>
                      <div className="font-mono-num text-sm font-semibold">
                        {market.name ? `${market.name} (${market.symbol})` : market.symbol}
                      </div>
                      <div className="mt-1 text-xs text-[var(--text-muted)]">
                        {market.available ? "Provider available" : "Waiting for worker discovery"}
                        {market.latestTick && ` · Price ${market.latestTick.price} (digit ${market.latestTick.digit}) · ${new Date(market.latestTick.received_at).toLocaleTimeString()}`}
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      Enabled
                      <input
                        type="checkbox"
                        checked={market.enabled}
                        disabled={savingSymbol === market.symbol}
                        onChange={(event) => void updateMarket(market, event.target.checked)}
                      />
                    </label>
                  </div>
                ))}
                {data.markets.length === 0 && (
                  <p className="p-4 text-sm text-[var(--text-muted)]">No markets are configured.</p>
                )}
              </div>
            </div>

            {data.recentAudit && data.recentAudit.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-secondary)]">
                <div className="border-b border-[var(--border-main)] p-4">
                  <h2 className="font-semibold">Recent configuration audit log</h2>
                </div>
                <div className="divide-y divide-[var(--border-subtle)] text-xs">
                  {data.recentAudit.map((entry) => (
                    <div key={entry.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <span className="font-mono-num text-[var(--text-primary)]">
                        {entry.action}{entry.symbol ? ` · ${entry.symbol}` : ""}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {new Date(entry.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
};
