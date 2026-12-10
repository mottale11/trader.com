import "./loadEnv";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { createClient } from "@supabase/supabase-js";
import { formatQuote } from "../services/marketEngine";
import { normalizeActiveSymbols } from "./derivMarketData";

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
const supabaseUrl = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
const serviceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
const providerUrl =
  process.env.DERIV_PUBLIC_WS_URL?.trim() ||
  "wss://api.derivws.com/trading/v1/options/ws/public";

if (!supabaseUrl || !serviceKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for the settlement worker.");
}

const db = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const subscriptions = new Map<string, string>();
let availableSymbols = new Set<string>();
let instrumentDecimals = new Map<string, number>();
let provider: WebSocket | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let settingsTimer: NodeJS.Timeout | null = null;
let catalogTimer: NodeJS.Timeout | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let requestId = 0;
let pendingTicks = 0;
let tickQueue = Promise.resolve();
let stopping = false;
let leaseHeld = false;

function nextRequestId() {
  requestId = (requestId + 1) % Number.MAX_SAFE_INTEGER;
  return requestId;
}

function sendProvider(message: Record<string, unknown>) {
  if (provider?.readyState === WebSocket.OPEN) {
    provider.send(JSON.stringify(message));
  }
}

async function loadEnabledSymbols() {
  const [settingsResult, controlsResult, openPositionsResult] = await Promise.all([
    db.from("market_runtime_settings").select("market_data_enabled").eq("singleton", true).maybeSingle(),
    db.from("market_instrument_controls").select("symbol,enabled").eq("enabled", true),
    db.from("trade_positions").select("instrument_symbol").eq("status", "open"),
  ]);
  const error = settingsResult.error ?? controlsResult.error ?? openPositionsResult.error;
  if (error || !settingsResult.data) {
    throw new Error(`Could not load market controls: ${error?.message ?? "missing settings"}`);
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

async function reconcileSubscriptions() {
  const enabled = await loadEnabledSymbols();
  for (const [symbol, subscriptionId] of subscriptions) {
    if (!enabled.has(symbol) || !availableSymbols.has(symbol)) {
      sendProvider({ forget: subscriptionId, req_id: nextRequestId() });
      subscriptions.delete(symbol);
    }
  }
  for (const symbol of enabled) {
    if (availableSymbols.has(symbol) && !subscriptions.has(symbol)) {
      sendProvider({ ticks: symbol, subscribe: 1, req_id: nextRequestId() });
    }
  }
}

async function refreshMarketCatalog(activeSymbols: unknown[]) {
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
  if (instrumentError) throw new Error(`Could not load instrument precision: ${instrumentError.message}`);
  const instrumentRows = (instruments ?? []) as InstrumentRow[];
  instrumentDecimals = new Map(instrumentRows.map((instrument) => [
    instrument.symbol,
    providerDecimals.get(instrument.symbol) ?? instrument.decimals,
  ]));
  for (const instrument of instrumentRows) {
    const providerPrecision = providerDecimals.get(instrument.symbol);
    if (providerPrecision !== undefined && providerPrecision !== instrument.decimals) {
      const { error } = await db.from("instruments")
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
  await reconcileSubscriptions();
}

function parseMessage(raw: WebSocket.RawData): ProviderMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw.toString());
    return typeof parsed === "object" && parsed !== null ? parsed as ProviderMessage : null;
  } catch {
    return null;
  }
}

function enqueueTick(tick: NonNullable<ProviderMessage["tick"]>, subscriptionId?: string) {
  if (
    typeof tick.symbol !== "string" ||
    !Number.isSafeInteger(tick.epoch) ||
    typeof tick.quote !== "number" ||
    !Number.isFinite(tick.quote) ||
    tick.quote <= 0
  ) return;
  const symbol = tick.symbol;
  const decimals = instrumentDecimals.get(symbol);
  if (decimals === undefined || !availableSymbols.has(symbol)) return;
  if (subscriptionId) subscriptions.set(symbol, subscriptionId);
  pendingTicks += 1;
  if (pendingTicks > MAX_PENDING_TICKS) {
    void stopWorker(new Error("Settlement queue exceeded its safe limit."));
    return;
  }

  const { formatted, lastDigit: digit } = formatQuote(tick.quote, decimals);
  if (!Number.isInteger(digit)) {
    pendingTicks -= 1;
    return;
  }
  const tickId = `${symbol}:${tick.epoch}:${formatted}`;
  const receivedAt = new Date().toISOString();
  tickQueue = tickQueue
    .then(async () => {
      if (stopping) return;
      const { error } = await db.rpc("publish_deriv_tick", {
        p_owner_id: ownerId,
        p_symbol: symbol,
        p_tick_id: tickId,
        p_price: tick.quote,
        p_digit: digit,
        p_epoch_at: new Date(tick.epoch! * 1000).toISOString(),
        p_received_at: receivedAt,
      });
      if (error) throw new Error(`Tick settlement failed: ${error.message}`);
    })
    .catch((error: unknown) => {
      void stopWorker(error instanceof Error ? error : new Error("Tick settlement failed."));
    })
    .finally(() => {
      pendingTicks -= 1;
    });
}

function connectProvider() {
  if (stopping || provider) return;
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
      void stopWorker(new Error(`Deriv feed error: ${message.error.code ?? "unknown"}`));
      return;
    }
    if (message.msg_type === "active_symbols" && Array.isArray(message.active_symbols)) {
      void refreshMarketCatalog(message.active_symbols).catch((error: unknown) => {
        void stopWorker(error instanceof Error ? error : new Error("Market catalog refresh failed."));
      });
      return;
    }
    if (message.msg_type === "tick" && message.tick) {
      enqueueTick(message.tick, message.subscription?.id);
    }
  });
  connection.on("close", () => {
    if (provider === connection) provider = null;
    subscriptions.clear();
    if (!stopping) {
      reconnectTimer = setTimeout(connectProvider, 2000);
    }
  });
  connection.on("error", (error) => {
    console.error("[trade-worker] Provider socket error", error.message);
    connection.close();
  });
}

async function maintainLeaseAndSettings() {
  const { data: settings, error: settingsError } = await db
    .from("market_runtime_settings")
    .select("market_data_enabled")
    .eq("singleton", true)
    .maybeSingle();
  if (settingsError || !settings) {
    throw new Error(`Could not read runtime settings: ${settingsError?.message ?? "missing settings"}`);
  }
  const { data: acquired, error: leaseError } = await db.rpc("acquire_market_worker_lease", {
    p_owner_id: ownerId,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (leaseError || acquired !== true) {
    throw new Error(`Could not renew settlement worker lease: ${leaseError?.message ?? "lease held elsewhere"}`);
  }
  leaseHeld = true;
  if (!provider) connectProvider();
  if (provider?.readyState === WebSocket.OPEN) {
    await reconcileSubscriptions();
  }
}

async function stopWorker(reason?: Error) {
  if (stopping) return;
  stopping = true;
  if (reason) console.error("[trade-worker] Stopping safely:", reason.message);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (settingsTimer) clearInterval(settingsTimer);
  if (catalogTimer) clearInterval(catalogTimer);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  provider?.close();
  provider = null;
  if (leaseHeld) {
    const { error } = await db.rpc("release_market_worker_lease", { p_owner_id: ownerId });
    if (error) console.error("[trade-worker] Could not release worker lease:", error.message);
    leaseHeld = false;
  }
}

async function startWorker() {
  await maintainLeaseAndSettings();
  heartbeatTimer = setInterval(() => {
    void maintainLeaseAndSettings().catch((error: unknown) => {
      void stopWorker(error instanceof Error ? error : new Error("Worker heartbeat failed."));
    });
  }, HEARTBEAT_MS);
  settingsTimer = setInterval(() => {
    void reconcileSubscriptions().catch((error: unknown) => {
      void stopWorker(error instanceof Error ? error : new Error("Market subscription refresh failed."));
    });
  }, SETTINGS_POLL_MS);
  catalogTimer = setInterval(() => {
    sendProvider({ active_symbols: "brief", req_id: nextRequestId() });
  }, CATALOG_POLL_MS);
  console.info("[trade-worker] Settlement worker is running.");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void stopWorker();
  });
}

void startWorker().catch((error: unknown) => {
  void stopWorker(error instanceof Error ? error : new Error("Worker startup failed."));
});
