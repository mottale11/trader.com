import Redis, { type RedisOptions } from "ioredis";

export interface RedisHealth {
  configured: boolean;
  enabled: boolean;
  connected: boolean;
  status: string;
  mode: "redis" | "memory";
  lastError: string | null;
}

export interface RedisTickPayload {
  symbol: string;
  price: string;
  quote: number;
  digit: number;
  epoch: number;
  receivedAt: string;
  decimals: number;
  workerId: string;
}

const DEFAULT_PREFIX = "traderprofx:";

let commandClient: Redis | null = null;
let subscriberClient: Redis | null = null;
let lastRedisError: string | null = null;
let connectStarted = false;

function getRedisUrl(): string | null {
  const raw = process.env.REDIS_URL?.trim();
  return raw ? raw : null;
}

function isRedisEnabled(): boolean {
  if (process.env.REDIS_ENABLED?.trim().toLowerCase() === "false") {
    return false;
  }
  return Boolean(getRedisUrl());
}

export function getRedisPrefix(): string {
  const raw = process.env.REDIS_KEY_PREFIX?.trim();
  return raw || DEFAULT_PREFIX;
}

function buildRedisOptions(urlString: string): RedisOptions {
  let isTls = false;
  try {
    isTls = new URL(urlString).protocol === "rediss:";
  } catch {
    isTls = urlString.startsWith("rediss://");
  }
  return {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    connectTimeout: 5000,
    retryStrategy(times) {
      return Math.min(times * 500, 15_000);
    },
    ...(isTls ? { tls: {} } : {}),
  };
}

export function getRedisClient(): Redis | null {
  if (!isRedisEnabled()) return null;
  const url = getRedisUrl();
  if (!url) return null;
  if (!commandClient) {
    commandClient = new Redis(url, buildRedisOptions(url));
    commandClient.on("error", (err) => {
      lastRedisError = err.message.slice(0, 200);
    });
    commandClient.on("ready", () => {
      lastRedisError = null;
    });
  }
  if (!connectStarted && commandClient.status === "wait") {
    connectStarted = true;
    void commandClient.connect().catch((err: unknown) => {
      lastRedisError = err instanceof Error ? err.message.slice(0, 200) : "Redis connection failed";
    });
  }
  return commandClient;
}

export function createRedisSubscriber(): Redis | null {
  if (!isRedisEnabled()) return null;
  const url = getRedisUrl();
  if (!url) return null;
  const sub = new Redis(url, buildRedisOptions(url));
  sub.on("error", (err) => {
    lastRedisError = err.message.slice(0, 200);
  });
  return sub;
}

export function getRedisHealth(): RedisHealth {
  const configured = Boolean(getRedisUrl());
  const enabled = isRedisEnabled();
  const client = enabled ? getRedisClient() : null;
  const status = !configured
    ? "unconfigured"
    : !enabled
      ? "disabled"
      : client?.status ?? "disconnected";
  const connected = Boolean(client && client.status === "ready");
  return {
    configured,
    enabled,
    connected,
    status,
    mode: connected ? "redis" : "memory",
    lastError: lastRedisError,
  };
}

export async function publishMarketTick(
  tick: RedisTickPayload,
  ttlMs = 30_000,
): Promise<void> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return;
  const prefix = getRedisPrefix();
  const serialized = JSON.stringify(tick);
  try {
    await client
      .multi()
      .set(`${prefix}market:latest:${tick.symbol}`, serialized, "PX", Math.max(5000, ttlMs))
      .publish(`${prefix}market:ticks:${tick.symbol}`, serialized)
      .exec();
  } catch (err) {
    lastRedisError = err instanceof Error ? err.message.slice(0, 200) : "Redis tick publish failed";
  }
}

export async function getLatestMarketTick(symbol: string): Promise<RedisTickPayload | null> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return null;
  try {
    const raw = await client.get(`${getRedisPrefix()}market:latest:${symbol}`);
    if (!raw) return null;
    return JSON.parse(raw) as RedisTickPayload;
  } catch {
    return null;
  }
}

export async function publishControlUpdate(event: Record<string, unknown>): Promise<void> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return;
  try {
    await client.publish(`${getRedisPrefix()}market:controls:updated`, JSON.stringify(event));
  } catch (err) {
    lastRedisError = err instanceof Error ? err.message.slice(0, 200) : "Redis control publish failed";
  }
}

export async function subscribeControlUpdates(
  onUpdate: () => void,
): Promise<() => Promise<void>> {
  const sub = createRedisSubscriber();
  if (!sub) return async () => {};
  const channel = `${getRedisPrefix()}market:controls:updated`;
  try {
    await sub.connect();
    await sub.subscribe(channel);
    sub.on("message", (incomingChannel) => {
      if (incomingChannel === channel) onUpdate();
    });
    return async () => {
      try {
        await sub.unsubscribe(channel);
        await sub.quit();
      } catch {
        sub.disconnect();
      }
    };
  } catch (err) {
    lastRedisError = err instanceof Error ? err.message.slice(0, 200) : "Redis subscribe failed";
    sub.disconnect();
    return async () => {};
  }
}

export async function subscribeMarketTicks(
  onTick: (tick: RedisTickPayload) => void,
): Promise<() => Promise<void>> {
  if (subscriberClient) {
    try {
      await subscriberClient.quit();
    } catch {
      subscriberClient.disconnect();
    }
    subscriberClient = null;
  }
  const sub = createRedisSubscriber();
  if (!sub) return async () => {};
  subscriberClient = sub;
  const pattern = `${getRedisPrefix()}market:ticks:*`;
  try {
    await sub.connect();
    await sub.psubscribe(pattern);
    sub.on("pmessage", (_pattern, _channel, message) => {
      try {
        const parsed = JSON.parse(message) as RedisTickPayload;
        if (parsed && typeof parsed.symbol === "string") {
          onTick(parsed);
        }
      } catch {
        // Ignore malformed tick payloads
      }
    });
    return async () => {
      try {
        await sub.punsubscribe(pattern);
        await sub.quit();
      } catch {
        sub.disconnect();
      }
      if (subscriberClient === sub) subscriberClient = null;
    };
  } catch (err) {
    lastRedisError = err instanceof Error ? err.message.slice(0, 200) : "Redis tick subscribe failed";
    sub.disconnect();
    if (subscriberClient === sub) subscriberClient = null;
    return async () => {};
  }
}

export async function closeRedis(): Promise<void> {
  if (subscriberClient) {
    try {
      await subscriberClient.quit();
    } catch {
      subscriberClient.disconnect();
    }
    subscriberClient = null;
  }
  if (commandClient) {
    try {
      await commandClient.quit();
    } catch {
      commandClient.disconnect();
    }
    commandClient = null;
    connectStarted = false;
  }
}
