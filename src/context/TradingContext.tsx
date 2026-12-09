import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  AccountType,
  AppNotification,
  AppPage,
  ChartDrawing,
  ChartIndicators,
  ChartStyle,
  ChatMessage,
  ContractCategory,
  ContractDirection,
  DigitStat,
  Instrument,
  LanguageCode,
  PlatformMode,
  Position,
  ResponsibleLimits,
  StakeBasis,
  ThemeMode,
  TickPoint,
  TimeframeOption,
  ToastItem,
  TradingMode,
  TransactionRecord,
  UserProfile,
} from "../types/trading";
import { INSTRUMENTS, marketFeed } from "../services/marketEngine";
import { soundEngine } from "../utils/sound";
import { TRANSLATIONS } from "../utils/i18n";

interface ContractQuote {
  stake: number;
  payout: number;
  returnPct: number;
  winProbPct: number;
  valid: boolean;
  reason?: string;
}

interface TradingContextValue {
  // Navigation & UI
  activePage: AppPage;
  setActivePage: (page: AppPage) => void;
  mobileTab: "trade" | "ai" | "positions";
  setMobileTab: (tab: "trade" | "ai" | "positions") => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  soundEnabled: boolean;
  toggleSound: () => void;
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (typeof TRANSLATIONS)["EN"];
  isAuthenticated: boolean;
  logout: () => void;
  loginDemo: () => void;

  // Account & Platform
  accountType: AccountType;
  setAccountType: (type: AccountType) => void;
  platformMode: PlatformMode;
  setPlatformMode: (mode: PlatformMode) => void;
  demoBalance: number;
  realBalance: number;
  currentBalance: number;
  resetDemoBalance: () => void;
  depositFunds: (amount: number, method: string, account: AccountType) => void;
  withdrawFunds: (amount: number, method: string, destination: string) => { ok: boolean; error?: string };

  // Market & Chart
  instruments: Instrument[];
  selectedInstrument: Instrument;
  selectInstrument: (symbol: string) => void;
  ticks: TickPoint[];
  allTicksMap: Record<string, TickPoint[]>;
  latestTick: TickPoint | null;
  priceDelta: number;
  priceDeltaPct: number;
  digitStats: DigitStat[];
  chartStyle: ChartStyle;
  setChartStyle: (style: ChartStyle) => void;
  timeframe: TimeframeOption;
  setTimeframe: (tf: TimeframeOption) => void;
  indicators: ChartIndicators;
  toggleIndicator: (key: keyof ChartIndicators) => void;
  drawings: ChartDrawing[];
  addDrawing: (drawing: ChartDrawing) => void;
  clearDrawings: () => void;

  // Trading Execution Controls
  tradingMode: TradingMode;
  setTradingMode: (mode: TradingMode) => void;
  contractCategory: ContractCategory;
  setContractCategory: (cat: ContractCategory) => void;
  stakeBasis: StakeBasis;
  setStakeBasis: (basis: StakeBasis) => void;
  stakeAmount: number;
  setStakeAmount: (val: number) => void;
  barrierDigit: number;
  setBarrierDigit: (digit: number) => void;
  ticksDuration: number;
  setTicksDuration: (ticks: number) => void;
  targetProfit: number;
  setTargetProfit: (val: number) => void;
  stopLoss: number;
  setStopLoss: (val: number) => void;
  multiplier: number;
  setMultiplier: (val: number) => void;
  autoBotRunning: boolean;
  autoDirection: ContractDirection;
  setAutoDirection: (dir: ContractDirection) => void;
  startAutoBot: (dir: ContractDirection) => void;
  stopAutoBot: () => void;
  getQuoteForDirection: (dir: ContractDirection) => ContractQuote;
  placeTrade: (dir: ContractDirection, overrideStake?: number, isAuto?: boolean) => boolean;

  // Positions & Session
  positions: Position[];
  openPositions: Position[];
  closedPositions: Position[];
  transactions: TransactionRecord[];
  sessionStats: {
    totalTrades: number;
    wins: number;
    losses: number;
    netPL: number;
  };
  resetSession: () => void;

  // Profile, Limits, Notifications, Chat, Toasts
  user: UserProfile;
  updateUser: (patch: Partial<UserProfile>) => void;
  limits: ResponsibleLimits;
  updateLimits: (patch: Partial<ResponsibleLimits>) => void;
  notifications: AppNotification[];
  unreadCount: number;
  markAllNotificationsRead: () => void;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
  chatMessages: ChatMessage[];
  sendChatMessage: (text: string) => void;
}

const TradingContext = createContext<TradingContextValue | null>(null);

const INITIAL_CLOSED: Position[] = [
  {
    id: "POS-88241",
    instrumentSymbol: "1HZ10V",
    instrumentName: "Volatility 10 (1s) Index",
    category: "even_odd",
    direction: "EVEN",
    accountType: "demo",
    stake: 10,
    payout: 19.52,
    returnPct: 95.22,
    entryPrice: "9254.12",
    entryDigit: 2,
    entryTime: Date.now() - 280000,
    ticksDuration: 1,
    ticksRemaining: 0,
    exitPrice: "9254.48",
    exitDigit: 8,
    exitTime: Date.now() - 279000,
    status: "won",
    profitLoss: 9.52,
  },
  {
    id: "POS-88242",
    instrumentSymbol: "1HZ10V",
    instrumentName: "Volatility 10 (1s) Index",
    category: "even_odd",
    direction: "ODD",
    accountType: "demo",
    stake: 10,
    payout: 19.52,
    returnPct: 95.22,
    entryPrice: "9254.48",
    entryDigit: 8,
    entryTime: Date.now() - 240000,
    ticksDuration: 1,
    ticksRemaining: 0,
    exitPrice: "9254.90",
    exitDigit: 0,
    exitTime: Date.now() - 239000,
    status: "lost",
    profitLoss: -10,
  },
  {
    id: "POS-88243",
    instrumentSymbol: "1HZ10V",
    instrumentName: "Volatility 10 (1s) Index",
    category: "even_odd",
    direction: "EVEN",
    accountType: "demo",
    stake: 20,
    payout: 39.04,
    returnPct: 95.22,
    entryPrice: "9254.90",
    entryDigit: 0,
    entryTime: Date.now() - 200000,
    ticksDuration: 1,
    ticksRemaining: 0,
    exitPrice: "9255.14",
    exitDigit: 4,
    exitTime: Date.now() - 199000,
    status: "won",
    profitLoss: 19.04,
  },
  {
    id: "POS-88244",
    instrumentSymbol: "1HZ10V",
    instrumentName: "Volatility 10 (1s) Index",
    category: "even_odd",
    direction: "ODD",
    accountType: "demo",
    stake: 30,
    payout: 58.56,
    returnPct: 95.22,
    entryPrice: "9255.14",
    entryDigit: 4,
    entryTime: Date.now() - 150000,
    ticksDuration: 1,
    ticksRemaining: 0,
    exitPrice: "9255.36",
    exitDigit: 6,
    exitTime: Date.now() - 149000,
    status: "lost",
    profitLoss: -30,
  },
  {
    id: "POS-88245",
    instrumentSymbol: "1HZ10V",
    instrumentName: "Volatility 10 (1s) Index",
    category: "even_odd",
    direction: "EVEN",
    accountType: "demo",
    stake: 39.52,
    payout: 77.15,
    returnPct: 95.22,
    entryPrice: "9255.36",
    entryDigit: 6,
    entryTime: Date.now() - 110000,
    ticksDuration: 1,
    ticksRemaining: 0,
    exitPrice: "9255.69",
    exitDigit: 9,
    exitTime: Date.now() - 109000,
    status: "lost",
    profitLoss: -39.52,
  },
];

const INITIAL_TRANSACTIONS: TransactionRecord[] = [
  {
    id: "TX-10492",
    type: "demo_reset",
    accountType: "demo",
    amount: 10000,
    balanceAfter: 10000,
    method: "Virtual Credit",
    reference: "DEMO-INIT-01",
    status: "completed",
    timestamp: Date.now() - 3600000,
    description: "Demo Trading Account Provisioned",
  },
  {
    id: "TX-10493",
    type: "trade_payout",
    accountType: "demo",
    amount: 9.52,
    balanceAfter: 10009.52,
    reference: "POS-88241",
    status: "completed",
    timestamp: Date.now() - 279000,
    description: "Even Contract Won · Vol 10 (1s)",
  },
  {
    id: "TX-10494",
    type: "trade_stake",
    accountType: "demo",
    amount: -10,
    balanceAfter: 9999.52,
    reference: "POS-88242",
    status: "completed",
    timestamp: Date.now() - 239000,
    description: "Odd Contract Settled · Vol 10 (1s)",
  },
  {
    id: "TX-10495",
    type: "trade_payout",
    accountType: "demo",
    amount: 19.04,
    balanceAfter: 10018.56,
    reference: "POS-88243",
    status: "completed",
    timestamp: Date.now() - 199000,
    description: "Even Contract Won · Vol 10 (1s)",
  },
  {
    id: "TX-10496",
    type: "trade_stake",
    accountType: "demo",
    amount: -69.52,
    balanceAfter: 9949.04,
    reference: "POS-88245",
    status: "completed",
    timestamp: Date.now() - 109000,
    description: "Session Contract Settlements",
  },
];

const INITIAL_NOTIFICATIONS: AppNotification[] = [
  {
    id: "NTF-1",
    title: "Midnight Gold Terminal Active",
    message: "Your PalOption workspace has been upgraded with high-contrast Midnight Gold precision controls.",
    type: "info",
    timestamp: Date.now() - 600000,
    read: false,
  },
  {
    id: "NTF-2",
    title: "Demo Account Ready",
    message: "Virtual balance of $9,949.04 USD is available for instant strategy testing.",
    type: "success",
    timestamp: Date.now() - 1800000,
    read: false,
  },
];

const INITIAL_CHAT: ChatMessage[] = [
  {
    id: "MSG-1",
    sender: "support",
    author: "PalOption Desk",
    text: "Welcome to PalOption Live Desk. How can our trading specialists assist you today?",
    timestamp: Date.now() - 300000,
  },
];

let uniqueSeq = 0;
function createUniqueId(prefix: string): string {
  uniqueSeq += 1;
  return `${prefix}-${Date.now().toString().slice(-6)}-${uniqueSeq}`;
}

function loadSaved<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const TradingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activePage, setActivePage] = useState<AppPage>("landing");
  const [mobileTab, setMobileTab] = useState<"trade" | "ai" | "positions">("trade");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);

  const [theme, setThemeState] = useState<ThemeMode>(() =>
    loadSaved<ThemeMode>("paloption_theme", "dark")
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    loadSaved<boolean>("paloption_sound", true)
  );
  const [language, setLanguage] = useState<LanguageCode>(() =>
    loadSaved<LanguageCode>("paloption_lang", "EN")
  );
  const [isAuthenticated, setIsAuthenticated] = useState(true);

  const [accountType, setAccountType] = useState<AccountType>(() =>
    loadSaved<AccountType>("paloption_account_type", "demo")
  );
  const [platformMode, setPlatformMode] = useState<PlatformMode>("PalOption Trader");
  const [demoBalance, setDemoBalance] = useState<number>(() =>
    loadSaved<number>("paloption_demo_balance", 9949.04)
  );
  const [realBalance, setRealBalance] = useState<number>(() =>
    loadSaved<number>("paloption_real_balance", 0.0)
  );

  const [selectedSymbol, setSelectedSymbol] = useState("1HZ10V");
  const [allTicksMap, setAllTicksMap] = useState<Record<string, TickPoint[]>>(() => {
    const map: Record<string, TickPoint[]> = {};
    for (const inst of INSTRUMENTS) {
      map[inst.symbol] = marketFeed.getHistory(inst.symbol);
    }
    return map;
  });

  const [chartStyle, setChartStyle] = useState<ChartStyle>("area");
  const [timeframe, setTimeframe] = useState<TimeframeOption>("1T");
  const [indicators, setIndicators] = useState<ChartIndicators>({
    sma14: false,
    ema9: false,
    bollinger: false,
  });
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);

  const [tradingMode, setTradingMode] = useState<TradingMode>("AUTO");
  const [contractCategory, setContractCategory] = useState<ContractCategory>("even_odd");
  const [stakeBasis, setStakeBasis] = useState<StakeBasis>("stake");
  const [stakeAmount, setStakeAmount] = useState<number>(10);
  const [barrierDigit, setBarrierDigit] = useState<number>(5);
  const [ticksDuration, setTicksDuration] = useState<number>(1);
  const [targetProfit, setTargetProfit] = useState<number>(200);
  const [stopLoss, setStopLoss] = useState<number>(999);
  const [multiplier, setMultiplier] = useState<number>(2);

  const [autoBotRunning, setAutoBotRunning] = useState(false);
  const [autoDirection, setAutoDirection] = useState<ContractDirection>("EVEN");
  const autoBaseStakeRef = useRef<number>(10);
  const autoCurrentStakeRef = useRef<number>(10);
  const autoSessionPLRef = useRef<number>(0);

  const [positions, setPositions] = useState<Position[]>(() =>
    loadSaved<Position[]>("paloption_positions", INITIAL_CLOSED)
  );
  const positionsRef = useRef<Position[]>(positions);
  positionsRef.current = positions;

  const demoBalanceRef = useRef<number>(demoBalance);
  demoBalanceRef.current = demoBalance;
  const realBalanceRef = useRef<number>(realBalance);
  realBalanceRef.current = realBalance;

  const [transactions, setTransactions] = useState<TransactionRecord[]>(() =>
    loadSaved<TransactionRecord[]>("paloption_transactions", INITIAL_TRANSACTIONS)
  );
  const [notifications, setNotifications] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [user, setUser] = useState<UserProfile>(() =>
    loadSaved<UserProfile>("paloption_user", {
      name: "Mottale",
      email: "modevkenya37@gmail.com",
      maskedEmail: "mo***37@gmail.com",
      country: "United Kingdom",
      currency: "USD",
      phone: "+44 7700 900412",
      twoFactorEnabled: true,
      kycStatus: "Verified",
      referralCode: "PAL-MOTTALE-88",
    })
  );

  const [limits, setLimits] = useState<ResponsibleLimits>(() =>
    loadSaved<ResponsibleLimits>("paloption_limits", {
      dailyStakeLimit: 5000,
      dailyLossLimit: 1000,
      sessionTimeLimitMins: 120,
      selfExclusionUntil: null,
      enabled: false,
    })
  );

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(INITIAL_CHAT);

  // Persist core user settings
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      window.localStorage.setItem("paloption_theme", JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem("paloption_sound", JSON.stringify(soundEnabled));
      window.localStorage.setItem("paloption_lang", JSON.stringify(language));
      window.localStorage.setItem("paloption_account_type", JSON.stringify(accountType));
      window.localStorage.setItem("paloption_demo_balance", JSON.stringify(demoBalance));
      window.localStorage.setItem("paloption_real_balance", JSON.stringify(realBalance));
      window.localStorage.setItem("paloption_positions", JSON.stringify(positions.slice(0, 120)));
      window.localStorage.setItem("paloption_transactions", JSON.stringify(transactions.slice(0, 120)));
      window.localStorage.setItem("paloption_user", JSON.stringify(user));
      window.localStorage.setItem("paloption_limits", JSON.stringify(limits));
    } catch {
      // ignore storage quota errors
    }
  }, [soundEnabled, language, accountType, demoBalance, realBalance, positions, transactions, user, limits]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, "id">) => {
    const id = createUniqueId("TST");
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const selectedInstrument = useMemo(
    () => INSTRUMENTS.find((i) => i.symbol === selectedSymbol) ?? INSTRUMENTS[0],
    [selectedSymbol]
  );

  const selectInstrument = useCallback((symbol: string) => {
    setSelectedSymbol(symbol);
    marketFeed.setActiveSymbol(symbol);
    setDrawings([]);
  }, []);

  // Contract quote calculator
  const getQuoteForDirection = useCallback(
    (dir: ContractDirection): ContractQuote => {
      const cleanInput = Number.isFinite(stakeAmount) ? Math.max(0, stakeAmount) : 0;
      let multiplierFactor = 1.9522;
      let winProbPct = 50;
      let valid = true;
      let reason: string | undefined;

      if (dir === "EVEN" || dir === "ODD") {
        multiplierFactor = 1.9522;
        winProbPct = 50;
      } else if (dir === "MATCH") {
        multiplierFactor = 9.9;
        winProbPct = 10;
      } else if (dir === "DIFFER") {
        multiplierFactor = 1.109;
        winProbPct = 90;
      } else if (dir === "OVER") {
        if (barrierDigit >= 9) {
          valid = false;
          reason = "Over 9 has 0% probability";
          multiplierFactor = 0;
          winProbPct = 0;
        } else {
          const p = (9 - barrierDigit) / 10;
          winProbPct = p * 100;
          multiplierFactor = Number((0.952 / p).toFixed(4));
        }
      } else if (dir === "UNDER") {
        if (barrierDigit <= 0) {
          valid = false;
          reason = "Under 0 has 0% probability";
          multiplierFactor = 0;
          winProbPct = 0;
        } else {
          const p = barrierDigit / 10;
          winProbPct = p * 100;
          multiplierFactor = Number((0.952 / p).toFixed(4));
        }
      }

      const stake =
        stakeBasis === "stake"
          ? cleanInput
          : multiplierFactor > 0
          ? Number((cleanInput / multiplierFactor).toFixed(2))
          : 0;
      const payout =
        stakeBasis === "stake"
          ? Number((stake * multiplierFactor).toFixed(2))
          : cleanInput;

      if (stake < 0.35) {
        valid = false;
        reason = "Minimum stake is $0.35";
      } else if (stake > 5000) {
        valid = false;
        reason = "Maximum stake is $5,000.00";
      }

      const returnPct = Number(((multiplierFactor - 1) * 100).toFixed(2));
      return { stake, payout, returnPct, winProbPct, valid, reason };
    },
    [stakeAmount, stakeBasis, barrierDigit]
  );

  const settleTick = useCallback(
    (symbol: string, tick: TickPoint) => {
      const prev = positionsRef.current;
      let changed = false;
      const settledBatch: Position[] = [];

      const nextPositions = prev.map((pos) => {
        if (pos.status !== "open" || pos.instrumentSymbol !== symbol) return pos;
        changed = true;
        const remaining = pos.ticksRemaining - 1;
        if (remaining > 0) {
          return { ...pos, ticksRemaining: remaining };
        }

        const d = tick.lastDigit;
        let won = false;
        if (pos.direction === "EVEN") won = d % 2 === 0;
        else if (pos.direction === "ODD") won = d % 2 !== 0;
        else if (pos.direction === "MATCH") won = d === (pos.barrierDigit ?? 0);
        else if (pos.direction === "DIFFER") won = d !== (pos.barrierDigit ?? 0);
        else if (pos.direction === "OVER") won = d > (pos.barrierDigit ?? 4);
        else if (pos.direction === "UNDER") won = d < (pos.barrierDigit ?? 5);

        const profitLoss = won
          ? Number((pos.payout - pos.stake).toFixed(2))
          : -pos.stake;

        const closedPos: Position = {
          ...pos,
          ticksRemaining: 0,
          exitPrice: tick.formatted,
          exitDigit: d,
          exitTime: tick.epoch,
          status: won ? "won" : "lost",
          profitLoss,
        };
        settledBatch.push(closedPos);
        return closedPos;
      });

      if (!changed) return;

      positionsRef.current = nextPositions;
      setPositions(nextPositions);

      if (settledBatch.length === 0) return;

      let demoPayoutTotal = 0;
      let realPayoutTotal = 0;
      const newTxRecords: TransactionRecord[] = [];

      for (const settled of settledBatch) {
        const isWin = settled.status === "won";
        if (isWin) {
          soundEngine.playWin(soundEnabled);
          if (settled.accountType === "demo") {
            demoPayoutTotal += settled.payout;
          } else {
            realPayoutTotal += settled.payout;
          }
        } else {
          soundEngine.playLoss(soundEnabled);
        }

        newTxRecords.unshift({
          id: createUniqueId("TX"),
          type: isWin ? "trade_payout" : "trade_stake",
          accountType: settled.accountType,
          amount: isWin ? settled.payout : -settled.stake,
          balanceAfter: 0,
          reference: settled.id,
          status: "completed",
          timestamp: Date.now(),
          description: `${settled.direction} ${isWin ? "Won" : "Lost"} · ${settled.instrumentName}`,
        });

        if (!settled.isAuto) {
          pushToast({
            title: isWin
              ? `Won +$${settled.profitLoss.toFixed(2)}`
              : `Lost -$${settled.stake.toFixed(2)}`,
            description: `${settled.direction} · Exit digit ${settled.exitDigit} (${settled.exitPrice})`,
            variant: isWin ? "success" : "danger",
          });
        }

        if (settled.isAuto) {
          autoSessionPLRef.current = Number(
            (autoSessionPLRef.current + settled.profitLoss).toFixed(2)
          );
          if (isWin) {
            autoCurrentStakeRef.current = autoBaseStakeRef.current;
          } else {
            const nextStake = Number(
              (autoCurrentStakeRef.current * Math.max(1, multiplier)).toFixed(2)
            );
            autoCurrentStakeRef.current = Math.min(5000, nextStake);
          }

          if (autoSessionPLRef.current >= targetProfit) {
            setAutoBotRunning(false);
            pushToast({
              title: "Target Profit Reached",
              description: `Auto session stopped at +$${autoSessionPLRef.current.toFixed(2)}`,
              variant: "success",
            });
          } else if (autoSessionPLRef.current <= -Math.abs(stopLoss)) {
            setAutoBotRunning(false);
            pushToast({
              title: "Stop Loss Triggered",
              description: `Auto session stopped at -$${Math.abs(autoSessionPLRef.current).toFixed(2)}`,
              variant: "danger",
            });
          }
        }
      }

      if (demoPayoutTotal > 0) {
        const nextDemo = Number((demoBalanceRef.current + demoPayoutTotal).toFixed(2));
        demoBalanceRef.current = nextDemo;
        setDemoBalance(nextDemo);
      }
      if (realPayoutTotal > 0) {
        const nextReal = Number((realBalanceRef.current + realPayoutTotal).toFixed(2));
        realBalanceRef.current = nextReal;
        setRealBalance(nextReal);
      }
      if (newTxRecords.length > 0) {
        setTransactions((txs) => [...newTxRecords, ...txs]);
      }
    },
    [soundEnabled, pushToast, multiplier, targetProfit, stopLoss]
  );

  // Subscribe to market feed
  useEffect(() => {
    const unsub = marketFeed.subscribe((symbol, nextTicks) => {
      setAllTicksMap((prev) => ({
        ...prev,
        [symbol]: nextTicks,
      }));
      const newest = nextTicks[nextTicks.length - 1];
      if (newest) {
        settleTick(symbol, newest);
      }
    });
    return unsub;
  }, [settleTick]);

  const currentBalance = accountType === "demo" ? demoBalance : realBalance;

  const placeTrade = useCallback(
    (dir: ContractDirection, overrideStake?: number, isAuto = false): boolean => {
      if (limits.enabled && limits.selfExclusionUntil && Date.now() < limits.selfExclusionUntil) {
        pushToast({
          title: "Trading Paused (Self-Exclusion)",
          description: "Responsible Trading cool-off period is active.",
          variant: "danger",
        });
        return false;
      }

      const quote = getQuoteForDirection(dir);
      const effectiveStake = overrideStake !== undefined ? overrideStake : quote.stake;
      const ratio = quote.stake > 0 ? quote.payout / quote.stake : 1.9522;
      const effectivePayout = Number((effectiveStake * ratio).toFixed(2));

      if (!quote.valid && overrideStake === undefined) {
        pushToast({
          title: "Invalid Order",
          description: quote.reason ?? "Check stake and barrier parameters.",
          variant: "danger",
        });
        return false;
      }

      if (effectiveStake < 0.35 || effectiveStake > 5000) {
        pushToast({
          title: "Stake Out of Range",
          description: "Stake must be between $0.35 and $5,000.00",
          variant: "danger",
        });
        return false;
      }

      const bal = accountType === "demo" ? demoBalance : realBalance;
      if (effectiveStake > bal) {
        if (isAuto) setAutoBotRunning(false);
        pushToast({
          title: "Insufficient Balance",
          description: `Available ${accountType} balance is $${bal.toFixed(2)}.`,
          variant: "danger",
        });
        return false;
      }

      if (limits.enabled) {
        const todayStart = new Date().setHours(0, 0, 0, 0);
        const todayStaked = positions
          .filter((p) => p.entryTime >= todayStart)
          .reduce((acc, p) => acc + p.stake, 0);
        if (todayStaked + effectiveStake > limits.dailyStakeLimit) {
          if (isAuto) setAutoBotRunning(false);
          pushToast({
            title: "Daily Stake Limit Reached",
            description: `Configured limit: $${limits.dailyStakeLimit.toFixed(2)}`,
            variant: "danger",
          });
          return false;
        }
      }

      const hist = allTicksMap[selectedInstrument.symbol] ?? [];
      const currentTick = hist[hist.length - 1];
      if (!currentTick) return false;

      if (accountType === "demo") {
        const nextDemo = Number((demoBalanceRef.current - effectiveStake).toFixed(2));
        demoBalanceRef.current = nextDemo;
        setDemoBalance(nextDemo);
      } else {
        const nextReal = Number((realBalanceRef.current - effectiveStake).toFixed(2));
        realBalanceRef.current = nextReal;
        setRealBalance(nextReal);
      }

      soundEngine.playOrder(soundEnabled);

      const newPos: Position = {
        id: createUniqueId("POS"),
        instrumentSymbol: selectedInstrument.symbol,
        instrumentName: selectedInstrument.name,
        category: contractCategory,
        direction: dir,
        barrierDigit:
          contractCategory === "match_differ" || contractCategory === "over_under"
            ? barrierDigit
            : undefined,
        accountType,
        stake: effectiveStake,
        payout: effectivePayout,
        returnPct: quote.returnPct,
        entryPrice: currentTick.formatted,
        entryDigit: currentTick.lastDigit,
        entryTime: Date.now(),
        ticksDuration,
        ticksRemaining: ticksDuration,
        status: "open",
        profitLoss: 0,
        isAuto,
      };

      const nextPositions = [newPos, ...positionsRef.current];
      positionsRef.current = nextPositions;
      setPositions(nextPositions);
      return true;
    },
    [
      limits,
      getQuoteForDirection,
      accountType,
      demoBalance,
      realBalance,
      positions,
      allTicksMap,
      selectedInstrument,
      soundEnabled,
      contractCategory,
      barrierDigit,
      ticksDuration,
      pushToast,
    ]
  );

  // Auto-bot loop: places next trade when no open auto positions exist
  const openCountForAuto = useMemo(
    () => positions.filter((p) => p.status === "open" && p.isAuto).length,
    [positions]
  );

  useEffect(() => {
    if (!autoBotRunning) return;
    if (openCountForAuto > 0) return;

    const timer = window.setTimeout(() => {
      const ok = placeTrade(autoDirection, autoCurrentStakeRef.current, true);
      if (!ok) {
        setAutoBotRunning(false);
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [autoBotRunning, openCountForAuto, autoDirection, placeTrade]);

  const startAutoBot = useCallback(
    (dir: ContractDirection) => {
      const quote = getQuoteForDirection(dir);
      if (!quote.valid) {
        pushToast({
          title: "Cannot Start Auto Trade",
          description: quote.reason ?? "Invalid contract configuration",
          variant: "danger",
        });
        return;
      }
      autoBaseStakeRef.current = quote.stake;
      autoCurrentStakeRef.current = quote.stake;
      autoSessionPLRef.current = 0;
      setAutoDirection(dir);
      setAutoBotRunning(true);
      pushToast({
        title: `Auto Strategy Started (${dir})`,
        description: `Base stake $${quote.stake.toFixed(2)} · TP $${targetProfit} · SL $${stopLoss}`,
        variant: "gold",
      });
    },
    [getQuoteForDirection, targetProfit, stopLoss, pushToast]
  );

  const stopAutoBot = useCallback(() => {
    setAutoBotRunning(false);
    pushToast({
      title: "Auto Strategy Stopped",
      description: `Session P/L: ${autoSessionPLRef.current >= 0 ? "+" : ""}$${autoSessionPLRef.current.toFixed(2)}`,
      variant: "info",
    });
  }, [pushToast]);

  const ticks = useMemo(
    () => allTicksMap[selectedSymbol] ?? [],
    [allTicksMap, selectedSymbol]
  );

  const latestTick = ticks.length > 0 ? ticks[ticks.length - 1] : null;
  const firstTick = ticks.length > 0 ? ticks[0] : null;
  const priceDelta =
    latestTick && firstTick ? latestTick.quote - firstTick.quote : 0;
  const priceDeltaPct =
    latestTick && firstTick && firstTick.quote !== 0
      ? (priceDelta / firstTick.quote) * 100
      : 0;

  const digitStats: DigitStat[] = useMemo(() => {
    const windowTicks = ticks.slice(-200);
    const counts = Array(10).fill(0);
    for (const tk of windowTicks) {
      counts[tk.lastDigit] += 1;
    }
    const total = windowTicks.length || 1;
    const pcts = counts.map((c) => Number(((c / total) * 100).toFixed(1)));
    const maxPct = Math.max(...pcts);
    const minPct = Math.min(...pcts);

    return counts.map((count, digit) => ({
      digit,
      count,
      percentage: pcts[digit],
      isHighest: pcts[digit] === maxPct,
      isLowest: pcts[digit] === minPct,
    }));
  }, [ticks]);

  const openPositions = useMemo(
    () => positions.filter((p) => p.status === "open"),
    [positions]
  );
  const closedPositions = useMemo(
    () => positions.filter((p) => p.status !== "open"),
    [positions]
  );

  const sessionStats = useMemo(() => {
    const closed = positions.filter((p) => p.status !== "open");
    const wins = closed.filter((p) => p.status === "won").length;
    const losses = closed.filter((p) => p.status === "lost").length;
    const netPL = Number(
      closed.reduce((acc, p) => acc + p.profitLoss, 0).toFixed(2)
    );
    return {
      totalTrades: closed.length,
      wins,
      losses,
      netPL,
    };
  }, [positions]);

  const resetSession = useCallback(() => {
    setPositions((prev) => prev.filter((p) => p.status === "open"));
    autoSessionPLRef.current = 0;
    pushToast({
      title: "Session History Cleared",
      description: "Closed session records have been reset.",
      variant: "info",
    });
  }, [pushToast]);

  const resetDemoBalance = useCallback(() => {
    demoBalanceRef.current = 10000;
    setDemoBalance(10000);
    setTransactions((prev) => [
      {
        id: createUniqueId("TX"),
        type: "demo_reset",
        accountType: "demo",
        amount: 10000,
        balanceAfter: 10000,
        method: "Virtual Credit",
        reference: "DEMO-RESET",
        status: "completed",
        timestamp: Date.now(),
        description: "Demo Account Balance Reset to $10,000.00",
      },
      ...prev,
    ]);
    pushToast({
      title: "Demo Balance Reset",
      description: "Your virtual balance is now $10,000.00 USD.",
      variant: "gold",
    });
  }, [pushToast]);

  const depositFunds = useCallback(
    (amount: number, method: string, targetAccount: AccountType) => {
      const nextBalance =
        targetAccount === "demo"
          ? Number((demoBalanceRef.current + amount).toFixed(2))
          : Number((realBalanceRef.current + amount).toFixed(2));

      if (targetAccount === "demo") {
        demoBalanceRef.current = nextBalance;
        setDemoBalance(nextBalance);
      } else {
        realBalanceRef.current = nextBalance;
        setRealBalance(nextBalance);
      }

      setTransactions((prev) => [
        {
          id: createUniqueId("DEP"),
          type: "deposit",
          accountType: targetAccount,
          amount,
          balanceAfter: nextBalance,
          method,
          reference: `PAY-${Math.floor(100000 + Math.random() * 900000)}`,
          status: "completed",
          timestamp: Date.now(),
          description:
            targetAccount === "demo"
              ? `Demo Top-Up via ${method}`
              : `Deposit via ${method}`,
        },
        ...prev,
      ]);

      setNotifications((prev) => [
        {
          id: createUniqueId("NTF"),
          title: "Deposit Confirmed",
          message: `$${amount.toFixed(2)} USD credited to your ${targetAccount.toUpperCase()} wallet via ${method}.`,
          type: "success",
          timestamp: Date.now(),
          read: false,
        },
        ...prev,
      ]);

      pushToast({
        title: `Deposit Successful +$${amount.toFixed(2)}`,
        description: `Credited to ${targetAccount.toUpperCase()} account via ${method}`,
        variant: "success",
      });
    },
    [pushToast]
  );

  const withdrawFunds = useCallback(
    (amount: number, method: string, destination: string) => {
      if (amount <= 0) {
        return { ok: false, error: "Enter a valid withdrawal amount." };
      }
      if (amount > realBalanceRef.current) {
        return {
          ok: false,
          error: `Insufficient Real account balance ($${realBalanceRef.current.toFixed(2)} available).`,
        };
      }
      const next = Number((realBalanceRef.current - amount).toFixed(2));
      realBalanceRef.current = next;
      setRealBalance(next);
      setTransactions((prev) => [
        {
          id: createUniqueId("WDR"),
          type: "withdrawal",
          accountType: "real",
          amount: -amount,
          balanceAfter: next,
          method,
          reference: destination,
          status: "pending",
          timestamp: Date.now(),
          description: `Withdrawal to ${method} (${destination})`,
        },
        ...prev,
      ]);
      pushToast({
        title: "Withdrawal Submitted",
        description: `$${amount.toFixed(2)} USD queued for ${method}.`,
        variant: "gold",
      });
      return { ok: true };
    },
    [pushToast]
  );

  const toggleTheme = useCallback(() => {
    setThemeState((t) => (t === "dark" ? "light" : "dark"));
  }, []);

  const setTheme = useCallback((t: ThemeMode) => {
    setThemeState(t);
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((s) => !s);
  }, []);

  const toggleIndicator = useCallback((key: keyof ChartIndicators) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const addDrawing = useCallback((drawing: ChartDrawing) => {
    setDrawings((prev) => [...prev, drawing]);
  }, []);

  const clearDrawings = useCallback(() => {
    setDrawings([]);
  }, []);

  const updateUser = useCallback((patch: Partial<UserProfile>) => {
    setUser((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateLimits = useCallback((patch: Partial<ResponsibleLimits>) => {
    setLimits((prev) => ({ ...prev, ...patch }));
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const sendChatMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const userMsg: ChatMessage = {
      id: createUniqueId("MSG"),
      sender: "user",
      author: user.name,
      text: clean,
      timestamp: Date.now(),
    };
    setChatMessages((prev) => [...prev, userMsg]);

    window.setTimeout(() => {
      const lower = clean.toLowerCase();
      let reply =
        "Thank you for contacting PalOption Support. A specialist has reviewed your request and updated your ticket.";
      if (lower.includes("deposit") || lower.includes("fund")) {
        reply =
          "Instant deposits are supported via M-Pesa, USDT (TRC20/ERC20), and Visa/Mastercard with 0% platform fees. Visit the Deposit page to fund your Real wallet.";
      } else if (lower.includes("withdraw") || lower.includes("payout")) {
        reply =
          "Withdrawals are processed within 15 minutes via M-Pesa or USDT (TRC20) for verified accounts. Ensure your Real account balance covers the requested amount.";
      } else if (lower.includes("auto") || lower.includes("bot") || lower.includes("multiplier")) {
        reply =
          "In AUTO mode, set your Target Profit, Stop Loss, and Martingale Multiplier before clicking your preferred contract direction to run an automated sequence.";
      }
      setChatMessages((prev) => [
        ...prev,
        {
          id: createUniqueId("MSG"),
          sender: "support",
          author: "PalOption Desk",
          text: reply,
          timestamp: Date.now(),
        },
      ]);
    }, 650);
  }, [user.name]);

  const logout = useCallback(() => {
    setAutoBotRunning(false);
    setDrawerOpen(false);
    setIsAuthenticated(false);
  }, []);

  const loginDemo = useCallback(() => {
    setIsAuthenticated(true);
    setActivePage("trade");
  }, []);

  const t = TRANSLATIONS[language];

  const value: TradingContextValue = {
    activePage,
    setActivePage,
    mobileTab,
    setMobileTab,
    drawerOpen,
    setDrawerOpen,
    chatOpen,
    setChatOpen,
    theme,
    toggleTheme,
    setTheme,
    soundEnabled,
    toggleSound,
    language,
    setLanguage,
    t,
    isAuthenticated,
    logout,
    loginDemo,
    accountType,
    setAccountType,
    platformMode,
    setPlatformMode,
    demoBalance,
    realBalance,
    currentBalance,
    resetDemoBalance,
    depositFunds,
    withdrawFunds,
    instruments: INSTRUMENTS,
    selectedInstrument,
    selectInstrument,
    ticks,
    allTicksMap,
    latestTick,
    priceDelta,
    priceDeltaPct,
    digitStats,
    chartStyle,
    setChartStyle,
    timeframe,
    setTimeframe,
    indicators,
    toggleIndicator,
    drawings,
    addDrawing,
    clearDrawings,
    tradingMode,
    setTradingMode,
    contractCategory,
    setContractCategory,
    stakeBasis,
    setStakeBasis,
    stakeAmount,
    setStakeAmount,
    barrierDigit,
    setBarrierDigit,
    ticksDuration,
    setTicksDuration,
    targetProfit,
    setTargetProfit,
    stopLoss,
    setStopLoss,
    multiplier,
    setMultiplier,
    autoBotRunning,
    autoDirection,
    setAutoDirection,
    startAutoBot,
    stopAutoBot,
    getQuoteForDirection,
    placeTrade,
    positions,
    openPositions,
    closedPositions,
    transactions,
    sessionStats,
    resetSession,
    user,
    updateUser,
    limits,
    updateLimits,
    notifications,
    unreadCount,
    markAllNotificationsRead,
    toasts,
    pushToast,
    dismissToast,
    chatMessages,
    sendChatMessage,
  };

  return <TradingContext.Provider value={value}>{children}</TradingContext.Provider>;
};

export function useTrading(): TradingContextValue {
  const ctx = useContext(TradingContext);
  if (!ctx) {
    throw new Error("useTrading must be used within TradingProvider");
  }
  return ctx;
}
