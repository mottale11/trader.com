import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock3,
  LoaderCircle,
  RefreshCw,
  Smartphone,
  Wallet,
} from "lucide-react";
import { backendRequest, BackendApiError, reportClientError } from "../../lib/backendApi";
import { useTrading } from "../../context/TradingContext";
import { MpesaLogo, UsdtLogo, VisaLogo } from "../ui/PaymentLogos";

type DepositStatus =
  | "INITIATED"
  | "AWAITING_PAYMENT"
  | "PROCESSING"
  | "VERIFYING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED"
  | "RECONCILIATION_REQUIRED";

interface Deposit {
  id: string;
  environment: "sandbox" | "production" | null;
  amountKes: number;
  currency: "KES";
  phoneNumber: string | null;
  providerReference: string | null;
  checkoutRequestId: string | null;
  mpesaReceiptNumber: string | null;
  externalReference?: string;
  providerStatus: string;
  status: DepositStatus;
  providerFeeKes: number | null;
  creditedAt: string | null;
  createdAt: string;
}

interface DepositData {
  deposits: Deposit[];
  total: number;
  walletBalanceKes: number;
  tradingBalanceUsd: number;
  depositAvailable: boolean;
}

interface DepositConfig {
  available: boolean;
  environment: "sandbox" | "production" | null;
  minimumKes: number | null;
  maximumKes: number | null;
  walletBalanceKes: number;
  tradingBalanceUsd: number;
  conversionRateKesPerUsd: number;
  currency: "KES";
}

const isFinalStatus = (status: DepositStatus) =>
  ["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(status);

const statusLabel: Record<DepositStatus, string> = {
  INITIATED: "Starting payment",
  AWAITING_PAYMENT: "Awaiting M-Pesa payment",
  PROCESSING: "Confirming payment",
  VERIFYING: "Verifying with Safaricom",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
  RECONCILIATION_REQUIRED: "Needs review",
};

const statusStyle: Record<DepositStatus, string> = {
  INITIATED: "text-[var(--warning)]",
  AWAITING_PAYMENT: "text-[var(--warning)]",
  PROCESSING: "text-[var(--warning)]",
  VERIFYING: "text-[var(--warning)]",
  COMPLETED: "text-[var(--success)]",
  FAILED: "text-[var(--danger)]",
  CANCELLED: "text-[var(--text-muted)]",
  EXPIRED: "text-[var(--text-muted)]",
  RECONCILIATION_REQUIRED: "text-[var(--danger)]",
};

export const MpesaDepositPage: React.FC = () => {
  const { setActivePage, refreshTrades, setAccountType } = useTrading();
  const [config, setConfig] = useState<DepositConfig | null>(null);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [activeDeposit, setActiveDeposit] = useState<Deposit | null>(null);
  const [amount, setAmount] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const activeDepositRef = useRef<Deposit | null>(null);

  const loadData = useCallback(async () => {
    const nextConfig = await backendRequest<DepositConfig>("/api/payments/mpesa/config");
    setConfig(nextConfig);
    try {
      const history = await backendRequest<DepositData>("/api/payments/mpesa/deposits?limit=10");
      setConfig((current) => current ? {
        ...current,
        walletBalanceKes: history.walletBalanceKes,
        tradingBalanceUsd: history.tradingBalanceUsd,
      } : current);
      setDeposits(history.deposits);
      const currentEnvironmentDeposits = history.deposits.filter(
        (deposit) => deposit.environment === null || deposit.environment === nextConfig.environment,
      );
      setActiveDeposit((current) => {
        if (current) {
          const refreshed = currentEnvironmentDeposits.find((deposit) => deposit.id === current.id);
          if (refreshed) return refreshed;
        }
        return currentEnvironmentDeposits.find((deposit) => !isFinalStatus(deposit.status)) ?? null;
      });
    } catch (historyError: unknown) {
      reportClientError("Deposit history could not be loaded", historyError);
      setDeposits([]);
      setError("Your deposit history is temporarily unavailable.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadData()
      .catch((loadError: unknown) => {
        if (active) {
          setError(reportClientError("Deposit information could not be loaded", loadError));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadData]);

  useEffect(() => {
    activeDepositRef.current = activeDeposit;
    if (activeDeposit && isFinalStatus(activeDeposit.status)) {
      idempotencyKey.current = null;
    }
  }, [activeDeposit]);

  const checkActiveStatus = useCallback(async () => {
    const current = activeDepositRef.current;
    if (!current || isFinalStatus(current.status)) return;
    setCheckingStatus(true);
    try {
      const response = await backendRequest<{ deposit: Deposit }>(
        `/api/payments/mpesa/status/${encodeURIComponent(current.id)}`,
      );
      setActiveDeposit(response.deposit);
      setDeposits((previous) =>
        previous.map((deposit) =>
          deposit.id === response.deposit.id ? response.deposit : deposit,
        ),
      );
      if (response.deposit.status === "COMPLETED") {
        const refreshed = await backendRequest<DepositData>("/api/payments/mpesa/deposits?limit=10");
        setConfig((previous) =>
          previous ? {
            ...previous,
            walletBalanceKes: refreshed.walletBalanceKes,
            tradingBalanceUsd: refreshed.tradingBalanceUsd,
          } : previous,
        );
        setDeposits(refreshed.deposits);
        await setAccountType("real");
        void refreshTrades();
      }
    } catch (error) {
      reportClientError("Payment status refresh failed", error);
      setError("Payment confirmation is still being checked. Your balance updates after confirmation.");
    } finally {
      setCheckingStatus(false);
    }
  }, [refreshTrades, setAccountType]);

  useEffect(() => {
    if (
      !activeDeposit ||
      isFinalStatus(activeDeposit.status) ||
      (activeDeposit.status === "RECONCILIATION_REQUIRED" && !activeDeposit.checkoutRequestId)
    ) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const current = activeDepositRef.current;
      if (
        !current ||
        isFinalStatus(current.status) ||
        (current.status === "RECONCILIATION_REQUIRED" && !current.checkoutRequestId)
      ) {
        return;
      }
      try {
        const response = await backendRequest<{ deposit: Deposit }>(
          `/api/payments/mpesa/status/${encodeURIComponent(current.id)}`,
        );
        if (!cancelled) {
          setActiveDeposit(response.deposit);
          setDeposits((previous) =>
            previous.map((deposit) =>
              deposit.id === response.deposit.id ? response.deposit : deposit,
            ),
          );
          if (response.deposit.status === "COMPLETED") {
            const refreshed = await backendRequest<DepositData>("/api/payments/mpesa/deposits?limit=10");
            if (!cancelled) {
              setConfig((previous) =>
                previous ? {
                  ...previous,
                  walletBalanceKes: refreshed.walletBalanceKes,
                  tradingBalanceUsd: refreshed.tradingBalanceUsd,
                } : previous,
              );
              setDeposits(refreshed.deposits);
              await setAccountType("real");
              void refreshTrades();
            }
          }
        }
      } catch (error) {
        reportClientError("Payment status polling failed", error);
        if (!cancelled) setError("Payment confirmation is still being checked. Your balance updates after confirmation.");
      }
    };
    const timer = window.setInterval(() => void poll(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeDeposit?.id, activeDeposit?.status, refreshTrades, setAccountType]);

  const submitDeposit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || !config?.available) return;
    const numericAmount = Number(amount);
    if (!Number.isSafeInteger(numericAmount)) {
      setError("Enter a whole amount in Kenyan shillings.");
      return;
    }

    setSubmitting(true);
    setError(null);
    idempotencyKey.current ||= crypto.randomUUID();
    try {
      const response = await backendRequest<{ deposit: Deposit; message?: string; error?: string }>(
        "/api/payments/mpesa/stk-push",
        {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey.current },
          body: JSON.stringify({ amount: numericAmount, phoneNumber }),
        },
      );
      setActiveDeposit(response.deposit);
      setDeposits((previous) => [
        response.deposit,
        ...previous.filter((deposit) => deposit.id !== response.deposit.id),
      ]);
      setError(response.error ? "Your payment request is being checked. Please wait before sending another request." : null);
    } catch (submitError: unknown) {
      if (
        submitError instanceof BackendApiError &&
        [400, 409, 429, 502, 503].includes(submitError.status)
      ) {
        idempotencyKey.current = null;
      }
      setError(reportClientError("M-Pesa deposit request failed", submitError));
      void loadData().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  };

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      await loadData();
    } catch (refreshError: unknown) {
      setError(reportClientError("Deposit information refresh failed", refreshError));
    } finally {
      setLoading(false);
    }
  };

  if (loading && !config) {
    return (
      <div className="flex-1 grid place-items-center text-[var(--text-secondary)]">
        <LoaderCircle className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <header className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => setActivePage("trade")}
              className="mb-2 inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Trading Terminal
            </button>
            <div className="flex items-center gap-3">
              <MpesaLogo className="h-9 w-9 rounded-lg border border-[var(--border-main)]" />
              <div>
                <h1 className="text-[22px] font-bold text-[var(--text-primary)]">M-Pesa Deposit · Safaricom Daraja</h1>
                <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                  Verified deposits convert at {config?.conversionRateKesPerUsd ?? 125} KES/USD into your existing USD trading balance.
                </p>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            aria-label="Refresh deposits"
            className="grid h-10 w-10 place-items-center rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </header>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-lg bg-[var(--gold-tint)] text-[var(--gold-primary)]">
              <Wallet className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[12px] text-[var(--text-muted)]">KES wallet balance</div>
              <div className="font-mono-num text-[22px] font-bold text-[var(--text-primary)]">
                KES {(config?.walletBalanceKes ?? 0).toLocaleString("en-KE", { maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>
          <span className="text-right text-[11px] text-[var(--text-muted)]">Unconverted rounding remainder</span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-[var(--gold-tint)] text-[var(--gold-primary)]">
                <Wallet className="h-5 w-5" />
              </span>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">USD trading balance</div>
                <div className="font-mono-num text-[22px] font-bold text-[var(--text-primary)]">
                  ${(config?.tradingBalanceUsd ?? 0).toFixed(2)}
                </div>
              </div>
            </div>
            <span className="text-right text-[11px] text-[var(--text-muted)]">Credited after verification</span>
          </div>
        </div>

        {!config?.available && (
          <div role="status" className="rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/10 p-4 text-[13px] text-[var(--warning)]">
            M-Pesa deposits are temporarily unavailable. Please try again shortly.
          </div>
        )}

        {error && (
          <div role="alert" className="flex gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] p-3.5 text-[13px] text-[var(--danger)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form
          onSubmit={(event) => void submitDeposit(event)}
          className="space-y-4 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4 sm:p-5"
        >
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Request an STK Push</h2>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              Enter the KES amount and Kenyan M-Pesa number. We will not mark the deposit complete from the prompt response alone.
            </p>
          </div>
          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Amount (KES)</span>
            <input
              type="number"
              inputMode="numeric"
              min={config?.minimumKes ?? undefined}
              max={config?.maximumKes ?? undefined}
              step="1"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="h-11 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-[14px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
              placeholder={
                config?.minimumKes && config.maximumKes
                  ? `KES ${config.minimumKes} – ${config.maximumKes}`
                  : "Whole amount in KES"
              }
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {[100, 500, 1000, 2500, 5000]
              .filter(
                (preset) =>
                  (!config?.minimumKes || preset >= config.minimumKes) &&
                  (!config?.maximumKes || preset <= config.maximumKes),
              )
              .map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmount(String(preset))}
                  className={`rounded-lg border px-3 py-1.5 font-mono-num text-[12px] font-semibold transition-colors ${
                    amount === String(preset)
                      ? "border-[var(--gold-primary)] bg-[var(--gold-tint)] text-[var(--gold-primary)]"
                      : "border-[var(--border-main)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  KES {preset.toLocaleString("en-KE")}
                </button>
              ))}
          </div>
          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">M-Pesa phone number</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
              className="h-11 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-[14px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
              placeholder="0712345678 or +254712345678"
            />
          </label>
          <button
            type="submit"
            disabled={!config?.available || submitting || Boolean(activeDeposit && !isFinalStatus(activeDeposit.status))}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--gold-primary)] px-4 text-[13px] font-bold text-[#111318] hover:bg-[var(--gold-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />}
            Send M-Pesa prompt
          </button>
          <p className="text-[11px] leading-5 text-[var(--text-muted)]">
              Your wallet is credited only after Safaricom callback details are matched and an STK Push Query confirms the payment. Never share your M-Pesa PIN.
          </p>
        </form>

        {activeDeposit && (
          <section aria-live="polite" className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
            <div className="flex items-start gap-3">
              {activeDeposit.status === "COMPLETED" ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 text-[var(--success)]" />
              ) : activeDeposit.status === "RECONCILIATION_REQUIRED" ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 text-[var(--danger)]" />
              ) : (
                <Clock3 className="mt-0.5 h-5 w-5 text-[var(--warning)]" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    KES {activeDeposit.amountKes.toLocaleString("en-KE")} ·{" "}
                    <span className={statusStyle[activeDeposit.status]}>
                      {statusLabel[activeDeposit.status]}
                    </span>
                  </h2>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {new Date(activeDeposit.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-5 text-[var(--text-secondary)]">
                  {activeDeposit.status === "AWAITING_PAYMENT"
                    ? "STK Push sent. Please check your phone and enter your M-Pesa PIN. This request is pending; it is not yet a completed deposit."
                    : activeDeposit.status === "COMPLETED"
                      ? `Deposit received successfully. Your Traderprofx wallet has been credited${activeDeposit.mpesaReceiptNumber ? ` · M-Pesa receipt ${activeDeposit.mpesaReceiptNumber}` : ""}.`
                      : activeDeposit.status === "RECONCILIATION_REQUIRED"
                        ? "The payment could not be independently confirmed. No wallet credit was made. Do not retry this payment; contact support for reconciliation."
                        : ["FAILED", "CANCELLED", "EXPIRED"].includes(activeDeposit.status)
                          ? "This payment was not completed. Your wallet has not been credited. You can try again or contact support."
                          : "Checking your payment status. Your wallet is not credited until verification completes."}
                </p>
                {(activeDeposit.providerReference || activeDeposit.externalReference) && (
                  <p className="mt-1 font-mono-num text-[11px] text-[var(--text-muted)]">
                    Ref: {activeDeposit.providerReference || activeDeposit.externalReference}
                  </p>
                )}
                {!isFinalStatus(activeDeposit.status) && (
                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() => void checkActiveStatus()}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--gold-primary)] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${checkingStatus ? "animate-spin" : ""}`} />
                    {checkingStatus ? "Checking Safaricom…" : "Check status now"}
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Other deposit methods</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {[
              { label: "USDT", logo: <UsdtLogo className="h-9 w-9 rounded-lg" /> },
              { label: "Visa / Mastercard", logo: <VisaLogo className="h-9 w-9 rounded-lg" /> },
            ].map((method) => (
              <div key={method.label} className="flex items-center gap-3 rounded-lg border border-[var(--border-main)] bg-[var(--bg-secondary)] p-3 opacity-75">
                {method.logo}
                <span className="flex-1 text-[12px] font-semibold">{method.label}</span>
                <span className="rounded-full border border-[var(--border-main)] px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Coming soon</span>
              </div>
            ))}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
          <div className="border-b border-[var(--border-main)] px-4 py-3">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Recent M-Pesa deposits</h2>
          </div>
          {deposits.length === 0 ? (
            <p className="p-4 text-[13px] text-[var(--text-muted)]">No deposit requests yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {deposits.map((deposit) => (
                <div key={deposit.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                      KES {deposit.amountKes.toLocaleString("en-KE")}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {new Date(deposit.createdAt).toLocaleString()}
                      {deposit.mpesaReceiptNumber ? ` · Receipt ${deposit.mpesaReceiptNumber}` : ""}
                    </div>
                  </div>
                  <span className={`text-[12px] font-semibold ${statusStyle[deposit.status]}`}>
                    {statusLabel[deposit.status]}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
