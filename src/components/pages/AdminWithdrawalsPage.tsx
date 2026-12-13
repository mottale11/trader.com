import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { backendRequest } from "../../lib/backendApi";

interface AdminWithdrawal {
  id: string;
  user_id: string;
  amount_usd: number | string;
  estimated_kes: number;
  mpesa_phone: string;
  status: "pending" | "paid" | "rejected";
  admin_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  profile: { id: string; display_name: string; country: string } | null;
}

export const AdminWithdrawalsPage: React.FC = () => {
  const [requests, setRequests] = useState<AdminWithdrawal[]>([]);
  const [statusFilter, setStatusFilter] = useState("pending");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await backendRequest<{ requests: AdminWithdrawal[] }>(`/api/v1/admin/withdrawals?status=${statusFilter}`);
      setRequests(result.requests);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Withdrawal requests could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => { void load(); }, [load]);

  const review = async (request: AdminWithdrawal, action: "paid" | "rejected") => {
    const note = notes[request.id]?.trim() ?? "";
    if (action === "rejected" && note.length < 3) {
      setError("Add a short reason before rejecting a request.");
      return;
    }
    if (action === "paid" && !window.confirm(`Confirm you manually sent KES ${request.estimated_kes.toLocaleString("en-KE")} to ${request.mpesa_phone}?`)) return;
    setWorkingId(request.id);
    setError("");
    try {
      await backendRequest(`/api/v1/admin/withdrawals/${encodeURIComponent(request.id)}/review`, {
        method: "POST",
        body: JSON.stringify({ action, note }),
      });
      await load();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "The withdrawal review could not be saved.");
    } finally {
      setWorkingId("");
    }
  };

  return (
    <main className="min-h-screen overflow-y-auto bg-[var(--bg-main)] p-4 text-[var(--text-primary)] sm:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3"><div><a href="/admin/dashboard" className="mb-2 inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"><ArrowLeft size={14} /> Admin dashboard</a><h1 className="text-2xl font-bold">M-Pesa withdrawals</h1><p className="mt-1 text-sm text-[var(--text-secondary)]">Send each payout manually in M-Pesa, then mark it paid. Rejecting a request returns the reserved USD balance.</p></div><div className="flex gap-2"><select aria-label="Filter withdrawals by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-9 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-xs"><option value="pending">Pending</option><option value="paid">Paid</option><option value="rejected">Rejected</option></select><button type="button" onClick={() => void load()} disabled={loading} className="grid h-9 w-9 place-items-center rounded-lg border border-[var(--border-main)] disabled:opacity-50" aria-label="Refresh requests"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /></button></div></header>
        {error && <div role="alert" className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">{error}</div>}
        {loading ? <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">Loading withdrawal requests…</div> : requests.length === 0 ? <div className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">No {statusFilter} M-Pesa withdrawal requests.</div> : <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]"><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-[var(--bg-secondary)] text-[10px] uppercase tracking-wide text-[var(--text-muted)]"><tr><th className="px-4 py-3">Trader</th><th className="px-4 py-3">M-Pesa number</th><th className="px-4 py-3">Requested</th><th className="px-4 py-3">KES estimate</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Review</th></tr></thead><tbody>{requests.map((request) => <tr key={request.id} className="border-t border-[var(--border-subtle)] align-top"><td className="px-4 py-4"><div className="font-semibold">{request.profile?.display_name || "Trader"}</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">{request.profile?.country || "Country unavailable"} · {request.user_id.slice(0, 8)}…</div></td><td className="px-4 py-4 font-mono-num font-semibold">{request.mpesa_phone}</td><td className="px-4 py-4"><div className="font-semibold">${Number(request.amount_usd).toFixed(2)} USD</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">{new Date(request.created_at).toLocaleString()}</div></td><td className="px-4 py-4 font-semibold">KES {request.estimated_kes.toLocaleString("en-KE")}</td><td className="px-4 py-4 capitalize">{request.status}{request.admin_note && <div className="mt-1 max-w-48 text-[10px] text-[var(--text-muted)]">{request.admin_note}</div>}</td><td className="px-4 py-3">{request.status === "pending" ? <div className="min-w-64 space-y-2"><input value={notes[request.id] ?? ""} onChange={(event) => setNotes((previous) => ({ ...previous, [request.id]: event.target.value }))} placeholder="Optional note; required for rejection" className="h-8 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[11px] outline-none focus:border-[var(--gold-border)]" /><div className="flex gap-2"><button type="button" disabled={workingId === request.id} onClick={() => void review(request, "paid")} className="inline-flex h-8 items-center gap-1 rounded-md bg-[var(--success)] px-2.5 text-[10px] font-bold text-white disabled:opacity-50"><CheckCircle2 size={12} /> Mark paid</button><button type="button" disabled={workingId === request.id || (notes[request.id]?.trim().length ?? 0) < 3} onClick={() => void review(request, "rejected")} className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--danger-border)] px-2.5 text-[10px] font-bold text-[var(--danger)] disabled:opacity-50"><XCircle size={12} /> Reject + refund</button></div></div> : <span className="text-[10px] text-[var(--text-muted)]">Reviewed {request.reviewed_at ? new Date(request.reviewed_at).toLocaleString() : "—"}</span>}</td></tr>)}</tbody></table></div><div className="border-t border-[var(--border-main)] px-4 py-3 text-[10px] text-[var(--text-muted)]">M-Pesa payout is manual. “Mark paid” records that you sent the displayed KES amount; it does not initiate a transfer.</div></section>}
      </div>
    </main>
  );
};
