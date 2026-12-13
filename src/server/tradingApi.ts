import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import {
  DerivHistoryError,
  getDerivExpiryTick,
  getFreshDerivEntryTick,
} from "./derivHistoricalTicks";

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
  if (message.includes("ORDER_ENTRY_DISABLED") || message.includes("SETTLEMENT_PROCESSOR_UNAVAILABLE")) {
    return 503;
  }
  if (message.includes("REAL_MONEY_TRADING_DISABLED")) return 403;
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
  if (rawMessage.includes("SETTLEMENT_PROCESSOR_UNAVAILABLE")) {
    return "Settlement is not ready yet. Try again shortly.";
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
  if (rawMessage.includes("TRADING_ACCOUNT_NOT_FOUND")) {
    return "Your USD trading account is not initialized yet. Refresh or contact support.";
  }
  if (rawMessage.includes("REAL_MONEY_TRADING_DISABLED")) {
    return "Real-money trading is not enabled for that trade.";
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

const MAX_SETTLEMENT_BATCH = 2;

function isSettlementSecretValid(received: string, expected: string) {
  const receivedBytes = Buffer.from(received);
  const expectedBytes = Buffer.from(expected);
  return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes);
}

async function runTradeSettlementBatch(
  db: SupabaseClient,
  source: "user" | "cron",
  options: { positionId?: string; userId?: string; batchSize?: number } = {},
  accountType: "demo" | "real" = "demo",
) {
  const startedAt = Date.now();
  const runId = randomUUID();
  const { error: runError } = await db.from("demo_settlement_processor_runs").insert({
    id: runId,
    source,
    status: "running",
  });
  if (runError) throw new Error("Could not record settlement processor run.");

  const stats = { claimed: 0, settled: 0, retried: 0, failed: 0, derivErrors: 0 };
  let fatalErrorCode: string | null = null;
  try {
    const { data: claimedRows, error: claimError } = await db.rpc(
      accountType === "real" ? "claim_due_real_settlements" : "claim_due_demo_settlements", {
      p_position_id: options.positionId ?? null,
      p_user_id: options.userId ?? null,
      p_batch_size: Math.min(Math.max(options.batchSize ?? MAX_SETTLEMENT_BATCH, 1), MAX_SETTLEMENT_BATCH),
      p_source: source,
    });
    if (claimError) throw new Error(`CLAIM_FAILED:${claimError.code ?? "database_error"}`);
    const claimed = Array.isArray(claimedRows) ? claimedRows : [];
    stats.claimed = claimed.length;

    for (const trade of claimed) {
      const claimToken = typeof trade.settlement_claim_token === "string"
        ? trade.settlement_claim_token
        : "";
      const expiryEpoch = Math.floor(Date.parse(String(trade.expires_at)) / 1000);
      const entryEpoch = Math.floor(Date.parse(String(trade.entry_at)) / 1000);
      let errorCode = "SETTLEMENT_PROCESSING_ERROR";
      try {
        if (!claimToken || !Number.isSafeInteger(expiryEpoch) || !Number.isSafeInteger(entryEpoch)) {
          throw new DerivHistoryError("TRADE_TIME_INVALID", "Trade expiry metadata is invalid.");
        }
        const tick = await getDerivExpiryTick(String(trade.instrument_symbol), entryEpoch, expiryEpoch);
        const { data: settled, error: settleError } = await db.rpc(
          accountType === "real" ? "settle_real_trade_from_deriv_history" : "settle_demo_trade_from_deriv_history", {
          p_position_id: trade.id,
          p_claim_token: claimToken,
          p_exit_price: tick.price,
          p_exit_epoch: tick.epoch,
        });
        if (settleError) throw new Error(`SETTLEMENT_DATABASE_ERROR:${settleError.code ?? "database_error"}`);
        if (!settled) throw new Error("SETTLEMENT_DATABASE_ERROR:empty_result");
        stats.settled += 1;
      } catch (error) {
        errorCode = error instanceof DerivHistoryError
          ? error.code
          : error instanceof Error
            ? error.message.split(":", 1)[0].slice(0, 80)
            : "SETTLEMENT_PROCESSING_ERROR";
        if (error instanceof DerivHistoryError) stats.derivErrors += 1;
        const { data: nextState, error: retryError } = await db.rpc(
          accountType === "real" ? "finish_real_settlement_retry" : "finish_demo_settlement_retry", {
          p_position_id: trade.id,
          p_claim_token: claimToken,
          p_error_code: errorCode,
          p_retryable: true,
        });
        if (retryError) {
          console.error("Could not record trade settlement retry", retryError.code ?? "database_error");
          fatalErrorCode = "RETRY_RECORD_FAILED";
          continue;
        }
        if (nextState === "retry" || nextState === "manual_review") stats.retried += 1;
        else if (nextState === "failed") stats.failed += 1;
      }
    }
  } catch (error) {
    fatalErrorCode = error instanceof Error ? error.message.split(":", 1)[0].slice(0, 80) : "PROCESSOR_ERROR";
  }

  const durationMs = Math.max(0, Date.now() - startedAt);
  const runStatus = fatalErrorCode
    ? "failed"
    : stats.retried > 0 || stats.failed > 0
      ? "partial"
      : "completed";
  const { error: updateError } = await db.from("demo_settlement_processor_runs").update({
    status: runStatus,
    completed_at: new Date().toISOString(),
    duration_ms: durationMs,
    claimed_count: stats.claimed,
    settled_count: stats.settled,
    retry_count: stats.retried,
    failed_count: stats.failed,
    deriv_error_count: stats.derivErrors,
    error_code: fatalErrorCode,
  }).eq("id", runId);
  if (updateError) console.error("Could not finalize demo settlement processor run", updateError.code ?? "database_error");
  return { runId, status: runStatus, ...stats, durationMs, errorCode: fatalErrorCode };
}

let sweepInFlight = false;

export async function runDueTradeSettlementSweep() {
  if (sweepInFlight) return;
  const db = getAdminClient();
  if (!db) return;
  sweepInFlight = true;
  try {
    await runTradeSettlementBatch(db, "cron", { batchSize: MAX_SETTLEMENT_BATCH }, "real").catch(() => null);
    await runTradeSettlementBatch(db, "cron", { batchSize: MAX_SETTLEMENT_BATCH }, "demo").catch(() => null);
  } finally {
    sweepInFlight = false;
  }
}

router.use("/api/v1/trading", requireAuth);
router.use("/api/v1/trades", requireAuth);
router.use("/api/v1/withdrawals", requireAuth);
router.use("/api/v1/admin", requireAuth);

router.get("/api/v1/trading/status", async (_req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const [settingsResult, controlsResult] = await Promise.all([
    db
      .from("market_runtime_settings")
      .select(
        "market_data_enabled,orders_enabled,tick_stale_threshold_ms,minimum_stake,maximum_stake",
      )
      .eq("singleton", true)
      .maybeSingle(),
    db.from("market_instrument_controls").select("symbol").eq("enabled", true),
  ]);
  if (settingsResult.error || controlsResult.error) {
    console.error("Trading readiness lookup failed", settingsResult.error ?? controlsResult.error);
    sendError(res, 503, "Trading readiness could not be read.");
    return;
  }
  if (!settingsResult.data) {
    sendError(res, 503, "Trading controls are missing. Apply the Supabase schema and trading migrations.");
    return;
  }
  const marketAvailable = (controlsResult.data ?? []).length > 0;
  const orderEntryEnabled =
    settingsResult.data.market_data_enabled &&
    settingsResult.data.orders_enabled &&
    marketAvailable;
  res.json({
    marketDataEnabled: settingsResult.data.market_data_enabled,
    ordersConfigured: settingsResult.data.orders_enabled,
    orderEntryEnabled,
    minimumStake: Number(settingsResult.data.minimum_stake),
    maximumStake: Number(settingsResult.data.maximum_stake),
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
    .select("symbol,enabled")
    .eq("enabled", true)
    .order("symbol");
  if (controlsError) {
    console.error("Market catalog lookup failed", controlsError.message);
    sendError(res, 503, "Market catalog could not be loaded.");
    return;
  }
  const symbols = (controls ?? []).map((control) => control.symbol);
  const instrumentsResult = symbols.length
    ? await db
        .from("instruments")
        .select("symbol,name,short_name,category,decimals,interval_ms")
        .in("symbol", symbols)
    : { data: [], error: null };
  if (instrumentsResult.error) {
    console.error("Market instrument lookup failed", instrumentsResult.error.message);
    sendError(res, 503, "Market catalog could not be loaded.");
    return;
  }
  const controlsBySymbol = new Map((controls ?? []).map((control) => [control.symbol, control]));
  const enriched = (instrumentsResult.data ?? []).map((instrument) => {
      return {
        symbol: instrument.symbol,
        name: instrument.name,
        shortName: instrument.short_name,
        category: instrument.category,
        decimals: instrument.decimals,
        intervalMs: instrument.interval_ms,
        enabled: controlsBySymbol.get(instrument.symbol)?.enabled ?? false,
        available: true,
        latestTick: null,
      };
    });

  res.json({ instruments: enriched });
});

router.get("/api/v1/trades", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trading services are not configured.");
    return;
  }
  const userId = currentUser(req).id;
  const { error: ensureDemoError } = await db.rpc("ensure_demo_trading_account", { p_user_id: userId });
  if (ensureDemoError) {
    console.error("Demo account provisioning failed", ensureDemoError.code ?? "database_error");
    sendError(res, 503, "Demo account could not be initialized.");
    return;
  }
  const { data: dueTrades } = await db
    .from("trade_positions")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "open")
    .in("settlement_state", ["pending", "retry"])
    .lte("expires_at", new Date().toISOString())
    .limit(1);
  if (dueTrades && dueTrades.length > 0) {
    await Promise.allSettled([
      runTradeSettlementBatch(db, "user", { userId, batchSize: MAX_SETTLEMENT_BATCH }, "real"),
      runTradeSettlementBatch(db, "user", { userId, batchSize: MAX_SETTLEMENT_BATCH }, "demo"),
    ]);
  }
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
  const demoAccount = (accountsResult.data ?? []).find((a) => a.account_type === "demo");
  res.json({
    balance: Number(demoAccount?.balance ?? 0),
    demoBalance: Number(demoAccount?.balance ?? 0),
    realBalance: Number(realAccount?.balance ?? 0),
    accounts: accountsResult.data ?? [],
    positions: positionsResult.data ?? [],
    transactions: transactionsResult.data ?? [],
  });
});

router.post("/api/v1/trades/:positionId/settle", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Trade settlement is not configured.");
    return;
  }
  if (!/^[0-9a-f-]{36}$/i.test(req.params.positionId)) {
    sendError(res, 400, "A valid trade ID is required.");
    return;
  }
  const userId = currentUser(req).id;
  const { data: trade, error: tradeError } = await db
    .from("trade_positions")
    .select("id,expires_at,settlement_state,status,account_id")
    .eq("id", req.params.positionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (tradeError) {
    console.error("Trade settlement lookup failed", tradeError.code ?? "database_error");
    sendError(res, 503, "Trade settlement status could not be loaded.");
    return;
  }
  if (!trade) {
    sendError(res, 404, "Trade position was not found.");
    return;
  }
  const { data: account, error: accountError } = await db.from("trading_accounts")
    .select("account_type").eq("id", trade.account_id).eq("user_id", userId).maybeSingle();
  if (accountError) {
    sendError(res, 503, "Account settlement eligibility could not be verified.");
    return;
  }
  if (account?.account_type !== "demo" && account?.account_type !== "real") {
    sendError(res, 404, "Trade position was not found.");
    return;
  }
  if (trade.status !== "open" || trade.settlement_state === "settled") {
    res.json({ status: trade.settlement_state, settled: true });
    return;
  }
  if (!trade.expires_at || Date.parse(trade.expires_at) > Date.now()) {
    res.status(202).json({ status: "pending", expiresAt: trade.expires_at, settled: false });
    return;
  }
  try {
    const result = await runTradeSettlementBatch(db, "user", {
      positionId: trade.id,
      userId,
      batchSize: 1,
    }, account.account_type);
    res.status(result.settled > 0 ? 200 : 202).json({ ...result, settled: result.settled > 0 });
  } catch (error) {
    console.error("Immediate settlement failed", error instanceof Error ? error.message : "unknown_error");
    sendError(res, 503, "Settlement could not be processed. The scheduled processor will retry it.");
  }
});

router.post("/api/v1/internal/settlements/process", async (req, res) => {
  const expectedSecret = process.env.SETTLEMENT_PROCESSOR_SECRET?.trim() ?? "";
  const receivedSecret = req.header("x-settlement-secret") ?? "";
  if (expectedSecret.length < 32 || !isSettlementSecretValid(receivedSecret, expectedSecret)) {
    sendError(res, 401, "Settlement processor authentication failed.");
    return;
  }
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Settlement processor is not configured.");
    return;
  }
  try {
    const demo = await runTradeSettlementBatch(db, "cron", { batchSize: MAX_SETTLEMENT_BATCH }, "demo");
    const real = await runTradeSettlementBatch(db, "cron", { batchSize: MAX_SETTLEMENT_BATCH }, "real");
    const status = demo.status === "failed" || real.status === "failed" ? "failed"
      : demo.status === "partial" || real.status === "partial" ? "partial" : "completed";
    res.status(status === "failed" ? 503 : 200).json({
      status, accounts: { demo, real },
      claimed: demo.claimed + real.claimed,
      settled: demo.settled + real.settled,
      retried: demo.retried + real.retried,
      failed: demo.failed + real.failed,
    });
  } catch (error) {
    console.error("Scheduled settlement failed", error instanceof Error ? error.message : "unknown_error");
    sendError(res, 503, "Scheduled settlement could not be completed.");
  }
});

router.post("/api/v1/trading/demo/reset", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Demo account is not configured.");
    return;
  }
  const { data, error } = await db.rpc("reset_demo_trading_account", { p_user_id: currentUser(req).id });
  if (error) {
    sendError(res, error.message.includes("DEMO_TRADES_OPEN") ? 409 : 503,
      error.message.includes("DEMO_TRADES_OPEN")
        ? "Wait for open demo trades to settle before resetting the trial balance."
        : "Demo trial balance could not be reset.");
    return;
  }
  res.json({ demoBalance: Number(data ?? 0) });
});

router.get("/api/v1/admin/settlements", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Settlement monitoring is not configured.");
    return;
  }
  const [demoAccounts, realAccounts, runs, attempts, realAttempts] = await Promise.all([
    db.from("trading_accounts").select("id").eq("account_type", "demo"),
    db.from("trading_accounts").select("id").eq("account_type", "real"),
    db.from("demo_settlement_processor_runs")
      .select("id,source,status,started_at,completed_at,duration_ms,claimed_count,settled_count,retry_count,failed_count,deriv_error_count,error_code")
      .order("started_at", { ascending: false }).limit(100),
    db.from("demo_settlement_attempts")
      .select("id,position_id,attempt_number,status,started_at,completed_at,duration_ms,provider_tick_at,provider_symbol,error_code")
      .order("started_at", { ascending: false }).limit(100),
    db.from("real_settlement_attempts")
      .select("id,position_id,attempt_number,status,started_at,completed_at,duration_ms,provider_tick_at,provider_symbol,error_code")
      .order("started_at", { ascending: false }).limit(100),
  ]);
  const accountError = demoAccounts.error;
  if (accountError || realAccounts.error || runs.error || attempts.error || realAttempts.error) {
    console.error("Settlement monitoring lookup failed", accountError?.code ?? realAccounts.error?.code ?? runs.error?.code ?? attempts.error?.code ?? realAttempts.error?.code ?? "database_error");
    sendError(res, 503, "Settlement monitoring data could not be loaded.");
    return;
  }
  const demoIds = (demoAccounts.data ?? []).map((account) => account.id);
  const realIds = (realAccounts.data ?? []).map((account) => account.id);
  const [demoOpenResult, realOpenResult] = await Promise.all([
    demoIds.length
    ? await db.from("trade_positions")
        .select("id,expires_at,settlement_state,settlement_attempt_count,settlement_last_error")
        .in("account_id", demoIds).eq("status", "open")
        .order("expires_at", { ascending: true }).limit(500)
    : Promise.resolve({ data: [], error: null }),
    realIds.length
      ? await db.from("trade_positions")
          .select("id,expires_at,settlement_state,settlement_attempt_count,settlement_last_error")
          .in("account_id", realIds).eq("status", "open")
          .order("expires_at", { ascending: true }).limit(500)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const openTrades = (demoOpenResult.data ?? []).map((trade) => ({ ...trade, account_type: "demo" as const }));
  const realOpenTrades = (realOpenResult.data ?? []).map((trade) => ({ ...trade, account_type: "real" as const }));
  const allOpenTrades = [...openTrades, ...realOpenTrades];
  if (demoOpenResult.error || realOpenResult.error) {
    console.error("Pending settlement lookup failed", demoOpenResult.error?.code ?? realOpenResult.error?.code ?? "database_error");
    sendError(res, 503, "Pending settlement trades could not be loaded.");
    return;
  }
  const latestCron = (runs.data ?? []).find((run) => run.source === "cron") ?? null;
  const lastSuccessfulCron = (runs.data ?? []).find((run) => run.source === "cron" && ["completed", "partial"].includes(run.status)) ?? null;
  const durations = (runs.data ?? [])
    .map((run) => run.duration_ms)
    .filter((duration): duration is number => typeof duration === "number");
  const avgDurationMs = durations.length
    ? Math.round(durations.reduce((sum, duration) => sum + duration, 0) / durations.length)
    : null;
  const manualReview = allOpenTrades.filter((trade) => ["failed", "manual_review"].includes(trade.settlement_state));
  const retrying = allOpenTrades.filter((trade) => trade.settlement_state === "retry");
  const allAttempts = [...(attempts.data ?? []), ...(realAttempts.data ?? [])]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const recentDerivErrors = allAttempts.filter((attempt) => attempt.error_code !== null);
  const processorReady = Boolean(
    latestCron?.completed_at && Date.parse(latestCron.completed_at) >= Date.now() - 3 * 60_000 && latestCron.status !== "failed",
  );
  res.json({
    processor: {
      status: processorReady ? "online" : "waiting",
      lastRunAt: latestCron?.completed_at ?? latestCron?.started_at ?? null,
      lastSuccessfulAt: lastSuccessfulCron?.completed_at ?? null,
      averageDurationMs: avgDurationMs,
      latestRun: latestCron,
    },
    pendingTrades: allOpenTrades.length,
    pendingDemoTrades: openTrades.length,
    pendingRealTrades: realOpenTrades.length,
    failedSettlements: manualReview.length,
    failedRealSettlements: realOpenTrades.filter((trade) => ["failed", "manual_review"].includes(trade.settlement_state)).length,
    retryCount: retrying.reduce((sum, trade) => sum + Number(trade.settlement_attempt_count), 0),
    realRetryCount: realOpenTrades.filter((trade) => trade.settlement_state === "retry").reduce((sum, trade) => sum + Number(trade.settlement_attempt_count), 0),
    derivHistoryErrors: recentDerivErrors.length,
    recentDerivErrors: recentDerivErrors.slice(0, 20),
    pending: allOpenTrades.slice(0, 50),
    recentAttempts: allAttempts.slice(0, 50),
  });
});

router.post("/api/v1/admin/settlements/:positionId/retry", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  if (!/^[0-9a-f-]{36}$/i.test(req.params.positionId)) {
    sendError(res, 400, "A valid trade ID is required.");
    return;
  }
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Settlement processor is not configured.");
    return;
  }
  const { data: position, error: positionError } = await db.from("trade_positions")
    .select("account_id").eq("id", req.params.positionId).maybeSingle();
  if (positionError || !position) {
    sendError(res, positionError ? 503 : 404, "Trade settlement was not found.");
    return;
  }
  const { data: account, error: accountError } = await db.from("trading_accounts")
    .select("account_type").eq("id", position.account_id).maybeSingle();
  if (accountError || !account || !["demo", "real"].includes(account.account_type)) {
    sendError(res, accountError ? 503 : 404, "Trade settlement was not found.");
    return;
  }
  const { data, error } = await db.rpc(account.account_type === "real" ? "retry_real_trade_settlement" : "retry_demo_trade_settlement", {
    p_position_id: req.params.positionId,
    p_actor_user_id: currentUser(req).id,
  });
  if (error) {
    console.error("Admin settlement retry failed", error.code ?? "database_error");
    sendError(res, 503, "Settlement retry could not be queued.");
    return;
  }
  if (data !== true) {
    sendError(res, 409, "This trade settlement is not eligible for manual retry.");
    return;
  }
  res.json({ queued: true });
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
  const accountType = body.accountType;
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
    !["demo", "real"].includes(String(accountType)) ||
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

  const { data: instrument, error: instrumentError } = await db
    .from("instruments")
    .select("symbol,decimals,interval_ms,enabled")
    .eq("symbol", body.symbol)
    .maybeSingle();
  const { data: control, error: controlError } = await db
    .from("market_instrument_controls")
    .select("enabled")
    .eq("symbol", body.symbol)
    .maybeSingle();
  if (instrumentError || controlError) {
    console.error("Trade market lookup failed", instrumentError?.code ?? controlError?.code ?? "database_error");
    sendError(res, 503, "Market configuration could not be loaded.");
    return;
  }
  if (!instrument?.enabled || !control?.enabled) {
    sendError(res, 409, "This market is currently disabled.");
    return;
  }

  let entryTick;
  try {
    entryTick = await getFreshDerivEntryTick(String(body.symbol), Number(instrument.decimals));
  } catch (error) {
    const providerError = error instanceof DerivHistoryError
      ? error
      : new DerivHistoryError("PROVIDER_UNAVAILABLE", "Deriv entry price could not be verified.");
    console.error("Deriv trade entry quote unavailable", providerError.code);
    sendError(res, 503, "A current Deriv price could not be verified. Wait for a fresh provider tick and try again.");
    return;
  }

  const { data, error } = await db.rpc(accountType === "real" ? "place_real_server_trade" : "place_demo_server_trade", {
    p_user_id: currentUser(req).id,
    p_idempotency_key: idempotencyKey,
    p_symbol: body.symbol,
    p_category: body.category,
    p_direction: body.direction,
    p_barrier_digit: barrier === undefined || barrier === null ? null : Number(barrier),
    p_amount: amountString,
    p_amount_basis: body.amountBasis,
    p_ticks_duration: Number(ticksDuration),
    p_entry_price: entryTick.price,
    p_entry_epoch: entryTick.epoch,
  });
  if (error) {
    console.error("Server trade request rejected", error.message);
    sendError(res, errorStatus(error.message), errorMessageForUser(error.message));
    return;
  }
  res.status(201).json(data);
});

router.get("/api/v1/withdrawals", async (req, res) => {
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Withdrawal service is not configured.");
    return;
  }
  const { data, error } = await db.from("withdrawal_requests")
    .select("id,amount_usd,mpesa_phone,status,admin_note,created_at,reviewed_at")
    .eq("user_id", currentUser(req).id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) {
    console.error("Withdrawal request lookup failed", error.code);
    sendError(res, 503, "Withdrawal requests could not be loaded. Apply the manual M-Pesa withdrawal migration.");
    return;
  }
  res.json({ requests: data ?? [] });
});

router.post("/api/v1/withdrawals", async (req, res) => {
  const db = getAdminClient();
  const body: unknown = req.body;
  if (!db || !isRecord(body)) {
    sendError(res, 400, "A valid withdrawal request is required.");
    return;
  }
  const idempotencyKey = req.header("Idempotency-Key") || "";
  const amount = typeof body.amount === "number" ? body.amount : Number(body.amount);
  const phone = typeof body.phoneNumber === "string"
    ? body.phoneNumber.replace(/[\s()-]/g, "").replace(/^0/, "254").replace(/^\+/, "")
    : "";
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey) ||
      !Number.isFinite(amount) || amount < 5 || amount > 25000 ||
      Math.round(amount * 100) !== amount * 100 || !/^254[17][0-9]{8}$/.test(phone)) {
    sendError(res, 400, "Enter a withdrawal amount from $5 to $25,000 and a valid Kenyan M-Pesa number.");
    return;
  }

  const { data, error } = await db.rpc("create_mpesa_withdrawal_request", {
    p_user_id: currentUser(req).id,
    p_idempotency_key: idempotencyKey,
    p_amount_usd: amount.toFixed(2),
    p_mpesa_phone: phone,
  });
  if (error) {
    console.error("M-Pesa withdrawal request rejected", error.code);
    if (error.message.includes("INSUFFICIENT_BALANCE")) {
      sendError(res, 409, "Insufficient available real balance.");
      return;
    }
    if (error.message.includes("TRADING_ACCOUNT_NOT_FOUND")) {
      sendError(res, 409, "A real USD trading account was not found.");
      return;
    }
    if (error.message.includes("IDEMPOTENCY_CONFLICT")) {
      sendError(res, 409, "This request key was already used with different withdrawal details.");
      return;
    }
    sendError(res, 503, "Withdrawal request could not be saved. Verify the manual M-Pesa withdrawal migration.");
    return;
  }
  res.status(201).json({ request: data, estimatedKes: Math.round(Number(data.amount_usd) * 125) });
});

router.get("/api/v1/admin/withdrawals", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Admin data service is not configured.");
    return;
  }
  const status = typeof req.query.status === "string" ? req.query.status : "";
  if (status && !["pending", "paid", "rejected"].includes(status)) {
    sendError(res, 400, "Unsupported withdrawal status filter.");
    return;
  }
  let query = db.from("withdrawal_requests")
    .select("id,user_id,account_id,transaction_id,amount_usd,mpesa_phone,status,admin_note,reviewed_by,reviewed_at,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) {
    console.error("Admin withdrawal listing failed", error.code);
    sendError(res, 503, "Withdrawal requests could not be loaded. Apply the manual M-Pesa withdrawal migration.");
    return;
  }
  const userIds = [...new Set((data ?? []).map((row) => row.user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await db.from("profiles").select("id,display_name,country").in("id", userIds)
    : { data: [], error: null };
  if (profilesError) {
    sendError(res, 503, "Withdrawal account details could not be loaded.");
    return;
  }
  const profileMap = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  res.json({
    requests: (data ?? []).map((request) => ({
      ...request,
      estimated_kes: Math.round(Number(request.amount_usd) * 125),
      profile: profileMap.get(request.user_id) ?? null,
    })),
  });
});

router.post("/api/v1/admin/withdrawals/:requestId/review", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  const body: unknown = req.body;
  if (!db || !isRecord(body) || !/^[0-9a-f-]{36}$/i.test(req.params.requestId) ||
      !["paid", "rejected"].includes(String(body.action)) ||
      (body.note !== undefined && typeof body.note !== "string") ||
      (typeof body.note === "string" && body.note.length > 1000)) {
    sendError(res, 400, "A valid withdrawal review action is required.");
    return;
  }
  const { data, error } = await db.rpc("resolve_mpesa_withdrawal_request", {
    p_actor_user_id: currentUser(req).id,
    p_request_id: req.params.requestId,
    p_action: body.action,
    p_note: typeof body.note === "string" ? body.note.trim() : "",
  });
  if (error) {
    console.error("Withdrawal review failed", error.code);
    if (error.message.includes("WITHDRAWAL_NOT_FOUND")) {
      sendError(res, 404, "Withdrawal request not found.");
      return;
    }
    if (error.message.includes("WITHDRAWAL_ALREADY_REVIEWED")) {
      sendError(res, 409, "This withdrawal request has already been reviewed.");
      return;
    }
    sendError(res, 503, "Withdrawal review could not be saved.");
    return;
  }
  res.json({ request: data, message: body.action === "paid" ? "Marked paid after manual M-Pesa transfer." : "Request rejected and reserved balance returned." });
});

router.get("/api/v1/admin/overview", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Admin data service is not configured.");
    return;
  }

  const monthStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const [
    usersCount,
    accountRows,
    recentUsers,
    recentTrades,
    monthTrades,
    openPositions,
    todayTradesCount,
    deposits,
    pendingWithdrawals,
    settings,
    processorRuns,
  ] = await Promise.all([
    db.from("profiles").select("id", { count: "exact", head: true }),
    db.from("trading_accounts").select("balance").eq("account_type", "real").eq("currency", "USD").limit(10000),
    db.from("profiles").select("id,display_name,country,created_at").order("created_at", { ascending: false }).limit(8),
    db.from("trade_positions").select("id,user_id,instrument_symbol,contract_category,direction,stake,payout,status,created_at").order("created_at", { ascending: false }).limit(8),
    db.from("trade_positions").select("stake,status,created_at").gte("created_at", monthStart).limit(10000),
    db.from("trade_positions").select("id", { count: "exact", head: true }).eq("status", "open"),
    db.from("trade_positions").select("id", { count: "exact", head: true }).gte("created_at", todayStart.toISOString()),
    db.from("payhero_deposits").select("amount_kes,internal_status,created_at").gte("created_at", monthStart).limit(10000),
    db.from("withdrawal_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("market_runtime_settings").select("market_data_enabled,orders_enabled,tick_stale_threshold_ms,minimum_stake,maximum_stake").eq("singleton", true).maybeSingle(),
    db.from("demo_settlement_processor_runs").select("source,status,started_at,completed_at").eq("source", "cron").order("started_at", { ascending: false }).limit(1),
  ]);

  const failure = usersCount.error ?? accountRows.error ?? recentUsers.error ?? recentTrades.error ??
    monthTrades.error ?? openPositions.error ?? todayTradesCount.error ?? deposits.error ?? pendingWithdrawals.error ?? settings.error ?? processorRuns.error;
  if (failure || !settings.data) {
    console.error("Admin overview query failed", failure?.code ?? "missing_runtime_settings");
    sendError(res, 503, "Admin database data could not be loaded. Verify the Supabase schema migrations.");
    return;
  }

  const latestCron = processorRuns.data?.[0] ?? null;
  const processorReady = Boolean(latestCron?.completed_at && Date.parse(latestCron.completed_at) >= Date.now() - 3 * 60_000 && latestCron.status !== "failed");
  const tradingReady = Boolean(settings.data.market_data_enabled && settings.data.orders_enabled);
  const tradeRows = monthTrades.data ?? [];
  const depositRows = deposits.data ?? [];
  const realBalanceUsd = (accountRows.data ?? []).reduce((sum, account) => sum + Number(account.balance || 0), 0);
  const completedDepositsKes = depositRows
    .filter((deposit) => deposit.internal_status === "COMPLETED")
    .reduce((sum, deposit) => sum + Number(deposit.amount_kes || 0), 0);

  res.json({
    generatedAt: new Date().toISOString(),
    usersCount: usersCount.count ?? 0,
    realBalanceUsd,
    openPositionsCount: openPositions.count ?? 0,
    tradesTodayCount: todayTradesCount.count ?? 0,
    tradingVolume30dUsd: tradeRows.reduce((sum, trade) => sum + Number(trade.stake || 0), 0),
    settledWins30d: tradeRows.filter((trade) => trade.status === "won").length,
    settledLosses30d: tradeRows.filter((trade) => trade.status === "lost").length,
    completedDeposits30dKes: completedDepositsKes,
    completedDepositsCount30d: depositRows.filter((deposit) => deposit.internal_status === "COMPLETED").length,
    pendingWithdrawalsCount: pendingWithdrawals.count ?? 0,
    recentUsers: recentUsers.data ?? [],
    recentTrades: recentTrades.data ?? [],
    trading: {
      marketDataEnabled: settings.data.market_data_enabled,
      ordersConfigured: settings.data.orders_enabled,
      processorReady,
      lastProcessorAt: latestCron?.completed_at ?? null,
      ready: tradingReady,
    },
  });
});

router.get("/api/v1/admin/markets", async (req, res) => {
  if (!requireFinanceAdmin(req, res)) return;
  const db = getAdminClient();
  if (!db) {
    sendError(res, 503, "Market controls are not configured.");
    return;
  }
  const [settings, controls, instruments, openPositions, audit] = await Promise.all([
    db.from("market_runtime_settings").select("*").eq("singleton", true).maybeSingle(),
    db.from("market_instrument_controls").select("*").order("symbol"),
    db.from("instruments").select("symbol,name,short_name,category,decimals"),
    db.from("trade_positions").select("id", { count: "exact", head: true }).eq("status", "open"),
    db
      .from("market_admin_audit")
      .select("id,action,symbol,before_state,after_state,created_at")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const failure =
    settings.error ?? controls.error ?? instruments.error ?? openPositions.error ?? audit.error;
  if (failure || !settings.data) {
    console.error("Market admin data lookup failed", failure);
    sendError(res, 503, "Market controls could not be loaded.");
    return;
  }
  const instrumentBySymbol = new Map(
    (instruments.data ?? []).map((inst) => [inst.symbol, inst]),
  );
  res.json({
    settings: settings.data,
    openPositionsCount: openPositions.count ?? 0,
    recentAudit: audit.data ?? [],
    markets: (controls.data ?? []).map((control) => {
      const meta = instrumentBySymbol.get(control.symbol);
      return {
        ...control,
        available: true,
        name: meta?.name ?? control.symbol,
        category: meta?.category ?? "Synthetic",
        decimals: meta?.decimals ?? 2,
        latestTick: null,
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
  res.json({ market: data });
});

export { router as tradingRouter };
