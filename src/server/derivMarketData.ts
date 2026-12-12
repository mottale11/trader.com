import { randomInt } from "node:crypto";
import { createServer } from "node:http";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { PREFERRED_MARKET_SYMBOLS } from "../services/marketEngine";
import type { Instrument, TickPoint } from "../types/trading";
import { getRedisHealth, type RedisHealth } from "./redisClient";

const INITIAL_SYMBOLS = new Set<string>(PREFERRED_MARKET_SYMBOLS);
const DEFAULT_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const MAX_CLIENT_SUBSCRIPTIONS = 8;
const MAX_HISTORY_COUNT = 1000;
const HISTORY_TIMEOUT_MS = 12_000;

interface ProviderSymbol {
  exchange_is_open?: number;
  is_trading_suspended?: number;
  market?: string;
  pip_size?: number;
  underlying_symbol?: string;
  underlying_symbol_name?: string;
}

interface ProviderTick {
  epoch?: number;
  id?: string;
  pip_size?: number;
  quote?: number;
  symbol?: string;
}

interface ProviderMessage {
  active_symbols?: ProviderSymbol[];
  error?: { code?: string; message?: string };
  history?: { prices?: number[]; times?: number[] };
  msg_type?: string;
  pip_size?: number;
  req_id?: number;
  subscription?: { id?: string };
  tick?: ProviderTick;
}

interface ClientState {
  authenticated: boolean;
  userId: string | null;
  symbols: Set<string>;
  messageWindowStartedAt: number;
  messageCount: number;
  historyWindowStartedAt: number;
  historyCount: number;
  alive: boolean;
}

interface PendingHistory {
  client: WebSocket;
  symbol: string;
  timeout: NodeJS.Timeout;
}

export interface DerivMarketStatus {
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
  distribution: "in_process" | "redis_pubsub";
  singleInstanceOnly: boolean;
  redis?: RedisHealth;
}

export function decimalsFromPipSize(pipSize: unknown): number | null {
  if (typeof pipSize !== "number" || !Number.isFinite(pipSize) || pipSize <= 0) {
    return null;
  }
  const decimalPart = pipSize.toFixed(12).replace(/0+$/, "").split(".")[1] ?? "";
  return decimalPart.length;
}

function decimalsFromResponsePrecision(value: unknown, fallback: number): number {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 12
  ) {
    return value;
  }
  return decimalsFromPipSize(value) ?? fallback;
}

function categoryFor(symbol: string, name: string): Instrument["category"] {
  const normalizedName = name.toLowerCase();
  if (symbol.startsWith("1HZ") || normalizedName.includes("(1s)")) {
    return "Volatility (1s)";
  }
  if (normalizedName.includes("volatility")) return "Volatility";
  if (normalizedName.includes("jump")) return "Jump Indices";
  return "Other Synthetic";
}

export function normalizeActiveSymbols(input: unknown): Instrument[] {
  if (!Array.isArray(input)) return [];

  const instruments: Instrument[] = [];
  for (const candidate of input) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as ProviderSymbol;
    if (
      item.market !== "synthetic_index" ||
      typeof item.underlying_symbol !== "string" ||
      !/^\w{2,30}$/.test(item.underlying_symbol) ||
      typeof item.underlying_symbol_name !== "string"
    ) {
      continue;
    }

    const decimals = decimalsFromPipSize(item.pip_size);
    if (decimals === null) continue;

    instruments.push({
      symbol: item.underlying_symbol,
      name: item.underlying_symbol_name,
      shortName: item.underlying_symbol_name.replace(/\s+Index$/i, ""),
      category: categoryFor(item.underlying_symbol, item.underlying_symbol_name),
      decimals,
      available: item.exchange_is_open === 1 && item.is_trading_suspended !== 1,
      enabled: INITIAL_SYMBOLS.has(item.underlying_symbol),
    });
  }

  return instruments.sort((left, right) => {
    const leftPreferred = INITIAL_SYMBOLS.has(left.symbol) ? 0 : 1;
    const rightPreferred = INITIAL_SYMBOLS.has(right.symbol) ? 0 : 1;
    return leftPreferred - rightPreferred || left.name.localeCompare(right.name);
  });
}

export function normalizeProviderTick(
  input: ProviderTick,
  instrument: Instrument,
  receivedAt = new Date(),
): TickPoint | null {
  if (
    input.symbol !== instrument.symbol ||
    typeof input.quote !== "number" ||
    !Number.isFinite(input.quote) ||
    input.quote <= 0 ||
    typeof input.epoch !== "number" ||
    !Number.isSafeInteger(input.epoch) ||
    input.epoch <= 0
  ) {
    return null;
  }

  const precision = decimalsFromResponsePrecision(input.pip_size, instrument.decimals);
  const formatted = input.quote.toFixed(precision);
  const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
  if (!Number.isInteger(lastDigit)) return null;

  return {
    epoch: input.epoch * 1000,
    quote: input.quote,
    price: formatted,
    formatted,
    lastDigit,
    receivedAt: receivedAt.toISOString(),
    source: "live",
  };
}

function parseRawMessage(data: RawData): string {
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  return Buffer.from(data).toString("utf8");
}

function isOpen(socket: WebSocket | null): socket is WebSocket {
  return socket !== null && socket.readyState === WebSocket.OPEN;
}

function readPositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export class DerivMarketDataService {
  private readonly wsServer = new WebSocketServer({
    noServer: true,
    maxPayload: 8192,
    perMessageDeflate: false,
  });
  private readonly clients = new Map<WebSocket, ClientState>();
  private readonly subscribers = new Map<string, Set<WebSocket>>();
  private readonly providerSubscriptions = new Map<string, string>();
  private readonly pendingProviderSubscriptions = new Set<string>();
  private readonly providerRequestSymbols = new Map<number, string>();
  private readonly latestTicks = new Map<string, TickPoint>();
  private readonly pendingHistory = new Map<number, PendingHistory>();
  private instruments: Instrument[] = [];
  private provider: WebSocket | null = null;
  private supabaseAdmin: SupabaseClient | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private discoveryTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private requestId = 0;
  private started = false;
  private stopping = false;
  private connectedAt: string | null = null;
  private lastTickAt: string | null = null;
  private lastError: string | null = null;
  private reconnectCount = 0;
  private errorCount = 0;
  private tickWindowStartedAt = Date.now();
  private tickWindowCount = 0;
  private ticksPerSecond = 0;

  constructor(private readonly httpServer: ReturnType<typeof createServer>) {
    this.httpServer.on("upgrade", (request, socket, head) => {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      if (requestUrl.pathname !== "/api/market-stream") return;
      if (!this.isAllowedOrigin(request.headers.origin, request.headers.host)) {
        socket.destroy();
        return;
      }

      this.wsServer.handleUpgrade(request, socket, head, (client) => {
        this.wsServer.emit("connection", client, request);
      });
    });

    this.wsServer.on("connection", (client) => this.onClientConnection(client));
  }

  start() {
    if (this.started) return;
    this.started = true;
    if (!this.isEnabled()) return;

    this.connectToProvider();
    this.healthTimer = setInterval(() => {
      this.updateTickRate();
      this.heartbeatClients();
      this.broadcastStatus();
    }, readPositiveInteger(process.env.DERIV_HEALTH_CHECK_INTERVAL_MS, 5000));
    this.discoveryTimer = setInterval(() => this.requestActiveSymbols(), 15 * 60 * 1000);
  }

  stop() {
    this.stopping = true;
    if (this.healthTimer) clearInterval(this.healthTimer);
    if (this.discoveryTimer) clearInterval(this.discoveryTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const pending of this.pendingHistory.values()) clearTimeout(pending.timeout);
    this.pendingHistory.clear();
    for (const client of this.clients.keys()) client.close(1001, "Server shutting down");
    this.provider?.close();
    this.wsServer.close();
  }

  getStatus(): DerivMarketStatus {
    const enabled = this.isEnabled();
    const connected = isOpen(this.provider);
    const staleThreshold = readPositiveInteger(
      process.env.DERIV_TICK_STALE_THRESHOLD_MS,
      5000,
    );
    const lastTickTime = this.lastTickAt ? Date.parse(this.lastTickAt) : 0;
    const hasStaleSubscriber = [...this.subscribers.keys()].some((symbol) => {
      const lastTick = this.latestTicks.get(symbol);
      return !lastTick || Date.now() - Date.parse(lastTick.receivedAt) > staleThreshold;
    });
    let status: DerivMarketStatus["status"];

    if (!enabled) status = "disabled";
    else if (!connected) status = this.started ? "disconnected" : "connecting";
    else if (hasStaleSubscriber) status = "stale";
    else if (lastTickTime && Date.now() - lastTickTime <= staleThreshold) {
      status = "live";
    } else {
      status = "connecting";
    }

    const redis = getRedisHealth();
    return {
      provider: "deriv",
      enabled,
      status,
      connectedAt: this.connectedAt,
      lastTickAt: this.lastTickAt,
      activeSymbols: this.instruments.length,
      activeSubscriptions: this.providerSubscriptions.size,
      ticksPerSecond: this.ticksPerSecond,
      reconnectCount: this.reconnectCount,
      errorCount: this.errorCount,
      lastError: this.lastError,
      distribution: redis.connected ? "redis_pubsub" : "in_process",
      singleInstanceOnly: !redis.connected,
      redis,
    };
  }

  getInstruments() {
    return this.instruments;
  }

  private isEnabled() {
    return process.env.DERIV_CONNECTION_ENABLED?.trim().toLowerCase() !== "false";
  }

  private isAllowedOrigin(origin: string | undefined, host: string | undefined) {
    if (!origin || !host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  private getAdminClient() {
    if (this.supabaseAdmin) return this.supabaseAdmin;
    const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
    const key =
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.SUPABASE_SECRET_KEY?.trim();
    if (!url || !key) return null;
    this.supabaseAdmin = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    return this.supabaseAdmin;
  }

  private async authenticate(token: string) {
    const client = this.getAdminClient();
    if (!client) return null;
    const { data, error } = await client.auth.getUser(token);
    return error || !data.user ? null : data.user.id;
  }

  private onClientConnection(client: WebSocket) {
    const state: ClientState = {
      authenticated: false,
      userId: null,
      symbols: new Set(),
      messageWindowStartedAt: Date.now(),
      messageCount: 0,
      historyWindowStartedAt: Date.now(),
      historyCount: 0,
      alive: true,
    };
    this.clients.set(client, state);

    const authTimeout = setTimeout(() => {
      if (!state.authenticated) client.close(1008, "Authentication required");
    }, 5000);

    client.on("message", (raw, isBinary) => {
      if (isBinary) {
        client.close(1003, "Text messages only");
        return;
      }
      void this.handleClientMessage(client, state, parseRawMessage(raw))
        .catch(() => this.sendClientError(client, "Request could not be processed."));
    });
    client.on("pong", () => {
      state.alive = true;
    });
    client.on("close", () => {
      clearTimeout(authTimeout);
      this.removeClient(client, state);
    });
    client.on("error", () => this.removeClient(client, state));
  }

  private async handleClientMessage(client: WebSocket, state: ClientState, raw: string) {
    if (raw.length > 4096 || !this.allowClientMessage(state)) {
      client.close(1008, "Message limit exceeded");
      return;
    }

    let message: { event?: string; token?: string; symbol?: string; count?: number };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      this.sendClientError(client, "Invalid JSON message.");
      return;
    }

    if (!state.authenticated) {
      if (message.event !== "auth" || typeof message.token !== "string" || message.token.length > 4096) {
        client.close(1008, "Authentication required");
        return;
      }
      const userId = await this.authenticate(message.token);
      if (!userId) {
        this.send(client, { event: "market.error", data: { code: "AUTH_REQUIRED" } });
        client.close(1008, "Invalid session");
        return;
      }
      state.authenticated = true;
      state.userId = userId;
      this.send(client, { event: "auth.ok" });
      this.send(client, { event: "market.connection.status", data: this.getStatus() });
      this.send(client, { event: "market.symbols.updated", data: this.instruments });
      return;
    }

    if (message.event === "subscribe") {
      if (typeof message.symbol !== "string" || !this.isSubscribable(message.symbol)) {
        this.sendClientError(client, "This market is not enabled or available.", "SYMBOL_UNAVAILABLE");
        return;
      }
      if (!state.symbols.has(message.symbol) && state.symbols.size >= MAX_CLIENT_SUBSCRIPTIONS) {
        this.sendClientError(client, "The subscription limit has been reached.", "SUBSCRIPTION_LIMIT");
        return;
      }
      this.addSubscriber(message.symbol, client, state);
      return;
    }

    if (message.event === "unsubscribe") {
      if (typeof message.symbol === "string") this.removeSubscriber(message.symbol, client, state);
      return;
    }

    if (message.event === "history") {
      if (typeof message.symbol !== "string" || !this.isSubscribable(message.symbol)) {
        this.sendClientError(client, "This market is not enabled or available.", "SYMBOL_UNAVAILABLE");
        return;
      }
      if (!this.allowHistoryRequest(state)) {
        this.sendClientError(client, "Historical data request limit reached.", "HISTORY_RATE_LIMIT");
        return;
      }
      const count = Number.isSafeInteger(message.count)
        ? Math.min(MAX_HISTORY_COUNT, Math.max(1, message.count ?? 240))
        : 240;
      this.requestHistory(client, message.symbol, count);
      return;
    }

    this.sendClientError(client, "Unsupported market-data request.");
  }

  private allowClientMessage(state: ClientState) {
    const now = Date.now();
    if (now - state.messageWindowStartedAt >= 1000) {
      state.messageWindowStartedAt = now;
      state.messageCount = 0;
    }
    state.messageCount += 1;
    return state.messageCount <= 20;
  }

  private allowHistoryRequest(state: ClientState) {
    const now = Date.now();
    if (now - state.historyWindowStartedAt >= 60_000) {
      state.historyWindowStartedAt = now;
      state.historyCount = 0;
    }
    state.historyCount += 1;
    return state.historyCount <= 10;
  }

  private isSubscribable(symbol: string) {
    return this.instruments.some(
      (instrument) =>
        instrument.symbol === symbol && instrument.enabled && instrument.available,
    );
  }

  private addSubscriber(symbol: string, client: WebSocket, state: ClientState) {
    let symbolSubscribers = this.subscribers.get(symbol);
    if (!symbolSubscribers) {
      symbolSubscribers = new Set();
      this.subscribers.set(symbol, symbolSubscribers);
    }
    symbolSubscribers.add(client);
    state.symbols.add(symbol);
    const latest = this.latestTicks.get(symbol);
    if (latest) this.send(client, { event: "market.tick", data: this.toMarketTick(symbol, latest) });
    this.subscribeProviderSymbol(symbol);
  }

  private removeSubscriber(symbol: string, client: WebSocket, state: ClientState) {
    const symbolSubscribers = this.subscribers.get(symbol);
    symbolSubscribers?.delete(client);
    state.symbols.delete(symbol);
    if (symbolSubscribers?.size) return;
    this.subscribers.delete(symbol);
    this.unsubscribeProviderSymbol(symbol);
  }

  private removeClient(client: WebSocket, state: ClientState) {
    for (const symbol of state.symbols) this.removeSubscriber(symbol, client, state);
    this.clients.delete(client);
    for (const [requestId, pending] of this.pendingHistory) {
      if (pending.client === client) {
        clearTimeout(pending.timeout);
        this.pendingHistory.delete(requestId);
      }
    }
  }

  private connectToProvider() {
    if (this.stopping || !this.isEnabled()) return;
    const url = process.env.DERIV_PUBLIC_WS_URL?.trim() || DEFAULT_WS_URL;
    try {
      const provider = new WebSocket(url, { handshakeTimeout: 10_000 });
      this.provider = provider;
      provider.on("open", () => {
        this.connectedAt = new Date().toISOString();
        this.lastError = null;
        this.requestActiveSymbols();
        this.broadcastStatus();
      });
      provider.on("message", (raw, isBinary) => {
        if (isBinary) {
          this.recordError("Provider sent a binary message.");
          return;
        }
        this.handleProviderMessage(parseRawMessage(raw));
      });
      provider.on("error", () => {
        this.recordError("Deriv WebSocket connection error.");
      });
      provider.on("close", () => {
        if (this.provider === provider) this.provider = null;
        this.connectedAt = null;
        this.providerSubscriptions.clear();
        this.pendingProviderSubscriptions.clear();
        this.providerRequestSymbols.clear();
        this.rejectPendingHistory("Market-data provider disconnected.");
        this.broadcastStatus();
        this.scheduleReconnect();
      });
    } catch {
      this.recordError("Could not start the Deriv WebSocket connection.");
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (
      this.stopping ||
      !this.isEnabled() ||
      process.env.DERIV_RECONNECT_ENABLED?.trim().toLowerCase() === "false" ||
      this.reconnectTimer
    ) {
      return;
    }

    const maxDelay = readPositiveInteger(process.env.DERIV_RECONNECT_MAX_DELAY_MS, 30_000);
    const baseDelay = Math.min(1000 * 2 ** Math.min(this.reconnectAttempt, 10), maxDelay);
    const delay = Math.round(baseDelay * (0.8 + randomInt(0, 401) / 1000));
    this.reconnectAttempt += 1;
    this.reconnectCount += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectToProvider();
    }, delay);
  }

  private requestActiveSymbols() {
    if (!isOpen(this.provider)) return;
    this.sendProvider({ active_symbols: "brief", req_id: this.nextRequestId() });
  }

  private subscribeProviderSymbol(symbol: string) {
    if (
      !isOpen(this.provider) ||
      this.providerSubscriptions.has(symbol) ||
      this.pendingProviderSubscriptions.has(symbol)
    ) {
      return;
    }
    const reqId = this.nextRequestId();
    this.pendingProviderSubscriptions.add(symbol);
    this.providerRequestSymbols.set(reqId, symbol);
    this.sendProvider({
      ticks: symbol,
      subscribe: 1,
      req_id: reqId,
    });
  }

  private requestHistory(client: WebSocket, symbol: string, count: number) {
    if (!isOpen(this.provider)) {
      this.sendClientError(client, "Market-data provider is not connected.", "PROVIDER_UNAVAILABLE");
      return;
    }
    const reqId = this.nextRequestId();
    const timeout = setTimeout(() => {
      this.pendingHistory.delete(reqId);
      this.sendClientError(client, "Historical market data request timed out.", "HISTORY_TIMEOUT");
    }, HISTORY_TIMEOUT_MS);
    this.pendingHistory.set(reqId, { client, symbol, timeout });
    this.sendProvider({
      ticks_history: symbol,
      count,
      end: "latest",
      style: "ticks",
      req_id: reqId,
    });
  }

  private handleProviderMessage(raw: string) {
    let message: ProviderMessage;
    try {
      message = JSON.parse(raw) as ProviderMessage;
    } catch {
      this.recordError("Deriv sent malformed JSON.");
      return;
    }

    if (message.error) {
      this.recordError(message.error.code || "Provider request failed.");
      if (typeof message.req_id === "number") {
        const failedSymbol = this.providerRequestSymbols.get(message.req_id);
        if (failedSymbol) {
          this.providerRequestSymbols.delete(message.req_id);
          this.pendingProviderSubscriptions.delete(failedSymbol);
        }
        const pending = this.pendingHistory.get(message.req_id);
        if (pending) {
          clearTimeout(pending.timeout);
          this.pendingHistory.delete(message.req_id);
          this.sendClientError(pending.client, "Historical data is unavailable.", "HISTORY_UNAVAILABLE");
        }
      }
      this.broadcastStatus();
      return;
    }

    if (message.msg_type === "active_symbols") {
      this.instruments = normalizeActiveSymbols(message.active_symbols);
      for (const symbol of this.subscribers.keys()) {
        if (this.isSubscribable(symbol)) {
          this.subscribeProviderSymbol(symbol);
        } else {
          this.unsubscribeProviderSymbol(symbol);
          this.broadcastToSymbol(symbol, {
            event: "market.error",
            data: { code: "SYMBOL_UNAVAILABLE", message: "This market is no longer available." },
          });
        }
      }
      this.broadcast({ event: "market.symbols.updated", data: this.instruments });
      this.broadcastStatus();
      return;
    }

    if (message.msg_type === "tick" && message.tick) {
      this.handleProviderTick(message.tick, message.subscription?.id);
      return;
    }

    if (message.msg_type === "history" && typeof message.req_id === "number") {
      this.handleHistoryResponse(message);
    }
  }

  private handleProviderTick(tick: ProviderTick, subscriptionId?: string) {
    if (typeof tick.symbol !== "string") return;
    const instrument = this.instruments.find((item) => item.symbol === tick.symbol);
    if (!instrument || !instrument.enabled || !instrument.available) return;
    this.pendingProviderSubscriptions.delete(tick.symbol);
    for (const [requestId, requestedSymbol] of this.providerRequestSymbols) {
      if (requestedSymbol === tick.symbol) this.providerRequestSymbols.delete(requestId);
    }
    if (!this.subscribers.has(tick.symbol)) {
      if (subscriptionId && isOpen(this.provider)) {
        this.sendProvider({ forget: subscriptionId, req_id: this.nextRequestId() });
      }
      this.providerSubscriptions.delete(tick.symbol);
      return;
    }
    const point = normalizeProviderTick(tick, instrument);
    if (!point) {
      this.recordError("Deriv sent an invalid tick.");
      return;
    }

    const previous = this.latestTicks.get(tick.symbol);
    if (previous && point.epoch <= previous.epoch) return;
    this.latestTicks.set(tick.symbol, point);
    this.lastTickAt = point.receivedAt;
    this.tickWindowCount += 1;
    this.reconnectAttempt = 0;
    if (subscriptionId) this.providerSubscriptions.set(tick.symbol, subscriptionId);
    this.broadcastToSymbol(tick.symbol, {
      event: "market.tick",
      data: this.toMarketTick(tick.symbol, point, subscriptionId),
    });
    this.broadcastStatus();
  }

  private unsubscribeProviderSymbol(symbol: string) {
    const subscriptionId = this.providerSubscriptions.get(symbol);
    if (subscriptionId && isOpen(this.provider)) {
      this.sendProvider({ forget: subscriptionId, req_id: this.nextRequestId() });
    }
    this.providerSubscriptions.delete(symbol);
    this.pendingProviderSubscriptions.delete(symbol);
    for (const [requestId, requestedSymbol] of this.providerRequestSymbols) {
      if (requestedSymbol === symbol) this.providerRequestSymbols.delete(requestId);
    }
  }

  private handleHistoryResponse(message: ProviderMessage) {
    if (typeof message.req_id !== "number") return;
    const pending = this.pendingHistory.get(message.req_id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pendingHistory.delete(message.req_id);

    const instrument = this.instruments.find((item) => item.symbol === pending.symbol);
    const prices = message.history?.prices;
    const times = message.history?.times;
    if (!instrument || !Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length) {
      this.sendClientError(pending.client, "Historical data response was invalid.", "INVALID_HISTORY");
      return;
    }

    const precision = decimalsFromResponsePrecision(message.pip_size, instrument.decimals);
    const receivedAt = new Date().toISOString();
    const ticks: TickPoint[] = [];
    for (let index = 0; index < prices.length; index += 1) {
      const quote = prices[index];
      const epoch = times[index];
      if (!Number.isFinite(quote) || quote <= 0 || !Number.isSafeInteger(epoch) || epoch <= 0) continue;
      const formatted = quote.toFixed(precision);
      const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
      if (!Number.isInteger(lastDigit)) continue;
      ticks.push({
        epoch: epoch * 1000,
        quote,
        price: formatted,
        formatted,
        lastDigit,
        receivedAt,
        source: "history",
      });
    }

    this.send(pending.client, {
      event: "market.history.response",
      data: { symbol: pending.symbol, ticks },
    });
  }

  private toMarketTick(symbol: string, tick: TickPoint, subscriptionId?: string) {
    return {
      provider: "deriv",
      symbol,
      price: tick.price,
      epoch: Math.floor(tick.epoch / 1000),
      receivedAt: tick.receivedAt,
      subscriptionId: subscriptionId ?? null,
      source: tick.source,
      status: this.getStatus().status,
      decimals: this.instruments.find((instrument) => instrument.symbol === symbol)?.decimals ?? 2,
    };
  }

  private sendProvider(message: Record<string, unknown>) {
    if (!isOpen(this.provider)) return;
    this.provider.send(JSON.stringify(message));
  }

  private nextRequestId() {
    this.requestId = (this.requestId + 1) % Number.MAX_SAFE_INTEGER;
    return this.requestId;
  }

  private recordError(message: string) {
    this.errorCount += 1;
    this.lastError = message.slice(0, 200);
    console.error("[deriv-market]", this.lastError);
  }

  private rejectPendingHistory(message: string) {
    for (const [requestId, pending] of this.pendingHistory) {
      clearTimeout(pending.timeout);
      this.sendClientError(pending.client, message, "PROVIDER_UNAVAILABLE");
      this.pendingHistory.delete(requestId);
    }
  }

  private updateTickRate() {
    const now = Date.now();
    const elapsedSeconds = Math.max(1, (now - this.tickWindowStartedAt) / 1000);
    this.ticksPerSecond = Number((this.tickWindowCount / elapsedSeconds).toFixed(2));
    this.tickWindowStartedAt = now;
    this.tickWindowCount = 0;
  }

  private heartbeatClients() {
    for (const [client, state] of this.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!state.alive) {
        client.terminate();
        continue;
      }
      state.alive = false;
      client.ping();
    }
  }

  private broadcastStatus() {
    this.broadcast({ event: "market.connection.status", data: this.getStatus() });
  }

  private broadcast(message: { event: string; data: unknown }) {
    for (const [client, state] of this.clients) {
      if (state.authenticated) this.send(client, message);
    }
  }

  private broadcastToSymbol(symbol: string, message: { event: string; data: unknown }) {
    for (const client of this.subscribers.get(symbol) ?? []) this.send(client, message);
  }

  private sendClientError(client: WebSocket, message: string, code = "MARKET_DATA_ERROR") {
    this.send(client, { event: "market.error", data: { code, message } });
  }

  private send(client: WebSocket, message: { event: string; data?: unknown }) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  }
}
