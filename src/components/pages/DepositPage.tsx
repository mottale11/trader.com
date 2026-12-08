import React, { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
} from "lucide-react";
import { useTrading } from "../../context/TradingContext";
import { AccountType } from "../../types/trading";
import { MpesaLogo, UsdtLogo, VisaLogo } from "../ui/PaymentLogos";

const METHODS = [
  {
    id: "M-Pesa",
    label: "M-Pesa / Mobile Money",
    timing: "Instant STK push",
    limits: "$5 – $2,500",
    fee: "0% Fee",
    icon: <MpesaLogo className="w-10 h-10" />,
  },
  {
    id: "USDT (TRC20)",
    label: "USDT (TRC20 / ERC20)",
    timing: "Instant · 1 confirmation",
    limits: "$10 – $50,000",
    fee: "0% Fee",
    icon: <UsdtLogo className="w-10 h-10" />,
  },
  {
    id: "Visa / Mastercard",
    label: "Visa / Mastercard",
    timing: "Instant processing",
    limits: "$10 – $10,000",
    fee: "0% Fee",
    icon: <VisaLogo className="w-10 h-10" />,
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
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const [cardName, setCardName] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardError, setCardError] = useState<string | null>(null);

  const [receipt, setReceipt] = useState<{
    amount: number;
    method: string;
    account: AccountType;
    phone?: string;
    cardLast4?: string;
    time: string;
  } | null>(null);

  const isMpesa = selectedMethod === "M-Pesa";
  const isCard = selectedMethod === "Visa / Mastercard";

  const isValidMpesaPhone = (raw: string) => {
    const cleaned = raw.replace(/[\s\-()]/g, "");
    return /^(?:\+?254|0)?(?:7|1)\d{8}$/.test(cleaned);
  };

  const formatCardNumber = (val: string) => {
    const digits = val.replace(/\D/g, "").slice(0, 16);
    return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
  };

  const formatCardExpiry = (val: string) => {
    const digits = val.replace(/\D/g, "").slice(0, 4);
    if (digits.length >= 3) {
      return `${digits.slice(0, 2)}/${digits.slice(2)}`;
    }
    return digits;
  };

  const handleDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(amount) || amount < 5) return;

    const trimmedRef = referenceNote.trim();
    if (isMpesa) {
      if (!trimmedRef || !isValidMpesaPhone(trimmedRef)) {
        setPhoneError(
          "Enter a valid M-Pesa phone number (e.g. 0712345678 or +254712345678) to send the M-Pesa prompt."
        );
        return;
      }
    }

    const cleanCardDigits = cardNumber.replace(/\s/g, "");
    if (isCard) {
      if (!cardName.trim()) {
        setCardError("Enter the cardholder name as shown on your card.");
        return;
      }
      if (cleanCardDigits.length < 13 || cleanCardDigits.length > 16) {
        setCardError("Enter a valid 13 to 16-digit Visa or Mastercard number.");
        return;
      }
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry.trim())) {
        setCardError("Enter a valid expiry date in MM/YY format.");
        return;
      }
      if (!/^\d{3,4}$/.test(cardCvv.trim())) {
        setCardError("Enter a valid 3 or 4-digit CVV security code.");
        return;
      }
    }

    setPhoneError(null);
    setCardError(null);
    depositFunds(amount, selectedMethod, targetAccount);
    setReceipt({
      amount,
      method: selectedMethod,
      account: targetAccount,
      phone: isMpesa ? trimmedRef : undefined,
      cardLast4: isCard ? cleanCardDigits.slice(-4) : undefined,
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
                      onClick={() => {
                        setSelectedMethod(m.id);
                        setPhoneError(null);
                        setCardError(null);
                      }}
                      className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-colors ${
                        active
                          ? "bg-[var(--gold-tint)] border-[var(--gold-primary)]"
                          : "bg-[var(--bg-input)] border-[var(--border-main)] hover:border-[var(--text-muted)]"
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center shrink-0 border ${
                          active
                            ? "border-[var(--gold-primary)]"
                            : "border-[var(--border-subtle)]"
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
              noValidate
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

                {!isCard && (
                  <div>
                    <label
                      htmlFor="deposit-reference-input"
                      className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                    >
                      {isMpesa ? (
                        <>
                          M-Pesa Phone Number{" "}
                          <span className="text-[var(--danger)]">*</span>
                        </>
                      ) : (
                        "USDT Wallet / TX Reference (Optional)"
                      )}
                    </label>
                    <input
                      id="deposit-reference-input"
                      type={isMpesa ? "tel" : "text"}
                      required={isMpesa}
                      value={referenceNote}
                      onChange={(e) => {
                        setReferenceNote(e.target.value);
                        if (phoneError) setPhoneError(null);
                      }}
                      placeholder={
                        isMpesa ? "0712 345 678 or +254712345678" : "Optional TRC20 / ERC20 reference"
                      }
                      className={`w-full h-11 px-3.5 rounded-xl bg-[var(--bg-input)] border text-[13px] font-mono-num text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none ${
                        phoneError
                          ? "border-[var(--danger)] focus:border-[var(--danger)]"
                          : "border-[var(--border-main)] focus:border-[var(--gold-primary)]"
                      }`}
                    />
                    {isMpesa && !phoneError && (
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                        Required to send the M-Pesa STK push prompt to your phone.
                      </p>
                    )}
                    {phoneError && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--danger)]">
                        {phoneError}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {isCard && (
                <div className="p-4 rounded-xl bg-[var(--bg-input)] border border-[var(--border-main)] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Card Details (Visa / Mastercard)
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <Lock className="w-3 h-3 text-[var(--gold-primary)]" />
                      <span>Encrypted card checkout</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="card-holder-name"
                        className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Cardholder Name <span className="text-[var(--danger)]">*</span>
                      </label>
                      <input
                        id="card-holder-name"
                        type="text"
                        autoComplete="cc-name"
                        value={cardName}
                        onChange={(e) => {
                          setCardName(e.target.value);
                          if (cardError) setCardError(null);
                        }}
                        placeholder="Full name on card"
                        className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="card-number-input"
                        className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Card Number <span className="text-[var(--danger)]">*</span>
                      </label>
                      <input
                        id="card-number-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="cc-number"
                        value={cardNumber}
                        onChange={(e) => {
                          setCardNumber(formatCardNumber(e.target.value));
                          if (cardError) setCardError(null);
                        }}
                        placeholder="4532 0000 0000 0000"
                        className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] font-mono-num text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="card-expiry-input"
                        className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Expiry Date (MM/YY) <span className="text-[var(--danger)]">*</span>
                      </label>
                      <input
                        id="card-expiry-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="cc-exp"
                        maxLength={5}
                        value={cardExpiry}
                        onChange={(e) => {
                          setCardExpiry(formatCardExpiry(e.target.value));
                          if (cardError) setCardError(null);
                        }}
                        placeholder="MM/YY"
                        className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] font-mono-num text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="card-cvv-input"
                        className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        CVV / Security Code <span className="text-[var(--danger)]">*</span>
                      </label>
                      <input
                        id="card-cvv-input"
                        type="password"
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        maxLength={4}
                        value={cardCvv}
                        onChange={(e) => {
                          setCardCvv(e.target.value.replace(/\D/g, "").slice(0, 4));
                          if (cardError) setCardError(null);
                        }}
                        placeholder="123"
                        className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] font-mono-num text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                      />
                    </div>
                  </div>

                  {cardError && (
                    <p className="text-[11px] font-medium text-[var(--danger)]">
                      {cardError}
                    </p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={!Number.isFinite(amount) || amount < 5}
                className="w-full h-11 rounded-xl bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] active:bg-[var(--gold-pressed)] disabled:opacity-40 text-[#111318] text-[14px] font-bold transition-colors"
              >
                {isMpesa
                  ? `Send M-Pesa Prompt · $${Number.isFinite(amount) ? amount.toFixed(2) : "0.00"} USD`
                  : `Confirm Deposit · $${Number.isFinite(amount) ? amount.toFixed(2) : "0.00"} USD`}
              </button>
            </form>
          </div>

          {/* Right Summary & Receipt */}
          <div className="space-y-4">
            {receipt && (
              <div className="p-4 rounded-xl bg-[var(--success-bg)] border border-[var(--success-border)] space-y-2">
                <div className="flex items-center gap-2 text-[var(--success)] font-semibold text-[14px]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {receipt.phone ? "M-Pesa Prompt Sent & Credited" : "Deposit Credited"}
                  </span>
                </div>
                <div className="font-mono-num text-[22px] font-bold text-[var(--text-primary)]">
                  +${receipt.amount.toFixed(2)} USD
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  {receipt.method}
                  {receipt.phone ? ` (${receipt.phone})` : ""}
                  {receipt.cardLast4 ? ` (•••• ${receipt.cardLast4})` : ""} ·{" "}
                  {receipt.account.toUpperCase()} wallet · {receipt.time}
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
