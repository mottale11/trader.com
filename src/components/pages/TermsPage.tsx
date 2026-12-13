import React from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { TraderprofxLogo } from "../ui/TraderprofxLogo";

export const TermsPage: React.FC = () => (
  <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)]">
    <header className="border-b border-[var(--border-main)] px-5 py-4 sm:px-8">
      <div className="mx-auto flex max-w-4xl items-center justify-between">
        <TraderprofxLogo size={36} showWordmark />
        <a
          href="/"
          className="inline-flex items-center gap-2 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--gold-primary)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to signup
        </a>
      </div>
    </header>
    <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
      <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[var(--gold-border)] bg-[var(--gold-tint)] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--gold-primary)]">
        <ShieldCheck className="h-3.5 w-3.5" />
        Legal
      </div>
      <h1 className="text-[32px] font-bold">Terms of Service</h1>
      <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
        Effective December 9, 2026
      </p>
      <article className="mt-8 space-y-6 text-[13px] leading-7 text-[var(--text-secondary)]">
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Use of the platform</h2>
          <p>You must be at least 18 years old and use Traderprofx only for lawful purposes. Demo access does not represent real-money brokerage or guaranteed investment outcomes.</p>
        </section>
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Trading risks</h2>
          <p>Trading involves risk and may result in loss. Information shown on this platform is provided for demonstration and education and should not be treated as financial advice.</p>
        </section>
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Account responsibility</h2>
          <p>You are responsible for maintaining the confidentiality of your account information and for activity performed through your account.</p>
        </section>
      </article>
    </main>
  </div>
);
