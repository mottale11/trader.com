import WebSocket from "ws";

const DEFAULT_DERIV_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const REQUEST_TIMEOUT_MS = 6_000;
const CONNECT_TIMEOUT_MS = 5_000;

export interface DerivHistoryQuery {
  symbol: string;
  startEpoch?: number;
  endEpoch: number | "latest";
  count: number;
}

export interface DerivHistoricalTick {
  symbol: string;
  price: number;
  epoch: number;
}

interface DerivResponse {
  error?: { code?: string; message?: string };
  history?: { prices?: unknown[]; times?: unknown[] };
  msg_type?: string;
  req_id?: number;
}

export class DerivHistoryError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "DerivHistoryError";
  }
}

function getProviderUrl() {
  const configured = process.env.DERIV_PUBLIC_WS_URL?.trim() || DEFAULT_DERIV_WS_URL;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new DerivHistoryError("PROVIDER_CONFIG_INVALID", "Deriv market-data URL is invalid.");
  }
  if (url.protocol !== "wss:" || url.hostname !== "api.derivws.com") {
    throw new DerivHistoryError("PROVIDER_CONFIG_INVALID", "Deriv history requires the official secure public API endpoint.");
  }
  return url.toString();
}

export async function getDerivHistoricalTicks(queries: DerivHistoryQuery[]) {
  if (queries.length === 0) return new Map<string, DerivHistoricalTick[]>();
  const url = getProviderUrl();
  const socket = new WebSocket(url, { handshakeTimeout: CONNECT_TIMEOUT_MS });
  let nextRequestId = 0;
  const pending = new Map<
    number,
    { resolve: (ticks: DerivHistoricalTick[]) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; symbol: string }
  >();

  const failAll = (error: Error) => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        socket.terminate();
        reject(new DerivHistoryError("PROVIDER_CONNECT_TIMEOUT", "Deriv historical feed connection timed out."));
      }, CONNECT_TIMEOUT_MS + 250);
      socket.once("open", () => {
        clearTimeout(timeout);
        resolve();
      });
      socket.once("error", () => {
        clearTimeout(timeout);
        reject(new DerivHistoryError("PROVIDER_UNAVAILABLE", "Could not connect to Deriv historical market data."));
      });
    });

    socket.on("message", (raw, isBinary) => {
      if (isBinary) return;
      let response: DerivResponse;
      try {
        response = JSON.parse(raw.toString()) as DerivResponse;
      } catch {
        return;
      }
      if (!Number.isSafeInteger(response.req_id)) return;
      const requestId = response.req_id as number;
      const request = pending.get(requestId);
      if (!request) return;
      if (response.error) {
        clearTimeout(request.timer);
        pending.delete(requestId);
        request.reject(new DerivHistoryError(
          "PROVIDER_HISTORY_ERROR",
          `Deriv historical tick request failed (${String(response.error.code || "PROVIDER_ERROR").slice(0, 60)}).`,
        ));
        return;
      }
      if (response.msg_type !== "history") return;
      clearTimeout(request.timer);
      pending.delete(requestId);
      const prices = response.history?.prices;
      const times = response.history?.times;
      if (!Array.isArray(prices) || !Array.isArray(times) || prices.length !== times.length) {
        request.reject(new DerivHistoryError("PROVIDER_HISTORY_INVALID", "Deriv returned an invalid historical tick response."));
        return;
      }
      const ticks: DerivHistoricalTick[] = [];
      for (let index = 0; index < prices.length; index += 1) {
        const price = Number(prices[index]);
        const epoch = Number(times[index]);
        if (!Number.isSafeInteger(epoch) || !Number.isFinite(price) || price <= 0) continue;
        ticks.push({ symbol: request.symbol, price, epoch });
      }
      request.resolve(ticks);
    });

    socket.once("close", () => failAll(new DerivHistoryError("PROVIDER_DISCONNECTED", "Deriv disconnected before returning all historical ticks.")));
    socket.once("error", () => failAll(new DerivHistoryError("PROVIDER_UNAVAILABLE", "Deriv historical market data connection failed.")));

    const results = await Promise.all(queries.map((query) => new Promise<DerivHistoricalTick[]>((resolve, reject) => {
      if (!/^[A-Z0-9_]{2,30}$/.test(query.symbol) || !Number.isInteger(query.count) || query.count < 1 || query.count > 250) {
        reject(new DerivHistoryError("HISTORY_REQUEST_INVALID", "Historical tick request parameters are invalid."));
        return;
      }
      if (query.startEpoch !== undefined && (!Number.isSafeInteger(query.startEpoch) || query.startEpoch < 0)) {
        reject(new DerivHistoryError("HISTORY_REQUEST_INVALID", "Historical tick time range is invalid."));
        return;
      }
      if (query.endEpoch !== "latest" && (!Number.isSafeInteger(query.endEpoch) || query.endEpoch < 0)) {
        reject(new DerivHistoryError("HISTORY_REQUEST_INVALID", "Historical tick expiry timestamp is invalid."));
        return;
      }
      const reqId = ++nextRequestId;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        reject(new DerivHistoryError("PROVIDER_TIMEOUT", "Deriv did not return historical ticks before timeout."));
      }, REQUEST_TIMEOUT_MS);
      pending.set(reqId, { resolve, reject, timer, symbol: query.symbol });
      const payload: Record<string, unknown> = {
        ticks_history: query.symbol,
        end: query.endEpoch,
        count: query.count,
        style: "ticks",
        req_id: reqId,
      };
      if (query.startEpoch !== undefined) payload.start = query.startEpoch;
      socket.send(JSON.stringify(payload), (error) => {
        if (!error) return;
        const request = pending.get(reqId);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(reqId);
        reject(new DerivHistoryError("PROVIDER_SEND_FAILED", "Could not request Deriv historical ticks."));
      });
    })));

    return new Map(queries.map((query, index) => [
      `${query.symbol}:${query.startEpoch ?? ""}:${query.endEpoch}`,
      results[index],
    ]));
  } catch (error) {
    failAll(error instanceof Error ? error : new DerivHistoryError("PROVIDER_ERROR", "Deriv historical tick request failed."));
    throw error;
  } finally {
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close();
    }
  }
}

export async function getFreshDerivEntryTick(symbol: string, decimals: number) {
  const result = await getDerivHistoricalTicks([{ symbol, endEpoch: "latest", count: 1 }]);
  const ticks = result.get(`${symbol}::latest`) ?? [];
  const latest = ticks.at(-1);
  const nowEpoch = Math.floor(Date.now() / 1000);
  if (!latest) throw new DerivHistoryError("ENTRY_TICK_MISSING", "Deriv did not provide a current entry tick.");
  if (latest.epoch > nowEpoch + 1 || nowEpoch - latest.epoch > 10) {
    throw new DerivHistoryError("ENTRY_TICK_STALE", "Deriv's latest entry tick is stale.");
  }
  return {
    ...latest,
    price: Number(latest.price.toFixed(decimals)),
    digit: Number.parseInt(latest.price.toFixed(decimals).at(-1) ?? "", 10),
  };
}

export function pickDerivSettlementTick(
  ticks: DerivHistoricalTick[],
  expiryEpoch: number,
): DerivHistoricalTick | null {
  const exactTicks = ticks.filter((tick) => tick.epoch === expiryEpoch);
  if (exactTicks.length > 0) {
    return exactTicks.at(-1) ?? null;
  }
  // Standard synthetic indices (e.g. R_10/R_25/R_50/R_75/R_100) tick every 2s or may skip a second;
  // once a tick exists after expiryEpoch, use the earliest tick at or immediately after expiry.
  const postExpiryTick = ticks.find((tick) => tick.epoch > expiryEpoch);
  return postExpiryTick ?? null;
}

export async function getDerivExpiryTick(symbol: string, entryEpoch: number, expiryEpoch: number) {
  const windowEnd = expiryEpoch + 10;
  const result = await getDerivHistoricalTicks([{
    symbol,
    startEpoch: entryEpoch,
    endEpoch: windowEnd,
    count: 250,
  }]);
  const ticks = result.get(`${symbol}:${entryEpoch}:${windowEnd}`) ?? [];
  const tick = pickDerivSettlementTick(ticks, expiryEpoch);
  if (!tick) {
    throw new DerivHistoryError("EXPIRY_TICK_MISSING", "The exact Deriv expiry tick is not available yet.");
  }
  return tick;
}
