import React, { useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { useTrading } from "../../context/TradingContext";

const WITHDRAW_METHODS = [
  { id: "USDT (TRC20)", label: "USDT (TRC20)", eta: "5 – 15 mins", icon: <Wallet className="w-4 h-4" /> },
  { id: "Visa Direct", label: "Visa Direct Card", eta: "Instant – 2 hrs", icon: <CreditCard className="w-4 h-4" /> },
  { id: "Mobile Money", label: "Mobile Money", eta: "Instant", icon: <Smartphone className="w-4 h-4" /> },
  { id: "Bank Wire", label: "Bank Wire Transfer", eta: "1 – 2 business days", icon: <Building2 className="w-4 h-4" /> },
];

export const WithdrawPage: React.FC = () => {
  const { realBalance, withdrawFunds, setActivePage, transactions, user } =
    useTrading();

  const [method, setMethod] = useState(WITHDRAW_METHODS[0].id);
  const [amount, setAmount] = useState<string>("50");
  const [destination, setDestination] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!destination.trim()) {
      setError("Please enter a destination wallet address or account number.");
      return;
    }

    const num = Number(amount);
    const res = withdrawFunds(num, method, destination.trim());
    if (!res.ok) {
      setError(res.error ?? "Withdrawal failed.");
      return;
    }

    setSuccessMsg(
      `Withdrawal of $${num.toFixed(2)} USD via ${method} has been queued for processing.`
    );
    setDestination("");
  };

  const recentWithdrawals = transactions
    .filter((t) => t.type === "withdrawal")
    .slice(0, 6);

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => setActivePage("trade")}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--gold-primary)] mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Trading Terminal</span>
            </button>
            <h1 className="text-[22px] sm:text-[24px] font-bold text-[var(--text-primary)] tracking-tight">
              Withdraw Funds
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Transfer funds from your verified Real USD wallet.
            </p>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-[var(--text-muted)]">Available Real Balance</div>
            <div className="font-mono-num text-[22px] font-bold text-[var(--text-primary)]">
              ${realBalance.toFixed(2)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-2 p-4 sm:p-5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-4"
          >
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)] mb-3">
                1. Payout Method
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {WITHDRAW_METHODS.map((m) => {
                  const active = method === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMethod(m.id)}
                      className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                        active
                          ? "bg-[var(--gold-tint)] border-[var(--gold-primary)]"
                          : "bg-[var(--bg-input)] border-[var(--border-main)] hover:border-[var(--text-muted)]"
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          active
                            ? "bg-[var(--gold-primary)] text-[#111318]"
                            : "bg-[var(--bg-elevated)] text-[var(--gold-primary)]"
                        }`}
                      >
                        {m.icon}
                      </div>
                      <div>
                        <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {m.label}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          ETA: {m.eta}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                  Withdrawal Amount (USD)
                </label>
                <div className="flex items-center h-11 px-3 rounded-xl bg-[var(--bg-input)] border border-[var(--border-main)] focus-within:border-[var(--gold-primary)]">
                  <span className="font-mono-num font-bold text-[var(--gold-primary)] mr-1.5">
                    $
                  </span>
                  <input
                    type="number"
                    min="5"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="flex-1 bg-transparent font-mono-num text-[15px] font-bold text-[var(--text-primary)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setAmount(realBalance.toFixed(2))}
                    className="text-[11px] font-semibold text-[var(--gold-primary)] hover:underline ml-2"
                  >
                    MAX
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                  Destination Address / Account
                </label>
                <input
                  type="text"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="Enter wallet address or IBAN"
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[12px] text-[var(--danger)]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {successMsg && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--success-bg)] border border-[var(--success-border)] text-[12px] text-[var(--success)]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="submit"
                className="flex-1 h-11 rounded-xl bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] text-[#111318] text-[14px] font-bold transition-colors"
              >
                Request Withdrawal
              </button>
              {realBalance <= 0 && (
                <button
                  type="button"
                  onClick={() => setActivePage("deposit")}
                  className="h-11 px-4 rounded-xl border border-[var(--gold-border)] bg-[var(--gold-tint)] text-[var(--gold-primary)] text-[13px] font-semibold"
                >
                  Fund Real Wallet
                </button>
              )}
            </div>
          </form>

          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <ShieldCheck className="w-4 h-4 text-[var(--success)]" />
                <span>Verification Status: {user.kycStatus}</span>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Daily withdrawal limit: <strong className="font-mono-num text-[var(--text-primary)]">$25,000.00 USD</strong>. Two-factor authentication is {user.twoFactorEnabled ? "enabled" : "disabled"}.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-3">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Withdrawal Requests
              </h3>
              {recentWithdrawals.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  No withdrawals submitted yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {recentWithdrawals.map((tx) => (
                    <div
                      key={tx.id}
                      className="p-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[12px]"
                    >
                      <div className="flex justify-between font-semibold">
                        <span className="text-[var(--text-primary)]">{tx.method}</span>
                        <span className="font-mono-num text-[var(--danger)]">
                          -${Math.abs(tx.amount).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] text-[var(--text-muted)] mt-1">
                        <span className="truncate max-w-[140px]">{tx.reference}</span>
                        <span className="uppercase font-semibold text-[var(--warning)]">
                          {tx.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
