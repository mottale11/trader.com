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
import { INSTRUMENTS } from "../services/marketEngine";
import { soundEngine } from "../utils/sound";
import { TRANSLATIONS } from "../utils/i18n";
import { supabase } from "../lib/supabase";
import type { Session, User as SupabaseUser } from "@supabase/supabase-js";
import { backendRequest, reportClientError } from "../lib/backendApi";

interface ContractQuote {
  stake: number;
  payout: number;
  returnPct: number;
  winProbPct: number;
  valid: boolean;
  reason?: string;
}

interface MarketDataStatus {
  provider: "deriv";
  enabled: boolean;
  status: "disabled" | "connecting" | "live" | "stale" | "disconnected";
  connectedAt: string | null;
  lastTickAt: string | null;
  activeSymbols: number;
  activeSubscriptions: number;
  ticksPerSecond: number;
  reconnectCount: number;
  errorCount: number;
  lastError: string | null;
  distribution: "browser_direct" | "in_process" | "redis_pubsub";
  singleInstanceOnly: boolean;
}

function parseMarketDataStatus(value: unknown): MarketDataStatus | null {
  if (!value || typeof value !== "object") return null;
  const status = value as Partial<MarketDataStatus>;
  if (
    status.provider !== "deriv" ||
    !["disabled", "connecting", "live", "stale", "disconnected"].includes(
      status.status ?? "",
    ) ||
    typeof status.enabled !== "boolean" ||
    typeof status.activeSymbols !== "number" ||
    typeof status.activeSubscriptions !== "number" ||
    typeof status.ticksPerSecond !== "number" ||
    typeof status.reconnectCount !== "number" ||
    typeof status.errorCount !== "number" ||
    (status.connectedAt !== null && typeof status.connectedAt !== "string") ||
    (status.lastTickAt !== null && typeof status.lastTickAt !== "string") ||
    (status.lastError !== null && typeof status.lastError !== "string") ||
    !["browser_direct", "in_process", "redis_pubsub"].includes(status.distribution ?? "") ||
    typeof status.singleInstanceOnly !== "boolean"
  ) {
    return null;
  }
  return status as MarketDataStatus;
}

function isInstrument(value: unknown): value is Instrument {
  if (!value || typeof value !== "object") return false;
  const instrument = value as Record<string, unknown>;
  return (
    typeof instrument.symbol === "string" &&
    typeof instrument.name === "string" &&
    typeof instrument.shortName === "string" &&
    ["Volatility (1s)", "Volatility", "Jump Indices", "Other Synthetic"].includes(
      instrument.category as string,
    ) &&
    typeof instrument.decimals === "number" &&
    Number.isSafeInteger(instrument.decimals) &&
    instrument.decimals >= 0 &&
    instrument.decimals <= 12 &&
    typeof instrument.available === "boolean" &&
    typeof instrument.enabled === "boolean"
  );
}

function parseLiveTick(value: unknown): { symbol: string; tick: TickPoint } | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (
    typeof data.symbol !== "string" ||
    typeof data.price !== "string" ||
    typeof data.epoch !== "number" ||
    !Number.isSafeInteger(data.epoch) ||
    typeof data.receivedAt !== "string" ||
    typeof data.decimals !== "number" ||
    !Number.isSafeInteger(data.decimals) ||
    data.decimals < 0 ||
    data.decimals > 12 ||
    (data.source !== "live" && data.source !== "history")
  ) {
    return null;
  }
  const quote = Number(data.price);
  if (!Number.isFinite(quote) || quote <= 0) return null;
  const formatted = data.price;
  const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
  if (!Number.isInteger(lastDigit)) return null;
  return {
    symbol: data.symbol,
    tick: {
      epoch: data.epoch * 1000,
      quote,
      price: formatted,
      formatted,
      lastDigit,
      receivedAt: data.receivedAt,
      source: data.source,
    },
  };
}

function parseHistoricalTick(value: unknown): TickPoint | null {
  if (!value || typeof value !== "object") return null;
  const tick = value as Partial<TickPoint>;
  if (
    typeof tick.epoch !== "number" ||
    !Number.isSafeInteger(tick.epoch) ||
    typeof tick.quote !== "number" ||
    !Number.isFinite(tick.quote) ||
    typeof tick.price !== "string" ||
    typeof tick.formatted !== "string" ||
    typeof tick.lastDigit !== "number" ||
    !Number.isInteger(tick.lastDigit) ||
    tick.lastDigit < 0 ||
    tick.lastDigit > 9 ||
    typeof tick.receivedAt !== "string" ||
    tick.source !== "history"
  ) {
    return null;
  }
  return tick as TickPoint;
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

  // Market & Chart
  instruments: Instrument[];
  selectedInstrument: Instrument;
  selectInstrument: (symbol: string) => void;
  ticks: TickPoint[];
  allTicksMap: Record<string, TickPoint[]>;
  latestTick: TickPoint | null;
  marketDataStatus: MarketDataStatus;
  orderEntryEnabled: boolean;
  minimumStake: number;
  maximumStake: number;
  tradeSubmitting: boolean;
  refreshTrades: () => Promise<void>;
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

function loadSaved<T>(key: string, fallback: T, legacyKey?: string): T {
  if (typeof window === "undefined") return fallback;
  try {
    let raw = window.localStorage.getItem(key);
    if (raw === null && legacyKey) {
      raw = window.localStorage.getItem(legacyKey);
      if (raw !== null) {
        window.localStorage.setItem(key, raw);
        window.localStorage.removeItem(legacyKey);
      }
    }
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
    loadSaved<ThemeMode>("traderprofx_theme", "dark", "paloption_theme")
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    loadSaved<boolean>("traderprofx_sound", true, "paloption_sound")
  );
  const [language, setLanguage] = useState<LanguageCode>(() =>
    loadSaved<LanguageCode>("traderprofx_lang", "EN", "paloption_lang")
  );
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [backendSettingsLoaded, setBackendSettingsLoaded] = useState(false);
  const [backendLimitsLoaded, setBackendLimitsLoaded] = useState(false);

  const [accountType, setAccountType] = useState<AccountType>("demo");
  const [platformMode, setPlatformMode] = useState<PlatformMode>("Traderprofx Trader");
  const [demoBalance, setDemoBalance] = useState<number>(0);
  const [realBalance, setRealBalance] = useState<number>(0);

  const [instruments, setInstruments] = useState<Instrument[]>(INSTRUMENTS);
  const instrumentsRef = useRef<Instrument[]>(INSTRUMENTS);
  const [selectedSymbol, setSelectedSymbol] = useState("1HZ10V");
  const selectedSymbolRef = useRef(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const [allTicksMap, setAllTicksMap] = useState<Record<string, TickPoint[]>>({});
  const [marketDataStatus, setMarketDataStatus] = useState<MarketDataStatus>({
    provider: "deriv",
    enabled: true,
    status: "connecting",
    connectedAt: null,
    lastTickAt: null,
    activeSymbols: 0,
    activeSubscriptions: 0,
    ticksPerSecond: 0,
    reconnectCount: 0,
    errorCount: 0,
    lastError: null,
    distribution: "browser_direct",
    singleInstanceOnly: false,
  });
  const marketSocketRef = useRef<WebSocket | null>(null);
  const marketAuthenticatedRef = useRef(false);
  const subscribedSymbolRef = useRef<string | null>(null);
  const providerSubscriptionIdsRef = useRef(new Map<string, string>());
  const historyRequestSymbolsRef = useRef(new Map<number, string>());
  const providerRequestIdRef = useRef(0);
  const providerActiveSymbolsRef = useRef(new Set<string>());
  const lastBrowserTickAtRef = useRef<number | null>(null);
  const [orderEntryEnabled, setOrderEntryEnabled] = useState(false);
  const [minimumStake, setMinimumStake] = useState(0.35);
  const [maximumStake, setMaximumStake] = useState(5000);
  const [tradeSubmitting, setTradeSubmitting] = useState(false);
  const tradeSubmitLockRef = useRef(false);
  const previousOpenIdsRef = useRef<Set<string>>(new Set());
  const settlementRequestAtRef = useRef(new Map<string, number>());

  const requestMarketSymbol = useCallback((symbol: string) => {
    const socket = marketSocketRef.current;
    if (!marketAuthenticatedRef.current || socket?.readyState !== WebSocket.OPEN) return;
    const previousSymbol = subscribedSymbolRef.current;
    if (previousSymbol && previousSymbol !== symbol) {
      for (const [requestId, requestedSymbol] of historyRequestSymbolsRef.current) {
        if (requestedSymbol === previousSymbol) historyRequestSymbolsRef.current.delete(requestId);
      }
      const subscriptionId = providerSubscriptionIdsRef.current.get(previousSymbol);
      if (subscriptionId) {
        providerRequestIdRef.current += 1;
        socket.send(JSON.stringify({
          forget: subscriptionId,
          req_id: providerRequestIdRef.current,
        }));
      }
      providerSubscriptionIdsRef.current.delete(previousSymbol);
    }
    if (!symbol) {
      subscribedSymbolRef.current = null;
      return;
    }
    if (previousSymbol === symbol && providerSubscriptionIdsRef.current.has(symbol)) return;
    subscribedSymbolRef.current = symbol;
    providerRequestIdRef.current += 1;
    const historyRequestId = providerRequestIdRef.current;
    historyRequestSymbolsRef.current.set(historyRequestId, symbol);
    socket.send(JSON.stringify({
      ticks_history: symbol,
      count: 240,
      end: "latest",
      style: "ticks",
      req_id: historyRequestId,
    }));
    providerRequestIdRef.current += 1;
    socket.send(JSON.stringify({
      ticks: symbol,
      subscribe: 1,
      req_id: providerRequestIdRef.current,
    }));
  }, []);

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
  const [positions, setPositions] = useState<Position[]>([]);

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
      window.localStorage.setItem("traderprofx_theme", JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem("traderprofx_sound", JSON.stringify(soundEnabled));
      window.localStorage.setItem("traderprofx_lang", JSON.stringify(language));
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
        description: reportClientError("Profile could not be loaded", error, "Your profile is temporarily unavailable. Please try again."),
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
      pushToast({ title: "Accounts could not be loaded", description: reportClientError("Accounts could not be loaded", accountsResult.error, "Your account details are temporarily unavailable."), variant: "danger" });
    } else {
      for (const account of accountsResult.data ?? []) {
        const type = account.account_type === "demo" ? "demo" : "real";
        accountTypeById.set(account.id, type);
        if (type === "real") setRealBalance(Number(account.balance));
        if (type === "demo") setDemoBalance(Number(account.balance));
      }
    }

    if (settingsResult.error) {
      pushToast({ title: "Preferences could not be loaded", description: reportClientError("Preferences could not be loaded", settingsResult.error, "Your preferences are temporarily unavailable."), variant: "danger" });
    } else if (settingsResult.data) {
      const settings = settingsResult.data;
      if (settings.theme === "light" || settings.theme === "dark") setThemeState(settings.theme);
      setSoundEnabled(Boolean(settings.sound_enabled));
      if (["EN", "FR", "ES", "DE"].includes(settings.language)) setLanguage(settings.language as LanguageCode);
      setAccountType(settings.selected_account === "real" ? "real" : "demo");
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
      pushToast({ title: "Trade history could not be loaded", description: reportClientError("Trade history could not be loaded", positionsResult.error, "Your trade history is temporarily unavailable."), variant: "danger" });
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
        expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : undefined,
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
      pushToast({ title: "Transactions could not be loaded", description: reportClientError("Transactions could not be loaded", transactionsResult.error, "Your transaction history is temporarily unavailable."), variant: "danger" });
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
      pushToast({ title: "Notifications could not be loaded", description: reportClientError("Notifications could not be loaded", notificationsResult.error, "Your notifications are temporarily unavailable."), variant: "danger" });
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
      pushToast({ title: "Trading limits could not be loaded", description: reportClientError("Trading limits could not be loaded", limitsResult.error, "Your trading limits are temporarily unavailable."), variant: "danger" });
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
      pushToast({ title: "Support messages could not be loaded", description: reportClientError("Support messages could not be loaded", messagesResult.error, "Your messages are temporarily unavailable."), variant: "danger" });
    } else {
      setChatMessages((messagesResult.data ?? []).map((row): ChatMessage => ({
        id: row.id,
        sender: row.sender,
        author: row.sender === "support" ? "Traderprofx Support" : profileName,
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
        setDemoBalance(0);
        setAccountType("demo");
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
          description: reportClientError("Authentication session could not be loaded", error, "Your session could not be verified. Please sign in again."),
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
            description: reportClientError("Preferences could not be saved", error, "Your preferences could not be saved. Please try again."),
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
            description: reportClientError("Trading limits could not be saved", error, "Your trading limits could not be saved. Please try again."),
            variant: "danger",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [authUserId, backendLimitsLoaded, limits, pushToast]);

  const selectedInstrument = useMemo(
    () =>
      instruments.find((instrument) => instrument.symbol === selectedSymbol) ??
      INSTRUMENTS[0],
    [instruments, selectedSymbol]
  );

  const selectInstrument = useCallback((symbol: string) => {
    const instrument = instruments.find((item) => item.symbol === symbol);
    if (!instrument?.enabled || !instrument.available) return;
    setSelectedSymbol(symbol);
    setDrawings([]);
  }, [instruments]);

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

      if (stake < minimumStake) {
        valid = false;
        reason = `Minimum stake is $${minimumStake.toFixed(2)}`;
      } else if (stake > maximumStake) {
        valid = false;
        reason = `Maximum stake is $${maximumStake.toFixed(2)}`;
      }

      const returnPct = Number(((multiplierFactor - 1) * 100).toFixed(2));
      return { stake, payout, returnPct, winProbPct, valid, reason };
    },
    [stakeAmount, stakeBasis, barrierDigit, minimumStake, maximumStake]
  );

  useEffect(() => {
    if (authLoading) return;
    const supabaseClient = supabase;
    if (!authUserId || !supabaseClient) {
      setMarketDataStatus((previous) => ({
        ...previous,
        status: "disconnected",
        lastError: "Sign in to receive live market data.",
      }));
      return;
    }

    let disposed = false;
    let retryAttempt = 0;
    let reconnectTimer: number | undefined;
    let catalogTimer: number | undefined;
    let healthTimer: number | undefined;
    let socket: WebSocket | null = null;
    let marketCatalog: Instrument[] = [];
    const wsUrl =
      import.meta.env.VITE_DERIV_PUBLIC_WS_URL?.trim() ||
      "wss://api.derivws.com/trading/v1/options/ws/public";

    const updateCatalog = () => {
      const nextInstruments = marketCatalog.map((instrument) => ({
        ...instrument,
        available:
          instrument.available && providerActiveSymbolsRef.current.has(instrument.symbol),
      }));
      instrumentsRef.current = nextInstruments;
      setInstruments(nextInstruments);
      setMarketDataStatus((previous) => ({
        ...previous,
        enabled: true,
        activeSymbols: nextInstruments.filter((instrument) => instrument.available).length,
        activeSubscriptions: providerSubscriptionIdsRef.current.size,
      }));
      const currentSymbol = selectedSymbolRef.current;
      const chosen =
        nextInstruments.find(
          (instrument) =>
            instrument.symbol === currentSymbol && instrument.enabled && instrument.available,
        ) ??
        nextInstruments.find((instrument) => instrument.enabled && instrument.available);
      if (chosen) {
        if (chosen.symbol !== currentSymbol) setSelectedSymbol(chosen.symbol);
        requestMarketSymbol(chosen.symbol);
      } else {
        requestMarketSymbol("");
      }
    };

    const loadMarketControls = async () => {
      const result = await backendRequest<{ instruments: Instrument[] }>("/api/v1/trading/markets");
      if (disposed) return;
      marketCatalog = result.instruments.filter(isInstrument);
      updateCatalog();
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== undefined) return;
      const base = Math.min(1000 * 2 ** Math.min(retryAttempt, 5), 30_000);
      const randomValue = window.crypto.getRandomValues(new Uint32Array(1))[0] / 0xffffffff;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        void connect();
      }, Math.round(base * (0.8 + randomValue * 0.4)));
      retryAttempt += 1;
      setMarketDataStatus((previous) => ({
        ...previous,
        reconnectCount: previous.reconnectCount + 1,
      }));
    };

    const connect = () => {
      if (disposed) return;
      try {
        const connection = new WebSocket(wsUrl);
        socket = connection;
        marketSocketRef.current = connection;

        connection.addEventListener("open", () => {
          marketAuthenticatedRef.current = true;
          retryAttempt = 0;
          lastBrowserTickAtRef.current = null;
          setMarketDataStatus((previous) => ({
            ...previous,
            enabled: true,
            status: "connecting",
            connectedAt: new Date().toISOString(),
            lastError: null,
            distribution: "browser_direct",
            singleInstanceOnly: false,
          }));
          providerRequestIdRef.current += 1;
          connection.send(JSON.stringify({
            active_symbols: "brief",
            req_id: providerRequestIdRef.current,
          }));
          void loadMarketControls().catch((error: unknown) => {
            if (!disposed) {
              setMarketDataStatus((previous) => ({
                ...previous,
                lastError: reportClientError("Market controls could not be loaded", error, "Market controls are temporarily unavailable."),
              }));
            }
          });
          catalogTimer = window.setInterval(() => {
            void loadMarketControls().catch((error: unknown) => {
              if (!disposed) {
                setMarketDataStatus((previous) => ({
                  ...previous,
                  lastError: reportClientError("Market controls could not be refreshed", error, "Market controls are temporarily unavailable."),
                }));
              }
            });
          }, 30_000);
          healthTimer = window.setInterval(() => {
            const lastTickAt = lastBrowserTickAtRef.current;
            setMarketDataStatus((previous) => ({
              ...previous,
              status: !lastTickAt
                ? "connecting"
                : Date.now() - lastTickAt > 5000
                  ? "stale"
                  : "live",
            }));
          }, 1000);
        });

        connection.addEventListener("message", (event) => {
          let message: {
            active_symbols?: unknown[];
            error?: { code?: string; message?: string };
            history?: { prices?: unknown[]; times?: unknown[] };
            msg_type?: string;
            pip_size?: number;
            req_id?: number;
            subscription?: { id?: string };
            tick?: { epoch?: number; quote?: number; symbol?: string };
          };
          try {
            message = JSON.parse(String(event.data)) as typeof message;
          } catch {
            return;
          }

          if (message.error) {
            setMarketDataStatus((previous) => ({
              ...previous,
              lastError: "The live market feed is reconnecting.",
            }));
            reportClientError("Deriv market feed rejected a request", message.error);
            return;
          }

          if (message.msg_type === "active_symbols" && Array.isArray(message.active_symbols)) {
            providerActiveSymbolsRef.current = new Set(
              message.active_symbols
                .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
                .filter((item) => item.exchange_is_open === 1 && item.is_trading_suspended !== 1)
                .map((item) =>
                  typeof item.underlying_symbol === "string"
                    ? item.underlying_symbol
                    : item.symbol,
                )
                .filter((symbol): symbol is string => typeof symbol === "string"),
            );
            updateCatalog();
            return;
          }

          if (message.msg_type === "tick" && message.tick) {
            const { symbol, epoch, quote } = message.tick;
            if (
              typeof symbol !== "string" ||
              !Number.isSafeInteger(epoch) ||
              typeof quote !== "number" ||
              !Number.isFinite(quote) ||
              quote <= 0
            ) return;
            if (symbol !== selectedSymbolRef.current) return;
            const instrument = instrumentsRef.current.find((item) => item.symbol === symbol);
            if (!instrument || !instrument.enabled || !instrument.available) return;
            if (message.subscription?.id) {
              providerSubscriptionIdsRef.current.set(symbol, message.subscription.id);
            }
            const formatted = quote.toFixed(instrument.decimals);
            const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
            if (!Number.isInteger(lastDigit)) return;
            const receivedAt = new Date().toISOString();
            const point: TickPoint = {
              epoch: Number(epoch) * 1000,
              quote,
              price: formatted,
              formatted,
              lastDigit,
              receivedAt,
              source: "live",
            };
            lastBrowserTickAtRef.current = Date.now();
            setMarketDataStatus((previous) => ({
              ...previous,
              status: "live",
              lastTickAt: receivedAt,
              activeSubscriptions: providerSubscriptionIdsRef.current.size,
              lastError: null,
            }));
            setAllTicksMap((previous) => {
              const current = previous[symbol] ?? [];
              const last = current[current.length - 1];
              if (last && point.epoch <= last.epoch) return previous;
              return { ...previous, [symbol]: [...current, point].slice(-1000) };
            });
            return;
          }

          if (message.msg_type === "history" && typeof message.req_id === "number") {
            const symbol = historyRequestSymbolsRef.current.get(message.req_id);
            historyRequestSymbolsRef.current.delete(message.req_id);
            if (
              !symbol ||
              !Array.isArray(message.history?.prices) ||
              !Array.isArray(message.history?.times)
            ) return;
            const instrument = instrumentsRef.current.find((item) => item.symbol === symbol);
            if (!instrument) return;
            const receivedAt = new Date().toISOString();
            const historyTicks: TickPoint[] = [];
            const prices = message.history.prices;
            const times = message.history.times;
            for (let index = 0; index < Math.min(prices.length, times.length); index += 1) {
              const quote = Number(prices[index]);
              const epoch = Number(times[index]);
              if (!Number.isFinite(quote) || quote <= 0 || !Number.isSafeInteger(epoch)) continue;
              const formatted = quote.toFixed(instrument.decimals);
              const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
              if (!Number.isInteger(lastDigit)) continue;
              historyTicks.push({
                epoch: epoch * 1000,
                quote,
                price: formatted,
                formatted,
                lastDigit,
                receivedAt,
                source: "history",
              });
            }
            setAllTicksMap((previous) => {
              const uniqueTicks = new Map<number, TickPoint>();
              for (const tick of previous[symbol] ?? []) uniqueTicks.set(tick.epoch, tick);
              for (const tick of historyTicks) {
                if (!uniqueTicks.has(tick.epoch)) uniqueTicks.set(tick.epoch, tick);
              }
              return {
                ...previous,
                [symbol]: [...uniqueTicks.values()]
                  .sort((left, right) => left.epoch - right.epoch)
                  .slice(-1000),
              };
            });
          }
        });

        connection.addEventListener("close", () => {
          if (marketSocketRef.current === connection) marketSocketRef.current = null;
          marketAuthenticatedRef.current = false;
          subscribedSymbolRef.current = null;
          lastBrowserTickAtRef.current = null;
          providerSubscriptionIdsRef.current.clear();
          historyRequestSymbolsRef.current.clear();
          if (catalogTimer !== undefined) window.clearInterval(catalogTimer);
          if (healthTimer !== undefined) window.clearInterval(healthTimer);
          setMarketDataStatus((previous) => ({
            ...previous,
            status: "disconnected",
            lastError: "Market data connection interrupted.",
          }));
          scheduleReconnect();
        });

        connection.addEventListener("error", () => {
          setMarketDataStatus((previous) => ({
            ...previous,
            status: "disconnected",
            lastError: "Could not connect to the market-data service.",
            errorCount: previous.errorCount + 1,
          }));
          connection.close();
        });
      } catch (error) {
        setMarketDataStatus((previous) => ({
          ...previous,
          status: "disconnected",
          lastError: reportClientError("Market data connection failed", error, "The live market feed is reconnecting."),
        }));
        scheduleReconnect();
      }
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (catalogTimer !== undefined) window.clearInterval(catalogTimer);
      if (healthTimer !== undefined) window.clearInterval(healthTimer);
      marketAuthenticatedRef.current = false;
      subscribedSymbolRef.current = null;
      providerActiveSymbolsRef.current.clear();
      if (socket?.readyState === WebSocket.OPEN) {
        for (const subscriptionId of providerSubscriptionIdsRef.current.values()) {
          providerRequestIdRef.current += 1;
          socket.send(JSON.stringify({ forget: subscriptionId, req_id: providerRequestIdRef.current }));
        }
      }
      providerSubscriptionIdsRef.current.clear();
      historyRequestSymbolsRef.current.clear();
      if (marketSocketRef.current === socket) marketSocketRef.current = null;
      socket?.close();
    };
  }, [authLoading, authUserId, requestMarketSymbol]);

  useEffect(() => {
    requestMarketSymbol(selectedSymbol);
  }, [requestMarketSymbol, selectedSymbol]);

  useEffect(() => {
    if (authLoading || !authUserId) {
      setOrderEntryEnabled(false);
      return;
    }

    let active = true;
    const refreshReadiness = async () => {
      try {
        const status = await backendRequest<{
          orderEntryEnabled: boolean;
          minimumStake?: number;
          maximumStake?: number;
        }>("/api/v1/trading/status");
        if (!active) return;
        setOrderEntryEnabled(status.orderEntryEnabled);
        if (typeof status.minimumStake === "number" && Number.isFinite(status.minimumStake)) {
          setMinimumStake(status.minimumStake);
        }
        if (typeof status.maximumStake === "number" && Number.isFinite(status.maximumStake)) {
          setMaximumStake(status.maximumStake);
        }
      } catch (error: unknown) {
        if (!active) return;
        setOrderEntryEnabled(false);
        reportClientError("Trading readiness could not be verified", error);
      }
    };

    void refreshReadiness();
    const timer = window.setInterval(() => void refreshReadiness(), 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authLoading, authUserId]);

  const currentBalance = accountType === "demo" ? demoBalance : realBalance;

  const refreshTrades = useCallback(async () => {
    if (!authUserId) return;
    const response = await backendRequest<{
      balance: number;
      positions: Array<{
        id: string;
        instrument_symbol: string;
        contract_category: ContractCategory;
        direction: ContractDirection;
        barrier_digit: number | null;
        stake: number | string;
        payout: number | string;
        return_pct: number | string;
        entry_price: number | string;
        entry_digit: number;
        entry_at: string;
        expires_at: string | null;
        account_id: string;
        ticks_duration: number;
        ticks_remaining: number;
        exit_price: number | string | null;
        exit_digit: number | null;
        exit_at: string | null;
        status: "open" | "won" | "lost";
        profit_loss: number | string;
        is_auto: boolean;
      }>;
      transactions: Array<{
        id: string;
        account_id: string;
        transaction_type: TransactionRecord["type"];
        amount: number | string;
        balance_after: number | string;
        payment_method: string | null;
        reference: string;
        status: TransactionRecord["status"];
        created_at: string;
        description: string;
      }>;
      accounts: Array<{ id: string; account_type: AccountType; balance: number | string }>;
      demoBalance: number;
      realBalance: number;
    }>("/api/v1/trades");

    const accountTypeById = new Map(response.accounts.map((account) => [account.id, account.account_type]));

    const nextPositions: Position[] = response.positions.map((row) => ({
      id: row.id,
      instrumentSymbol: row.instrument_symbol,
      instrumentName: row.instrument_symbol,
      category: row.contract_category,
      direction: row.direction,
      barrierDigit: row.barrier_digit ?? undefined,
      accountType: accountTypeById.get(row.account_id) ?? "demo",
      stake: Number(row.stake),
      payout: Number(row.payout),
      returnPct: Number(row.return_pct),
      entryPrice: String(row.entry_price),
      entryDigit: row.entry_digit,
      entryTime: new Date(row.entry_at).getTime(),
      expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : undefined,
      ticksDuration: row.ticks_duration,
      ticksRemaining: row.ticks_remaining,
      exitPrice: row.exit_price === null ? undefined : String(row.exit_price),
      exitDigit: row.exit_digit ?? undefined,
      exitTime: row.exit_at ? new Date(row.exit_at).getTime() : undefined,
      status: row.status,
      profitLoss: Number(row.profit_loss),
      isAuto: row.is_auto,
    }));

    const previouslyOpen = previousOpenIdsRef.current;
    for (const pos of nextPositions) {
      if (previouslyOpen.has(pos.id) && pos.status !== "open") {
        if (pos.status === "won") {
          soundEngine.playWin(soundEnabled);
          pushToast({
            title: "Trade Won",
            description: `${pos.instrumentSymbol} ${pos.direction} · +$${pos.profitLoss.toFixed(2)} USD (digit ${pos.exitDigit ?? "-"})`,
            variant: "success",
          });
        } else {
          soundEngine.playLoss(soundEnabled);
          pushToast({
            title: "Trade Settled",
            description: `${pos.instrumentSymbol} ${pos.direction} · -$${Math.abs(pos.profitLoss).toFixed(2)} USD (digit ${pos.exitDigit ?? "-"})`,
            variant: "danger",
          });
        }
      }
    }
    previousOpenIdsRef.current = new Set(
      nextPositions.filter((p) => p.status === "open").map((p) => p.id),
    );

    setPositions(nextPositions);
    setTransactions(
      response.transactions.map((row) => ({
        id: row.id,
        type: row.transaction_type,
        accountType: accountTypeById.get(row.account_id) ?? "demo",
        amount: Number(row.amount),
        balanceAfter: Number(row.balance_after),
        method: row.payment_method ?? undefined,
        reference: row.reference,
        status: row.status,
        timestamp: new Date(row.created_at).getTime(),
        description: row.description,
      })),
    );
    setRealBalance(Number(response.realBalance ?? 0));
    setDemoBalance(Number(response.demoBalance ?? response.balance ?? 0));
  }, [authUserId, pushToast, soundEnabled]);

  const placeTrade = useCallback(
    (dir: ContractDirection, overrideStake?: number, isAuto = false): boolean => {
      if (currentBalance <= 0) {
        pushToast({
          title: "Deposit required",
          description: accountType === "real"
            ? "Deposit funds into your M-Pesa wallet before placing a real-money trade."
            : "Your demo balance is empty. Reset your demo balance or switch to a funded account before trading.",
          variant: "info",
        });
        return false;
      }
      if (isAuto) {
        pushToast({
          title: "Automated trading is unavailable",
          description: "Automated strategies must be implemented and risk-checked on the server.",
          variant: "danger",
        });
        return false;
      }
      if (!orderEntryEnabled || tradeSubmitLockRef.current || !authUserId) {
        pushToast({
          title: "Trading is temporarily unavailable",
          description: "Please try again shortly.",
          variant: "danger",
        });
        return false;
      }
      if (!supabase) {
        pushToast({
          title: "Trading is temporarily unavailable",
          description: "Please try again shortly.",
          variant: "danger",
        });
        return false;
      }

      tradeSubmitLockRef.current = true;
      setTradeSubmitting(true);
      void (async () => {
        let accepted = false;
        try {
          const result = await backendRequest<{
            positionId: string;
            stake: number;
            payout: number;
            entryPrice: number;
            entryDigit: number;
            balance?: number;
            expiresAt?: string;
          }>("/api/v1/trades", {
            method: "POST",
            headers: { "Idempotency-Key": window.crypto.randomUUID() },
            body: JSON.stringify({
              symbol: selectedSymbol,
              category: contractCategory,
              direction: dir,
              barrierDigit,
              amount: String(overrideStake ?? stakeAmount),
              amountBasis: stakeBasis,
              ticksDuration,
              accountType,
            }),
          });
          accepted = true;
          soundEngine.playOrder(soundEnabled);
          if (typeof result.balance === "number" && Number.isFinite(result.balance)) {
            if (accountType === "real") setRealBalance(result.balance);
            else setDemoBalance(result.balance);
          }
          previousOpenIdsRef.current.add(result.positionId);
          pushToast({
            title: "Trade accepted",
            description: `${dir} · $${Number(result.stake).toFixed(2)} stake · entry digit ${result.entryDigit}.`,
            variant: "success",
          });
          await refreshTrades();
        } catch (error: unknown) {
          if (accepted) {
            pushToast({
              title: "Trade accepted; refresh required",
              description: "The server accepted the order, but account data could not be refreshed.",
              variant: "info",
            });
          } else {
            pushToast({
              title: "Trade was not accepted",
              description: reportClientError("Trade request was not accepted", error, "Your trade could not be placed. Please try again."),
              variant: "danger",
            });
          }
        } finally {
          tradeSubmitLockRef.current = false;
          setTradeSubmitting(false);
        }
      })();
      return true;
    },
    [
      accountType,
      authUserId,
      barrierDigit,
      contractCategory,
      currentBalance,
      orderEntryEnabled,
      pushToast,
      refreshTrades,
      selectedSymbol,
      soundEnabled,
      stakeAmount,
      stakeBasis,
      ticksDuration,
    ]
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
    const windowTicks = ticks.filter((tick) => tick.source === "live").slice(-200);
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
  const openPositionsRef = useRef<Position[]>(openPositions);
  openPositionsRef.current = openPositions;
  const closedPositions = useMemo(
    () => positions.filter((p) => p.status !== "open"),
    [positions]
  );

  useEffect(() => {
    if (!authUserId || openPositions.length === 0) return;
    let refreshing = false;
    const pollSettledTrades = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        await refreshTrades();
        const now = Date.now();
        for (const position of openPositionsRef.current) {
          if (!position.expiresAt || position.expiresAt > now) continue;
          const lastRequestedAt = settlementRequestAtRef.current.get(position.id) ?? 0;
          if (now - lastRequestedAt < 15_000) continue;
          settlementRequestAtRef.current.set(position.id, now);
          void backendRequest(`/api/v1/trades/${encodeURIComponent(position.id)}/settle`, {
            method: "POST",
          }).then(() => refreshTrades()).catch((error: unknown) => {
            reportClientError("Immediate trade settlement failed", error);
          });
        }
        for (const positionId of settlementRequestAtRef.current.keys()) {
          if (!openPositionsRef.current.some((position) => position.id === positionId && position.status === "open")) {
            settlementRequestAtRef.current.delete(positionId);
          }
        }
      } catch (error: unknown) {
        reportClientError("Trade settlement refresh failed", error);
      } finally {
        refreshing = false;
      }
    };

    void pollSettledTrades();
    const timer = window.setInterval(() => void pollSettledTrades(), 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [authUserId, openPositions.length, refreshTrades]);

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
    pushToast({
      title: "Session History Cleared",
      description: "Closed session records have been reset.",
      variant: "info",
    });
  }, [pushToast]);

  const resetDemoBalance = useCallback(() => {
    void backendRequest<{ demoBalance: number }>("/api/v1/trading/demo/reset", { method: "POST" })
      .then((result) => {
        setDemoBalance(result.demoBalance);
        pushToast({ title: "Demo balance reset", description: "Your trial balance is back to $10,000.00.", variant: "success" });
      })
      .catch((error: unknown) => {
        pushToast({ title: "Demo balance could not be reset", description: reportClientError("Demo balance reset failed", error, "Please try again shortly."), variant: "danger" });
      });
  }, [pushToast]);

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
            description: reportClientError("Notification could not be updated", error, "Please try again shortly."),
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
            description: reportClientError("Support message could not be sent", error, "Please try again shortly."),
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
    instruments,
    selectedInstrument,
    selectInstrument,
    ticks,
    allTicksMap,
    latestTick,
    marketDataStatus,
    orderEntryEnabled,
    minimumStake,
    maximumStake,
    tradeSubmitting,
    refreshTrades,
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
