import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import {
  getLatestMarketTick,
  getRedisHealth,
  publishControlUpdate,
} from "./redisClient";

interface AuthenticatedRequest extends Request {
  authUser?: User;
}

const router = Router();
let adminClient: SupabaseClient | null = null;

function getAdminClient() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) return null;
  adminClient = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return adminClient;
}

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const match = /^Bearer\s+(.+)$/i.exec(req.header("authorization") || "");
  if (!match) {
    sendError(res, 401, "Please sign in to continue.");
    return;
  }
  void db.auth
    .getUser(match[1])
    .then(({ data, error }) => {
      if (error || !data.user) {
        sendError(res, 401, "Your session is invalid or expired.");
        return;
      }
      (req as AuthenticatedRequest).authUser = data.user;
      next();
    })
    .catch((error: unknown) => {
      console.error("Trading authentication failed", error);
      sendError(res, 503, "Your session could not be verified.");
    });
}

function currentUser(req: Request) {
  const user = (req as AuthenticatedRequest).authUser;
  if (!user) throw new Error("Authenticated user missing.");
  return user;
}

function requireFinanceAdmin(req: Request, res: Response) {
  if (currentUser(req).app_metadata?.role === "finance_admin") return true;
  sendError(res, 403, "Finance administrator access is required.");
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function asFiniteNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function errorStatus(message: string) {
  if (message.includes("ORDER_ENTRY_DISABLED") || message.includes("SETTLEMENT_WORKER_UNAVAILABLE")) {
    return 503;
  }
  if (message.includes("INSUFFICIENT_BALANCE") || message.includes("_LIMIT_REACHED")) return 409;
  if (message.includes("STALE_MARKET_QUOTE") || message.includes("MARKET_UNAVAILABLE")) return 409;
  if (message.includes("TRADING_ACCOUNT_NOT_FOUND")) return 409;
  if (message.includes("ACCOUNT_SELF_EXCLUDED")) return 403;
  if (
    message.includes("INVALID_TRADE_REQUEST") ||
    message.includes("CONTRACT_CATEGORY_MISMATCH") ||
    message.includes("INVALID_BARRIER") ||
    message.includes("STAKE_OUT_OF_RANGE")
  ) {
    return 400;
  }
  return 503;
}

function errorMessageForUser(rawMessage: string): string {
  if (rawMessage.includes("ORDER_ENTRY_DISABLED")) {
    return "Order entry is currently paused by an administrator.";
  }
  if (rawMessage.includes("SETTLEMENT_WORKER_UNAVAILABLE")) {
    return "The server-side settlement worker is not ready yet. Try again shortly.";
  }
  if (rawMessage.includes("STALE_MARKET_QUOTE")) {
    return "Live market quote is temporarily stale. Waiting for the next Deriv tick.";
  }
  if (rawMessage.includes("MARKET_UNAVAILABLE")) {
    return "This market is currently disabled or closed on Deriv.";
  }
  if (rawMessage.includes("INSUFFICIENT_BALANCE")) {
    return "Insufficient USD trading balance. Fund your account via M-Pesa deposit first.";
  }
  if (rawMessage.includes("DAILY_STAKE_LIMIT_REACHED")) {
    return "Your responsible trading daily stake limit has been reached.";
  }
  if (rawMessage.includes("DAILY_LOSS_LIMIT_REACHED")) {
    return "Your responsible trading daily loss limit has been reached.";
  }
  if (rawMessage.includes("ACCOUNT_SELF_EXCLUDED")) {
    return "Trading is paused due to an active self-exclusion period.";
  }
  if (rawMessage.includes("STAKE_OUT_OF_RANGE")) {
    return "Trade stake is outside the configured minimum or maximum limits.";
  }
  if (rawMessage.includes("INVALID_BARRIER")) {
    return "Selected barrier digit is invalid for this contract type.";
  }
  if (rawMessage.includes("CONTRACT_CATEGORY_MISMATCH") || rawMessage.includes("INVALID_TRADE_REQUEST")) {
    return "The trade request contains invalid contract parameters.";
  }
  return "Trade request could not be accepted.";
}

router.use("/api/v1/trading", requireAuth);
router.use("/api/v1/trades", requireAuth);
router.use("/api/v1/admin/markets", requireAuth);

router.get("/api/v1/trading/status", async (_req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const [settingsResult, workerResult] = await Promise.all([
    db
      .from("market_runtime_settings")
      .select(
        "market_data_enabled,orders_enabled,tick_stale_threshold_ms,minimum_stake,maximum_stake",
      )
      .eq("singleton", true)
      .maybeSingle(),
    db
      .from("market_worker_lease")
      .select("owner_id,expires_at,heartbeat_at")
      .eq("singleton", true)
      .maybeSingle(),
  ]);
  if (settingsResult.error || workerResult.error || !settingsResult.data) {
    console.error("Trading readiness lookup failed", settingsResult.error ?? workerResult.error);
    sendError(res, 503, "Trading readiness could not be verified.");
    return;
  }
  const { data: freshTicks, error: tickError } = await db
    .from("market_latest_ticks")
    .select("symbol,worker_id,received_at")
    .gte(
      "received_at",
      new Date(Date.now() - settingsResult.data.tick_stale_threshold_ms).toISOString(),
    )
    .limit(5);
  if (tickError) {
    console.error("Trading feed readiness lookup failed", tickError.message);
    sendError(res, 503, "Trading readiness could not be verified.");
    return;
  }
  const workerReady = Boolean(
    workerResult.data?.expires_at &&
      Date.parse(workerResult.data.expires_at) > Date.now(),
  );
  const feedFresh = Boolean(
    workerResult.data?.owner_id &&
      (freshTicks ?? []).some((tick) => tick.worker_id === workerResult.data?.owner_id),
  );
  const orderEntryEnabled =
    settingsResult.data.market_data_enabled &&
    settingsResult.data.orders_enabled &&
    workerReady &&
    feedFresh;
  const disabledReason = !settingsResult.data.market_data_enabled
    ? "Market data has been disabled."
    : !settingsResult.data.orders_enabled
      ? "Order entry is paused by an administrator."
      : !workerReady
        ? "The persistent settlement worker is not running."
        : !feedFresh
          ? "The settlement feed has no fresh ticks."
          : null;
  res.json({
    marketDataEnabled: settingsResult.data.market_data_enabled,
    ordersConfigured: settingsResult.data.orders_enabled,
    workerReady,
    feedFresh,
    orderEntryEnabled,
    disabledReason,
    minimumStake: Number(settingsResult.data.minimum_stake),
    maximumStake: Number(settingsResult.data.maximum_stake),
    tickStaleThresholdMs: Number(settingsResult.data.tick_stale_threshold_ms),
    redis: getRedisHealth(),
  });
});

router.get("/api/v1/trading/markets", async (_req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Market catalog is not configured.");
    return;
  }
  const { data: controls, error: controlsError } = await db
    .from("market_instrument_controls")
    .select("symbol,enabled,available")
    .eq("enabled", true)
    .order("symbol");
  if (controlsError) {
    console.error("Market catalog lookup failed", controlsError.message);
    sendError(res, 503, "Market catalog could not be loaded.");
    return;
  }
  const symbols = (controls ?? []).map((control) => control.symbol);
  const [instrumentsResult, ticksResult] = await Promise.all([
    symbols.length
      ? db
          .from("instruments")
          .select("symbol,name,short_name,category,decimals")
          .in("symbol", symbols)
      : Promise.resolve({ data: [], error: null }),
    symbols.length
      ? db
          .from("market_latest_ticks")
          .select("symbol,price,digit,epoch_at,received_at")
          .in("symbol", symbols)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (instrumentsResult.error) {
    console.error("Market instrument lookup failed", instrumentsResult.error.message);
    sendError(res, 503, "Market catalog could not be loaded.");
    return;
  }
  const controlsBySymbol = new Map((controls ?? []).map((control) => [control.symbol, control]));
  const ticksBySymbol = new Map((ticksResult.data ?? []).map((tick) => [tick.symbol, tick]));

  const enriched = await Promise.all(
    (instrumentsResult.data ?? []).map(async (instrument) => {
      const redisTick = await getLatestMarketTick(instrument.symbol);
      const dbTick = ticksBySymbol.get(instrument.symbol);
      return {
        symbol: instrument.symbol,
        name: instrument.name,
        shortName: instrument.short_name,
        category: instrument.category,
        decimals: instrument.decimals,
        enabled: controlsBySymbol.get(instrument.symbol)?.enabled ?? false,
        available: controlsBySymbol.get(instrument.symbol)?.available ?? false,
        latestTick: redisTick
          ? {
              price: redisTick.quote,
              formatted: redisTick.price,
              digit: redisTick.digit,
              receivedAt: redisTick.receivedAt,
            }
          : dbTick
            ? {
                price: Number(dbTick.price),
                formatted: Number(dbTick.price).toFixed(instrument.decimals),
                digit: dbTick.digit,
                receivedAt: dbTick.received_at,
              }
            : null,
      };
    }),
  );

  res.json({ instruments: enriched });
});

router.get("/api/v1/trades", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const userId = currentUser(req).id;
  await db.from("trading_accounts").upsert(
    { user_id: userId, account_type: "real", currency: "USD", balance: 0, initial_balance: 0 },
    { onConflict: "user_id,account_type", ignoreDuplicates: true },
  );
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);

  const [accountsResult, positionsResult, transactionsResult] = await Promise.all([
    db.from("trading_accounts").select("id,account_type,currency,balance").eq("user_id", userId),
    db
      .from("trade_positions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
    db
      .from("account_transactions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);
  const failure = accountsResult.error ?? positionsResult.error ?? transactionsResult.error;
  if (failure) {
    console.error("Server trade history lookup failed", failure.message);
    sendError(res, 503, "Trading positions could not be loaded.");
    return;
  }
  const realAccount = (accountsResult.data ?? []).find((a) => a.account_type === "real");
  res.json({
    balance: Number(realAccount?.balance ?? 0),
    positions: positionsResult.data ?? [],
    transactions: transactionsResult.data ?? [],
  });
});

router.get("/api/v1/trades/:positionId", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const { data, error } = await db
    .from("trade_positions")
    .select("*")
    .eq("id", req.params.positionId)
    .eq("user_id", currentUser(req).id)
    .maybeSingle();
  if (error) {
    console.error("Trade lookup failed", error.message);
    sendError(res, 503, "Trade status could not be loaded.");
    return;
  }
  if (!data) {
    sendError(res, 404, "Trade position was not found.");
    return;
  }
  res.json({ position: data });
});

router.post("/api/v1/trades", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const body: unknown = req.body;
  if (!isRecord(body)) {
    sendError(res, 400, "A valid trade request is required.");
    return;
  }
  const idempotencyKey = req.header("Idempotency-Key") || "";
  const amountString =
    typeof body.amount === "number" && Number.isFinite(body.amount)
      ? String(body.amount)
      : typeof body.amount === "string"
        ? body.amount
        : "";
  if (
    !/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey) ||
    !/^\d{1,8}(?:\.\d{1,2})?$/.test(amountString)
  ) {
    sendError(res, 400, "The trade amount or idempotency key is invalid.");
    return;
  }
  const amount = Number(amountString);
  const ticksDuration = body.ticksDuration;
  const barrier = body.barrierDigit;
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 50000 ||
    typeof body.symbol !== "string" ||
    !/^[A-Z0-9_]{2,20}$/.test(body.symbol) ||
    !["even_odd", "match_differ", "over_under"].includes(String(body.category)) ||
    !["EVEN", "ODD", "MATCH", "DIFFER", "OVER", "UNDER"].includes(String(body.direction)) ||
    !["stake", "payout"].includes(String(body.amountBasis)) ||
    !Number.isInteger(ticksDuration) ||
    Number(ticksDuration) < 1 ||
    Number(ticksDuration) > 5 ||
    (barrier !== undefined &&
      barrier !== null &&
      (!Number.isInteger(barrier) || Number(barrier) < 0 || Number(barrier) > 9))
  ) {
    sendError(res, 400, "The trade request contains invalid contract values.");
    return;
  }

  const { data, error } = await db.rpc("place_server_trade", {
    p_user_id: currentUser(req).id,
    p_idempotency_key: idempotencyKey,
    p_symbol: body.symbol,
    p_category: body.category,
    p_direction: body.direction,
    p_barrier_digit: barrier === undefined || barrier === null ? null : Number(barrier),
    p_amount: amountString,
    p_amount_basis: body.amountBasis,
    p_ticks_duration: Number(ticksDuration),
  });
  if (error) {
    console.error("Server trade request rejected", error.message);
    sendError(res, errorStatus(error.message), errorMessageForUser(error.message));
    return;
  }
  res.status(201).json(data);
});

router.get("/api/v1/admin/markets", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Market controls are not configured.");
    return;
  }
  const [settings, controls, instruments, lease, ticks, openPositions, audit] = await Promise.all([
    db.from("market_runtime_settings").select("*").eq("singleton", true).maybeSingle(),
    db.from("market_instrument_controls").select("*").order("symbol"),
    db.from("instruments").select("symbol,name,short_name,category,decimals"),
    db
      .from("market_worker_lease")
      .select("owner_id,expires_at,heartbeat_at")
      .eq("singleton", true)
      .maybeSingle(),
    db.from("market_latest_ticks").select("symbol,price,digit,received_at"),
    db.from("trade_positions").select("id", { count: "exact", head: true }).eq("status", "open"),
    db
      .from("market_admin_audit")
      .select("id,action,symbol,before_state,after_state,created_at")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const failure =
    settings.error ?? controls.error ?? instruments.error ?? lease.error ?? ticks.error;
  if (failure || !settings.data) {
    console.error("Market admin data lookup failed", failure);
    sendError(res, 503, "Market controls could not be loaded.");
    return;
  }
  const tickBySymbol = new Map((ticks.data ?? []).map((tick) => [tick.symbol, tick]));
  const instrumentBySymbol = new Map(
    (instruments.data ?? []).map((inst) => [inst.symbol, inst]),
  );
  res.json({
    settings: settings.data,
    worker: lease.data,
    redis: getRedisHealth(),
    openPositionsCount: openPositions.count ?? 0,
    recentAudit: audit.data ?? [],
    markets: (controls.data ?? []).map((control) => {
      const meta = instrumentBySymbol.get(control.symbol);
      return {
        ...control,
        name: meta?.name ?? control.symbol,
        category: meta?.category ?? "Synthetic",
        decimals: meta?.decimals ?? 2,
        latestTick: tickBySymbol.get(control.symbol) ?? null,
      };
    }),
  });
});

router.patch("/api/v1/admin/markets/runtime", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  const body: unknown = req.body;
  if (!db || !isRecord(body)) {
    sendError(res, 400, "A complete market configuration is required.");
    return;
  }
  const staleThreshold = asFiniteNumber(body.tickStaleThresholdMs);
  const minimumStake = asFiniteNumber(body.minimumStake);
  const maximumStake = asFiniteNumber(body.maximumStake);
  if (
    !isBoolean(body.marketDataEnabled) ||
    !isBoolean(body.ordersEnabled) ||
    staleThreshold === null ||
    !Number.isInteger(staleThreshold) ||
    staleThreshold < 1000 ||
    staleThreshold > 30000 ||
    minimumStake === null ||
    maximumStake === null ||
    minimumStake < 0.35 ||
    minimumStake > maximumStake ||
    maximumStake > 5000
  ) {
    sendError(res, 400, "Market configuration values are outside the allowed range.");
    return;
  }
  const { data, error } = await db.rpc("update_market_runtime_settings", {
    p_actor_user_id: currentUser(req).id,
    p_market_data_enabled: body.marketDataEnabled,
    p_orders_enabled: body.ordersEnabled,
    p_tick_stale_threshold_ms: staleThreshold,
    p_minimum_stake: minimumStake,
    p_maximum_stake: maximumStake,
  });
  if (error) {
    console.error("Market runtime update failed", error.message);
    sendError(res, 503, "Market configuration could not be saved.");
    return;
  }
  await publishControlUpdate({
    type: "runtime_updated",
    marketDataEnabled: body.marketDataEnabled,
    ordersEnabled: body.ordersEnabled,
    updatedAt: new Date().toISOString(),
  });
  res.json({ settings: data });
});

router.patch("/api/v1/admin/markets/:symbol", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (
    !db ||
    !/^[A-Z0-9_]{2,20}$/.test(req.params.symbol) ||
    !isRecord(req.body) ||
    !isBoolean(req.body.enabled)
  ) {
    sendError(res, 400, "A valid market and enabled state are required.");
    return;
  }
  const { data, error } = await db.rpc("update_market_instrument_control", {
    p_actor_user_id: currentUser(req).id,
    p_symbol: req.params.symbol,
    p_enabled: req.body.enabled,
  });
  if (error) {
    console.error("Market control update failed", error.message);
    sendError(res, error.code === "P0002" ? 404 : 503, "Market control could not be saved.");
    return;
  }
  await publishControlUpdate({
    type: "instrument_updated",
    symbol: req.params.symbol,
    enabled: req.body.enabled,
    updatedAt: new Date().toISOString(),
  });
  res.json({ market: data });
});

export { router as tradingRouter };
