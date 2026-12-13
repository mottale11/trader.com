import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, RefreshCw, Search } from "lucide-react";
import { backendRequest } from "../../lib/backendApi";

type AdminDeposit = {
  id: string;
  userId: string;
  amountKes: number;
  phoneNumber: string | null;
  provider: string;
  providerReference: string | null;
  checkoutRequestId: string | null;
  merchantRequestId: string | null;
  externalReference: string;
  mpesaReceiptNumber: string | null;
  providerStatus: string;
  providerResultCode: number | null;
  providerResultDescription: string | null;
  status: string;
  reconciliationStatus: string;
  reconciliationAttempts: number;
  providerFeeKes: number | null;
  failureReason: string | null;
  createdAt: string;
  creditedAt: string | null;
  verifiedAt: string | null;
  transactionDate: string | null;
};

type CallbackEvent = {
  id: string;
  redacted_payload: Record<string, unknown>;
  verification_status: string;
  processing_status: string;
  error_details: string | null;
  received_at: string;
  processed_at: string | null;
};

const STATUSES = [
  "",
  "INITIATED",
  "AWAITING_PAYMENT",
  "PROCESSING",
  "VERIFYING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "RECONCILIATION_REQUIRED",
];

interface PaymentSummary {
  provider: string;
  environment: string;
  stkPushRequests: number;
  successful: number;
  failed: number;
  cancelled: number;
  pending: number;
  reconciliationRequired: number;
  totalSuccessfulKes: number;
}

export const AdminDepositsPage: React.FC = () => {
  const [deposits, setDeposits] = useState<AdminDeposit[]>([]);
  const [selected, setSelected] = useState<AdminDeposit | null>(null);
  const [events, setEvents] = useState<CallbackEvent[]>([]);
  const [attempts, setAttempts] = useState<Array<Record<string, unknown>>>([]);
  const [paymentAudit, setPaymentAudit] = useState<Array<Record<string, unknown>>>([]);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [status, setStatus] = useState("");
  const [userId, setUserId] = useState("");
  const [reference, setReference] = useState("");
  const [phone, setPhone] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDeposits = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (status) params.set("status", status);
      if (userId.trim()) params.set("userId", userId.trim());
      if (reference.trim()) params.set("reference", reference.trim());
      if (phone.trim()) params.set("phone", phone.trim());
      if (from) params.set("from", new Date(`${from}T00:00:00.000Z`).toISOString());
      if (to) params.set("to", new Date(`${to}T23:59:59.999Z`).toISOString());
      const [result, paymentSummary] = await Promise.all([
        backendRequest<{ deposits: AdminDeposit[] }>(`/api/v1/admin/deposits?${params.toString()}`),
        backendRequest<PaymentSummary>("/api/v1/admin/deposits/summary"),
      ]);
      setDeposits(result.deposits);
      setSummary(paymentSummary);
      if (selected) {
        const updated = result.deposits.find((deposit) => deposit.id === selected.id);
        if (updated) setSelected(updated);
      }
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : "Admin deposit data is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [from, phone, reference, selected, status, to, userId]);

  const loadDetail = async (deposit: AdminDeposit) => {
    setSelected(deposit);
    setEvents([]);
    setAttempts([]);
    setPaymentAudit([]);
    try {
      const result = await backendRequest<{
        deposit: AdminDeposit;
        callbackEvents: CallbackEvent[];
        reconciliationAttempts: Array<Record<string, unknown>>;
        paymentAuditEvents: Array<Record<string, unknown>>;
      }>(`/api/v1/admin/deposits/${encodeURIComponent(deposit.id)}`);
      setSelected(result.deposit);
      setEvents(result.callbackEvents);
      setAttempts(result.reconciliationAttempts ?? []);
      setPaymentAudit(result.paymentAuditEvents ?? []);
    } catch (detailError: unknown) {
      setError(detailError instanceof Error ? detailError.message : "Deposit details are unavailable.");
    }
  };

  useEffect(() => {
    void loadDeposits();
  }, [loadDeposits]);

  const reconcile = async () => {
    if (!selected) return;
    setReconciling(true);
    setError(null);
    try {
      const result = await backendRequest<{ deposit: AdminDeposit }>(
        selected.provider === "MPESA_DARAJA"
          ? `/api/payments/mpesa/admin/${encodeURIComponent(selected.id)}/reconcile`
          : `/api/v1/admin/deposits/${encodeURIComponent(selected.id)}/reconcile`,
        { method: "POST" },
      );
      setSelected(result.deposit);
      await loadDeposits();
    } catch (reconcileError: unknown) {
      setError(reconcileError instanceof Error ? reconcileError.message : "Provider reconciliation failed.");
    } finally {
      setReconciling(false);
    }
  };

  return (
    <main className="min-h-screen overflow-y-auto bg-[var(--bg-main)] p-4 text-[var(--text-primary)] sm:p-6">
      <div className="mx-auto max-w-7xl space-y-5">
        <header className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="mb-2 inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to trading app
            </button>
            <h1 className="text-[22px] font-bold">Finance · M-Pesa payments</h1>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              New deposits use Safaricom Daraja. PayHero entries remain visible as historical records.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDeposits()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-main)] px-3 text-[12px] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </header>

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3 text-[13px] text-[var(--danger)]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        {summary && <section className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4 sm:grid-cols-4 lg:grid-cols-8">
          {[["Provider", summary.provider], ["Environment", summary.environment], ["STK requests", summary.stkPushRequests], ["Successful", summary.successful], ["Failed", summary.failed], ["Cancelled", summary.cancelled], ["Pending", summary.pending], ["Needs review", summary.reconciliationRequired], ["Successful M-Pesa total", `KES ${summary.totalSuccessfulKes.toLocaleString("en-KE")}`]].map(([label, value]) => <div key={String(label)} className="min-w-0"><div className="text-[10px] text-[var(--text-muted)]">{label}</div><div className="mt-1 truncate text-[12px] font-semibold">{value}</div></div>)}
        </section>}

        <section className="grid gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4 md:grid-cols-6">
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            Status
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]"
            >
              {STATUSES.map((value) => (
                <option key={value} value={value}>{value || "All statuses"}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            User ID
            <input value={userId} onChange={(event) => setUserId(event.target.value)} className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]" />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            Provider / external reference / M-Pesa receipt
            <input value={reference} onChange={(event) => setReference(event.target.value)} className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]" />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            Phone number
            <input value={phone} onChange={(event) => setPhone(event.target.value)} className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]" />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            From
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]" />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--text-muted)]">
            To
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9 w-full rounded-md border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]" />
          </label>
          <div className="md:col-span-6">
            <button
              type="button"
              onClick={() => void loadDeposits()}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--gold-primary)] px-3 text-[12px] font-bold text-[#111318]"
            >
              <Search className="h-3.5 w-3.5" />
              Apply filters
            </button>
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
          <section className="overflow-x-auto rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
            <table className="w-full min-w-[1040px] text-left text-[12px]">
              <thead className="border-b border-[var(--border-main)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-3">Created</th>
                  <th className="px-3 py-3">Provider</th>
                  <th className="px-3 py-3">Amount</th>
                  <th className="px-3 py-3">User</th>
                  <th className="px-3 py-3">Phone</th>
                  <th className="px-3 py-3">Provider ref</th>
                  <th className="px-3 py-3">Receipt</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Transaction time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {deposits.map((deposit) => (
                  <tr
                    key={deposit.id}
                    onClick={() => void loadDetail(deposit)}
                    className={`cursor-pointer hover:bg-[var(--bg-elevated)] ${selected?.id === deposit.id ? "bg-[var(--bg-elevated)]" : ""}`}
                  >
                    <td className="whitespace-nowrap px-3 py-3">{new Date(deposit.createdAt).toLocaleString()}</td>
                    <td className="whitespace-nowrap px-3 py-3">{deposit.provider === "MPESA_DARAJA" ? "Daraja" : "PayHero (legacy)"}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">KES {deposit.amountKes.toLocaleString("en-KE")}</td>
                    <td className="max-w-32 truncate px-3 py-3 font-mono text-[10px]">{deposit.userId}</td>
                    <td className="px-3 py-3">{deposit.phoneNumber || "—"}</td>
                    <td className="max-w-40 truncate px-3 py-3">{deposit.providerReference || "—"}</td>
                    <td className="px-3 py-3">{deposit.mpesaReceiptNumber || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-3">{deposit.status}</td>
                    <td className="whitespace-nowrap px-3 py-3">{deposit.transactionDate ? new Date(deposit.transactionDate).toLocaleString() : "—"}</td>
                  </tr>
                ))}
                {deposits.length === 0 && (
                  <tr><td colSpan={9} className="px-3 py-8 text-center text-[var(--text-muted)]">No matching deposits.</td></tr>
                )}
              </tbody>
            </table>
          </section>

          <section className="space-y-4 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-bold">Deposit details</h2>
                {selected && <p className="mt-1 break-all font-mono text-[10px] text-[var(--text-muted)]">{selected.id}</p>}
              </div>
              {selected && selected.provider === "MPESA_DARAJA" && !["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(selected.status) && (
                <button
                  type="button"
                  disabled={reconciling}
                  onClick={() => void reconcile()}
                  className="shrink-0 rounded-lg bg-[var(--gold-primary)] px-3 py-2 text-[11px] font-bold text-[#111318] disabled:opacity-50"
                >
                  {reconciling ? "Checking…" : "Query Safaricom"}
                </button>
              )}
            </div>
            {selected ? (
              <>
                <dl className="grid grid-cols-2 gap-3 text-[11px]">
                  <div><dt className="text-[var(--text-muted)]">Internal status</dt><dd className="mt-0.5 font-semibold">{selected.status}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Payment provider</dt><dd className="mt-0.5">{selected.provider === "MPESA_DARAJA" ? `Safaricom Daraja · ${summary?.environment ?? "unknown"}` : "PayHero · historical"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">User ID</dt><dd className="mt-0.5 break-all font-mono text-[10px]">{selected.userId}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Provider status</dt><dd className="mt-0.5">{selected.providerStatus}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Amount</dt><dd className="mt-0.5">KES {selected.amountKes.toLocaleString("en-KE")}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Provider fee</dt><dd className="mt-0.5">{selected.providerFeeKes === null ? "—" : `KES ${selected.providerFeeKes}`}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Provider ref</dt><dd className="mt-0.5 break-all">{selected.providerReference || "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Checkout request</dt><dd className="mt-0.5 break-all">{selected.checkoutRequestId || "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Merchant request</dt><dd className="mt-0.5 break-all">{selected.merchantRequestId || "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">External reference</dt><dd className="mt-0.5 break-all">{selected.externalReference}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">M-Pesa receipt</dt><dd className="mt-0.5">{selected.mpesaReceiptNumber || "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Credited at</dt><dd className="mt-0.5">{selected.creditedAt ? new Date(selected.creditedAt).toLocaleString() : "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Verified at</dt><dd className="mt-0.5">{selected.verifiedAt ? new Date(selected.verifiedAt).toLocaleString() : "—"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Query result</dt><dd className="mt-0.5">{selected.providerResultCode ?? "—"} · {selected.providerResultDescription ?? "No response"}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Reconciliation</dt><dd className="mt-0.5">{selected.reconciliationStatus} · {selected.reconciliationAttempts} attempts</dd></div>
                </dl>
                {selected.failureReason && <p className="rounded-md bg-[var(--warning)]/10 p-2 text-[11px] text-[var(--warning)]">{selected.failureReason}</p>}
                <div>
                  {attempts.length > 0 && <div className="mb-3">
                    <h3 className="mb-2 text-[12px] font-semibold">STK query verification history</h3>
                    <div className="max-h-32 space-y-1 overflow-auto">{attempts.map((attempt, index) => <div key={String(attempt.attempt_number ?? index)} className="rounded-md border border-[var(--border-main)] p-2 text-[10px]">Attempt {String(attempt.attempt_number)} · {String(attempt.status)} · {String(attempt.source)} · {new Date(String(attempt.started_at)).toLocaleString()}{attempt.error_code ? ` · ${String(attempt.error_code)}` : ""}</div>)}</div>
                  </div>}
                  {paymentAudit.length > 0 && <div className="mb-3">
                    <h3 className="mb-2 text-[12px] font-semibold">Payment audit events</h3>
                    <div className="max-h-32 space-y-1 overflow-auto">{paymentAudit.map((event, index) => <div key={`${String(event.action)}-${index}`} className="rounded-md border border-[var(--border-main)] p-2 text-[10px]">{String(event.action)} · {new Date(String(event.created_at)).toLocaleString()}<pre className="mt-1 whitespace-pre-wrap text-[var(--text-muted)]">{JSON.stringify(event.detail, null, 2)}</pre></div>)}</div>
                  </div>}
                  <h3 className="mb-2 text-[12px] font-semibold">Callback verification history</h3>
                  <div className="max-h-64 space-y-2 overflow-auto">
                    {events.map((event) => (
                      <details key={event.id} className="rounded-md border border-[var(--border-main)] p-2">
                        <summary className="cursor-pointer text-[10px]">
                          {event.verification_status} · {event.processing_status} · {new Date(event.received_at).toLocaleString()}
                        </summary>
                        {event.error_details && <p className="mt-2 text-[10px] text-[var(--warning)]">{event.error_details}</p>}
                        <pre className="mt-2 overflow-auto whitespace-pre-wrap text-[9px] text-[var(--text-muted)]">{JSON.stringify(event.redacted_payload, null, 2)}</pre>
                      </details>
                    ))}
                    {events.length === 0 && <p className="text-[11px] text-[var(--text-muted)]">No callback events recorded.</p>}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-[12px] text-[var(--text-muted)]">Select a deposit to inspect provider and callback data.</p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
};
