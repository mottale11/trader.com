import React, { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Headphones,
  Moon,
  ShieldCheck,
  Sun,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useTrading } from "../../context/TradingContext";
import { ContractCategory, PlatformMode } from "../../types/trading";
import { PalOptionLogo } from "../ui/PalOptionLogo";

const HERO_IMG = "/src/assets/images/hero_paloption_desk_1796721863744.jpg";
const AUTO_IMG = "/src/assets/images/bento_auto_execution_1796721863648.jpg";
const MOBILE_IMG = "/src/assets/images/bento_mobile_desk_1796721863428.jpg";

export const LandingPage: React.FC = () => {
  const {
    setActivePage,
    setMobileTab,
    setAccountType,
    setPlatformMode,
    setTradingMode,
    setContractCategory,
    selectInstrument,
    instruments,
    allTicksMap,
    theme,
    toggleTheme,
    setChatOpen,
    updateUser,
    pushToast,
  } = useTrading();

  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [autoImgFailed, setAutoImgFailed] = useState(false);
  const [mobileImgFailed, setMobileImgFailed] = useState(false);

  const [emailInput, setEmailInput] = useState("");
  const [emailError, setEmailError] = useState("");
  const [emailSubmitted, setEmailSubmitted] = useState(false);

  const openTerminal = (opts?: {
    account?: "demo" | "real";
    platform?: PlatformMode;
    mode?: "AUTO" | "MANUAL";
    category?: ContractCategory;
    symbol?: string;
  }) => {
    if (opts?.account) setAccountType(opts.account);
    if (opts?.platform) setPlatformMode(opts.platform);
    if (opts?.mode) setTradingMode(opts.mode);
    if (opts?.category) setContractCategory(opts.category);
    if (opts?.symbol) selectInstrument(opts.symbol);
    setActivePage("trade");
    setMobileTab("trade");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleQuickStart = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = emailInput.trim();
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    if (!valid) {
      setEmailError("Enter a valid email address to provision a demo workspace.");
      return;
    }
    setEmailError("");
    const [localPart, domainPart] = trimmed.split("@");
    const masked =
      localPart.length > 3
        ? `${localPart.slice(0, 2)}***${localPart.slice(-1)}@${domainPart}`
        : `${localPart[0]}***@${domainPart}`;
    updateUser({
      email: trimmed,
      maskedEmail: masked,
    });
    setEmailSubmitted(true);
    pushToast({
      title: "Demo Workspace Ready",
      description: `Configured for ${trimmed} with $10,000.00 virtual funds.`,
      variant: "gold",
    });
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] flex flex-col">
      {/* 3-Zone Top Navigation Header */}
      <header className="sticky top-0 z-30 bg-[var(--bg-main)]/95 backdrop-blur-md border-b border-[var(--border-main)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 md:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--gold-primary)] rounded-lg"
          >
            <PalOptionLogo size={30} showWordmark />
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="Landing navigation"
            className="hidden md:flex items-center gap-7 text-[13px] font-medium text-[var(--text-secondary)]"
          >
            <a
              href="#markets"
              className="hover:text-[var(--gold-primary)] transition-colors whitespace-nowrap shrink-0"
            >
              Markets
            </a>
            <a
              href="#execution"
              className="hover:text-[var(--gold-primary)] transition-colors whitespace-nowrap shrink-0"
            >
              Execution
            </a>
            <a
              href="#platforms"
              className="hover:text-[var(--gold-primary)] transition-colors whitespace-nowrap shrink-0"
            >
              Platforms
            </a>
            <a
              href="#security"
              className="hover:text-[var(--gold-primary)] transition-colors whitespace-nowrap shrink-0"
            >
              Risk Controls
            </a>
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => openTerminal()}
              className="h-9 sm:h-10 px-4 rounded-lg bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] active:bg-[var(--gold-pressed)] text-[#111318] text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              Open Terminal
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="border-b border-[var(--border-main)] bg-[var(--bg-main)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-12 lg:pt-14 lg:pb-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
              {/* Left Proposition Column */}
              <div className="lg:col-span-6 flex flex-col justify-center">
                <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--gold-primary)] mb-4">
                  <span>PalOption Synthetic Markets</span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    ·
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    Real-Time Tick Execution
                  </span>
                </div>

                <h1
                  style={{ fontSize: "clamp(2.25rem, 4vw, 3.5rem)" }}
                  className="font-bold tracking-tight leading-[1.08] text-[var(--text-primary)] [text-wrap:balance] max-w-2xl"
                >
                  Precision synthetic trading built for speed and discipline.
                </h1>

                <p className="mt-5 text-[15px] sm:text-[16px] leading-relaxed text-[var(--text-secondary)] max-w-xl">
                  Trade continuous Volatility and Jump Indices with real-time tick charts,
                  deterministic automated strategies, and pre-calculated contract payouts
                  from $0.35 per position.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => openTerminal({ account: "demo" })}
                    className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-lg bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] active:bg-[var(--gold-pressed)] text-[#111318] text-[14px] font-bold whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span>Launch Trading Terminal</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActivePage("hub");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] hover:border-[var(--gold-border)] text-[var(--text-primary)] text-[14px] font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    <span>Explore Trader&apos;s Hub</span>
                  </button>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-muted)]">
                  <span>$10,000.00 renewable demo wallet</span>
                  <span aria-hidden="true">·</span>
                  <span>Zero platform deposit fees</span>
                  <span aria-hidden="true">·</span>
                  <span>Desktop &amp; mobile parity</span>
                </div>
              </div>

              {/* Right 16:9 Architectural Focal Media */}
              <div className="lg:col-span-6 flex">
                <div className="relative w-full min-h-[260px] lg:min-h-[380px] rounded-xl overflow-hidden border border-[var(--border-main)] bg-[var(--bg-card)]">
                  {!heroImgFailed ? (
                    <img
                      src={HERO_IMG}
                      alt="PalOption institutional trading desk showing dark candlestick charts with warm gold task lighting"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover lg:h-full"
                    />
                  ) : (
                    <div className="w-full h-full min-h-[300px] bg-gradient-to-br from-[#1B1F27] via-[#151922] to-[#111318] flex flex-col justify-between p-6">
                      <div className="text-[12px] font-semibold text-[var(--gold-primary)]">
                        PalOption Execution Desk
                      </div>
                      <div className="font-mono-num text-[24px] font-bold text-[#F5F6F8]">
                        Volatility 10 (1s) · 9,255.68
                      </div>
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
                  <div className="absolute bottom-0 left-0 right-0 p-5 flex items-end justify-between gap-4">
                    <div>
                      <div className="text-[11px] font-medium text-[#E8C66A]">
                        Live Tick Terminal · Midnight Gold
                      </div>
                      <div className="text-[14px] font-semibold text-[#F5F6F8] mt-0.5">
                        1-second synthetic index feeds with digit distribution analytics
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openTerminal()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1B1F27]/90 hover:bg-[var(--gold-primary)] text-[#F5F6F8] hover:text-[#111318] border border-white/15 text-[12px] font-semibold whitespace-nowrap shrink-0 transition-colors"
                    >
                      <span>View Chart</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-Width 4-Column Quantitative Strip */}
            <div className="mt-10 pt-8 border-t border-[var(--border-subtle)] grid grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  value: "24/7",
                  label: "Market Availability",
                  context: "Continuous Volatility & Jump Indices",
                },
                {
                  value: "$0.35",
                  label: "Minimum Contract Stake",
                  context: "Flexible sizing up to $5,000.00 USD",
                },
                {
                  value: "1–5 Ticks",
                  label: "Settlement Horizon",
                  context: "Deterministic exit on closing tick",
                },
                {
                  value: "95.22%",
                  label: "Even / Odd Return",
                  context: "Fixed payout quoted before order entry",
                },
              ].map((stat) => (
                <div key={stat.label}>
                  <div className="font-mono-num text-[24px] sm:text-[28px] font-bold text-[var(--text-primary)] tracking-tight">
                    {stat.value}
                  </div>
                  <div className="text-[13px] font-semibold text-[var(--gold-primary)] mt-1">
                    {stat.label}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] mt-0.5">
                    {stat.context}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Live Synthetic Markets Watchlist */}
        <section
          id="markets"
          className="border-b border-[var(--border-main)] bg-[var(--bg-secondary)]/55 py-14 lg:py-16"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
              <div>
                <div className="text-[12px] font-semibold text-[var(--gold-primary)] mb-1.5">
                  Live Market Quotes
                </div>
                <h2 className="text-[24px] sm:text-[30px] font-bold tracking-tight text-[var(--text-primary)] [text-wrap:balance]">
                  Synthetic indices priced around the clock
                </h2>
              </div>
              <p className="text-[13px] text-[var(--text-secondary)] max-w-md">
                Click any instrument below to open its live candlestick or area chart and
                execute Even/Odd, Match/Differ, or Over/Under contracts.
              </p>
            </div>

            <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-main)] bg-[var(--bg-secondary)] text-[12px] font-semibold text-[var(--text-muted)]">
                      <th className="py-3.5 px-5">Instrument</th>
                      <th className="py-3.5 px-5">Series</th>
                      <th className="py-3.5 px-5 text-right">Live Quote</th>
                      <th className="py-3.5 px-5 text-right">Last Digit</th>
                      <th className="py-3.5 px-5 text-right">Session Change</th>
                      <th className="py-3.5 px-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] text-[13px]">
                    {instruments.slice(0, 6).map((inst) => {
                      const hist = allTicksMap[inst.symbol] ?? [];
                      const last = hist[hist.length - 1];
                      const first = hist[0];
                      const deltaPct =
                        last && first && first.quote !== 0
                          ? ((last.quote - first.quote) / first.quote) * 100
                          : 0;
                      const isPositive = deltaPct >= 0;

                      return (
                        <tr
                          key={inst.symbol}
                          className="hover:bg-[var(--bg-elevated)]/40 transition-colors"
                        >
                          <td className="py-3.5 px-5 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                            {inst.name}
                          </td>
                          <td className="py-3.5 px-5 text-[var(--text-secondary)] whitespace-nowrap">
                            {inst.category}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono-num font-bold text-[var(--text-primary)] whitespace-nowrap">
                            {last ? last.formatted : inst.basePrice.toFixed(inst.decimals)}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono-num font-semibold text-[var(--gold-primary)] whitespace-nowrap">
                            {last ? last.lastDigit : 0}
                          </td>
                          <td className="py-3.5 px-5 text-right font-mono-num whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                isPositive ? "text-[var(--success)]" : "text-[var(--danger)]"
                              }`}
                            >
                              {isPositive ? (
                                <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {isPositive ? "+" : ""}
                                {deltaPct.toFixed(2)}%
                              </span>
                            </span>
                          </td>
                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openTerminal({ symbol: inst.symbol })}
                              className="px-3.5 py-1.5 rounded-lg border border-[var(--gold-border)] bg-[var(--gold-tint)] hover:bg-[var(--gold-primary)] text-[var(--gold-primary)] hover:text-[#111318] text-[12px] font-semibold transition-colors whitespace-nowrap"
                            >
                              Trade
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Bento Grid */}
        <section id="execution" className="border-b border-[var(--border-main)] py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-10">
              <div className="text-[12px] font-semibold text-[var(--gold-primary)] mb-1.5">
                Execution Architecture
              </div>
              <h2 className="text-[24px] sm:text-[32px] font-bold tracking-tight text-[var(--text-primary)] [text-wrap:balance]">
                Built for deliberate manual orders and bounded automated runs
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Bento Card 01: Asymmetric wide card with image */}
              <div className="lg:col-span-7 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] overflow-hidden flex flex-col">
                <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[12px] font-medium text-[var(--text-muted)]">
                      01. Automated Execution Engine
                    </div>
                    <h3 className="text-[20px] font-bold text-[var(--text-primary)] mt-1.5">
                      Run Martingale sequences with hard profit and loss stops
                    </h3>
                    <p className="text-[14px] text-[var(--text-secondary)] mt-2.5 leading-relaxed">
                      Switch between Manual and Auto modes directly inside the execution
                      panel. Configure your base stake, Target Profit, Stop Loss, and
                      recovery multiplier, then start or halt execution from the active
                      contract button in one click.
                    </p>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-4 text-[12px] font-mono-num text-[var(--text-secondary)]">
                    <span>Multiplier 1.0x – 10.0x</span>
                    <span aria-hidden="true">·</span>
                    <span>Auto Halt on Target Profit</span>
                    <span aria-hidden="true">·</span>
                    <span>One-Click Stop Control</span>
                  </div>
                </div>

                <div className="aspect-[16/9] sm:aspect-[21/9] w-full border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] overflow-hidden">
                  {!autoImgFailed ? (
                    <img
                      src={AUTO_IMG}
                      alt="Precision dark titanium and gold mechanical chronometer representing bounded automated execution"
                      referrerPolicy="no-referrer"
                      onError={() => setAutoImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[13px] text-[var(--text-muted)]">
                      Deterministic Auto Risk Engine
                    </div>
                  )}
                </div>
              </div>

              {/* Bento Card 02: Mobile & Desktop Terminal Parity */}
              <div className="lg:col-span-5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] overflow-hidden flex flex-col">
                <div className="aspect-[4/3] w-full border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] overflow-hidden">
                  {!mobileImgFailed ? (
                    <img
                      src={MOBILE_IMG}
                      alt="Smartphone displaying a dark candlestick chart alongside a brushed brass pen on charcoal stone"
                      referrerPolicy="no-referrer"
                      onError={() => setMobileImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[13px] text-[var(--text-muted)]">
                      Full Mobile &amp; Desktop Charting
                    </div>
                  )}
                </div>

                <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[12px] font-medium text-[var(--text-muted)]">
                      02. Full-Spectrum Charting
                    </div>
                    <h3 className="text-[20px] font-bold text-[var(--text-primary)] mt-1.5">
                      Same indicators and digit bars on desktop and mobile
                    </h3>
                    <p className="text-[14px] text-[var(--text-secondary)] mt-2.5 leading-relaxed">
                      Switch seamlessly between Area, Line, and Candlestick views with SMA
                      14, EMA 9, Bollinger Bands, horizontal price lines, and live 0–9
                      digit distribution bars.
                    </p>
                  </div>

                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => openTerminal({ mode: "AUTO" })}
                      className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--gold-primary)] hover:underline"
                    >
                      <span>Open Auto Terminal</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Bento Card 03: Three Contract Families */}
              <div className="lg:col-span-6 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                    03. Contract Specifications
                  </div>
                  <h3 className="text-[20px] font-bold text-[var(--text-primary)] mt-1.5">
                    Three digit-settlement contract types
                  </h3>

                  <div className="mt-5 divide-y divide-[var(--border-subtle)]">
                    {[
                      {
                        cat: "even_odd" as ContractCategory,
                        title: "Even / Odd",
                        spec: "50% base probability · 95.22% fixed return",
                        action: "Trade Even / Odd",
                      },
                      {
                        cat: "match_differ" as ContractCategory,
                        title: "Matches / Differs (0–9)",
                        spec: "Target exact last digit · Up to 890.00% return on Match",
                        action: "Trade Match / Differ",
                      },
                      {
                        cat: "over_under" as ContractCategory,
                        title: "Over / Under Barrier",
                        spec: "Select digit barrier 0–9 · Dynamic payout scaling",
                        action: "Trade Over / Under",
                      },
                    ].map((item) => (
                      <div
                        key={item.cat}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                            {item.title}
                          </div>
                          <div className="font-mono-num text-[12px] text-[var(--text-muted)] mt-0.5">
                            {item.spec}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openTerminal({ category: item.cat })}
                          className="text-[12px] font-semibold text-[var(--gold-primary)] hover:underline whitespace-nowrap text-left sm:text-right"
                        >
                          {item.action}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Bento Card 04: AI Digit Analyst */}
              <div className="lg:col-span-6 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                    04. Live Market Intelligence
                  </div>
                  <h3 className="text-[20px] font-bold text-[var(--text-primary)] mt-1.5">
                    Real-time digit frequency analysis across 200 trailing ticks
                  </h3>
                  <p className="text-[14px] text-[var(--text-secondary)] mt-2.5 leading-relaxed">
                    Inspect hot and cold digits, Even vs. Odd skew, and volatility regime
                    summaries inside the integrated PalOption AI Analyst workspace before
                    committing capital.
                  </p>

                  <div className="mt-6 grid grid-cols-3 gap-4 pt-5 border-t border-[var(--border-subtle)] font-mono-num">
                    <div>
                      <div className="text-[18px] font-bold text-[var(--text-primary)]">
                        200
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Trailing Tick Window
                      </div>
                    </div>
                    <div>
                      <div className="text-[18px] font-bold text-[var(--text-primary)]">
                        0 – 9
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Digit Frequency Map
                      </div>
                    </div>
                    <div>
                      <div className="text-[18px] font-bold text-[var(--text-primary)]">
                        CSV
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        Direct Tick Export
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => {
                      setActivePage("ai");
                      setMobileTab("ai");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--gold-primary)] hover:underline"
                  >
                    <span>Open AI Market Analyst</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Platforms Section */}
        <section
          id="platforms"
          className="border-b border-[var(--border-main)] bg-[var(--bg-secondary)]/55 py-14 lg:py-16"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-10">
              <div className="text-[12px] font-semibold text-[var(--gold-primary)] mb-1.5">
                Unified Account, Three Workbenches
              </div>
              <h2 className="text-[24px] sm:text-[30px] font-bold tracking-tight text-[var(--text-primary)] [text-wrap:balance]">
                Switch workbenches without moving balances
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {[
                {
                  mode: "PalOption Trader" as PlatformMode,
                  code: "TO",
                  title: "PalOption Trader",
                  summary:
                    "Primary three-column execution terminal pairing live charts, digit bars, and instant manual contract tickets.",
                  cta: "Launch PalOption Trader",
                },
                {
                  mode: "PalOption Bot" as PlatformMode,
                  code: "BT",
                  title: "PalOption Bot",
                  summary:
                    "Automated Martingale strategy engine with configurable multiplier, Target Profit ceiling, and Stop Loss floor.",
                  cta: "Launch PalOption Bot",
                },
                {
                  mode: "SmartTrader" as PlatformMode,
                  code: "ST",
                  title: "SmartTrader",
                  summary:
                    "Classic barrier-focused digit workbench built for rapid Over/Under and Match/Differ order placement.",
                  cta: "Launch SmartTrader",
                },
              ].map((plat) => (
                <div
                  key={plat.mode}
                  className="p-6 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] flex flex-col justify-between"
                >
                  <div>
                    <div className="font-mono-num text-[12px] font-bold text-[var(--gold-primary)]">
                      {plat.code} Workbench
                    </div>
                    <h3 className="text-[18px] font-bold text-[var(--text-primary)] mt-2">
                      {plat.title}
                    </h3>
                    <p className="text-[13px] text-[var(--text-secondary)] mt-2 leading-relaxed">
                      {plat.summary}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      openTerminal({
                        platform: plat.mode,
                        mode: plat.mode === "PalOption Bot" ? "AUTO" : "MANUAL",
                      })
                    }
                    className="mt-6 w-full h-10 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] hover:border-[var(--gold-primary)] hover:text-[var(--gold-primary)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                  >
                    {plat.cta}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Risk Controls, Payments & Quick Workspace Setup */}
        <section id="security" className="py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Risk & Funding Overview */}
              <div className="lg:col-span-6 space-y-6">
                <div>
                  <div className="text-[12px] font-semibold text-[var(--gold-primary)] mb-1.5">
                    Account Safeguards &amp; Funding
                  </div>
                  <h2 className="text-[24px] sm:text-[30px] font-bold tracking-tight text-[var(--text-primary)] [text-wrap:balance]">
                    Hard risk limits and transparent wallet ledgers
                  </h2>
                  <p className="text-[14px] text-[var(--text-secondary)] mt-2.5 leading-relaxed">
                    Every account includes user-configurable daily stake caps, daily loss
                    limits, cool-off periods, and a segregated deposit/withdrawal ledger
                    accessible directly from the terminal header.
                  </p>
                </div>

                <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                  <div className="py-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Responsible Trading Controls
                      </div>
                      <div className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
                        Enforce daily stake limits, loss thresholds, and session timers.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePage("responsible");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="text-[12px] font-semibold text-[var(--gold-primary)] hover:underline whitespace-nowrap shrink-0"
                    >
                      Configure Limits
                    </button>
                  </div>

                  <div className="py-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Multi-Rail Deposits &amp; Payouts
                      </div>
                      <div className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
                        M-Pesa / Mobile Money, USDT (TRC20/ERC20), and Visa / Mastercard.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePage("deposit");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="text-[12px] font-semibold text-[var(--gold-primary)] hover:underline whitespace-nowrap shrink-0"
                    >
                      View Cashier
                    </button>
                  </div>

                  <div className="py-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                        24/7 Live Support Desk
                      </div>
                      <div className="text-[12.5px] text-[var(--text-secondary)] mt-0.5">
                        Message PalOption support specialists from anywhere in the terminal.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setChatOpen(true)}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gold-primary)] hover:underline whitespace-nowrap shrink-0"
                    >
                      <Headphones className="w-3.5 h-3.5" />
                      <span>Open Live Chat</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Quick Demo Access Card */}
              <div className="lg:col-span-6 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] p-6 sm:p-8">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--gold-primary)]">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Instant Demo Provisioning</span>
                </div>
                <h3 className="text-[20px] font-bold text-[var(--text-primary)] mt-2">
                  Start with $10,000.00 in virtual funds
                </h3>
                <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                  Link your email to personalize your workspace profile or enter the live
                  demo terminal immediately. No deposit or credit card required.
                </p>

                <form onSubmit={handleQuickStart} className="mt-6 space-y-3" noValidate>
                  <div>
                    <label
                      htmlFor="landing-email"
                      className="block text-[12px] font-semibold text-[var(--text-secondary)] mb-1.5"
                    >
                      Trader Email Address
                    </label>
                    <input
                      id="landing-email"
                      type="email"
                      value={emailInput}
                      onChange={(e) => {
                        setEmailInput(e.target.value);
                        if (emailError) setEmailError("");
                      }}
                      placeholder="name@domain.com"
                      className="w-full h-11 px-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
                    />
                    {emailError && (
                      <p className="mt-1.5 text-[12px] font-medium text-[var(--danger)]">
                        {emailError}
                      </p>
                    )}
                  </div>

                  {emailSubmitted && (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-[var(--success-bg)] border border-[var(--success-border)] text-[12.5px] font-medium text-[var(--success)]">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Workspace profile updated. You can launch the terminal now.</span>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <button
                      type="submit"
                      className="flex-1 h-11 px-5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--border-main)] border border-[var(--border-main)] text-[var(--text-primary)] text-[13px] font-semibold whitespace-nowrap transition-colors"
                    >
                      Save Profile &amp; Configure Demo
                    </button>
                    <button
                      type="button"
                      onClick={() => openTerminal({ account: "demo" })}
                      className="flex-1 h-11 px-5 rounded-lg bg-[var(--gold-primary)] hover:bg-[var(--gold-hover)] text-[#111318] text-[13px] font-bold whitespace-nowrap transition-colors"
                    >
                      Open Terminal Now
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-[var(--border-main)] bg-[var(--bg-secondary)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <PalOptionLogo size={26} showWordmark />

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-[var(--text-secondary)]">
              <button
                type="button"
                onClick={() => openTerminal()}
                className="hover:text-[var(--gold-primary)] transition-colors"
              >
                Trading Terminal
              </button>
              <button
                type="button"
                onClick={() => setActivePage("hub")}
                className="hover:text-[var(--gold-primary)] transition-colors"
              >
                Trader&apos;s Hub
              </button>
              <button
                type="button"
                onClick={() => setActivePage("deposit")}
                className="hover:text-[var(--gold-primary)] transition-colors"
              >
                Cashier
              </button>
              <button
                type="button"
                onClick={() => setActivePage("help")}
                className="hover:text-[var(--gold-primary)] transition-colors"
              >
                Help Centre
              </button>
              <button
                type="button"
                onClick={() => setActivePage("responsible")}
                className="hover:text-[var(--gold-primary)] transition-colors"
              >
                Responsible Trading
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                className="inline-flex items-center gap-1.5 hover:text-[var(--gold-primary)] transition-colors"
              >
                {theme === "dark" ? (
                  <>
                    <Sun className="w-3.5 h-3.5" />
                    <span>Light Theme</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark Theme</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="pt-5 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11.5px] text-[var(--text-muted)]">
            <p className="max-w-3xl leading-relaxed">
              Risk Disclosure: Synthetic options and digit contracts involve significant
              risk and may not be suitable for all investors. Only trade with capital you
              can afford to lose. Virtual demo balances do not represent live funds.
            </p>
            <span className="whitespace-nowrap shrink-0">
              © {new Date().getFullYear()} PalOption
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
