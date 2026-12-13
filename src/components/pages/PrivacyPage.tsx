import React from "react";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { TraderprofxLogo } from "../ui/TraderprofxLogo";

export const PrivacyPage: React.FC = () => (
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
        <LockKeyhole className="h-3.5 w-3.5" />
        Legal
      </div>
      <h1 className="text-[32px] font-bold">Privacy Policy</h1>
      <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
        Effective December 9, 2026
      </p>
      <article className="mt-8 space-y-6 text-[13px] leading-7 text-[var(--text-secondary)]">
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Information use</h2>
          <p>This demo uses the information entered in the sign-up form only to provide and improve the in-browser demo experience.</p>
        </section>
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Account data</h2>
          <p>Do not enter real credentials or sensitive personal information. Production authentication and secure account storage are not provided by this demo.</p>
        </section>
        <section>
          <h2 className="mb-2 text-[16px] font-bold text-[var(--text-primary)]">Your choices</h2>
          <p>You may stop using the platform at any time. Any locally stored demo preferences can be removed through your browser settings.</p>
        </section>
      </article>
    </main>
  </div>
);
