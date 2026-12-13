import React, { useCallback, useEffect, useState } from "react";
import { Activity, ArrowDownToLine, ArrowUpRight, CircleDollarSign, Clock3, LogOut, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { backendRequest } from "../../lib/backendApi";
import { requireSupabase } from "../../lib/supabase";

interface AdminOverviewData {
  generatedAt: string;
  usersCount: number;
  realBalanceUsd: number;
  openPositionsCount: number;
  tradesTodayCount: number;
  tradingVolume30dUsd: number;
  settledWins30d: number;
  settledLosses30d: number;
  completedDeposits30dKes: number;
  completedDepositsCount30d: number;
  pendingWithdrawalsCount: number;
  recentUsers: Array<{ id: string; display_name: string; country: string; created_at: string }>;
  recentTrades: Array<{
    id: string;
    user_id: string;
    instrument_symbol: string;
    contract_category: string;
    direction: string;
    stake: number | string;
    payout: number | string;
    status: "open" | "won" | "lost";
    created_at: string;
  }>;
  trading: {
    marketDataEnabled: boolean;
    ordersConfigured: boolean;
    processorReady: boolean;
    lastProcessorAt: string | null;
    ready: boolean;
  };
}

interface SettlementMonitoringData {
  processor: {
    status: "online" | "waiting";
    lastRunAt: string | null;
    lastSuccessfulAt: string | null;
    averageDurationMs: number | null;
    latestRun: null | {
      claimed_count: number;
      settled_count: number;
      retry_count: number;
      failed_count: number;
      deriv_error_count: number;
      duration_ms: number | null;
    };
  };
  pendingTrades: number;
  failedSettlements: number;
  retryCount: number;
  derivHistoryErrors: number;
  recentDerivErrors: Array<{ position_id: string; attempt_number: number; error_code: string | null; started_at: string }>;
}

const money = (value: number, currency = "USD") => new Intl.NumberFormat("en-US", {
  style: "currency", currency, maximumFractionDigits: 2,
}).format(value);

const shortId = (id: string) => `${id.slice(0, 8)}…`;

export const AdminDashboard: React.FC = () => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [settlement, setSettlement] = useState<SettlementMonitoringData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overview, settlementStatus] = await Promise.all([
        backendRequest<AdminOverviewData>("/api/v1/admin/overview"),
        backendRequest<SettlementMonitoringData>("/api/v1/admin/settlements"),
      ]);
      setData(overview);
      setSettlement(settlementStatus);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Admin database data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const signOut = async () => {
    await requireSupabase().auth.signOut();
    window.location.assign("/admin/login");
  };

  const metrics = data ? [
    { label: "Registered users", value: data.usersCount.toLocaleString(), note: "Supabase profiles", icon: Users },
    { label: "Real account balances", value: money(data.realBalanceUsd), note: "USD accounts", icon: CircleDollarSign },
    { label: "Open positions", value: data.openPositionsCount.toLocaleString(), note: "Includes pending real and demo settlements", icon: Activity },
    { label: "Trades today", value: data.tradesTodayCount.toLocaleString(), note: "Since 00:00 UTC", icon: Clock3 },
    { label: "Stake volume · 30 days", value: money(data.tradingVolume30dUsd), note: "Recorded trade stakes", icon: ArrowUpRight },
    { label: "Completed deposits · 30 days", value: money(data.completedDeposits30dKes, "KES"), note: `${data.completedDepositsCount30d} M-Pesa deposits (including legacy PayHero)`, icon: ArrowDownToLine },
    { label: "Pending withdrawals", value: data.pendingWithdrawalsCount.toLocaleString(), note: "Manual M-Pesa requests", icon: Clock3 },
  ] : [];

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[var(--border-main)] bg-[var(--bg-secondary)] px-4 sm:px-7">
        <a href="/admin/dashboard" className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--gold-border)] bg-[var(--gold-tint)] text-[var(--gold-primary)]"><ShieldCheck size={18} /></span>
          <span><span className="block text-sm font-bold">Traderprofx Admin</span><span className="block text-[10px] text-[var(--text-muted)]">Live database overview</span></span>
        </a>
        <div className="flex items-center gap-2">
          <a href="/admin/markets" className="hidden rounded-lg border border-[var(--border-main)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] sm:block">Markets</a>
          <a href="/admin/deposits" className="hidden rounded-lg border border-[var(--border-main)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] sm:block">Deposits</a>
          <a href="/admin/withdrawals" className="hidden rounded-lg border border-[var(--border-main)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] sm:block">Withdrawals</a>
          <button type="button" onClick={() => void load()} disabled={loading} className="grid h-9 w-9 place-items-center rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50" aria-label="Refresh dashboard"><RefreshCw size={15} className={loading ? "animate-spin" : ""} /></button>
          <button type="button" onClick={() => void signOut()} className="flex h-9 items-center gap-2 rounded-lg border border-[var(--border-main)] px-3 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"><LogOut size={14} /><span className="hidden sm:inline">Sign out</span></button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-7">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div><p className="text-xs font-bold uppercase tracking-[.16em] text-[var(--gold-primary)]">Administration</p><h1 className="mt-1 text-2xl font-bold">Dashboard</h1><p className="mt-1 text-sm text-[var(--text-secondary)]">Current records from Supabase. No sample dashboard values are displayed.</p></div>
          {data && <p className="text-[11px] text-[var(--text-muted)]">Updated {new Date(data.generatedAt).toLocaleString()}</p>}
        </div>

        {error && <div role="alert" className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]">{error}</div>}

        {loading && !data ? <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">Loading live database data…</div> : data && <>
          <section className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${data.trading.ready ? "border-[var(--success-border)] bg-[var(--success-bg)]" : "border-[var(--warning)]/30 bg-[var(--warning)]/5"}`}>
            <div><div className="text-sm font-bold">Real and demo order entry {data.trading.ready ? "available" : "unavailable"}</div><p className="mt-1 text-xs text-[var(--text-secondary)]">Market data {data.trading.marketDataEnabled ? "enabled" : "disabled"} · order control {data.trading.ordersConfigured ? "enabled" : "disabled"} · settlement fallback {data.trading.processorReady ? "online" : "waiting"} · {data.trading.lastProcessorAt ? `last run ${new Date(data.trading.lastProcessorAt).toLocaleString()}` : "no completed run"}</p></div>
            <div className="flex flex-wrap gap-2 self-start sm:self-auto"><a href="/admin/markets" className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-[var(--border-main)] px-3 text-xs font-semibold hover:bg-[var(--bg-card)]">Markets <ArrowUpRight size={14} /></a><a href="/admin/deposits" className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-main)] px-3 text-xs font-semibold hover:bg-[var(--bg-card)]">Deposits</a><a href="/admin/withdrawals" className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-main)] px-3 text-xs font-semibold hover:bg-[var(--bg-card)]">Withdrawals</a></div>
          </section>

          {settlement && <section className="space-y-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="text-sm font-bold">Trade settlement processor</h2><p className="mt-1 text-[11px] text-[var(--text-muted)]">Real and demo settlement use exact expiry ticks from Deriv historical data.</p></div>
              <span className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${settlement.processor.status === "online" ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]" : "border-[var(--warning)]/30 bg-[var(--warning)]/5 text-[var(--warning)]"}`}>{settlement.processor.status}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {[
                ["Last successful run", settlement.processor.lastSuccessfulAt ? new Date(settlement.processor.lastSuccessfulAt).toLocaleString() : "Never"],
                ["Pending trades", String(settlement.pendingTrades)],
                ["Failed / review", String(settlement.failedSettlements)],
                ["Retries", String(settlement.retryCount)],
                ["Avg. duration", settlement.processor.averageDurationMs === null ? "—" : `${settlement.processor.averageDurationMs} ms`],
                ["Deriv history errors", String(settlement.derivHistoryErrors)],
              ].map(([label, value]) => <div key={label} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><div className="text-[10px] text-[var(--text-muted)]">{label}</div><div className="mt-1 break-words text-xs font-semibold">{value}</div></div>)}
            </div>
            {settlement.recentDerivErrors.length > 0 && <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-[var(--bg-secondary)] text-[10px] uppercase text-[var(--text-muted)]"><tr><th className="px-3 py-2">Trade</th><th className="px-3 py-2">Attempt</th><th className="px-3 py-2">Error</th><th className="px-3 py-2">When</th></tr></thead><tbody>{settlement.recentDerivErrors.slice(0, 8).map((attempt) => <tr key={`${attempt.position_id}-${attempt.attempt_number}`} className="border-t border-[var(--border-subtle)]"><td className="px-3 py-2 font-mono-num">{shortId(attempt.position_id)}</td><td className="px-3 py-2">{attempt.attempt_number}</td><td className="px-3 py-2">{attempt.error_code ?? "Unknown"}</td><td className="px-3 py-2">{new Date(attempt.started_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
            {settlement.processor.latestRun && <p className="text-[10px] text-[var(--text-muted)]">Latest batch: {settlement.processor.latestRun.claimed_count} claimed · {settlement.processor.latestRun.settled_count} settled · {settlement.processor.latestRun.retry_count} retried · {settlement.processor.latestRun.deriv_error_count} Deriv errors</p>}
          </section>}

          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {metrics.map((metric) => { const Icon = metric.icon; return <article key={metric.label} className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="flex items-center justify-between text-[var(--text-secondary)]"><span className="text-xs">{metric.label}</span><Icon size={16} className="text-[var(--gold-primary)]" /></div><div className="mt-3 text-2xl font-bold tabular-nums">{metric.value}</div><p className="mt-1 text-[11px] text-[var(--text-muted)]">{metric.note}</p></article>; })}
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
              <div className="flex items-center justify-between border-b border-[var(--border-main)] px-4 py-3"><div><h2 className="text-sm font-bold">Recent registrations</h2><p className="mt-0.5 text-[11px] text-[var(--text-muted)]">Latest profile rows</p></div><span className="text-[10px] text-[var(--text-muted)]">{data.recentUsers.length} records</span></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-xs"><thead className="bg-[var(--bg-secondary)] text-[10px] uppercase text-[var(--text-muted)]"><tr><th className="px-4 py-3">Account</th><th className="px-4 py-3">Country</th><th className="px-4 py-3">Created</th></tr></thead><tbody>{data.recentUsers.map((user) => <tr key={user.id} className="border-t border-[var(--border-subtle)]"><td className="px-4 py-3"><div className="font-semibold">{user.display_name || "Unnamed user"}</div><div className="mt-0.5 text-[10px] text-[var(--text-muted)]">{shortId(user.id)}</div></td><td className="px-4 py-3 text-[var(--text-secondary)]">{user.country || "—"}</td><td className="px-4 py-3 text-[var(--text-secondary)]">{new Date(user.created_at).toLocaleDateString()}</td></tr>)}{data.recentUsers.length === 0 && <tr><td colSpan={3} className="px-4 py-8 text-center text-[var(--text-muted)]">No user records in the database.</td></tr>}</tbody></table></div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
              <div className="flex items-center justify-between border-b border-[var(--border-main)] px-4 py-3"><div><h2 className="text-sm font-bold">Recent positions</h2><p className="mt-0.5 text-[11px] text-[var(--text-muted)]">Latest trade rows</p></div><span className="text-[10px] text-[var(--text-muted)]">{data.recentTrades.length} records</span></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-[var(--bg-secondary)] text-[10px] uppercase text-[var(--text-muted)]"><tr><th className="px-4 py-3">Market</th><th className="px-4 py-3">Contract</th><th className="px-4 py-3">Stake</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{data.recentTrades.map((trade) => <tr key={trade.id} className="border-t border-[var(--border-subtle)]"><td className="px-4 py-3"><div className="font-semibold">{trade.instrument_symbol}</div><div className="mt-0.5 text-[10px] text-[var(--text-muted)]">{shortId(trade.user_id)}</div></td><td className="px-4 py-3 text-[var(--text-secondary)]">{trade.direction} · {trade.contract_category.replaceAll("_", "/")}</td><td className="px-4 py-3 tabular-nums">{money(Number(trade.stake))}</td><td className="px-4 py-3 capitalize">{trade.status}</td></tr>)}{data.recentTrades.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-[var(--text-muted)]">No trade records in the database.</td></tr>}</tbody></table></div>
            </div>
          </section>
        </>}
      </main>
    </div>
  );
};
