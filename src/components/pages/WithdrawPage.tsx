import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { useTrading } from "../../context/TradingContext";
import { backendRequest, BackendApiError } from "../../lib/backendApi";
import { MpesaLogo, UsdtLogo } from "../ui/PaymentLogos";

interface WithdrawalRequest {
  id: string;
  amount_usd: number | string;
  mpesa_phone: string;
  status: "pending" | "paid" | "rejected";
  admin_note: string | null;
  created_at: string;
  reviewed_at: string | null;
}

const normalizePhone = (value: string) => value.replace(/[\s()-]/g, "").replace(/^0/, "254").replace(/^\+/, "");

export const WithdrawPage: React.FC = () => {
  const { realBalance, setActivePage, refreshTrades, user } = useTrading();
  const [amount, setAmount] = useState("50");
  const [phoneNumber, setPhoneNumber] = useState(user.phone ?? "");
  const [requests, setRequests] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const idempotencyKey = useRef<string | null>(null);

  const loadRequests = useCallback(async () => {
    const result = await backendRequest<{ requests: WithdrawalRequest[] }>("/api/v1/withdrawals");
    setRequests(result.requests);
  }, []);

  useEffect(() => {
    let active = true;
    void loadRequests().catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Withdrawal requests could not be loaded.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadRequests]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    const numericAmount = Number(amount);
    const phone = normalizePhone(phoneNumber);
    if (!Number.isFinite(numericAmount) || numericAmount < 5 || numericAmount > 25000 || Math.round(numericAmount * 100) !== numericAmount * 100) {
      setError("Enter an amount from $5 to $25,000, with up to two decimal places.");
      return;
    }
    if (!/^254[17][0-9]{8}$/.test(phone)) {
      setError("Enter a valid Kenyan M-Pesa number, such as 0712345678.");
      return;
    }

    setSubmitting(true);
    idempotencyKey.current ||= crypto.randomUUID();
    try {
      const result = await backendRequest<{ request: WithdrawalRequest; estimatedKes: number }>("/api/v1/withdrawals", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey.current },
        body: JSON.stringify({ amount: numericAmount, phoneNumber: phone }),
      });
      idempotencyKey.current = null;
      setSuccess(`Your request is queued for admin review. Admin will manually send approximately KES ${result.estimatedKes.toLocaleString("en-KE")} to ${phone}.`);
      setAmount("");
      await Promise.allSettled([loadRequests(), refreshTrades()]);
    } catch (requestError: unknown) {
      if (requestError instanceof BackendApiError && [400, 409, 429].includes(requestError.status)) idempotencyKey.current = null;
      setError(requestError instanceof Error ? requestError.message : "The withdrawal request could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 pb-24 sm:p-6 md:pb-8 lg:p-8">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div><button type="button" onClick={() => setActivePage("trade")} className="mb-2 inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"><ArrowLeft size={14} /> Back to Trading Terminal</button><h1 className="text-2xl font-bold">Withdraw Funds</h1><p className="mt-1 text-sm text-[var(--text-secondary)]">M-Pesa withdrawals are reviewed and paid manually by an administrator.</p></div>
          <div className="text-right"><div className="text-[11px] text-[var(--text-muted)]">Available real balance</div><div className="font-mono-num text-2xl font-bold">${realBalance.toFixed(2)}</div></div>
        </header>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,.8fr)]">
          <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4 sm:p-5">
            <div className="flex items-center gap-3 rounded-xl border border-[var(--gold-border)] bg-[var(--gold-tint)] p-3"><MpesaLogo className="h-10 w-10 rounded-lg" /><div><div className="text-sm font-semibold">M-Pesa · Manual payout</div><div className="text-[11px] text-[var(--text-secondary)]">Only available withdrawal method</div></div></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">Amount (USD)<span className="mt-1.5 flex h-11 items-center rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] px-3"><span className="mr-2 font-bold text-[var(--gold-primary)]">$</span><input type="number" min="5" max="25000" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} className="w-full bg-transparent font-mono-num text-sm font-bold text-[var(--text-primary)] outline-none" placeholder="5.00" /><button type="button" onClick={() => setAmount(realBalance.toFixed(2))} className="ml-2 text-[10px] font-bold text-[var(--gold-primary)]">MAX</button></span></label>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">M-Pesa number for payment<span className="mt-1.5 block"><input type="tel" inputMode="tel" autoComplete="tel" required value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} placeholder="0712 345 678" className="h-11 w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--gold-border)]" /></span></label>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 text-xs leading-5 text-[var(--text-secondary)]">Your USD amount is reserved when you submit. An administrator will review the request, manually send M-Pesa, then mark it paid. If rejected, the reserved balance is returned. KES estimate uses the platform conversion rate of 125 KES/USD.</div>
            {error && <div role="alert" className="flex gap-2 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3 text-xs text-[var(--danger)]"><AlertCircle size={15} className="shrink-0" />{error}</div>}
            {success && <div role="status" className="flex gap-2 rounded-lg border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-xs text-[var(--success)]"><CheckCircle2 size={15} className="shrink-0" />{success}</div>}
            <button type="submit" disabled={submitting || realBalance < 5} className="h-11 w-full rounded-xl bg-[var(--gold-primary)] text-sm font-bold text-[#111318] hover:bg-[var(--gold-hover)] disabled:cursor-not-allowed disabled:opacity-50">{submitting ? "Submitting request…" : "Request M-Pesa withdrawal"}</button>
            <div className="flex items-center justify-center gap-1.5 text-[10px] text-[var(--text-muted)]"><ShieldCheck size={12} /> Your request and balance reservation are recorded securely.</div>
          </form>

          <aside className="space-y-4">
            <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><h2 className="text-sm font-bold">Other withdrawal methods</h2><div className="mt-3 flex items-center gap-3 rounded-lg border border-[var(--border-main)] bg-[var(--bg-secondary)] p-3 opacity-70"><UsdtLogo className="h-9 w-9 rounded-lg" /><div className="flex-1 text-xs font-semibold">USDT (TRC20)</div><span className="rounded-full border border-[var(--border-main)] px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Coming soon</span></div></section>
            <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="flex items-center justify-between"><h2 className="text-sm font-bold">Your withdrawal requests</h2><button type="button" aria-label="Refresh withdrawal requests" onClick={() => { setLoading(true); void loadRequests().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not refresh requests.")).finally(() => setLoading(false)); }} className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border-main)]"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button></div>
              {loading ? <p className="mt-3 text-xs text-[var(--text-muted)]">Loading requests…</p> : requests.length === 0 ? <p className="mt-3 text-xs text-[var(--text-muted)]">No withdrawal requests yet.</p> : <div className="mt-3 space-y-2">{requests.map((request) => <article key={request.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold">${Number(request.amount_usd).toFixed(2)} · M-Pesa</span><span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase ${request.status === "paid" ? "text-[var(--success)]" : request.status === "rejected" ? "text-[var(--danger)]" : "text-[var(--warning)]"}`}>{request.status === "pending" && <Clock3 size={11} />}{request.status}</span></div><p className="mt-1 text-[10px] text-[var(--text-muted)]">{request.mpesa_phone} · {new Date(request.created_at).toLocaleString()}</p>{request.admin_note && <p className="mt-1 text-[10px] text-[var(--text-secondary)]">Admin note: {request.admin_note}</p>}</article>)}</div>}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
};
