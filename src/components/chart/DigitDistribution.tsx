import React from "react";
import { useTrading } from "../../context/TradingContext";

export const DigitDistribution: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const {
    digitStats,
    latestTick,
    contractCategory,
    barrierDigit,
    setBarrierDigit,
  } = useTrading();

  const activeDigit = latestTick?.lastDigit ?? null;
  const selectable = contractCategory === "match_differ" || contractCategory === "over_under";

  const radius = compact ? 13 : 16;
  const strokeWidth = compact ? 2.4 : 2.8;
  const size = (radius + strokeWidth) * 2 + 2;
  const circumference = 2 * Math.PI * radius;

  return (
    <div
      aria-label="Last digit distribution statistics"
      className={`w-full ${
        compact
          ? "px-1.5 py-2 bg-[var(--bg-secondary)] border-y border-[var(--border-subtle)]"
          : "px-3 py-2.5 bg-[var(--bg-secondary)]/85 border-t border-[var(--border-subtle)]"
      }`}
    >
      <div className="grid grid-cols-10 gap-1 sm:gap-2 max-w-[680px] mx-auto items-center">
        {digitStats.map((stat) => {
          const isCurrent = activeDigit === stat.digit;
          const isBarrier = selectable && barrierDigit === stat.digit;

          let ringColor = "var(--border-main)";
          let pctColor = "text-[var(--text-secondary)]";
          if (stat.isHighest) {
            ringColor = "var(--success)";
            pctColor = "text-[var(--success)] font-semibold";
          } else if (stat.isLowest) {
            ringColor = "var(--danger)";
            pctColor = "text-[var(--danger)] font-semibold";
          } else if (isCurrent) {
            ringColor = "var(--gold-primary)";
          }

          const arcFraction = Math.min(1, Math.max(0.08, stat.percentage / 22));
          const dashOffset = circumference * (1 - arcFraction);

          return (
            <button
              key={stat.digit}
              type="button"
              onClick={() => {
                if (selectable) setBarrierDigit(stat.digit);
              }}
              title={`Digit ${stat.digit}: ${stat.percentage.toFixed(1)}% (${stat.count} ticks)${
                selectable ? " — Click to set barrier" : ""
              }`}
              className={`group flex flex-col items-center justify-center rounded-lg transition-colors ${
                compact ? "py-1" : "py-1 px-0.5"
              } ${
                isBarrier
                  ? "bg-[var(--gold-tint)] ring-1 ring-[var(--gold-primary)]"
                  : selectable
                  ? "hover:bg-[var(--bg-elevated)]/70"
                  : "cursor-default"
              }`}
            >
              <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
                <svg
                  width={size}
                  height={size}
                  viewBox={`0 0 ${size} ${size}`}
                  className="-rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="var(--bg-card)"
                    stroke="var(--border-subtle)"
                    strokeWidth={strokeWidth}
                  />
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={isCurrent ? "var(--gold-primary)" : ringColor}
                    strokeWidth={strokeWidth}
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <span
                  className={`absolute font-mono-num font-bold leading-none ${
                    compact ? "text-[11px]" : "text-[13px]"
                  } ${
                    isCurrent
                      ? "text-[var(--gold-primary)]"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {stat.digit}
                </span>
              </div>

              <span
                className={`mt-1 font-mono-num leading-none ${
                  compact ? "text-[9px]" : "text-[10px]"
                } ${pctColor}`}
              >
                {stat.percentage.toFixed(1)}%
              </span>

              {/* Active live tick triangle marker */}
              <div className="h-2 flex items-center justify-center mt-0.5">
                {isCurrent && (
                  <span
                    className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[5px] border-b-[var(--gold-primary)]"
                    aria-label="Active tick digit"
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
