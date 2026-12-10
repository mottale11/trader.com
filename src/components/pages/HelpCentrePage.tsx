import React, { useState } from "react";
import { ArrowLeft, ChevronDown, HelpCircle, Search } from "lucide-react";
import { useTrading } from "../../context/TradingContext";

const FAQS = [
  {
    q: "How do contract types work?",
    a: "Contract rules are displayed in the trading terminal. Order entry is disabled until a verified live market and broker provider are configured.",
  },
  {
    q: "How do I place a trade?",
    a: "Live order placement is temporarily unavailable while the broker and live market-data providers are being configured.",
  },
  {
    q: "When will deposits and withdrawals be available?",
    a: "Funding and withdrawal actions remain disabled until a verified payment provider is integrated.",
  },
  {
    q: "Are the market prices live?",
    a: "No. Until a live market-data provider is connected, displayed prices are simulated previews and must not be used for real trading decisions.",
  },
];

export const HelpCentrePage: React.FC = () => {
  const { setActivePage, sendChatMessage } = useTrading();
  const [search, setSearch] = useState("");
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [subject, setSubject] = useState("");
  const [details, setDetails] = useState("");

  const filtered = FAQS.filter(
    (f) =>
      f.q.toLowerCase().includes(search.toLowerCase()) ||
      f.a.toLowerCase().includes(search.toLowerCase())
  );

  const submitTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !details.trim()) return;
    sendChatMessage(`Support request: ${subject.trim()}\n\n${details.trim()}`);
    setSubject("");
    setDetails("");
  };

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <button
            type="button"
            onClick={() => setActivePage("trade")}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--gold-primary)] mb-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Trading Terminal</span>
          </button>
          <h1 className="text-[22px] sm:text-[24px] font-bold text-[var(--text-primary)] flex items-center gap-2">
            <HelpCircle className="w-5 h-5 text-[var(--gold-primary)]" />
            <span>Help Centre</span>
          </h1>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search account and platform information..."
            className="w-full h-11 pl-10 pr-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
          />
        </div>

        <div className="space-y-2.5">
          {filtered.map((item, idx) => {
            const expanded = openIdx === idx;
            return (
              <div
                key={item.q}
                className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenIdx(expanded ? null : idx)}
                  className="w-full flex items-center justify-between p-4 text-left"
                >
                  <span className="text-[14px] font-semibold text-[var(--text-primary)] pr-4">
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform ${
                      expanded ? "rotate-180 text-[var(--gold-primary)]" : ""
                    }`}
                  />
                </button>
                {expanded && (
                  <div className="px-4 pb-4 text-[13px] text-[var(--text-secondary)] leading-relaxed border-t border-[var(--border-subtle)] pt-3">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <form
          onSubmit={submitTicket}
          className="p-5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] space-y-3"
        >
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            Send a Support Message
          </h2>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
            className="w-full h-10 px-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
          />
          <textarea
            rows={3}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Describe your question or trade reference..."
            className="w-full p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
          />
          <button
            type="submit"
            className="px-5 h-10 rounded-lg bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] text-[#111318] text-[13px] font-bold"
          >
            Send Request
          </button>
        </form>
      </div>
    </div>
  );
};
