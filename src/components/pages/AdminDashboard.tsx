import React, { useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  MessageSquare,
  Network,
  Search,
  Share2,
  Settings,
  ShieldCheck,
  ShieldAlert,
  Ticket,
  TrendingUp,
  UserCog,
  Users,
  WalletCards,
  X,
} from "lucide-react";

type NavItem = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
};

const navGroups: { title: string; items: NavItem[] }[] = [
  {
    title: "Operations",
    items: [
      { label: "Overview", icon: LayoutDashboard },
      { label: "Users", icon: Users, badge: "12" },
      { label: "All Trades", icon: Activity },
      { label: "Open Trades", icon: TrendingUp, badge: "38" },
      { label: "Settled Trades", icon: CircleDollarSign },
      { label: "Trade Monitoring", icon: BarChart3 },
    ],
  },
  {
    title: "Trading",
    items: [
      { label: "Contracts & Payouts", icon: FileText },
      { label: "Contract Types", icon: FileText },
      { label: "Payout Configuration", icon: CircleDollarSign },
      { label: "Trading Rules", icon: ShieldCheck },
    ],
  },
  {
    title: "Wallet & Finance",
    items: [
      { label: "Wallet Overview", icon: WalletCards },
      { label: "Deposits", icon: CreditCard, badge: "4" },
      { label: "Withdrawals", icon: CircleDollarSign, badge: "7" },
      { label: "Transactions", icon: FileSpreadsheet },
      { label: "Payment Methods", icon: CreditCard },
    ],
  },
  {
    title: "Markets & Referrals",
    items: [
      { label: "Instruments", icon: TrendingUp },
      { label: "Market Data Providers", icon: Network },
      { label: "Market Status", icon: Activity },
      { label: "Referral Overview", icon: Share2 },
      { label: "Referral Users", icon: Users },
      { label: "Commissions", icon: CircleDollarSign },
    ],
  },
  {
    title: "Support",
    items: [
      { label: "Live Chat", icon: MessageSquare, badge: "3" },
      { label: "Support Tickets", icon: Ticket, badge: "5" },
      { label: "Help Centre", icon: BookOpen },
    ],
  },
  {
    title: "Analytics & Reports",
    items: [
      { label: "Trading Analytics", icon: BarChart3 },
      { label: "Financial Reports", icon: Landmark },
      { label: "User Reports", icon: FileSpreadsheet },
      { label: "Notifications", icon: Bell, badge: "9" },
    ],
  },
  {
    title: "Administration",
    items: [
      { label: "Admin Users", icon: UserCog },
      { label: "Roles & Permissions", icon: ShieldCheck },
      { label: "Audit Logs", icon: FileText },
      { label: "System Settings", icon: Settings },
      { label: "Responsible Trading", icon: ShieldAlert },
    ],
  },
];

const kpis = [
  { label: "Total registered users", value: "24,892", change: "+8.4%", positive: true, icon: Users },
  { label: "Active users", value: "8,164", change: "+4.1%", positive: true, icon: Activity },
  { label: "New users today", value: "84", change: "+12.5%", positive: true, icon: Users },
  { label: "Trading volume", value: "$1.84M", change: "+12.7%", positive: true, icon: TrendingUp },
  { label: "Trades today", value: "14,208", change: "+11.3%", positive: true, icon: Activity },
  { label: "Open trades", value: "38", change: "-2.3%", positive: false, icon: BarChart3 },
  { label: "Settled trades", value: "13,827", change: "+10.1%", positive: true, icon: CircleDollarSign },
  { label: "Total deposits", value: "$486.2K", change: "+9.2%", positive: true, icon: CreditCard },
  { label: "Total withdrawals", value: "$312.8K", change: "+6.8%", positive: true, icon: CircleDollarSign },
  { label: "Platform revenue", value: "$124.0K", change: "+11.2%", positive: true, icon: WalletCards },
  { label: "Pending withdrawals", value: "$32,480", change: "7 requests", positive: false, icon: CircleDollarSign },
  { label: "Pending deposits", value: "$8,420", change: "4 requests", positive: false, icon: CreditCard },
];

type WithdrawalStatus = "Pending" | "Under review" | "Approved" | "Rejected" | "Processing" | "Completed" | "Failed";

type WithdrawalRequest = {
  id: string;
  user: string;
  email: string;
  amount: string;
  currency: string;
  method: "M-Pesa" | "Card" | "USDT";
  requestedAt: string;
  status: WithdrawalStatus;
  reviewer: string;
  note: string;
  destination:
    | { kind: "M-Pesa"; masked: string; demoValue: string }
    | { kind: "Card"; brand: string; lastFour: string; tokenReference: string }
    | { kind: "USDT"; network: string; masked: string; demoValue: string };
};

const initialWithdrawals: WithdrawalRequest[] = [
  {
    id: "WDR-66321", user: "Maya Thompson", email: "maya.t@example.com", amount: "1,200.00", currency: "USD",
    method: "M-Pesa", requestedAt: "Dec 9, 2026 · 15:51", status: "Pending", reviewer: "Alex Morgan · Super Admin", note: "",
    destination: { kind: "M-Pesa", masked: "+254 7XX XXX 218", demoValue: "+254 700 000 218 (synthetic placeholder; not a real recipient)" },
  },
  {
    id: "WDR-66320", user: "Daniel Kim", email: "daniel.k@example.com", amount: "420.00", currency: "USD",
    method: "Card", requestedAt: "Dec 9, 2026 · 15:18", status: "Processing", reviewer: "Alex Morgan · Super Admin", note: "Provider payout submitted in demo record.",
    destination: { kind: "Card", brand: "Visa", lastFour: "4242", tokenReference: "tok_demo_81F2" },
  },
  {
    id: "WDR-66319", user: "Sofia Martinez", email: "sofia.m@example.com", amount: "75.00", currency: "USD",
    method: "M-Pesa", requestedAt: "Dec 9, 2026 · 14:52", status: "Rejected", reviewer: "Alex Morgan · Super Admin", note: "Demo rejection reason: user verification required.",
    destination: { kind: "M-Pesa", masked: "+254 7XX XXX 842", demoValue: "+254 700 000 842 (synthetic placeholder; not a real recipient)" },
  },
  {
    id: "WDR-66318", user: "Noah Williams", email: "noah.w@example.com", amount: "310.00", currency: "USD",
    method: "USDT", requestedAt: "Dec 9, 2026 · 14:21", status: "Pending", reviewer: "Alex Morgan · Super Admin", note: "",
    destination: { kind: "USDT", network: "TRON (TRC20)", masked: "TDEMO••••••••••••0182", demoValue: "TDEMO-ADDRESS-NOT-VALID-0182" },
  },
];

const withdrawalTransitions: Record<WithdrawalStatus, WithdrawalStatus[]> = {
  Pending: ["Under review", "Approved", "Rejected"],
  "Under review": ["Approved", "Rejected"],
  Approved: ["Processing", "Rejected"],
  Rejected: [],
  Processing: ["Completed", "Failed"],
  Completed: [],
  Failed: ["Processing"],
};

const registrations = [
  { id: "USR-24018", name: "Maya Thompson", email: "maya.t@example.com", country: "United Kingdom", status: "Active", date: "Dec 9, 2026", balance: "$2,840.20" },
  { id: "USR-24017", name: "Daniel Kim", email: "daniel.k@example.com", country: "South Korea", status: "Active", date: "Dec 9, 2026", balance: "$1,120.80" },
  { id: "USR-24016", name: "Sofia Martinez", email: "sofia.m@example.com", country: "Spain", status: "Restricted", date: "Dec 9, 2026", balance: "$438.10" },
  { id: "USR-24015", name: "Noah Williams", email: "noah.w@example.com", country: "Canada", status: "Pending", date: "Dec 8, 2026", balance: "$0.00" },
];

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const escapeCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const csv = [headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const alerts = [
  { title: "7 withdrawal requests need review", detail: "Oldest request: 52 minutes ago", tone: "warning" },
  { title: "Market data provider latency", detail: "Volatility feed is responding slowly", tone: "danger" },
  { title: "4 failed payment notifications", detail: "Card gateway reports: 4 failures", tone: "info" },
];

function TrendChart() {
  return (
    <svg viewBox="0 0 720 210" className="w-full h-[210px]" role="img" aria-label="Trading volume trend chart">
      <defs>
        <linearGradient id="adminChartFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F5C542" stopOpacity=".18" />
          <stop offset="100%" stopColor="#F5C542" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[35, 75, 115, 155, 195].map((y) => (
        <line key={y} x1="40" y1={y} x2="700" y2={y} stroke="var(--border-main)" strokeWidth="1" />
      ))}
      <path d="M40 172 C100 160, 120 150, 170 154 S250 118, 300 126 S375 92, 430 108 S520 54, 570 72 S650 42, 700 48 L700 195 L40 195 Z" fill="url(#adminChartFill)" />
      <path d="M40 172 C100 160, 120 150, 170 154 S250 118, 300 126 S375 92, 430 108 S520 54, 570 72 S650 42, 700 48" fill="none" stroke="#F5C542" strokeWidth="2.5" strokeLinecap="round" />
      {[40, 170, 300, 430, 570, 700].map((x, i) => (
        <circle key={x} cx={x} cy={[172, 154, 126, 108, 72, 48][i]} r="3" fill="#111318" stroke="#F5C542" strokeWidth="2" />
      ))}
      {["Dec 3", "Dec 4", "Dec 5", "Dec 6", "Dec 7", "Dec 8"].map((label, i) => (
        <text key={label} x={40 + i * 132} y="208" fill="var(--text-muted)" fontSize="11" textAnchor={i === 0 ? "start" : i === 5 ? "end" : "middle"}>{label}</text>
      ))}
    </svg>
  );
}

function MetricBars({ title, note, values }: { title: string; note: string; values: { label: string; value: number; display: string; color?: string }[] }) {
  const max = Math.max(...values.map((item) => item.value), 1);
  return (
    <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
      <h3 className="text-[13px] font-bold">{title}</h3>
      <p className="mt-1 text-[10px] text-[var(--text-muted)]">{note}</p>
      <div className="mt-4 space-y-3">
        {values.map((item) => (
          <div key={item.label}>
            <div className="mb-1.5 flex justify-between gap-2 text-[10px]"><span className="text-[var(--text-secondary)]">{item.label}</span><span className="font-semibold tabular-nums">{item.display}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-elevated)]"><div className={`h-full rounded-full ${item.color ?? "bg-[var(--gold-primary)]"}`} style={{ width: `${Math.max(4, item.value / max * 100)}%` }} /></div>
          </div>
        ))}
      </div>
    </section>
  );
}

function StatusBadge({ value }: { value: string }) {
  const colors: Record<string, string> = {
    Active: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--success-border)]",
    Pending: "bg-[var(--warning)]/10 text-[var(--warning)] border-[var(--warning)]/30",
    Restricted: "bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-border)]",
    Manage: "bg-[var(--gold-tint)] text-[var(--gold-primary)] border-[var(--gold-border)]",
    View: "bg-[var(--bg-elevated)] text-[var(--info)] border-[var(--border-main)]",
    "No access": "bg-[var(--bg-elevated)] text-[var(--text-muted)] border-[var(--border-main)]",
    "Under review": "bg-[var(--warning)]/10 text-[var(--warning)] border-[var(--warning)]/30",
    Approved: "bg-[var(--info)]/10 text-[var(--info)] border-[var(--info)]/30",
    Rejected: "bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-border)]",
    Processing: "bg-[var(--info)]/10 text-[var(--info)] border-[var(--info)]/30",
    Completed: "bg-[var(--success-bg)] text-[var(--success)] border-[var(--success-border)]",
    Failed: "bg-[var(--danger-bg)] text-[var(--danger)] border-[var(--danger-border)]",
  };
  return <span className={`inline-flex rounded-md border px-2 py-1 text-[11px] font-semibold ${colors[value] ?? "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-main)]"}`}>{value}</span>;
}

function Overview() {
  const [selectedRegistration, setSelectedRegistration] = useState<(typeof registrations)[number] | null>(null);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <article key={kpi.label} className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[var(--text-secondary)]">{kpi.label}</span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--gold-tint)] text-[var(--gold-primary)]"><Icon className="h-4 w-4" /></div>
              </div>
              <div className="mt-3 text-[22px] font-bold tabular-nums">{kpi.value}</div>
              <div className={`mt-1 text-[11px] font-semibold ${kpi.positive ? "text-[var(--success)]" : "text-[var(--warning)]"}`}>{kpi.change} <span className="font-normal text-[var(--text-muted)]">vs prior period</span></div>
            </article>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(280px,0.7fr)] gap-4">
        <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
          <div className="flex items-center justify-between">
            <div><h2 className="text-[14px] font-bold">Trading volume</h2><p className="text-[11px] text-[var(--text-muted)]">Gross traded stake over time</p></div>
            <span className="rounded-md border border-[var(--border-main)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)]">Last 7 days</span>
          </div>
          <TrendChart />
        </section>

        <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4">
          <h2 className="text-[14px] font-bold">Operational alerts</h2>
          <div className="mt-3 space-y-2">
            {alerts.map((alert) => (
              <div key={alert.title} className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 text-left">
                <div className="flex items-start gap-2.5">
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${alert.tone === "danger" ? "bg-[var(--danger)]" : alert.tone === "warning" ? "bg-[var(--warning)]" : "bg-[var(--info)]"}`} />
                  <div><div className="text-[12px] font-semibold">{alert.title}</div><div className="mt-1 text-[11px] text-[var(--text-muted)]">{alert.detail}</div></div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-4">
        <MetricBars title="New registrations" note="DEMONSTRATION DATA · last 7 days" values={[{ label: "Dec 3", value: 38, display: "38" }, { label: "Dec 5", value: 56, display: "56" }, { label: "Dec 7", value: 71, display: "71" }, { label: "Today", value: 84, display: "84" }]} />
        <MetricBars title="Deposits vs withdrawals" note="DEMONSTRATION DATA · today" values={[{ label: "Deposits", value: 486, display: "$486.2K" }, { label: "Withdrawals", value: 313, display: "$312.8K", color: "bg-[var(--info)]" }]} />
        <MetricBars title="Revenue components" note="DEMONSTRATION DATA · last 30 days" values={[{ label: "Net platform revenue", value: 124, display: "$124K" }, { label: "Gross trading volume", value: 1840, display: "$1.84M", color: "bg-[var(--info)]" }, { label: "Payout obligations", value: 438, display: "$438K", color: "bg-[var(--warning)]" }]} />
        <MetricBars title="Settled trade outcomes" note="DESCRIPTIVE ONLY · observed results" values={[{ label: "Won", value: 6901, display: "6,901 (49.9%)" }, { label: "Lost", value: 6926, display: "6,926 (50.1%)", color: "bg-[var(--danger)]" }]} />
      </div>

      <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
        <div className="flex items-center justify-between border-b border-[var(--border-main)] px-4 py-3">
          <div><h2 className="text-[14px] font-bold">Recent registrations</h2><p className="text-[11px] text-[var(--text-muted)]">Demo account activity</p></div>
          <button type="button" onClick={() => downloadCsv("recent-registrations-demo.csv", ["User ID", "Name", "Email", "Country", "Status", "Registered", "Wallet"], registrations.map((row) => [row.id, row.name, row.email, row.country, row.status, row.date, row.balance]))} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-main)] px-3 py-2 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"><Download className="h-3.5 w-3.5" />Export CSV</button>
        </div>
        <div className="overflow-x-auto thin-scrollbar">
          <table className="w-full min-w-[760px] text-left">
            <thead className="bg-[var(--bg-secondary)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]"><tr>{["User", "Country", "Wallet", "Status", "Registered", "Action"].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{registrations.map((row) => (
              <tr key={row.id} className="border-t border-[var(--border-subtle)] text-[12px]">
                <td className="px-4 py-3"><div className="font-semibold">{row.name}</div><div className="text-[11px] text-[var(--text-muted)]">{row.email}</div></td>
                <td className="px-4 py-3 text-[var(--text-secondary)]">{row.country}</td><td className="px-4 py-3 font-semibold tabular-nums">{row.balance}</td>
                <td className="px-4 py-3"><StatusBadge value={row.status} /></td><td className="px-4 py-3 text-[var(--text-secondary)]">{row.date}</td>
                <td className="px-4 py-3"><button type="button" onClick={() => setSelectedRegistration(row)} className="text-[var(--gold-primary)] hover:text-[var(--gold-hover)]">View</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      {selectedRegistration && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedRegistration(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="registration-dialog-title" className="w-full max-w-md rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-main)] px-4 py-3"><div><h2 id="registration-dialog-title" className="text-[14px] font-bold">Registration details</h2><p className="text-[10px] text-[var(--text-muted)]">Read-only demo record</p></div><button type="button" onClick={() => setSelectedRegistration(null)} className="rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]">Close</button></div>
            <dl className="grid grid-cols-2 gap-3 p-4">{[["User ID", selectedRegistration.id], ["Name", selectedRegistration.name], ["Email", selectedRegistration.email], ["Country", selectedRegistration.country], ["Status", selectedRegistration.status], ["Registered", selectedRegistration.date], ["Wallet balance", selectedRegistration.balance]].map(([label, value]) => <div key={label} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><dt className="text-[10px] text-[var(--text-muted)]">{label}</dt><dd className="mt-1 break-words text-[12px] font-semibold">{value}</dd></div>)}</dl>
            <div className="border-t border-[var(--border-main)] px-4 py-3 text-right"><button type="button" onClick={() => setSelectedRegistration(null)} className="h-9 rounded-lg bg-[var(--gold-primary)] px-4 text-[12px] font-bold text-[#111318]">Done</button></div>
          </section>
        </div>
      )}
    </div>
  );
}

type PageConfig = {
  headers: string[];
  rows: string[][];
  metrics?: { label: string; value: string; change: string }[];
};

const pageConfigs: Record<string, PageConfig> = {
  Users: {
    metrics: [{ label: "Total users", value: "24,892", change: "+8.4%" }, { label: "Active today", value: "8,164", change: "+4.1%" }, { label: "Restricted", value: "126", change: "0.5%" }],
    headers: ["User ID", "Name", "Email", "Country", "Registered", "Account", "Wallet", "Trades", "Status", "Action"],
    rows: [
      ["USR-24018", "Maya Thompson", "maya.t@example.com", "United Kingdom", "Dec 9, 2026", "Real", "$2,840.20", "184", "Active", "View"],
      ["USR-24017", "Daniel Kim", "daniel.k@example.com", "South Korea", "Dec 9, 2026", "Real", "$1,120.80", "92", "Active", "View"],
      ["USR-24016", "Sofia Martinez", "sofia.m@example.com", "Spain", "Dec 9, 2026", "Demo", "$438.10", "12", "Restricted", "Review"],
      ["USR-24015", "Noah Williams", "noah.w@example.com", "Canada", "Dec 8, 2026", "Real", "$0.00", "0", "Pending", "View"],
    ],
  },
  "All Trades": {
    metrics: [{ label: "All trades today", value: "14,208", change: "+11.3%" }, { label: "Gross volume", value: "$486.4K", change: "+9.8%" }, { label: "Settled", value: "13,827", change: "97.3%" }],
    headers: ["Trade ID", "User", "Instrument", "Contract", "Prediction", "Stake", "Potential payout", "Result", "P/L", "Executed", "Expires", "Status", "Action"],
    rows: [
      ["TRD-882449", "Maya Thompson", "Volatility 10 (1s)", "Even/Odd", "EVEN", "$250.00", "$487.50", "Won", "+$237.50", "16:00:12", "16:00:13", "Settled", "View"],
      ["TRD-882448", "Daniel Kim", "Volatility 25 (1s)", "Over/Under", "UNDER", "$100.00", "$194.00", "Pending", "—", "16:01:48", "16:02:30", "Open", "View"],
      ["TRD-882447", "Sofia Martinez", "Volatility 75 Index", "Even/Odd", "ODD", "$75.00", "$146.25", "Lost", "-$75.00", "15:58:42", "15:58:43", "Settled", "View"],
      ["TRD-882446", "Noah Williams", "Jump 50 Index", "Match/Differ", "MATCH", "$150.00", "$292.50", "Won", "+$142.50", "15:56:04", "15:56:10", "Settled", "View"],
    ],
  },
  "Open Trades": {
    metrics: [{ label: "Open trades", value: "38", change: "-2.3%" }, { label: "Active stake", value: "$18,420", change: "+6.2%" }, { label: "Expiring in 60s", value: "11", change: "28.9%" }],
    headers: ["Trade ID", "User", "Instrument", "Contract", "Stake", "Entry", "Expiry", "Remaining", "Action"],
    rows: [
      ["TRD-882448", "Daniel Kim", "Volatility 25 (1s)", "Over/Under", "$100.00", "4,821.42", "16:02:30", "42 sec", "Monitor"],
      ["TRD-882445", "Amara Okafor", "Volatility 10 (1s)", "Even/Odd", "$320.00", "9,244.18", "16:03:00", "72 sec", "Monitor"],
      ["TRD-882441", "Leo Martin", "Volatility 75 Index", "Match/Differ", "$75.00", "12,018.67", "16:03:30", "102 sec", "Monitor"],
    ],
  },
  "Settled Trades": {
    metrics: [{ label: "Settled today", value: "13,827", change: "+10.1%" }, { label: "Won", value: "6,901", change: "49.9%" }, { label: "Lost", value: "6,926", change: "50.1%" }],
    headers: ["Trade ID", "User", "Instrument", "Contract", "Stake", "Result", "P/L", "Settled", "Action"],
    rows: [
      ["TRD-882449", "Maya Thompson", "Volatility 10 (1s)", "Even/Odd", "$250.00", "Won", "+$237.50", "16:01:12", "View"],
      ["TRD-882447", "Sofia Martinez", "Volatility 75 Index", "Even/Odd", "$75.00", "Lost", "-$75.00", "16:00:44", "View"],
      ["TRD-882443", "Aiden Brown", "Jump 50 Index", "Over/Under", "$180.00", "Won", "+$171.00", "15:59:58", "View"],
    ],
  },
  "Trade Monitoring": {
    metrics: [{ label: "Live trades", value: "38", change: "Streaming" }, { label: "Tick latency", value: "124 ms", change: "Normal" }, { label: "Approaching expiry", value: "11", change: "Next 60 sec" }],
    headers: ["Instrument", "Live price", "Provider", "Open trades", "Volume", "Latency", "Status", "Action"],
    rows: [
      ["Volatility 10 (1s)", "9,244.18", "Simulated feed", "14", "$6,840", "118 ms", "Healthy", "Monitor"],
      ["Volatility 25 (1s)", "4,821.42", "Simulated feed", "9", "$4,120", "132 ms", "Healthy", "Monitor"],
      ["Volatility 75 Index", "12,018.67", "Simulated feed", "15", "$7,460", "124 ms", "Healthy", "Monitor"],
    ],
  },
  "Contracts & Payouts": {
    metrics: [{ label: "Contract types", value: "3", change: "Configured" }, { label: "Active drafts", value: "2", change: "Pending review" }, { label: "Payout policy", value: "95%", change: "Version 14" }],
    headers: ["Contract", "Category", "Instruments", "Min stake", "Max stake", "Payout", "Status", "Action"],
    rows: [
      ["Even/Odd", "Digits", "All synthetic indices", "$1.00", "$10,000", "95%", "Published", "Configure"],
      ["Match/Differ", "Digits", "Selected indices", "$1.00", "$5,000", "95%", "Published", "Configure"],
      ["Over/Under", "Digits", "All synthetic indices", "$1.00", "$10,000", "94%", "Draft", "Configure"],
    ],
  },
  "Wallet & Finance": {
    metrics: [{ label: "User balances", value: "$4.82M", change: "+3.4%" }, { label: "Reserved", value: "$418K", change: "+1.2%" }, { label: "Available", value: "$4.40M", change: "+3.8%" }],
    headers: ["Ledger account", "Type", "User", "Debit", "Credit", "Balance", "Status", "Timestamp", "Action"],
    rows: [
      ["ACC-882449", "Deposit", "Maya Thompson", "-", "$500.00", "$2,840.20", "Completed", "16:02", "View"],
      ["ACC-882448", "Trade stake", "Daniel Kim", "$100.00", "-", "$1,020.80", "Completed", "16:01", "View"],
      ["ACC-882447", "Withdrawal", "Sofia Martinez", "$75.00", "-", "$363.10", "Processing", "15:58", "View"],
    ],
  },
  Deposits: {
    metrics: [{ label: "Deposits today", value: "$486.2K", change: "+9.2%" }, { label: "Pending", value: "4", change: "Review" }, { label: "Success rate", value: "98.7%", change: "+0.4%" }],
    headers: ["Transaction ID", "User", "Amount", "Currency", "Method", "Provider ref", "Date", "Status", "Action"],
    rows: [
      ["DEP-77412", "Maya Thompson", "$500.00", "USD", "M-Pesa", "MP-921104", "16:02", "Completed", "View"],
      ["DEP-77411", "Daniel Kim", "$1,200.00", "USD", "Card", "CD-441208", "15:48", "Processing", "View"],
      ["DEP-77410", "Amara Okafor", "$250.00", "USD", "M-Pesa", "MP-921099", "15:32", "Failed", "Review"],
    ],
  },
  Withdrawals: {
    metrics: [{ label: "Pending withdrawal", value: "$32,480", change: "7 requests" }, { label: "Processed today", value: "$84,210", change: "+6.8%" }, { label: "Rejected", value: "3", change: "Today" }],
    headers: ["Withdrawal ID", "User", "Amount", "Currency", "Destination", "Requested", "Reviewer", "Status", "Action"],
    rows: [
      ["WDR-66321", "Maya Thompson", "$1,200.00", "USD", "**** 5521", "15:51", "Alex Morgan · Super Admin", "Pending", "Review"],
      ["WDR-66320", "Daniel Kim", "$420.00", "USD", "**** 8890", "15:18", "Alex Morgan · Super Admin", "Processing", "View"],
      ["WDR-66319", "Sofia Martinez", "$75.00", "USD", "M-Pesa **** 1842", "14:52", "Alex Morgan · Super Admin", "Rejected", "View"],
    ],
  },
  "Payment Methods": {
    metrics: [{ label: "Active providers", value: "3", change: "Healthy" }, { label: "Payment success", value: "98.7%", change: "+0.4%" }, { label: "Configuration", value: "Production-ready", change: "Secrets externalized" }],
    headers: ["Provider", "Method", "Currencies", "Transaction types", "Connection", "Last success", "Status", "Action"],
    rows: [
      ["M-Pesa", "Mobile money", "KES, USD", "Deposit, Withdrawal", "Connected", "2 min ago", "Enabled", "Configure"],
      ["Card Gateway", "Card", "USD, EUR, GBP", "Deposit", "Connected", "8 min ago", "Enabled", "Configure"],
      ["Bank Transfer", "Bank", "USD, EUR", "Deposit, Withdrawal", "Sandbox", "Not available", "Disabled", "Configure"],
    ],
  },
  Markets: {
    metrics: [{ label: "Instruments", value: "12", change: "6 enabled" }, { label: "Providers", value: "1", change: "Simulated" }, { label: "Feed status", value: "Healthy", change: "124 ms" }],
    headers: ["Instrument", "Symbol", "Category", "Data provider", "Price", "Last update", "Status", "Action"],
    rows: [
      ["Volatility 10 (1s)", "1HZ10V", "Synthetic", "Development simulator", "9,244.18", "Live", "Enabled", "Monitor"],
      ["Volatility 25 (1s)", "1HZ25V", "Synthetic", "Development simulator", "4,821.42", "Live", "Enabled", "Monitor"],
      ["Volatility 75 Index", "1HZ75V", "Synthetic", "Development simulator", "12,018.67", "Live", "Enabled", "Monitor"],
    ],
  },
  Referrals: {
    metrics: [{ label: "Total referrals", value: "3,842", change: "+7.1%" }, { label: "Eligible users", value: "2,916", change: "+5.8%" }, { label: "Commission", value: "$18,420", change: "+8.2%" }],
    headers: ["Referrer", "Referral code", "Referred user", "Registration", "Eligible activity", "Commission", "Status", "Action"],
    rows: [
      ["Jordan Miles", "PAL-JM-441", "Maya Thompson", "Dec 9, 2026", "Trading volume", "$42.80", "Paid", "View"],
      ["Chloe Evans", "PAL-CE-208", "Daniel Kim", "Dec 8, 2026", "First trade", "$18.50", "Pending", "View"],
      ["Ethan Clark", "PAL-EC-176", "Sofia Martinez", "Dec 7, 2026", "Deposit", "$25.00", "Eligible", "View"],
    ],
  },
  Support: {
    metrics: [{ label: "Open tickets", value: "5", change: "2 high priority" }, { label: "Avg response", value: "8 min", change: "-2 min" }, { label: "Resolved today", value: "18", change: "+12%" }],
    headers: ["Ticket ID", "User", "Subject", "Priority", "Assigned admin", "Created", "Updated", "Status", "Action"],
    rows: [
      ["TKT-1208", "Maya Thompson", "Withdrawal review", "High", "Alex Morgan", "15:42", "15:48", "Open", "Open"],
      ["TKT-1207", "Daniel Kim", "Card deposit failed", "Medium", "Alex Morgan", "15:21", "15:44", "In progress", "Open"],
      ["TKT-1206", "Noah Williams", "Account verification", "Low", "Alex Morgan", "14:58", "15:02", "Waiting", "Open"],
    ],
  },
  "Live Chat": {
    metrics: [{ label: "Active chats", value: "3", change: "1 assigned" }, { label: "Unread", value: "7", change: "Needs attention" }, { label: "Avg response", value: "42 sec", change: "-8 sec" }],
    headers: ["Conversation", "User", "Topic", "Assigned admin", "Unread", "Last message", "Status", "Action"],
    rows: [
      ["CHT-4421", "Maya Thompson", "Withdrawal", "Alex Morgan", "2", "32 sec ago", "Active", "Open"],
      ["CHT-4420", "Daniel Kim", "Deposit", "Alex Morgan", "3", "4 min ago", "Waiting", "Assign"],
      ["CHT-4419", "Sofia Martinez", "Trade settlement", "Alex Morgan", "0", "11 min ago", "Active", "Open"],
    ],
  },
  "Analytics & Reports": {
    metrics: [{ label: "Gross trading volume", value: "$1.84M", change: "+12.7%" }, { label: "Payout obligations", value: "$438K", change: "+8.1%" }, { label: "Platform revenue", value: "$124K", change: "+11.2%" }],
    headers: ["Report", "Metric", "Period", "Value", "Prior period", "Change", "Status", "Action"],
    rows: [
      ["Trading volume", "Gross traded stake", "Last 30 days", "$1.84M", "$1.63M", "+12.7%", "Ready", "Export"],
      ["Financial report", "Net revenue", "Last 30 days", "$124K", "$111K", "+11.2%", "Ready", "Export"],
      ["User report", "Active users", "Last 30 days", "8,164", "7,842", "+4.1%", "Ready", "Export"],
    ],
  },
  Notifications: {
    metrics: [{ label: "Unread", value: "9", change: "Last 24h" }, { label: "Financial", value: "4", change: "High" }, { label: "Security", value: "2", change: "Review" }],
    headers: ["Notification", "Category", "Description", "Timestamp", "Audience", "State", "Action"],
    rows: [
      ["Withdrawal queued", "Financial", "7 withdrawal requests require review", "2 min ago", "Finance Admin", "Unread", "Mark read"],
      ["Provider latency", "System", "Market data latency exceeded threshold", "8 min ago", "Operations", "Unread", "Review"],
      ["Restricted account", "Security", "Suspicious login pattern detected", "18 min ago", "Super Admin", "Read", "View"],
    ],
  },
  "Admin Users": {
    metrics: [{ label: "Admin users", value: "1", change: "Sole account" }, { label: "Super Admin", value: "1", change: "Alex Morgan" }, { label: "Other admin accounts", value: "0", change: "No additional users" }],
    headers: ["Name", "Email", "Role", "Status", "Last login", "Created", "MFA", "Action"],
    rows: [
      ["Alex Morgan", "alex.m@paloption.com", "Super Admin", "Active", "4 min ago", "Jan 14, 2025", "Enabled", "Manage"],
    ],
  },
  "Audit Logs": {
    metrics: [{ label: "Events today", value: "1,284", change: "+6.2%" }, { label: "Failed actions", value: "11", change: "Review" }, { label: "Sensitive actions", value: "38", change: "Read-only" }],
    headers: ["Event ID", "Admin", "Event action", "Module", "Target", "IP address", "Timestamp", "Result", "Action"],
    rows: [
      ["EVT-88241", "Alex Morgan", "Reviewed withdrawal", "Withdrawals", "WDR-66321", "192.168.1.42", "16:02", "Recorded", "Detail"],
      ["EVT-88240", "Alex Morgan", "Assigned ticket", "Support", "TKT-1207", "192.168.1.58", "15:44", "Recorded", "Detail"],
      ["EVT-88239", "Alex Morgan", "Exported report", "Reports", "User report", "192.168.1.61", "15:31", "Recorded", "Detail"],
    ],
  },
  "Contract Types": {
    metrics: [{ label: "Available types", value: "3", change: "Enabled" }, { label: "Instruments", value: "12", change: "6 active" }, { label: "Draft changes", value: "2", change: "Not published" }],
    headers: ["Name", "Category", "Description", "Instruments", "Min stake", "Max stake", "Status", "Action"],
    rows: [
      ["Even/Odd", "Digit", "Predict whether the final digit is even or odd", "All enabled", "$1.00", "$10,000", "Enabled", "Configure"],
      ["Match/Differ", "Digit", "Predict whether the final digit matches a selected digit", "Selected", "$1.00", "$5,000", "Enabled", "Configure"],
      ["Over/Under", "Digit", "Predict whether the final digit is above or below a barrier", "All enabled", "$1.00", "$10,000", "Draft", "Configure"],
    ],
  },
  "Payout Configuration": {
    metrics: [{ label: "Current version", value: "14", change: "Published" }, { label: "Pending drafts", value: "2", change: "Review required" }, { label: "Affected instruments", value: "6", change: "Synthetic" }],
    headers: ["Contract", "Instrument group", "Payout rate", "Min stake", "Max stake", "Effective date", "Version", "Status", "Action"],
    rows: [
      ["Even/Odd", "Volatility indices", "95%", "$1.00", "$10,000", "Dec 1, 2026", "v14", "Published", "Review"],
      ["Match/Differ", "Selected indices", "950%", "$1.00", "$5,000", "Dec 1, 2026", "v14", "Published", "Review"],
      ["Over/Under", "Volatility indices", "94%", "$1.00", "$10,000", "Draft", "v15", "Draft", "Edit"],
    ],
  },
  "Trading Rules": {
    metrics: [{ label: "Active rules", value: "8", change: "Enforced" }, { label: "Open drafts", value: "1", change: "Not published" }, { label: "Last review", value: "Dec 2", change: "2026" }],
    headers: ["Rule", "Scope", "Current setting", "Effective date", "Version", "Last updated", "Status", "Action"],
    rows: [
      ["Minimum stake", "All instruments", "$1.00", "Dec 1, 2026", "v8", "Dec 2, 2026", "Active", "Review"],
      ["Maximum stake", "Volatility indices", "$10,000", "Dec 1, 2026", "v8", "Dec 2, 2026", "Active", "Review"],
      ["Market freshness", "All providers", "2 seconds", "Dec 1, 2026", "v3", "Nov 26, 2026", "Active", "Review"],
    ],
  },
  "Wallet Overview": {
    metrics: [{ label: "Total user balances", value: "$4.82M", change: "+3.4%" }, { label: "Available balances", value: "$4.40M", change: "+3.8%" }, { label: "Reserved balances", value: "$418K", change: "+1.2%" }],
    headers: ["Wallet account", "User", "Currency", "Available", "Reserved", "Total", "Updated", "Action"],
    rows: [
      ["WAL-882449", "Maya Thompson", "USD", "$2,840.20", "$250.00", "$3,090.20", "16:02", "View"],
      ["WAL-882448", "Daniel Kim", "USD", "$1,020.80", "$100.00", "$1,120.80", "16:01", "View"],
      ["WAL-882447", "Sofia Martinez", "USD", "$363.10", "$75.00", "$438.10", "15:58", "View"],
    ],
  },
  Transactions: {
    metrics: [{ label: "Transactions today", value: "2,486", change: "+8.1%" }, { label: "Credits", value: "$486.2K", change: "Today" }, { label: "Debits", value: "$412.8K", change: "Today" }],
    headers: ["Transaction ID", "User", "Type", "Debit", "Credit", "Currency", "Reference", "Timestamp", "Status"],
    rows: [
      ["TXN-77412", "Maya Thompson", "Deposit", "-", "$500.00", "USD", "DEP-77412", "16:02", "Posted"],
      ["TXN-77411", "Daniel Kim", "Stake reservation", "$100.00", "-", "USD", "TRD-882448", "16:01", "Posted"],
      ["TXN-77410", "Sofia Martinez", "Withdrawal reserve", "$75.00", "-", "USD", "WDR-66319", "15:58", "Posted"],
    ],
  },
  "Market Data Providers": {
    metrics: [{ label: "Configured providers", value: "1", change: "Development" }, { label: "Feed freshness", value: "124 ms", change: "Simulated" }, { label: "Provider errors", value: "0", change: "Last hour" }],
    headers: ["Provider", "Connection", "Last update", "Freshness", "Error status", "Instruments", "Environment", "Action"],
    rows: [
      ["Development simulator", "Connected", "Live demo stream", "124 ms", "None", "12", "DEVELOPMENT ONLY", "Configure"],
      ["Production provider", "Not configured", "No data", "—", "No credentials", "0", "Unavailable", "Configure"],
    ],
  },
  Instruments: {
    metrics: [{ label: "Configured instruments", value: "12", change: "Development catalog" }, { label: "Enabled", value: "6", change: "Simulated feed only" }, { label: "Provider errors", value: "0", change: "Last hour" }],
    headers: ["Instrument", "Symbol", "Category", "Market status", "Data provider", "Simulated price", "Last update", "Enabled", "Action"],
    rows: [
      ["Volatility 10 (1s)", "1HZ10V", "Synthetic", "Open", "Development simulator", "9,244.18", "16:02:12", "Yes", "Details"],
      ["Volatility 25 (1s)", "1HZ25V", "Synthetic", "Open", "Development simulator", "4,821.42", "16:02:12", "Yes", "Details"],
      ["Volatility 75 Index", "1HZ75V", "Synthetic", "Open", "Development simulator", "12,018.67", "16:02:12", "Yes", "Details"],
    ],
  },
  "Market Status": {
    metrics: [{ label: "Enabled instruments", value: "6", change: "of 12" }, { label: "Healthy feeds", value: "6", change: "Simulated" }, { label: "Open alerts", value: "1", change: "Low latency" }],
    headers: ["Instrument", "Market state", "Provider", "Last update", "Freshness", "Open trades", "Environment", "Action"],
    rows: [
      ["Volatility 10 (1s)", "Open", "Development simulator", "16:02:12", "118 ms", "14", "SIMULATED", "View"],
      ["Volatility 25 (1s)", "Open", "Development simulator", "16:02:12", "132 ms", "9", "SIMULATED", "View"],
      ["Volatility 75 Index", "Open", "Development simulator", "16:02:12", "124 ms", "15", "SIMULATED", "View"],
    ],
  },
  "Referral Overview": {
    metrics: [{ label: "Referral signups", value: "3,842", change: "+7.1%" }, { label: "Eligible referrals", value: "2,916", change: "+5.8%" }, { label: "Commissions paid", value: "$18,420", change: "+8.2%" }],
    headers: ["Period", "Visits", "Registrations", "Verified", "Eligible", "Conversion", "Commission", "Action"],
    rows: [
      ["Today", "1,204", "84", "62", "48", "7.0%", "$1,842", "Details"],
      ["Last 7 days", "8,420", "612", "478", "391", "7.3%", "$8,214", "Details"],
      ["Last 30 days", "31,842", "2,316", "1,884", "1,520", "7.3%", "$18,420", "Details"],
    ],
  },
  "Referral Users": {
    metrics: [{ label: "Active referrers", value: "842", change: "+5.2%" }, { label: "Referred users", value: "3,842", change: "+7.1%" }, { label: "Pending eligibility", value: "126", change: "Review" }],
    headers: ["Referrer", "Referral code", "Referred user", "Registered", "Eligible activity", "Commission", "Status", "Action"],
    rows: [
      ["Jordan Miles", "PAL-JM-441", "Maya Thompson", "Dec 9, 2026", "First qualifying trade", "$42.80", "Eligible", "View"],
      ["Chloe Evans", "PAL-CE-208", "Daniel Kim", "Dec 8, 2026", "Verification pending", "$18.50", "Pending", "Review"],
      ["Ethan Clark", "PAL-EC-176", "Sofia Martinez", "Dec 7, 2026", "First deposit", "$25.00", "Approved", "View"],
    ],
  },
  Commissions: {
    metrics: [{ label: "Commission payable", value: "$4,820", change: "126 records" }, { label: "Paid this month", value: "$18,420", change: "+8.2%" }, { label: "Pending review", value: "14", change: "Eligibility" }],
    headers: ["Commission ID", "Referrer", "Referral code", "Eligible event", "Amount", "Rule version", "Created", "Status", "Action"],
    rows: [
      ["COM-8821", "Jordan Miles", "PAL-JM-441", "Qualifying trade", "$42.80", "v3", "Dec 9", "Eligible", "Review"],
      ["COM-8820", "Chloe Evans", "PAL-CE-208", "Account verified", "$18.50", "v3", "Dec 8", "Pending", "Review"],
      ["COM-8819", "Ethan Clark", "PAL-EC-176", "Qualifying deposit", "$25.00", "v3", "Dec 7", "Paid", "View"],
    ],
  },
  "Support Tickets": {
    metrics: [{ label: "Open tickets", value: "5", change: "2 high priority" }, { label: "In progress", value: "12", change: "Across team" }, { label: "Resolved today", value: "18", change: "+12%" }],
    headers: ["Ticket ID", "User", "Subject", "Priority", "Assigned admin", "Created", "Updated", "Status", "Action"],
    rows: [
      ["TKT-1208", "Maya Thompson", "Withdrawal review", "High", "Alex Morgan", "15:42", "15:48", "Open", "Open"],
      ["TKT-1207", "Daniel Kim", "Card deposit failed", "Medium", "Alex Morgan", "15:21", "15:44", "In progress", "Open"],
      ["TKT-1206", "Noah Williams", "Account verification", "Low", "Alex Morgan", "14:58", "15:02", "Waiting", "Open"],
    ],
  },
  "Help Centre": {
    metrics: [{ label: "Published articles", value: "42", change: "+3 this month" }, { label: "Drafts", value: "6", change: "Needs review" }, { label: "Categories", value: "8", change: "Active" }],
    headers: ["Article", "Category", "Author", "Updated", "Visibility", "Locale", "Status", "Action"],
    rows: [
      ["How withdrawals work", "Payments", "Alex Morgan", "Dec 8, 2026", "Public", "English", "Published", "Edit"],
      ["Understanding contract payouts", "Trading", "Alex Morgan", "Dec 7, 2026", "Public", "English", "Published", "Edit"],
      ["New verification workflow", "Accounts", "Alex Morgan", "Dec 9, 2026", "Internal", "English", "Draft", "Review"],
    ],
  },
  "Trading Analytics": {
    metrics: [{ label: "Gross trading volume", value: "$1.84M", change: "+12.7%" }, { label: "Settled trades", value: "13,827", change: "+10.1%" }, { label: "Observed win rate", value: "49.9%", change: "Descriptive only" }],
    headers: ["Metric", "Contract", "Instrument", "Period", "Current", "Prior", "Change", "Action"],
    rows: [
      ["Gross traded stake", "All", "All", "Last 30 days", "$1.84M", "$1.63M", "+12.7%", "Details"],
      ["Settled count", "Even/Odd", "Volatility 10", "Last 30 days", "8,240", "7,892", "+4.4%", "Details"],
      ["Observed outcomes", "All", "All", "Last 30 days", "49.9% wins", "50.1% losses", "Observed", "Details"],
    ],
  },
  "Financial Reports": {
    metrics: [{ label: "Deposits", value: "$486.2K", change: "+9.2%" }, { label: "Payout obligations", value: "$438K", change: "+8.1%" }, { label: "Platform revenue", value: "$124K", change: "+11.2%" }],
    headers: ["Report metric", "Amount", "Currency", "Period", "Previous period", "Change", "Reconciled", "Action"],
    rows: [
      ["Deposits received", "$486,200.00", "USD", "Last 30 days", "$445,220.00", "+9.2%", "Yes", "Export"],
      ["Trader payout obligations", "$438,000.00", "USD", "Last 30 days", "$405,150.00", "+8.1%", "Yes", "Export"],
      ["Platform revenue", "$124,000.00", "USD", "Last 30 days", "$111,520.00", "+11.2%", "Pending", "Review"],
    ],
  },
  "User Reports": {
    metrics: [{ label: "Registered users", value: "24,892", change: "+8.4%" }, { label: "Active users", value: "8,164", change: "+4.1%" }, { label: "Pending verification", value: "218", change: "Review" }],
    headers: ["Report", "Segment", "Period", "Users", "Prior period", "Change", "Generated", "Action"],
    rows: [
      ["Registration growth", "All countries", "Last 30 days", "2,316", "2,136", "+8.4%", "Today 16:00", "Export"],
      ["Active users", "All account states", "Last 30 days", "8,164", "7,842", "+4.1%", "Today 16:00", "Export"],
      ["Verification status", "Pending", "Current", "218", "194", "+12.4%", "Today 16:00", "Export"],
    ],
  },
  "Responsible Trading": {
    metrics: [{ label: "Active restrictions", value: "126", change: "Across accounts" }, { label: "Cooling-off periods", value: "18", change: "Currently active" }, { label: "Self-excluded", value: "42", change: "Protected accounts" }],
    headers: ["User ID", "User", "Restriction", "Limit / period", "Effective from", "Review date", "Status", "Action"],
    rows: [
      ["USR-24016", "Sofia Martinez", "Deposit limit", "$500 / week", "Dec 1, 2026", "Dec 15, 2026", "Active", "Review"],
      ["USR-23984", "Amara Okafor", "Cooling-off", "7 days", "Dec 7, 2026", "Dec 14, 2026", "Active", "View"],
      ["USR-23817", "Leo Martin", "Self-exclusion", "User requested", "Nov 1, 2026", "No expiry", "Active", "View"],
    ],
  },
};

function DataView({ title }: { title: string }) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All statuses");
  const [facetColumn, setFacetColumn] = useState("All fields");
  const [facetValue, setFacetValue] = useState("All values");
  const [sortColumn, setSortColumn] = useState("");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [saved, setSaved] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<string[] | null>(null);
  const [chatIndex, setChatIndex] = useState(0);
  const [chatStatus, setChatStatus] = useState(["Active", "Waiting", "Active"]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatMessages, setChatMessages] = useState([
    ["Maya Thompson", "Hi, could you check the status of my withdrawal?", "15:58"],
    ["Alex Morgan", "I’m reviewing the request now. I’ll update you shortly.", "16:00"],
  ]);
  const [attachmentName, setAttachmentName] = useState("");
  const [withdrawalRequests, setWithdrawalRequests] = useState(initialWithdrawals);
  const [withdrawalSearch, setWithdrawalSearch] = useState("");
  const [withdrawalFilter, setWithdrawalFilter] = useState<"All statuses" | WithdrawalStatus>("All statuses");
  const [selectedWithdrawalId, setSelectedWithdrawalId] = useState<string | null>(null);
  const [nextWithdrawalStatus, setNextWithdrawalStatus] = useState<WithdrawalStatus | "">("");
  const [withdrawalReason, setWithdrawalReason] = useState("");
  const [showDemoDestination, setShowDemoDestination] = useState(false);
  const [withdrawalFeedback, setWithdrawalFeedback] = useState("");
  const config = pageConfigs[title];
  const selectedWithdrawal = withdrawalRequests.find((request) => request.id === selectedWithdrawalId) ?? null;
  const visibleWithdrawals = withdrawalRequests.filter((request) => {
    const text = `${request.id} ${request.user} ${request.email} ${request.method} ${request.destination.kind} ${request.destination.kind === "Card" ? `${request.destination.brand} ${request.destination.lastFour}` : request.destination.masked}`;
    return text.toLowerCase().includes(withdrawalSearch.toLowerCase()) &&
      (withdrawalFilter === "All statuses" || request.status === withdrawalFilter);
  });
  const statuses = useMemo(() => {
    if (!config) return [] as string[];
    const knownStatuses = new Set(["Active", "Pending", "Restricted", "Open", "Won", "Lost", "Settled", "Completed", "Processing", "Failed", "Rejected", "Enabled", "Disabled", "Published", "Draft", "Healthy", "Paid", "Eligible", "Approved", "In progress", "Waiting", "Unread", "Read", "Recorded", "Ready", "Connected", "No data"]);
    return [...new Set(config.rows.flat().filter((value) => knownStatuses.has(value)))];
  }, [config]);
  const facetIndex = config?.headers.indexOf(facetColumn) ?? -1;
  const facetValues = useMemo(() => {
    if (!config || facetIndex < 0) return [] as string[];
    return [...new Set(config.rows.map((row) => row[facetIndex]).filter(Boolean))];
  }, [config, facetIndex]);
  const filtered = useMemo(() => {
    if (!config) return [] as string[][];
    return config.rows.filter((row) =>
      row.join(" ").toLowerCase().includes(query.toLowerCase()) &&
      (statusFilter === "All statuses" || row.includes(statusFilter)) &&
      (facetValue === "All values" || (facetIndex >= 0 && row[facetIndex] === facetValue)),
    ).sort((left, right) => {
      if (!sortColumn) return 0;
      const index = config.headers.indexOf(sortColumn);
      if (index < 0) return 0;
      const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare(left[index], right[index]);
      return sortDirection === "asc" ? order : -order;
    });
  }, [config, query, statusFilter, facetIndex, facetValue, sortColumn, sortDirection]);

  const toggleSort = (header: string) => {
    if (header === "Action") return;
    if (sortColumn === header) {
      setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
    } else {
      setSortColumn(header);
      setSortDirection("asc");
    }
  };

  const updateChatStatus = () => {
    setChatStatus((current) => current.map((status, index) =>
      index === chatIndex ? status === "Closed" ? "Active" : "Closed" : status,
    ));
  };

  const sendChatMessage = (event: React.FormEvent) => {
    event.preventDefault();
    const message = chatDraft.trim();
    if (!message) return;
    setChatMessages((current) => [...current, ["Alex Morgan", message, "Now"]]);
    setChatDraft("");
  };

  const submitWithdrawalStatus = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedWithdrawal || !nextWithdrawalStatus || !withdrawalReason.trim()) return;
    if (!withdrawalTransitions[selectedWithdrawal.status].includes(nextWithdrawalStatus)) return;

    setWithdrawalRequests((requests) => requests.map((request) =>
      request.id === selectedWithdrawal.id
        ? { ...request, status: nextWithdrawalStatus, reviewer: "Alex Morgan · Super Admin", note: withdrawalReason.trim() }
        : request,
    ));
    setWithdrawalFeedback(`${selectedWithdrawal.id} demo status changed to ${nextWithdrawalStatus}. No payout was sent.`);
    setSelectedWithdrawalId(null);
    setNextWithdrawalStatus("");
    setWithdrawalReason("");
    setShowDemoDestination(false);
  };

  if (title === "Roles & Permissions") {
    const sections = ["Users", "Trading", "Contracts", "Wallet", "Deposits", "Withdrawals", "Payments", "Markets", "Referrals", "Support", "Reports", "Settings", "Admin management", "Audit logs"];
    const roles = ["Super Admin", "Operations Admin", "Finance Admin", "Trading Operations Admin", "Support Admin", "Analyst", "Read-only Admin"];
    const grants: Record<string, string[]> = {
      "Super Admin": sections,
      "Operations Admin": ["Users", "Trading", "Contracts", "Markets", "Referrals", "Support", "Reports", "Audit logs"],
      "Finance Admin": ["Wallet", "Deposits", "Withdrawals", "Payments", "Reports", "Audit logs"],
      "Trading Operations Admin": ["Trading", "Contracts", "Markets", "Reports", "Audit logs"],
      "Support Admin": ["Users", "Support", "Audit logs"],
      Analyst: ["Markets", "Referrals", "Reports", "Audit logs"],
      "Read-only Admin": sections,
    };
    return (
      <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
        <div className="border-b border-[var(--border-main)] px-4 py-3"><h2 className="text-[14px] font-bold">Role permission matrix</h2><p className="text-[11px] text-[var(--text-muted)]">Illustrative development roles only; backend authorization is required</p></div>
        <div className="overflow-x-auto thin-scrollbar">
          <table className="w-full min-w-[1100px] text-left"><thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)]"><tr><th className="px-4 py-3">Module</th>{roles.map((role) => <th key={role} className="px-3 py-3">{role}</th>)}</tr></thead><tbody>{sections.map((section) => <tr key={section} className="border-t border-[var(--border-subtle)] text-[12px]"><td className="px-4 py-3 font-semibold">{section}</td>{roles.map((role) => <td key={role} className="px-3 py-3"><StatusBadge value={role === "Read-only Admin" ? "View" : grants[role].includes(section) ? "Manage" : "No access"} /></td>)}</tr>)}</tbody></table>
        </div>
      </section>
    );
  }

  if (title === "Live Chat") {
    const conversations = [
      { name: "Maya Thompson", topic: "Withdrawal status", lastMessage: "32 sec ago", unread: 2 },
      { name: "Daniel Kim", topic: "Deposit question", lastMessage: "4 min ago", unread: 3 },
      { name: "Sofia Martinez", topic: "Trade settlement", lastMessage: "11 min ago", unread: 0 },
    ];
    const selectedConversation = conversations[chatIndex];
    return (
      <div className="grid min-h-[620px] grid-cols-1 gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
          <div className="border-b border-[var(--border-main)] p-4"><h2 className="text-[14px] font-bold">Conversations</h2><p className="mt-1 text-[11px] text-[var(--text-muted)]">Simulated conversations · not connected to live chat</p><div className="relative mt-3"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations" className="h-9 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] pl-9 pr-3 text-[12px] outline-none focus:border-[var(--gold-border)]" /></div></div>
          <div className="divide-y divide-[var(--border-subtle)]">{conversations.map((conversation, index) => <button key={conversation.name} type="button" onClick={() => setChatIndex(index)} className={`w-full px-4 py-4 text-left transition-colors ${chatIndex === index ? "bg-[var(--gold-tint)]" : "hover:bg-[var(--bg-elevated)]"}`}><div className="flex items-center justify-between"><span className="text-[12px] font-semibold">{conversation.name}</span><span className="text-[10px] text-[var(--text-muted)]">{conversation.lastMessage}</span></div><div className="mt-1 text-[11px] text-[var(--text-secondary)]">{conversation.topic}</div><div className="mt-2 flex items-center justify-between"><StatusBadge value={chatStatus[index]} />{conversation.unread > 0 && <span className="rounded-full bg-[var(--gold-primary)] px-1.5 py-0.5 text-[9px] font-bold text-[#111318]">{conversation.unread} unread</span>}</div></button>)}</div>
        </section>

        <section className="flex min-h-[620px] flex-col overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-main)] px-4 py-3">
            <div><h2 className="text-[13px] font-bold">{selectedConversation.name}</h2><p className="text-[11px] text-[var(--text-muted)]">{selectedConversation.topic} · Demo user</p></div>
            <div className="flex items-center gap-2"><span className="rounded-lg border border-[var(--border-main)] px-2 py-2 text-[10px] text-[var(--text-secondary)]">Assigned: Alex Morgan · Super Admin</span><button type="button" onClick={updateChatStatus} className="h-9 rounded-lg border border-[var(--border-main)] px-3 text-[11px]">{chatStatus[chatIndex] === "Closed" ? "Reopen" : "Close"}</button></div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {chatMessages.map(([author, message, time], index) => <div key={`${author}-${time}-${index}`} className={`max-w-[85%] rounded-xl border p-3 ${author === "Alex Morgan" ? "ml-auto border-[var(--gold-border)] bg-[var(--gold-tint)]" : "border-[var(--border-main)] bg-[var(--bg-secondary)]"}`}><div className="flex justify-between gap-6 text-[10px] font-semibold"><span>{author}</span><span className="font-normal text-[var(--text-muted)]">{time}</span></div><p className="mt-1 text-[12px] leading-5">{message}</p></div>)}
          </div>
          <form onSubmit={sendChatMessage} className="border-t border-[var(--border-main)] p-3">
            {attachmentName && <div className="mb-2 text-[11px] text-[var(--text-secondary)]">Attachment selected: {attachmentName} (not uploaded)</div>}
            <div className="flex items-end gap-2"><label className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:border-[var(--gold-border)]" title="Choose attachment"><input type="file" className="sr-only" onChange={(event) => setAttachmentName(event.target.files?.[0]?.name ?? "")} /><span aria-hidden="true">+</span></label><textarea value={chatDraft} onChange={(event) => setChatDraft(event.target.value)} placeholder="Write a reply (local demo only)" rows={2} className="min-h-10 flex-1 resize-y rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 py-2 text-[12px] outline-none focus:border-[var(--gold-border)]" /><button type="submit" disabled={!chatDraft.trim() || chatStatus[chatIndex] === "Closed"} className="h-10 rounded-lg bg-[var(--gold-primary)] px-4 text-[12px] font-bold text-[#111318] disabled:cursor-not-allowed disabled:opacity-50">Send</button></div>
            <p className="mt-2 text-[10px] text-[var(--text-muted)]">Messages are stored in this page only and are not delivered.</p>
          </form>
        </section>
      </div>
    );
  }

  if (title === "Withdrawals") {
    const pending = withdrawalRequests.filter((request) => request.status === "Pending" || request.status === "Under review");
    const pendingAmount = pending.reduce((total, request) => total + Number(request.amount.replace(/,/g, "")), 0);
    const completedToday = withdrawalRequests.filter((request) => request.status === "Completed").length;
    const allowedStatuses = selectedWithdrawal ? withdrawalTransitions[selectedWithdrawal.status] : [];
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <article className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="text-[11px] text-[var(--text-secondary)]">Requests awaiting review</div><div className="mt-2 text-[20px] font-bold tabular-nums">{pending.length}</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">Pending and under review</div></article>
          <article className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="text-[11px] text-[var(--text-secondary)]">Requested amount awaiting review</div><div className="mt-2 text-[20px] font-bold tabular-nums">${pendingAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">USD · demonstration values</div></article>
          <article className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="text-[11px] text-[var(--text-secondary)]">Completed today</div><div className="mt-2 text-[20px] font-bold tabular-nums">{completedToday}</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">Local demo statuses only</div></article>
        </div>

        <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
          <div className="flex flex-col gap-3 border-b border-[var(--border-main)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="text-[14px] font-bold">Withdrawal requests</h2><p className="text-[11px] text-[var(--warning)]">DEMO DATA · status changes are local only and do not send payments</p></div>
            <div className="flex flex-wrap gap-2">
              <label className="relative min-w-[180px] flex-1"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" /><input value={withdrawalSearch} onChange={(event) => setWithdrawalSearch(event.target.value)} placeholder="Search ID, user, method" className="h-9 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] pl-9 pr-3 text-[12px] outline-none focus:border-[var(--gold-border)]" /></label>
              <select aria-label="Filter withdrawal status" value={withdrawalFilter} onChange={(event) => setWithdrawalFilter(event.target.value as "All statuses" | WithdrawalStatus)} className="h-9 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-secondary)]"><option>All statuses</option>{(["Pending", "Under review", "Approved", "Rejected", "Processing", "Completed", "Failed"] as WithdrawalStatus[]).map((status) => <option key={status}>{status}</option>)}</select>
            </div>
          </div>
          <div className="overflow-x-auto thin-scrollbar">
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-[var(--bg-secondary)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]"><tr>{["Withdrawal ID", "User", "Amount", "Method", "Destination", "Requested", "Reviewer", "Status", "Review"].map((header) => <th key={header} className="px-4 py-3 font-semibold">{header}</th>)}</tr></thead>
              <tbody>{visibleWithdrawals.map((request) => {
                const destinationLabel = request.destination.kind === "Card"
                  ? `${request.destination.brand} •••• ${request.destination.lastFour}`
                  : request.destination.masked;
                return (
                  <tr key={request.id} className="border-t border-[var(--border-subtle)] text-[12px]">
                    <td className="px-4 py-3 font-semibold">{request.id}</td>
                    <td className="px-4 py-3"><div className="font-semibold">{request.user}</div><div className="text-[10px] text-[var(--text-muted)]">{request.email}</div></td>
                    <td className="px-4 py-3 font-semibold tabular-nums">{request.currency} {request.amount}</td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">{request.method}</td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">{destinationLabel}</td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">{request.requestedAt}</td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">{request.reviewer}</td>
                    <td className="px-4 py-3"><StatusBadge value={request.status} /></td>
                    <td className="px-4 py-3"><button type="button" onClick={() => { setSelectedWithdrawalId(request.id); setNextWithdrawalStatus(withdrawalTransitions[request.status][0] ?? ""); setWithdrawalReason(""); setShowDemoDestination(false); }} className="font-semibold text-[var(--gold-primary)] hover:text-[var(--gold-hover)]">Review</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
            {visibleWithdrawals.length === 0 && <div className="p-8 text-center text-[12px] text-[var(--text-muted)]">No withdrawal requests match these filters.</div>}
          </div>
          <div className="border-t border-[var(--border-main)] px-4 py-3 text-[10px] text-[var(--text-muted)]">{visibleWithdrawals.length} demo requests shown. In production, destination access and status updates must be permission-checked and audited by the backend.</div>
        </section>

        {withdrawalFeedback && <div role="status" className="rounded-lg border border-[var(--warning)]/30 bg-[var(--warning)]/10 px-4 py-3 text-[12px] text-[var(--warning)]">{withdrawalFeedback}</div>}

        {selectedWithdrawal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedWithdrawalId(null); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="withdrawal-review-title" className="my-auto w-full max-w-2xl rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-[var(--border-main)] px-4 py-3">
                <div><h2 id="withdrawal-review-title" className="text-[15px] font-bold">Review {selectedWithdrawal.id}</h2><p className="mt-1 text-[11px] text-[var(--text-muted)]">Request destination details and status review</p></div>
                <button type="button" onClick={() => setSelectedWithdrawalId(null)} aria-label="Close withdrawal review" className="rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]">Close</button>
              </div>
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><div className="text-[10px] text-[var(--text-muted)]">User</div><div className="mt-1 text-[12px] font-semibold">{selectedWithdrawal.user}</div><div className="text-[11px] text-[var(--text-secondary)]">{selectedWithdrawal.email}</div></div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><div className="text-[10px] text-[var(--text-muted)]">Requested amount</div><div className="mt-1 text-[12px] font-semibold tabular-nums">{selectedWithdrawal.currency} {selectedWithdrawal.amount}</div><div className="text-[11px] text-[var(--text-secondary)]">{selectedWithdrawal.requestedAt}</div></div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 sm:col-span-2">
                  <div className="text-[10px] text-[var(--text-muted)]">Withdrawal destination · {selectedWithdrawal.method}</div>
                  {selectedWithdrawal.destination.kind === "M-Pesa" && <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><code className="break-all text-[12px] font-semibold">{showDemoDestination ? selectedWithdrawal.destination.demoValue : selectedWithdrawal.destination.masked}</code><button type="button" onClick={() => setShowDemoDestination((visible) => !visible)} className="rounded-md border border-[var(--border-main)] px-2 py-1 text-[10px]">{showDemoDestination ? "Hide demo number" : "Reveal demo number"}</button></div>}
                  {selectedWithdrawal.destination.kind === "USDT" && <><div className="mt-1 text-[11px] text-[var(--text-secondary)]">Network: {selectedWithdrawal.destination.network}</div><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><code className="break-all text-[12px] font-semibold">{showDemoDestination ? selectedWithdrawal.destination.demoValue : selectedWithdrawal.destination.masked}</code><button type="button" onClick={() => setShowDemoDestination((visible) => !visible)} className="rounded-md border border-[var(--border-main)] px-2 py-1 text-[10px]">{showDemoDestination ? "Hide demo address" : "Reveal demo address"}</button></div></>}
                  {selectedWithdrawal.destination.kind === "Card" && <div className="mt-1 text-[12px] font-semibold">{selectedWithdrawal.destination.brand} ending in {selectedWithdrawal.destination.lastFour}<div className="mt-1 text-[10px] font-normal text-[var(--text-muted)]">Token reference: {selectedWithdrawal.destination.tokenReference}. Full card number and security code are never displayed.</div></div>}
                  {(selectedWithdrawal.destination.kind === "M-Pesa" || selectedWithdrawal.destination.kind === "USDT") && <p className="mt-2 text-[10px] text-[var(--warning)]">Synthetic placeholder only. No real phone number or wallet address is stored or paid to.</p>}
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 sm:col-span-2"><div className="text-[10px] text-[var(--text-muted)]">Current status</div><div className="mt-1 flex items-center gap-2"><StatusBadge value={selectedWithdrawal.status} /><span className="text-[11px] text-[var(--text-secondary)]">Reviewer: {selectedWithdrawal.reviewer}</span></div>{selectedWithdrawal.note && <p className="mt-2 text-[11px] text-[var(--text-secondary)]">Review note: {selectedWithdrawal.note}</p>}</div>
              </div>
              <form onSubmit={submitWithdrawalStatus} className="border-t border-[var(--border-main)] p-4">
                {allowedStatuses.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                    <label className="block"><span className="mb-1.5 block text-[11px] font-semibold">Update status</span><select required value={nextWithdrawalStatus} onChange={(event) => setNextWithdrawalStatus(event.target.value as WithdrawalStatus)} className="h-10 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-[12px]">{allowedStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
                    <label className="block"><span className="mb-1.5 block text-[11px] font-semibold">Review reason (required)</span><input required value={withdrawalReason} onChange={(event) => setWithdrawalReason(event.target.value)} maxLength={240} placeholder="Add a reason for this status change" className="h-10 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 text-[12px] outline-none focus:border-[var(--gold-border)]" /></label>
                  </div>
                ) : <p className="text-[12px] text-[var(--text-secondary)]">This request is in a terminal state and cannot be changed in the demo workflow.</p>}
                <div className="mt-4 flex flex-col-reverse justify-between gap-3 sm:flex-row sm:items-center">
                  <p className="text-[10px] text-[var(--warning)]">Local demo only. No funds move and no real payment status changes.</p>
                  <div className="flex justify-end gap-2"><button type="button" onClick={() => setSelectedWithdrawalId(null)} className="h-9 rounded-lg border border-[var(--border-main)] px-3 text-[11px]">Cancel</button>{allowedStatuses.length > 0 && <button type="submit" disabled={!withdrawalReason.trim() || !nextWithdrawalStatus} className="h-9 rounded-lg bg-[var(--gold-primary)] px-3 text-[11px] font-bold text-[#111318] disabled:cursor-not-allowed disabled:opacity-50">Confirm demo status update</button>}</div>
                </div>
              </form>
            </section>
          </div>
        )}
      </div>
    );
  }

  if (title === "System Settings") {
    const settings = [
      ["General platform", "Platform name, timezone, locale, maintenance window"],
      ["Branding", "Logo, favicon, brand colors and public copy"],
      ["Currencies", "Supported fiat currencies and display precision"],
      ["Country availability", "Allowed countries and regional restrictions"],
      ["Trading configuration", "Contract availability and responsible limits"],
      ["Notifications", "Email, SMS and operational notification policies"],
      ["Payments", "Provider routing and settlement configuration"],
      ["Security", "MFA, session timeout and audit requirements"],
    ];
    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
          <div className="border-b border-[var(--border-main)] px-4 py-3"><h2 className="text-[14px] font-bold">Platform settings</h2><p className="text-[11px] text-[var(--text-muted)]">Changes affect the connected backend only after authorization</p></div>
          <div className="divide-y divide-[var(--border-subtle)]">{settings.map(([name, description]) => <div key={name} className="flex items-center justify-between gap-4 px-4 py-4"><div><div className="text-[12px] font-semibold">{name}</div><div className="mt-1 text-[11px] text-[var(--text-muted)]">{description}</div></div><button type="button" onClick={() => { setSelectedRecord([name, description]); setSaved(false); }} className="shrink-0 rounded-lg border border-[var(--border-main)] px-3 py-2 text-[11px] hover:border-[var(--gold-border)]">Configure</button></div>)}</div>
        </section>
        <aside className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4 h-fit"><h2 className="text-[13px] font-bold">Platform status</h2><div className="mt-4 space-y-3 text-[11px]"><div className="flex justify-between"><span className="text-[var(--text-muted)]">Environment</span><span>Development</span></div><div className="flex justify-between"><span className="text-[var(--text-muted)]">Maintenance</span><StatusBadge value="Active" /></div><div className="flex justify-between"><span className="text-[var(--text-muted)]">Market feed</span><StatusBadge value="Active" /></div><div className="mt-4 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning)]/10 p-3 text-[var(--warning)]">Sensitive changes require confirmation before publishing.</div></div></aside>
        {saved && <div role="status" className="fixed bottom-5 right-5 z-50 rounded-lg border border-[var(--warning)]/30 bg-[var(--bg-card)] px-4 py-3 text-[12px] text-[var(--warning)] shadow-xl">Draft saved in this view only; no backend settings changed.</div>}
        {selectedRecord && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedRecord(null); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="setting-dialog-title" className="w-full max-w-lg rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] shadow-2xl">
              <div className="border-b border-[var(--border-main)] px-4 py-3"><h2 id="setting-dialog-title" className="text-[14px] font-bold">Configure {selectedRecord[0]}</h2><p className="mt-1 text-[11px] text-[var(--text-muted)]">{selectedRecord[1]}</p></div>
              <label className="block p-4"><span className="mb-2 block text-[11px] font-semibold">Draft note / proposed value</span><textarea value={selectedRecord[1]} onChange={(event) => setSelectedRecord((record) => record ? [record[0], event.target.value] : record)} rows={3} className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-3 py-2 text-[12px] outline-none focus:border-[var(--gold-border)]" /></label>
              <div className="flex flex-col-reverse justify-between gap-2 border-t border-[var(--border-main)] p-4 sm:flex-row sm:items-center"><p className="text-[10px] text-[var(--warning)]">Demo only. Saving does not update platform settings.</p><div className="flex justify-end gap-2"><button type="button" onClick={() => setSelectedRecord(null)} className="h-9 rounded-lg border border-[var(--border-main)] px-3 text-[11px]">Cancel</button><button type="button" onClick={() => { setSaved(true); setSelectedRecord(null); }} className="h-9 rounded-lg bg-[var(--gold-primary)] px-3 text-[11px] font-bold text-[#111318]">Save local draft</button></div></div>
            </section>
          </div>
        )}
      </div>
    );
  }

  if (!config) {
    return (
      <section className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-8 text-center">
        <h2 className="text-[14px] font-bold">{title}</h2>
        <p className="mt-2 text-[12px] text-[var(--text-muted)]">This section is ready for its backend-connected data view.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {config.metrics && <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{config.metrics.map((metric) => <article key={metric.label} className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-4"><div className="text-[11px] text-[var(--text-secondary)]">{metric.label}</div><div className="mt-2 flex items-end justify-between gap-2"><strong className="text-[20px] tabular-nums">{metric.value}</strong><span className="text-[10px] text-[var(--success)]">{metric.change}</span></div></article>)}</div>}
      <section className="overflow-hidden rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)]">
        <div className="flex flex-col gap-3 border-b border-[var(--border-main)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-[14px] font-bold">{title}</h2><p className="text-[11px] text-[var(--text-muted)]">{title === "Admin Users" ? "One admin account: Alex Morgan · Super Admin. Other roles are unassigned templates." : "Development data - replace with authorized API data"}</p></div>
          <div className="flex flex-wrap gap-2">
            <label className="relative flex-1 sm:w-52"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search records" className="h-9 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] pl-9 pr-3 text-[12px] outline-none focus:border-[var(--gold-border)]" /></label>
            <select aria-label="Choose filter field" value={facetColumn} onChange={(event) => { setFacetColumn(event.target.value); setFacetValue("All values"); }} className="h-9 max-w-36 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-secondary)]"><option>All fields</option>{config.headers.filter((header) => header !== "Action").map((header) => <option key={header}>{header}</option>)}</select>
            {facetIndex >= 0 && <select aria-label={`Filter by ${facetColumn}`} value={facetValue} onChange={(event) => setFacetValue(event.target.value)} className="h-9 max-w-40 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-secondary)]"><option>All values</option>{facetValues.map((value) => <option key={value}>{value}</option>)}</select>}
            {statuses.length > 0 && <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-9 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-secondary)]"><option>All statuses</option>{statuses.map((status) => <option key={status}>{status}</option>)}</select>}
            <button type="button" onClick={() => downloadCsv(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-demo.csv`, config.headers, filtered)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-main)] px-3 text-[12px]"><Download className="h-3.5 w-3.5" /><span className="hidden sm:inline">Export CSV</span></button>
          </div>
        </div>
        <div className="overflow-x-auto thin-scrollbar">
          <table className="w-full min-w-[850px] text-left">
            <thead className="bg-[var(--bg-secondary)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]"><tr>{config.headers.map((header) => <th key={header} className="px-4 py-3 font-semibold"><button type="button" disabled={header === "Action"} onClick={() => toggleSort(header)} className={`inline-flex items-center gap-1 ${header !== "Action" ? "hover:text-[var(--text-primary)]" : "cursor-default"}`}>{header}{sortColumn === header && <span aria-label={sortDirection === "asc" ? "ascending" : "descending"}>{sortDirection === "asc" ? "↑" : "↓"}</span>}</button></th>)}</tr></thead>
            <tbody>{filtered.map((row) => <tr key={row[0]} className="border-t border-[var(--border-subtle)] text-[12px]">{row.map((cell, index) => <td key={`${row[0]}-${index}`} className={`px-4 py-3 ${index === 0 ? "font-semibold" : "text-[var(--text-secondary)]"} ${index === row.length - 1 ? "!text-[var(--gold-primary)]" : ""}`}>{index === row.length - 1 ? <button type="button" onClick={() => setSelectedRecord(row)} className="font-semibold">{cell}</button> : statuses.includes(cell) ? <StatusBadge value={cell} /> : cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-[var(--border-main)] px-4 py-3 text-[11px] text-[var(--text-muted)]"><span>{filtered.length} demo records shown</span><span>Replace with authorized API data for production</span></div>
      </section>
      {selectedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedRecord(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="admin-record-title" className="w-full max-w-lg rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-main)] px-4 py-3"><div><h2 id="admin-record-title" className="text-[14px] font-bold">Record details</h2><p className="text-[10px] text-[var(--text-muted)]">Read-only demonstration data</p></div><button type="button" onClick={() => setSelectedRecord(null)} aria-label="Close dialog" className="rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]">Close</button></div>
            <dl className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">{config.headers.slice(0, selectedRecord.length).map((header, index) => <div key={header} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3"><dt className="text-[10px] text-[var(--text-muted)]">{header}</dt><dd className="mt-1 break-words text-[12px] font-semibold">{selectedRecord[index]}</dd></div>)}</dl>
            <div className="border-t border-[var(--border-main)] px-4 py-3 text-right"><button type="button" onClick={() => setSelectedRecord(null)} className="h-9 rounded-lg bg-[var(--gold-primary)] px-4 text-[12px] font-bold text-[#111318]">Done</button></div>
          </section>
        </div>
      )}
    </div>
  );
}

export const AdminDashboard: React.FC = () => {
  const [active, setActive] = useState("Overview");
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");

  const selectItem = (label: string) => {
    setActive(label);
    setMobileOpen(false);
  };

  const toggleGroup = (groupTitle: string) => {
    setCollapsedGroups((groups) => groups.includes(groupTitle)
      ? groups.filter((group) => group !== groupTitle)
      : [...groups, groupTitle]);
  };

  const searchMatches = navGroups.flatMap((group) => group.items)
    .filter((item) => item.label.toLowerCase().includes(globalSearch.trim().toLowerCase()))
    .slice(0, 6);

  const Sidebar = (
    <aside className={`h-full shrink-0 border-r border-[var(--border-main)] bg-[var(--bg-secondary)] transition-[width] ${collapsed ? "w-[72px]" : "w-[232px]"} hidden md:flex flex-col`}>
      <div className="flex h-16 items-center gap-2 border-b border-[var(--border-main)] px-4">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[var(--gold-border)] bg-[var(--gold-tint)] text-[14px] font-bold text-[var(--gold-primary)]">P</div>
        {!collapsed && <div><div className="text-[13px] font-bold">PalOption</div><div className="text-[10px] uppercase tracking-[0.16em] text-[var(--gold-primary)]">Administration</div></div>}
      </div>
      <nav className="thin-scrollbar flex-1 overflow-y-auto px-2 py-3" aria-label="Administration navigation">
        {navGroups.map((group) => (
          <div key={group.title} className="mb-3">
            {!collapsed && <button type="button" onClick={() => toggleGroup(group.title)} aria-expanded={!collapsedGroups.includes(group.title)} className="flex w-full items-center justify-between px-2 pb-1 text-left text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)] hover:text-[var(--text-primary)]">{group.title}<ChevronDown className={`h-3 w-3 transition-transform ${collapsedGroups.includes(group.title) ? "-rotate-90" : ""}`} /></button>}
            {!collapsedGroups.includes(group.title) && group.items.map((item) => {
              const Icon = item.icon;
              const selected = active === item.label;
              return (
                <button key={item.label} type="button" title={collapsed ? item.label : undefined} onClick={() => selectItem(item.label)} className={`mb-0.5 flex h-9 w-full items-center rounded-lg text-[12px] transition-colors ${collapsed ? "justify-center px-0" : "gap-2.5 px-2.5"} ${selected ? "bg-[var(--gold-tint)] text-[var(--gold-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"}`}>
                  <Icon className="h-4 w-4 shrink-0" /><span className={collapsed ? "hidden" : "truncate"}>{item.label}</span>{!collapsed && item.badge && <span className="ml-auto rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[9px] text-[var(--text-muted)]">{item.badge}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <button type="button" onClick={() => setCollapsed((v) => !v)} className="mx-3 mb-3 flex h-9 items-center justify-center rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>{collapsed ? <ChevronRight className="h-4 w-4" /> : <><ChevronLeft className="h-4 w-4" /><span className="ml-2 text-[11px]">Collapse</span></>}</button>
    </aside>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-main)] text-[var(--text-primary)]">
      {Sidebar}

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button type="button" aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="absolute inset-0 bg-black/60" />
          <aside className="absolute inset-y-0 left-0 flex w-[280px] flex-col border-r border-[var(--border-main)] bg-[var(--bg-secondary)]">
            <div className="flex h-16 items-center justify-between border-b border-[var(--border-main)] px-4"><div className="flex items-center gap-2"><div className="grid h-9 w-9 place-items-center rounded-lg border border-[var(--gold-border)] bg-[var(--gold-tint)] text-[14px] font-bold text-[var(--gold-primary)]">P</div><span className="font-bold">PalOption Admin</span></div><button type="button" onClick={() => setMobileOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button></div>
            <nav className="thin-scrollbar flex-1 overflow-y-auto px-3 py-3">{navGroups.map((group) => <div key={group.title} className="mb-3"><button type="button" onClick={() => toggleGroup(group.title)} aria-expanded={!collapsedGroups.includes(group.title)} className="flex w-full items-center justify-between px-2 pb-1 text-left text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">{group.title}<ChevronDown className={`h-3 w-3 transition-transform ${collapsedGroups.includes(group.title) ? "-rotate-90" : ""}`} /></button>{!collapsedGroups.includes(group.title) && group.items.map((item) => { const Icon = item.icon; return <button key={item.label} type="button" onClick={() => selectItem(item.label)} className={`mb-0.5 flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-[12px] ${active === item.label ? "bg-[var(--gold-tint)] text-[var(--gold-primary)]" : "text-[var(--text-secondary)]"}`}><Icon className="h-4 w-4" />{item.label}{item.badge && <span className="ml-auto rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[9px] text-[var(--text-muted)]">{item.badge}</span>}</button>; })}</div>)}</nav>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-main)] bg-[var(--bg-secondary)] px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="md:hidden" aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
            <div className="min-w-0"><div className="text-[10px] text-[var(--text-muted)]">Administration / Operations</div><h1 className="truncate text-[15px] font-bold">{active}</h1></div>
          </div>
          <div className="flex items-center gap-2">
            <label className="relative hidden lg:block"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" /><input value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && searchMatches[0]) { selectItem(searchMatches[0].label); setGlobalSearch(""); } }} placeholder="Search admin sections" className="h-9 w-64 rounded-lg border border-[var(--border-main)] bg-[var(--bg-input)] pl-9 pr-3 text-[12px] outline-none focus:border-[var(--gold-border)]" />{globalSearch.trim() && <div className="absolute left-0 right-0 top-full z-40 mt-2 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-1.5 shadow-xl">{searchMatches.length ? searchMatches.map((item) => <button key={item.label} type="button" onClick={() => { selectItem(item.label); setGlobalSearch(""); }} className="w-full rounded-lg px-3 py-2 text-left text-[11px] hover:bg-[var(--bg-elevated)]">{item.label}</button>) : <div className="px-3 py-2 text-[11px] text-[var(--text-muted)]">No matching sections</div>}</div>}</label>
            <div className="relative">
              <button type="button" onClick={() => setNotificationsOpen((v) => !v)} className="relative grid h-9 w-9 place-items-center rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)]" aria-label="Notifications"><Bell className="h-4 w-4" /><span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--danger)]" /></button>
              {notificationsOpen && <div className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-2 shadow-xl"><div className="px-2 py-2 text-[12px] font-bold">Notifications</div>{[["Withdrawal request pending", "Withdrawals"], ["Market provider recovered", "Market Status"], ["New support ticket assigned", "Support Tickets"]].map(([message, page]) => <button key={message} type="button" onClick={() => { selectItem(page); setNotificationsOpen(false); }} className="w-full rounded-lg px-2 py-2 text-left text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]">{message}</button>)}</div>}
            </div>
            <div className="relative">
              <button type="button" onClick={() => setProfileOpen((v) => !v)} className="flex h-9 items-center gap-2 rounded-lg border border-[var(--border-main)] px-2"><span className="grid h-6 w-6 place-items-center rounded-md bg-[var(--gold-primary)] text-[10px] font-bold text-[#111318]">AM</span><span className="hidden text-left sm:block"><span className="block text-[11px] font-semibold">Alex Morgan</span><span className="block text-[9px] text-[var(--text-muted)]">Super Admin</span></span><ChevronDown className="h-3 w-3 text-[var(--text-muted)]" /></button>
              {profileOpen && <div className="absolute right-0 z-40 mt-2 w-44 rounded-xl border border-[var(--border-main)] bg-[var(--bg-card)] p-1.5 shadow-xl"><button type="button" onClick={() => { selectItem("System Settings"); setProfileOpen(false); }} className="w-full rounded-lg px-3 py-2 text-left text-[12px] hover:bg-[var(--bg-elevated)]">Profile settings</button><button type="button" className="w-full rounded-lg px-3 py-2 text-left text-[12px] text-[var(--danger)] hover:bg-[var(--bg-elevated)]" onClick={() => { window.location.href = "/"; }}>Return to terminal</button></div>}
            </div>
          </div>
        </header>

        <main className="thin-scrollbar flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div><div className="text-[10px] text-[var(--text-muted)]">Wednesday, December 9</div><h2 className="text-[20px] font-bold">{active}</h2></div>
            {active === "Overview" && <span className="inline-flex h-9 items-center rounded-lg border border-[var(--border-main)] px-3 text-[12px] text-[var(--text-secondary)]">Last 30 days · demo snapshot</span>}
          </div>
          {active === "Overview" ? <Overview /> : <DataView title={active} />}
        </main>
      </div>
    </div>
  );
};
