import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Search,
  XCircle,
} from "lucide-react";
import { useTrading } from "../../context/TradingContext";

export const HistoryPage: React.FC = () => {
  const { closedPositions, transactions, setActivePage, pushToast } = useTrading();
  const [tab, setTab] = useState<"trades" | "cashier">("trades");
  const [search, setSearch] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState<"all" | "won" | "lost">("all");
  const [txTypeFilter, setTxTypeFilter] = useState<string>("all");

  const filteredTrades = useMemo(() => {
    const q = search.trim().toLowerCase();
    return closedPositions.filter((p) => {
      if (outcomeFilter !== "all" && p.status !== outcomeFilter) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.instrumentName.toLowerCase().includes(q) ||
        p.direction.toLowerCase().includes(q)
      );
    });
  }, [closedPositions, search, outcomeFilter]);

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txTypeFilter !== "all" && t.type !== txTypeFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.reference.toLowerCase().includes(q)
      );
    });
  }, [transactions, search, txTypeFilter]);

  const handleExport = () => {
    const rows =
      tab === "trades"
        ? [
            "id,instrument,direction,stake,payout,profit_loss,status,timestamp",
            ...filteredTrades.map(
              (p) =>
                `${p.id},"${p.instrumentName}",${p.direction},${p.stake},${p.payout},${p.profitLoss},${p.status},${new Date(p.entryTime).toISOString()}`
            ),
          ]
        : [
            "id,type,account,amount,status,reference,timestamp",
            ...filteredTx.map(
              (t) =>
                `${t.id},${t.type},${t.accountType},${t.amount},${t.status},"${t.reference}",${new Date(t.timestamp).toISOString()}`
            ),
          ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `paloption-${tab}-history.csv`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      title: "History Exported",
      description: `Downloaded ${tab} ledger as CSV.`,
      variant: "gold",
    });
  };

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 lg:p-8 pb-24 md:pb-8">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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
              Trading & Transaction History
            </h1>
          </div>

          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] hover:border-[var(--gold-border)] text-[13px] font-semibold text-[var(--text-primary)] shrink-0"
          >
            <Download className="w-4 h-4 text-[var(--gold-primary)]" />
            <span>Export CSV</span>
          </button>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)]">
          <div className="inline-flex p-1 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] self-start">
            <button
              type="button"
              onClick={() => setTab("trades")}
              className={`px-3.5 py-1.5 rounded-md text-[12px] font-semibold transition-colors ${
                tab === "trades"
                  ? "bg-[var(--gold-primary)] text-[#111318]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              Settled Trades ({closedPositions.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("cashier")}
              className={`px-3.5 py-1.5 rounded-md text-[12px] font-semibold transition-colors ${
                tab === "cashier"
                  ? "bg-[var(--gold-primary)] text-[#111318]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              Statement ({transactions.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, asset, reference..."
                className="w-full sm:w-56 h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--gold-primary)]"
              />
            </div>

            {tab === "trades" ? (
              <div className="inline-flex p-1 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                {(["all", "won", "lost"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setOutcomeFilter(f)}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold capitalize ${
                      outcomeFilter === f
                        ? "bg-[var(--gold-tint)] text-[var(--gold-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            ) : (
              <select
                aria-label="Filter transaction type"
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                className="h-9 px-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-main)] text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--gold-primary)]"
              >
                <option value="all">All Types</option>
                <option value="deposit">Deposits</option>
                <option value="withdrawal">Withdrawals</option>
                <option value="trade_payout">Trade Payouts</option>
                <option value="trade_stake">Trade Stakes</option>
              </select>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-main)] overflow-hidden">
          <div className="overflow-x-auto">
            {tab === "trades" ? (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-main)] bg-[var(--bg-secondary)] text-[11px] font-semibold text-[var(--text-muted)]">
                    <th className="py-3 px-4">Ref</th>
                    <th className="py-3 px-4">Instrument</th>
                    <th className="py-3 px-4">Contract</th>
                    <th className="py-3 px-4 text-right">Entry / Exit</th>
                    <th className="py-3 px-4 text-right">Stake</th>
                    <th className="py-3 px-4 text-right">Outcome</th>
                    <th className="py-3 px-4 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-[12px]">
                  {filteredTrades.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 text-center text-[var(--text-muted)]"
                      >
                        No settled trades match your filters.
                      </td>
                    </tr>
                  ) : (
                    filteredTrades.map((pos) => {
                      const won = pos.status === "won";
                      return (
                        <tr key={pos.id} className="hover:bg-[var(--bg-elevated)]/35">
                          <td className="py-3 px-4 font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
                            {pos.id}
                          </td>
                          <td className="py-3 px-4 font-medium text-[var(--text-primary)] whitespace-nowrap">
                            {pos.instrumentName}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                            {pos.direction}
                            {pos.barrierDigit !== undefined ? ` ${pos.barrierDigit}` : ""}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
                            D{pos.entryDigit} → D{pos.exitDigit ?? "-"}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num text-[var(--text-primary)] whitespace-nowrap">
                            ${pos.stake.toFixed(2)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 font-bold ${
                                won ? "text-[var(--success)]" : "text-[var(--danger)]"
                              }`}
                            >
                              {won ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5" />
                              )}
                              {won ? `+$${pos.profitLoss.toFixed(2)}` : `-$${pos.stake.toFixed(2)}`}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num text-[var(--text-muted)] whitespace-nowrap">
                            {new Date(pos.entryTime).toLocaleTimeString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-main)] bg-[var(--bg-secondary)] text-[11px] font-semibold text-[var(--text-muted)]">
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4">Account</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-[12px]">
                  {filteredTx.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 text-center text-[var(--text-muted)]"
                      >
                        No transactions found.
                      </td>
                    </tr>
                  ) : (
                    filteredTx.map((tx) => {
                      const credit = tx.amount >= 0;
                      return (
                        <tr key={tx.id} className="hover:bg-[var(--bg-elevated)]/35">
                          <td className="py-3 px-4 font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
                            {tx.id}
                          </td>
                          <td className="py-3 px-4 font-medium text-[var(--text-primary)]">
                            {tx.description}
                          </td>
                          <td className="py-3 px-4 uppercase text-[11px] font-semibold text-[var(--text-secondary)]">
                            {tx.accountType}
                          </td>
                          <td className="py-3 px-4 capitalize font-semibold text-[var(--success)]">
                            {tx.status}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono-num font-bold whitespace-nowrap ${
                              credit ? "text-[var(--success)]" : "text-[var(--danger)]"
                            }`}
                          >
                            {credit ? "+" : "-"}${Math.abs(tx.amount).toFixed(2)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-num text-[var(--text-muted)] whitespace-nowrap">
                            {new Date(tx.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
