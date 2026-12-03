import React, { useState } from "react";
import {
  ArrowLeft,
  Bitcoin,
  Building2,
  CheckCircle2,
  CreditCard,
  Smartphone,
  Wallet,
} from "lucide-react";
import { useTrading } from "../../context/TradingContext";
import { AccountType } from "../../types/trading";

const METHODS = [
  {
    id: "USDT (TRC20)",
    label: "USDT (TRC20 / ERC20)",
    timing: "Instant · 1 confirmation",
    limits: "$10 – $50,000",
    fee: "0% Fee",
    icon: <Wallet className="w-5 h-5" />,
  },
  {
    id: "Visa / Mastercard",
    label: "Visa / Mastercard",
    timing: "Instant processing",
    limits: "$10 – $10,000",
    fee: "0% Fee",
    icon: <CreditCard className="w-5 h-5" />,
  },
  {
    id: "Mobile Money",
    label: "M-Pesa / Mobile Money",
    timing: "Instant STK push",
    limits: "$5 – $2,500",
    fee: "0% Fee",
    icon: <Smartphone className="w-5 h-5" />,
  },
  {
    id: "Bitcoin",
    label: "Bitcoin (BTC)",
    timing: "10 – 20 mins",
    limits: "$20 – $100,000",
    fee: "Network fee only",
    icon: <Bitcoin className="w-5 h-5" />,
  },
  {
    id: "Bank Wire",
    label: "SEPA / SWIFT Wire",
    timing: "1 – 2 business days",
    limits: "$100 – $250,000",
    fee: "0% Fee",
    icon: <Building2 className="w-5 h-5" />,
  },
];

const QUICK_AMOUNTS = [25, 50, 100, 250, 500, 1000];

export const DepositPage: React.FC = () => {
  const {
    realBalance,
    demoBalance,
    depositFunds,
    setActivePage,
    transactions,
  } = useTrading();

  const [targetAccount, setTargetAccount] = useState<AccountType>("real");
  const [selectedMethod, setSelectedMethod] = useState(METHODS[0].id);
  const [amount, setAmount] = useState<number>(100);
  const [referenceNote, setReferenceNote] = useState("");
  const [receipt, setReceipt] = useState<{
    amount: number;
    method: string;
    account: AccountType;
    time: string;
  } | null>(null);

  const handleDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(amount) || amount < 5) return;
    depositFunds(amount, selectedMethod, targetAccount);
    setReceipt({
      amount,
      method: selectedMethod,
      account: targetAccount,
      time: new Date().toLocaleTimeString(),
    });
  };

  const recentDeposits = transactions.filter((t) => t.type === "deposit").slice(0, 5);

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
              Deposit Funds
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Fund your PalOption trading wallet with zero platform commission.
            </p>
          </div>
          <div className="hidden sm:block text-right">
            <div className="text-[11px] text-[var(--text-muted)]">Real Balance</div>
            <div className="font-mono-num text-[20px] font-bold text-[var(--text-primary)]">
              ${realBalance.toFixed(2)} USD
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Payment Methods */}
          <div className="lg:col-span-2 space-y-4">
            <div className="p-4 sm:p-5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  1. Select Payment Method
                </h2>
                <div className="inline-flex p-1 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)]">
                  {(["real", "demo"] as const).map((acc) => (
                    <button
                      key={acc}
                      type="button"
                      onClick={() => setTargetAccount(acc)}
                      className={`px-3 py-1 rounded-md text-[12px] font-semibold transition-colors ${
                        targetAccount === acc
                          ? "bg-[var(--gold-primary)] text-[#111318]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {acc === "real" ? "Real Wallet" : "Demo Top-Up"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {METHODS.map((m) => {
                  const active = selectedMethod === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMethod(m.id)}
                      className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-colors ${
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
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                          {m.label}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          {m.timing}
                        </div>
                        <div className="text-[11px] font-mono-num text-[var(--text-muted)] mt-1">
                          {m.limits} · {m.fee}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Deposit Form */}
            <form
              onSubmit={handleDeposit}
              className="p-4 sm:p-5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-4"
            >
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                2. Deposit Amount (USD)
              </h2>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {QUICK_AMOUNTS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAmount(val)}
                    className={`h-10 rounded-lg border font-mono-num text-[13px] font-semibold transition-colors ${
                      amount === val
                        ? "bg-[var(--gold-tint)] border-[var(--gold-primary)] text-[var(--gold-primary)]"
                        : "bg-[var(--bg-input)] border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    ${val}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Custom Amount (USD)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono-num font-bold text-[var(--gold-primary)]">
                      $
                    </span>
                    <input
                      type="number"
                      min="5"
                      max="250000"
                      step="1"
                      value={amount}
                      onChange={(e) => setAmount(Number(e.target.value))}
                      className="w-full h-11 pl-8 pr-3 rounded-xl bg-[var(--bg-input)] border border-[var(--border-main)] font-mono-num text-[15px] font-bold text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Account / Phone / Wallet Reference (Optional)
                  </label>
                  <input
                    type="text"
                    value={referenceNote}
                    onChange={(e) => setReferenceNote(e.target.value)}
                    placeholder={
                      selectedMethod.includes("Mobile")
                        ? "+44 7700 900412"
                        : "Optional reference"
                    }
                    className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={!Number.isFinite(amount) || amount < 5}
                className="w-full h-11 rounded-xl bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] active:bg-[var(--gold-pressed)] disabled:opacity-40 text-[#111318] text-[14px] font-bold transition-colors"
              >
                Confirm Deposit · ${Number.isFinite(amount) ? amount.toFixed(2) : "0.00"} USD
              </button>
            </form>
          </div>

          {/* Right Summary & Receipt */}
          <div className="space-y-4">
            {receipt && (
              <div className="p-4 rounded-xl bg-[var(--success-bg)] border border-[var(--success-border)] space-y-2">
                <div className="flex items-center gap-2 text-[var(--success)] font-semibold text-[14px]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Deposit Credited</span>
                </div>
                <div className="font-mono-num text-[22px] font-bold text-[var(--text-primary)]">
                  +${receipt.amount.toFixed(2)} USD
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  {receipt.method} · {receipt.account.toUpperCase()} wallet · {receipt.time}
                </div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-3">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Wallet Summary
              </h3>
              <div className="space-y-2 text-[13px]">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Real Balance</span>
                  <span className="font-mono-num font-bold text-[var(--text-primary)]">
                    ${realBalance.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Demo Balance</span>
                  <span className="font-mono-num font-bold text-[var(--text-primary)]">
                    ${demoBalance.toFixed(2)}
                  </span>
                </div>
                <div className="pt-2 border-t border-[var(--border-subtle)] flex justify-between">
                  <span className="text-[var(--text-secondary)]">Platform Fee</span>
                  <span className="font-mono-num font-semibold text-[var(--success)]">
                    $0.00 (0%)
                  </span>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-3">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Recent Deposits
              </h3>
              {recentDeposits.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  No recent deposits recorded in this session.
                </p>
              ) : (
                <div className="space-y-2">
                  {recentDeposits.map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between text-[12px] py-1.5 border-b border-[var(--border-subtle)] last:border-none"
                    >
                      <div>
                        <div className="font-medium text-[var(--text-primary)]">
                          {tx.method ?? "Deposit"}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {new Date(tx.timestamp).toLocaleTimeString()}
                        </div>
                      </div>
                      <span className="font-mono-num font-semibold text-[var(--success)]">
                        +${tx.amount.toFixed(2)}
                      </span>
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
