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
import { supabase } from "../lib/supabase";
import type { Session, User as SupabaseUser } from "@supabase/supabase-js";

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
  authLoading: boolean;
  logout: () => Promise<void>;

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
  updateUser: (patch: Partial<UserProfile>) => Promise<void>;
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
  const [activePage, setActivePage] = useState<AppPage>("trade");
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
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [backendSettingsLoaded, setBackendSettingsLoaded] = useState(false);
  const [backendLimitsLoaded, setBackendLimitsLoaded] = useState(false);

  const [accountType, setAccountType] = useState<AccountType>(() =>
    "real"
  );
  const [platformMode, setPlatformMode] = useState<PlatformMode>("PalOption Trader");
  const [demoBalance, setDemoBalance] = useState<number>(0);
  const [realBalance, setRealBalance] = useState<number>(0);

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

  const [tradingMode, setTradingMode] = useState<TradingMode>("MANUAL");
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

  const [positions, setPositions] = useState<Position[]>([]);
  const positionsRef = useRef<Position[]>(positions);
  positionsRef.current = positions;

  const demoBalanceRef = useRef<number>(demoBalance);
  demoBalanceRef.current = demoBalance;
  const realBalanceRef = useRef<number>(realBalance);
  realBalanceRef.current = realBalance;

  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [user, setUser] = useState<UserProfile>({
    name: "",
    email: "",
    maskedEmail: "",
    country: "",
    currency: "USD",
    phone: "",
    twoFactorEnabled: false,
    kycStatus: "Unverified",
    referralCode: "",
  });

  const [limits, setLimits] = useState<ResponsibleLimits>({
    dailyStakeLimit: 0,
    dailyLossLimit: 0,
    sessionTimeLimitMins: 0,
    selfExclusionUntil: null,
    enabled: false,
  });

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    for (const key of [
      "paloption_account_type",
      "paloption_demo_balance",
      "paloption_real_balance",
      "paloption_positions",
      "paloption_transactions",
      "paloption_user",
      "paloption_limits",
    ]) {
      window.localStorage.removeItem(key);
    }
  }, []);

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
    } catch {
      // ignore storage quota errors
    }
  }, [soundEnabled, language]);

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

  const loadAuthenticatedProfile = useCallback(async (authUser: SupabaseUser) => {
    if (!supabase) return;
    setAuthUserId(authUser.id);
    const { data, error } = await supabase
      .from("profiles")
      .select("display_name, country, currency, phone, referral_code")
      .eq("id", authUser.id)
      .maybeSingle();

    if (error) {
      pushToast({
        title: "Profile could not be loaded",
        description: error.message,
        variant: "danger",
      });
      return;
    }

    const email = authUser.email ?? "";
    const [emailName, emailDomain] = email.split("@");
    const maskedEmail = emailName && emailDomain
      ? `${emailName.slice(0, 2)}***@${emailDomain}`
      : "";
    const metadataName = authUser.user_metadata?.full_name;
    const profileName = data?.display_name || (typeof metadataName === "string" ? metadataName : "");
    setUser({
      name: profileName,
      email,
      maskedEmail,
      country: data?.country ?? "",
      currency: data?.currency ?? "USD",
      phone: data?.phone ?? "",
      twoFactorEnabled: false,
      kycStatus: "Unverified",
      referralCode: data?.referral_code ?? "",
    });

    const [
      settingsResult,
      accountsResult,
      positionsResult,
      transactionsResult,
      notificationsResult,
      limitsResult,
      messagesResult,
    ] = await Promise.all([
      supabase.from("user_settings").select("*").eq("user_id", authUser.id).maybeSingle(),
      supabase.from("trading_accounts").select("*").eq("user_id", authUser.id),
      supabase.from("trade_positions").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }).limit(120),
      supabase.from("account_transactions").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }).limit(120),
      supabase.from("notifications").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }).limit(100),
      supabase.from("responsible_trading_limits").select("*").eq("user_id", authUser.id).maybeSingle(),
      supabase.from("support_messages").select("*").eq("user_id", authUser.id).order("created_at", { ascending: true }).limit(300),
    ]);

    const accountTypeById = new Map<string, AccountType>();
    if (accountsResult.error) {
      pushToast({ title: "Accounts could not be loaded", description: accountsResult.error.message, variant: "danger" });
    } else {
      for (const account of accountsResult.data ?? []) {
        const type = account.account_type === "demo" ? "demo" : "real";
        accountTypeById.set(account.id, type);
        if (type === "real") setRealBalance(Number(account.balance));
      }
      setDemoBalance(0);
    }

    if (settingsResult.error) {
      pushToast({ title: "Preferences could not be loaded", description: settingsResult.error.message, variant: "danger" });
    } else if (settingsResult.data) {
      const settings = settingsResult.data;
      if (settings.theme === "light" || settings.theme === "dark") setThemeState(settings.theme);
      setSoundEnabled(Boolean(settings.sound_enabled));
      if (["EN", "FR", "ES", "DE"].includes(settings.language)) setLanguage(settings.language as LanguageCode);
      setAccountType(settings.selected_account === "demo" ? "demo" : "real");
      if (settings.chart_style === "line" || settings.chart_style === "candle" || settings.chart_style === "area") {
        setChartStyle(settings.chart_style);
      }
      if (["1T", "1m", "5m", "15m", "1h"].includes(settings.timeframe)) {
        setTimeframe(settings.timeframe);
      }
      if (
        settings.indicators &&
        typeof settings.indicators === "object" &&
        "sma14" in settings.indicators &&
        "ema9" in settings.indicators &&
        "bollinger" in settings.indicators
      ) {
        setIndicators({
          sma14: Boolean(settings.indicators.sma14),
          ema9: Boolean(settings.indicators.ema9),
          bollinger: Boolean(settings.indicators.bollinger),
        });
      }
    }

    if (positionsResult.error) {
      pushToast({ title: "Trade history could not be loaded", description: positionsResult.error.message, variant: "danger" });
    } else {
      setPositions((positionsResult.data ?? []).map((row): Position => ({
        id: row.id,
        instrumentSymbol: row.instrument_symbol,
        instrumentName: row.instrument_symbol,
        category: row.contract_category,
        direction: row.direction,
        barrierDigit: row.barrier_digit ?? undefined,
        accountType: accountTypeById.get(row.account_id) ?? "real",
        stake: Number(row.stake),
        payout: Number(row.payout),
        returnPct: Number(row.return_pct),
        entryPrice: String(row.entry_price),
        entryDigit: row.entry_digit,
        entryTime: new Date(row.entry_at).getTime(),
        ticksDuration: row.ticks_duration,
        ticksRemaining: row.ticks_remaining,
        exitPrice: row.exit_price === null ? undefined : String(row.exit_price),
        exitDigit: row.exit_digit ?? undefined,
        exitTime: row.exit_at ? new Date(row.exit_at).getTime() : undefined,
        status: row.status,
        profitLoss: Number(row.profit_loss),
        isAuto: row.is_auto,
      })));
    }

    if (transactionsResult.error) {
      pushToast({ title: "Transactions could not be loaded", description: transactionsResult.error.message, variant: "danger" });
    } else {
      setTransactions((transactionsResult.data ?? []).map((row): TransactionRecord => ({
        id: row.id,
        type: row.transaction_type,
        accountType: accountTypeById.get(row.account_id) ?? "real",
        amount: Number(row.amount),
        balanceAfter: Number(row.balance_after),
        method: row.payment_method ?? undefined,
        reference: row.reference,
        status: row.status,
        timestamp: new Date(row.created_at).getTime(),
        description: row.description,
      })));
    }

    if (notificationsResult.error) {
      pushToast({ title: "Notifications could not be loaded", description: notificationsResult.error.message, variant: "danger" });
    } else {
      setNotifications((notificationsResult.data ?? []).map((row): AppNotification => ({
        id: row.id,
        title: row.title,
        message: row.message,
        type: row.type,
        timestamp: new Date(row.created_at).getTime(),
        read: row.is_read,
      })));
    }

    if (limitsResult.error) {
      pushToast({ title: "Trading limits could not be loaded", description: limitsResult.error.message, variant: "danger" });
    } else if (limitsResult.data) {
      const row = limitsResult.data;
      setLimits({
        dailyStakeLimit: Number(row.daily_stake_limit),
        dailyLossLimit: Number(row.daily_loss_limit),
        sessionTimeLimitMins: row.session_time_limit_mins,
        selfExclusionUntil: row.self_exclusion_until ? new Date(row.self_exclusion_until).getTime() : null,
        enabled: row.enabled,
      });
    }
    setBackendLimitsLoaded(!limitsResult.error);

    if (messagesResult.error) {
      pushToast({ title: "Support messages could not be loaded", description: messagesResult.error.message, variant: "danger" });
    } else {
      setChatMessages((messagesResult.data ?? []).map((row): ChatMessage => ({
        id: row.id,
        sender: row.sender,
        author: row.sender === "support" ? "PalOption Support" : profileName,
        text: row.message,
        timestamp: new Date(row.created_at).getTime(),
      })));
    }
    setBackendSettingsLoaded(!settingsResult.error);
  }, [pushToast]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    const applySession = (session: Session | null) => {
      if (!active) return;
      setIsAuthenticated(Boolean(session));
      if (session?.user) {
        void loadAuthenticatedProfile(session.user);
      } else {
        setAuthUserId(null);
        setBackendSettingsLoaded(false);
        setBackendLimitsLoaded(false);
        setUser({
          name: "",
          email: "",
          maskedEmail: "",
          country: "",
          currency: "USD",
          phone: "",
          twoFactorEnabled: false,
          kycStatus: "Unverified",
          referralCode: "",
        });
        setPositions([]);
        positionsRef.current = [];
        setTransactions([]);
        setNotifications([]);
        setChatMessages([]);
        setLimits({
          dailyStakeLimit: 0,
          dailyLossLimit: 0,
          sessionTimeLimitMins: 0,
          selfExclusionUntil: null,
          enabled: false,
        });
        setRealBalance(0);
        realBalanceRef.current = 0;
        setDemoBalance(0);
        demoBalanceRef.current = 0;
        setAccountType("real");
      }
      setAuthLoading(false);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        pushToast({
          title: "Authentication session could not be loaded",
          description: error.message,
          variant: "danger",
        });
        setAuthLoading(false);
        return;
      }
      applySession(data.session);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [loadAuthenticatedProfile, pushToast]);

  useEffect(() => {
    if (!supabase || !authUserId || !backendSettingsLoaded) return;
    let active = true;
    void supabase
      .from("user_settings")
      .update({
        theme,
        sound_enabled: soundEnabled,
        language,
        selected_account: accountType,
        platform_mode: platformMode,
        chart_style: chartStyle,
        timeframe,
        indicators,
      })
      .eq("user_id", authUserId)
      .then(({ error }) => {
        if (active && error) {
          pushToast({
            title: "Preferences could not be saved",
            description: error.message,
            variant: "danger",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [
    authUserId,
    backendSettingsLoaded,
    theme,
    soundEnabled,
    language,
    accountType,
    platformMode,
    chartStyle,
    timeframe,
    indicators,
    pushToast,
  ]);

  useEffect(() => {
    if (!supabase || !authUserId || !backendLimitsLoaded) return;
    let active = true;
    void supabase
      .from("responsible_trading_limits")
      .update({
        enabled: limits.enabled,
        daily_stake_limit: limits.dailyStakeLimit,
        daily_loss_limit: limits.dailyLossLimit,
        session_time_limit_mins: limits.sessionTimeLimitMins,
        self_exclusion_until: limits.selfExclusionUntil
          ? new Date(limits.selfExclusionUntil).toISOString()
          : null,
      })
      .eq("user_id", authUserId)
      .then(({ error }) => {
        if (active && error) {
          pushToast({
            title: "Trading limits could not be saved",
            description: error.message,
            variant: "danger",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [authUserId, backendLimitsLoaded, limits, pushToast]);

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
    (_dir: ContractDirection, _overrideStake?: number, _isAuto = false): boolean => {
      pushToast({
        title: "Trading is unavailable",
        description: "Order entry is paused until a verified live market and broker provider are configured.",
        variant: "danger",
      });
      return false;
    },
    [pushToast]
  );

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
    pushToast({
      title: "Demo accounts are disabled",
      description: "A demo balance cannot be provisioned in the production account.",
      variant: "info",
    });
  }, [pushToast]);

  const depositFunds = useCallback(
    (amount: number, method: string, targetAccount: AccountType) => {
      pushToast({
        title: "Deposits are unavailable",
        description: "No payment provider is configured; no funds have been received.",
        variant: "danger",
      });
    },
    [pushToast]
  );

  const withdrawFunds = useCallback(
    (amount: number, method: string, destination: string) => {
      return { ok: false, error: "Withdrawals are unavailable until a verified payment provider is configured." };
    },
    []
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

  const updateUser = useCallback(async (patch: Partial<UserProfile>) => {
    if (!supabase || !authUserId) {
      throw new Error("You must be signed in to update your profile.");
    }
    if (patch.twoFactorEnabled !== undefined || patch.kycStatus !== undefined) {
      throw new Error("Security and identity verification must be completed through their verified providers.");
    }

    const profilePatch: {
      display_name?: string;
      country?: string;
      currency?: string;
      phone?: string;
    } = {};
    if (patch.name !== undefined) profilePatch.display_name = patch.name.trim();
    if (patch.country !== undefined) profilePatch.country = patch.country.trim();
    if (patch.currency !== undefined) profilePatch.currency = patch.currency;
    if (patch.phone !== undefined) profilePatch.phone = patch.phone.trim();

    if (Object.keys(profilePatch).length > 0) {
      const { data, error } = await supabase
        .from("profiles")
        .update(profilePatch)
        .eq("id", authUserId)
        .select("display_name, country, currency, phone, referral_code")
        .single();
      if (error) throw error;
      setUser((current) => ({
        ...current,
        name: data.display_name,
        country: data.country,
        currency: data.currency,
        phone: data.phone,
        referralCode: data.referral_code,
      }));
    }

    if (patch.email !== undefined && patch.email.trim() !== user.email) {
      const { error } = await supabase.auth.updateUser({ email: patch.email.trim() });
      if (error) throw error;
    }
  }, [authUserId, user.email]);

  const updateLimits = useCallback((patch: Partial<ResponsibleLimits>) => {
    setLimits((prev) => ({ ...prev, ...patch }));
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const markAllNotificationsRead = useCallback(() => {
    if (!supabase || !authUserId) return;
    void supabase
      .from("notifications")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("user_id", authUserId)
      .eq("is_read", false)
      .then(({ error }) => {
        if (error) {
          pushToast({
            title: "Notifications could not be updated",
            description: error.message,
            variant: "danger",
          });
          return;
        }
        setNotifications((prev) => prev.map((notification) => ({ ...notification, read: true })));
      });
  }, [authUserId, pushToast]);

  const sendChatMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (clean.length > 5000) {
      pushToast({ title: "Message too long", description: "Messages must be 5,000 characters or fewer.", variant: "danger" });
      return;
    }
    if (!supabase || !authUserId) {
      pushToast({ title: "Support chat unavailable", description: "Sign in and configure Supabase to send a message.", variant: "danger" });
      return;
    }

    void supabase
      .from("support_messages")
      .insert({ user_id: authUserId, sender: "user", message: clean })
      .select("id, sender, message, created_at")
      .single()
      .then(({ data, error }) => {
        if (error) {
          pushToast({
            title: "Message could not be sent",
            description: error.message,
            variant: "danger",
          });
          return;
        }
        setChatMessages((previous) => [...previous, {
          id: data.id,
          sender: "user",
          author: user.name || "You",
          text: data.message,
          timestamp: new Date(data.created_at).getTime(),
        }]);
      });
  }, [authUserId, pushToast, user.name]);

  const logout = useCallback(async () => {
    if (!supabase) {
      throw new Error("Supabase is not configured. Sign-out is unavailable.");
    }
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setAutoBotRunning(false);
    setDrawerOpen(false);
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
    authLoading,
    logout,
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
