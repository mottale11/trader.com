import React, { useState } from "react";
import { AlertCircle, ArrowLeft, Loader2, Send, Sparkles } from "lucide-react";
import { useTrading } from "../../context/TradingContext";

interface AIEntry {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const QUICK_PROMPTS = [
  "Analyze the current 10-digit distribution and identify any statistical skew.",
  "Evaluate my current Target Profit, Stop Loss, and Multiplier risk ratio.",
  "Compare Even/Odd vs Over/Under 4 payout efficiency on this index.",
];

export const AIPage: React.FC = () => {
  const {
    selectedInstrument,
    latestTick,
    priceDeltaPct,
    digitStats,
    ticks,
    sessionStats,
    targetProfit,
    stopLoss,
    multiplier,
    stakeAmount,
    accountType,
    currentBalance,
    setActivePage,
    setMobileTab,
  } = useTrading();

  const [messages, setMessages] = useState<AIEntry[]>([
    {
      id: "AI-INIT",
      role: "assistant",
      content:
        "PalOption Quantitative Desk is synced to your live market stream. Ask for digit distribution analysis, contract probability breakdowns, or risk-management feedback based on your active session.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendPrompt = async (text: string) => {
    const clean = text.trim();
    if (!clean || loading) return;

    setError(null);
    const userEntry: AIEntry = {
      id: `USR-${Date.now()}`,
      role: "user",
      content: clean,
    };
    setMessages((prev) => [...prev, userEntry]);
    setInput("");
    setLoading(true);

    try {
      const resp = await fetch("/api/ai/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: clean,
          context: {
            instrument: selectedInstrument.name,
            currentPrice: latestTick?.formatted ?? selectedInstrument.basePrice,
            priceChangePct: Number(priceDeltaPct.toFixed(2)),
            digitDistribution: digitStats.map((d) => ({
              digit: d.digit,
              pct: d.percentage,
            })),
            recentDigits: ticks.slice(-15).map((t) => t.lastDigit),
            sessionStats,
            riskSettings: {
              stakeAmount,
              targetProfit,
              stopLoss,
              multiplier,
            },
            accountType,
            balance: currentBalance,
          },
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || "Unable to complete analysis request.");
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `AI-${Date.now()}`,
            role: "assistant",
            content: data.reply || "No analysis returned.",
          },
        ]);
      }
    } catch {
      setError("Network error while contacting PalOption AI endpoint.");
    } finally {
      setLoading(false);
    }
  };

  const highest = digitStats.find((d) => d.isHighest);
  const lowest = digitStats.find((d) => d.isLowest);

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <button
              type="button"
              onClick={() => {
                setActivePage("trade");
                setMobileTab("trade");
              }}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--gold-primary)] mb-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Trading Terminal</span>
            </button>
            <h1 className="text-[22px] sm:text-[24px] font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[var(--gold-primary)]" />
              <span>PalOption AI Quantitative Desk</span>
            </h1>
          </div>
        </div>

        {/* Live Context Snapshot */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)]">
            <div className="text-[11px] text-[var(--text-muted)]">Active Index</div>
            <div className="text-[13px] font-semibold text-[var(--text-primary)] truncate mt-0.5">
              {selectedInstrument.shortName}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)]">
            <div className="text-[11px] text-[var(--text-muted)]">Live Price</div>
            <div className="font-mono-num text-[14px] font-bold text-[var(--gold-primary)] mt-0.5">
              {latestTick?.formatted ?? "--"}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)]">
            <div className="text-[11px] text-[var(--text-muted)]">Hottest / Coldest</div>
            <div className="font-mono-num text-[13px] font-bold mt-0.5">
              <span className="text-[var(--success)]">
                D{highest?.digit ?? 0} ({highest?.percentage.toFixed(1)}%)
              </span>
              <span className="text-[var(--text-muted)] mx-1">/</span>
              <span className="text-[var(--danger)]">D{lowest?.digit ?? 0}</span>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)]">
            <div className="text-[11px] text-[var(--text-muted)]">Session P/L</div>
            <div
              className={`font-mono-num text-[14px] font-bold mt-0.5 ${
                sessionStats.netPL >= 0 ? "text-[var(--success)]" : "text-[var(--danger)]"
              }`}
            >
              {sessionStats.netPL >= 0 ? "+" : "-"}${Math.abs(sessionStats.netPL).toFixed(2)}
            </div>
          </div>
        </div>

        {/* Quick Prompts */}
        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => sendPrompt(q)}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] hover:border-[var(--gold-primary)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-left transition-colors"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Conversation Window */}
        <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] flex flex-col min-h-[340px] max-h-[52vh]">
          <div className="flex-1 overflow-y-auto thin-scrollbar p-4 space-y-3">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-[13px] whitespace-pre-wrap leading-relaxed ${
                    m.role === "user"
                      ? "bg-[var(--gold-primary)] text-[#111318] font-medium"
                      : "bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-[12px] text-[var(--gold-primary)]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Analyzing live tick telemetry...</span>
              </div>
            )}
          </div>

          {error && (
            <div className="mx-4 mb-3 flex items-center gap-2 p-2.5 rounded-lg bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[12px] text-[var(--danger)]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt(input);
            }}
            className="p-3 border-t border-[var(--border-main)] flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about digit frequencies, volatility, or risk sizing..."
              className="flex-1 h-10 px-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send prompt"
              className="h-10 px-4 rounded-lg bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] disabled:opacity-40 text-[#111318] font-semibold text-[13px] inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Analyze</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
