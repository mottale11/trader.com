import "./loadEnv";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { formatQuote } from "../services/marketEngine";
import { normalizeActiveSymbols } from "./derivMarketData";
import { publishMarketTick, subscribeControlUpdates } from "./redisClient";

interface ProviderMessage {
  active_symbols?: unknown[];
  error?: { code?: string; message?: string };
  msg_type?: string;
  subscription?: { id?: string };
  tick?: { epoch?: number; quote?: number; symbol?: string };
}

interface InstrumentRow {
  symbol: string;
  decimals: number;
}

const LEASE_SECONDS = 30;
const HEARTBEAT_MS = 10_000;
const SETTINGS_POLL_MS = 15_000;
const CATALOG_POLL_MS = 15 * 60_000;
const MAX_PENDING_TICKS = 500;
const ownerId = randomUUID();
const providerUrl =
  process.env.DERIV_PUBLIC_WS_URL?.trim() ||
  "wss://api.derivws.com/trading/v1/options/ws/public";

let dbClient: SupabaseClient | null = null;
const subscriptions = new Map<string, string>();
const pendingSubscriptions = new Set<string>();
let availableSymbols = new Set<string>();
let instrumentDecimals = new Map<string, number>();
let provider: WebSocket | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let settingsTimer: NodeJS.Timeout | null = null;
let catalogTimer: NodeJS.Timeout | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let unsubscribeControls: (() => Promise<void>) | null = null;
let requestId = 0;
let pendingTicks = 0;
let droppedTicks = 0;
let tickQueue = Promise.resolve();
let started = false;
let stopping = false;
let leaseHeld = false;
let tickStaleThresholdMs = 8000;

function getDbClient(): SupabaseClient | null {
  if (dbClient) return dbClient;
  const supabaseUrl = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!supabaseUrl || !serviceKey) return null;
  dbClient = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return dbClient;
}

function nextRequestId() {
  requestId = (requestId + 1) % Number.MAX_SAFE_INTEGER;
  return requestId;
}

function sendProvider(message: Record<string, unknown>) {
  if (provider?.readyState === WebSocket.OPEN) {
    provider.send(JSON.stringify(message));
  }
}

async function loadEnabledSymbols(db: SupabaseClient) {
  const [settingsResult, controlsResult, openPositionsResult] = await Promise.all([
    db
      .from("market_runtime_settings")
      .select("market_data_enabled,tick_stale_threshold_ms")
      .eq("singleton", true)
      .maybeSingle(),
    db.from("market_instrument_controls").select("symbol,enabled").eq("enabled", true),
    db.from("trade_positions").select("instrument_symbol").eq("status", "open"),
  ]);
  const error = settingsResult.error ?? controlsResult.error ?? openPositionsResult.error;
  if (error || !settingsResult.data) {
    throw new Error(`Could not load market controls: ${error?.message ?? "missing settings"}`);
  }
  if (
    typeof settingsResult.data.tick_stale_threshold_ms === "number" &&
    settingsResult.data.tick_stale_threshold_ms >= 1000
  ) {
    tickStaleThresholdMs = settingsResult.data.tick_stale_threshold_ms;
  }
  const symbols = new Set<string>();
  if (settingsResult.data.market_data_enabled) {
    for (const row of controlsResult.data ?? []) symbols.add(row.symbol);
  }
  for (const position of openPositionsResult.data ?? []) {
    symbols.add(position.instrument_symbol);
  }
  return symbols;
}

async function reconcileSubscriptions(db: SupabaseClient) {
  if (!leaseHeld || stopping) return;
  const enabled = await loadEnabledSymbols(db);
  for (const [symbol, subscriptionId] of subscriptions) {
    if (!enabled.has(symbol) || !availableSymbols.has(symbol)) {
      sendProvider({ forget: subscriptionId, req_id: nextRequestId() });
      subscriptions.delete(symbol);
      pendingSubscriptions.delete(symbol);
    }
  }
  for (const symbol of enabled) {
    if (
      availableSymbols.has(symbol) &&
      !subscriptions.has(symbol) &&
      !pendingSubscriptions.has(symbol)
    ) {
      sendProvider({ ticks: symbol, subscribe: 1, req_id: nextRequestId() });
      pendingSubscriptions.add(symbol);
    }
  }
}

async function refreshMarketCatalog(db: SupabaseClient, activeSymbols: unknown[]) {
  const providerInstruments = normalizeActiveSymbols(activeSymbols);
  const supported = new Set(
    providerInstruments
      .filter((instrument) => instrument.available)
      .map((instrument) => instrument.symbol),
  );
  const providerDecimals = new Map(
    providerInstruments.map((instrument) => [instrument.symbol, instrument.decimals]),
  );
  const { data: instruments, error: instrumentError } = await db
    .from("instruments")
    .select("symbol,decimals");
  if (instrumentError) {
    throw new Error(`Could not load instrument precision: ${instrumentError.message}`);
  }
  const instrumentRows = (instruments ?? []) as InstrumentRow[];
  instrumentDecimals = new Map(
    instrumentRows.map((instrument) => [
      instrument.symbol,
      providerDecimals.get(instrument.symbol) ?? instrument.decimals,
    ]),
  );
  for (const instrument of instrumentRows) {
    const providerPrecision = providerDecimals.get(instrument.symbol);
    if (providerPrecision !== undefined && providerPrecision !== instrument.decimals) {
      const { error } = await db
        .from("instruments")
        .update({ decimals: providerPrecision })
        .eq("symbol", instrument.symbol);
      if (error) throw new Error(`Could not update provider precision: ${error.message}`);
    }
  }

  const { data: controls, error: controlsError } = await db
    .from("market_instrument_controls")
    .select("symbol");
  if (controlsError) throw new Error(`Could not load market catalog: ${controlsError.message}`);
  const symbols = (controls ?? []).map((row) => row.symbol as string);
  for (const symbol of symbols) {
    const { error } = await db
      .from("market_instrument_controls")
      .update({ available: supported.has(symbol), updated_at: new Date().toISOString() })
      .eq("symbol", symbol);
    if (error) throw new Error(`Could not update market availability: ${error.message}`);
  }
  availableSymbols = new Set(symbols.filter((symbol) => supported.has(symbol)));
  await reconcileSubscriptions(db);
}

function parseMessage(raw: WebSocket.RawData): ProviderMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw.toString());
    return typeof parsed === "object" && parsed !== null ? (parsed as ProviderMessage) : null;
  } catch {
    return null;
  }
}

function enqueueTick(
  db: SupabaseClient,
  tick: NonNullable<ProviderMessage["tick"]>,
  subscriptionId?: string,
) {
  if (
    !leaseHeld ||
    stopping ||
    typeof tick.symbol !== "string" ||
    !Number.isSafeInteger(tick.epoch) ||
    typeof tick.quote !== "number" ||
    !Number.isFinite(tick.quote) ||
    tick.quote <= 0
  ) {
    return;
  }
  const symbol = tick.symbol;
  const decimals = instrumentDecimals.get(symbol);
  if (decimals === undefined || !availableSymbols.has(symbol)) return;
  if (subscriptionId) {
    subscriptions.set(symbol, subscriptionId);
    pendingSubscriptions.delete(symbol);
  }
  pendingTicks += 1;
  if (pendingTicks > MAX_PENDING_TICKS) {
    pendingTicks -= 1;
    droppedTicks += 1;
    if (droppedTicks === 1 || droppedTicks % 100 === 0) {
      console.warn(
        `[trade-worker] Settlement queue is backlogged; dropped ${droppedTicks} ticks.`,
      );
    }
    return;
  }

  const { formatted, lastDigit: digit } = formatQuote(tick.quote, decimals);
  if (!Number.isInteger(digit)) {
    pendingTicks -= 1;
    return;
  }
  const tickId = `${symbol}:${tick.epoch}:${formatted}`;
  const receivedAt = new Date().toISOString();
  const epochMs = tick.epoch! * 1000;
  tickQueue = tickQueue
    .then(async () => {
      if (stopping || !leaseHeld) return;
      const { error } = await db.rpc("publish_deriv_tick", {
        p_owner_id: ownerId,
        p_symbol: symbol,
        p_tick_id: tickId,
        p_price: tick.quote,
        p_digit: digit,
        p_epoch_at: new Date(epochMs).toISOString(),
        p_received_at: receivedAt,
      });
      if (error) {
        if (error.message.includes("WORKER_LEASE_LOST")) {
          leaseHeld = false;
          return;
        }
        throw new Error(`Tick settlement failed: ${error.message}`);
      }
      await publishMarketTick(
        {
          symbol,
          price: formatted,
          quote: tick.quote!,
          digit,
          epoch: tick.epoch!,
          receivedAt,
          decimals,
          workerId: ownerId,
        },
        Math.max(15_000, tickStaleThresholdMs * 3),
      );
    })
    .catch((error: unknown) => {
      console.error(
        "[trade-worker] Tick processing error:",
        error instanceof Error ? error.message : "unknown_error",
      );
    })
    .finally(() => {
      pendingTicks = Math.max(0, pendingTicks - 1);
    });
}

function connectProvider(db: SupabaseClient) {
  if (stopping || provider || !leaseHeld) return;
  const connection = new WebSocket(providerUrl, { handshakeTimeout: 10_000 });
  provider = connection;
  connection.on("open", () => {
    console.info("[trade-worker] Connected to Deriv market feed.");
    sendProvider({ active_symbols: "brief", req_id: nextRequestId() });
  });
  connection.on("message", (raw) => {
    const message = parseMessage(raw);
    if (!message) return;
    if (message.error) {
      console.warn(
        `[trade-worker] Deriv feed error (${message.error.code ?? "unknown"}): ${message.error.message ?? ""}`,
      );
      return;
    }
    if (message.msg_type === "active_symbols" && Array.isArray(message.active_symbols)) {
      void refreshMarketCatalog(db, message.active_symbols).catch((error: unknown) => {
        console.error(
          "[trade-worker] Market catalog refresh failed:",
          error instanceof Error ? error.message : "unknown_error",
        );
      });
      return;
    }
    if (message.msg_type === "tick" && message.tick) {
      enqueueTick(db, message.tick, message.subscription?.id);
    }
  });
  connection.on("close", () => {
    if (provider === connection) provider = null;
    subscriptions.clear();
    pendingSubscriptions.clear();
    if (!stopping && leaseHeld && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectProvider(db);
      }, 2000);
    }
  });
  connection.on("error", (error) => {
    console.error("[trade-worker] Provider socket error:", error.message);
    connection.close();
  });
}

async function maintainLeaseAndSettings(db: SupabaseClient) {
  const { data: settings, error: settingsError } = await db
    .from("market_runtime_settings")
    .select("market_data_enabled,tick_stale_threshold_ms")
    .eq("singleton", true)
    .maybeSingle();
  if (settingsError || !settings) {
    console.warn(
      `[trade-worker] Waiting for trading migration (${settingsError?.message ?? "missing settings"}).`,
    );
    return;
  }
  if (typeof settings.tick_stale_threshold_ms === "number") {
    tickStaleThresholdMs = settings.tick_stale_threshold_ms;
  }
  const { data: acquired, error: leaseError } = await db.rpc("acquire_market_worker_lease", {
    p_owner_id: ownerId,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (leaseError) {
    console.warn("[trade-worker] Could not acquire lease:", leaseError.message);
    return;
  }
  if (acquired !== true) {
    if (leaseHeld) {
      console.warn("[trade-worker] Lease acquired by another worker; entering standby.");
      leaseHeld = false;
      provider?.close();
    }
    return;
  }

  const newlyAcquired = !leaseHeld;
  leaseHeld = true;
  if (newlyAcquired) {
    console.info(`[trade-worker] Acquired settlement lease (${ownerId.slice(0, 8)}).`);
  }
  if (!provider) connectProvider(db);
  if (provider?.readyState === WebSocket.OPEN) {
    await reconcileSubscriptions(db);
  }
}

export async function stopSettlementWorker(): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (settingsTimer) clearInterval(settingsTimer);
  if (catalogTimer) clearInterval(catalogTimer);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  heartbeatTimer = null;
  settingsTimer = null;
  catalogTimer = null;
  reconnectTimer = null;
  if (unsubscribeControls) {
    await unsubscribeControls();
    unsubscribeControls = null;
  }
  provider?.close();
  provider = null;
  const db = getDbClient();
  if (leaseHeld && db) {
    const { error } = await db.rpc("release_market_worker_lease", { p_owner_id: ownerId });
    if (error) console.error("[trade-worker] Could not release worker lease:", error.message);
    leaseHeld = false;
  }
  started = false;
}

export async function startSettlementWorker(): Promise<boolean> {
  if (started) return true;
  const db = getDbClient();
  if (!db) {
    console.warn(
      "[trade-worker] Settlement worker disabled: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY.",
    );
    return false;
  }
  started = true;
  stopping = false;

  await maintainLeaseAndSettings(db);
  heartbeatTimer = setInterval(() => {
    void maintainLeaseAndSettings(db).catch((error: unknown) => {
      console.error(
        "[trade-worker] Heartbeat error:",
        error instanceof Error ? error.message : "unknown_error",
      );
    });
  }, HEARTBEAT_MS);
  settingsTimer = setInterval(() => {
    void reconcileSubscriptions(db).catch((error: unknown) => {
      console.error(
        "[trade-worker] Subscription refresh error:",
        error instanceof Error ? error.message : "unknown_error",
      );
    });
  }, SETTINGS_POLL_MS);
  catalogTimer = setInterval(() => {
    sendProvider({ active_symbols: "brief", req_id: nextRequestId() });
  }, CATALOG_POLL_MS);

  unsubscribeControls = await subscribeControlUpdates(() => {
    void reconcileSubscriptions(db).catch((error: unknown) => {
      console.error(
        "[trade-worker] Control update sync failed:",
        error instanceof Error ? error.message : "unknown_error",
      );
    });
  });

  console.info("[trade-worker] Settlement worker initialized.");
  return true;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void stopSettlementWorker().then(() => process.exit(0));
    });
  }
  void startSettlementWorker().then((ok) => {
    if (!ok) process.exit(1);
  });
}
