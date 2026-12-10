import React from "react";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { useTrading } from "../../context/TradingContext";

interface UnavailableFeaturePageProps {
  feature: string;
}

export const UnavailableFeaturePage: React.FC<UnavailableFeaturePageProps> = ({ feature }) => {
  const { setActivePage } = useTrading();

  return (
    <section className="flex-1 grid place-items-center p-6">
      <div className="max-w-lg rounded-2xl border border-[var(--border-main)] bg-[var(--bg-card)] p-6 text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold">{feature} are not available yet</h1>
        <p className="mt-3 text-sm leading-6 text-[var(--text-secondary)]">
          This feature is disabled until a verified provider is connected. No payment or withdrawal has been submitted.
        </p>
        <button
          type="button"
          onClick={() => setActivePage("trade")}
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-[var(--gold-primary)] px-4 text-sm font-semibold text-[#111318]"
        >
          <ArrowLeft className="h-4 w-4" />
          Return to terminal
        </button>
      </div>
    </section>
  );
};
