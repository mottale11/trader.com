import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

type DepositStatus =
  | "INITIATED"
  | "AWAITING_PAYMENT"
  | "VERIFYING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED"
  | "RECONCILIATION_REQUIRED";

interface PayHeroDeposit {
  id: string;
  user_id: string;
  amount_kes: number;
  currency: "KES";
  phone_number: string;
  provider_reference: string | null;
  provider_checkout_request_id: string | null;
  external_reference: string;
  idempotency_key: string;
  mpesa_receipt_number: string | null;
  provider_status: string;
  internal_status: DepositStatus;
  provider_fee_kes: number | null;
  provider_metadata: Record<string, unknown> | null;
  callback_received_at: string | null;
  verified_at: string | null;
  credited_at: string | null;
  failure_reason: string | null;
  status_poll_attempts: number;
  next_status_check_at: string | null;
  last_status_check_at: string | null;
  created_at: string;
  updated_at: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: User;
}

interface PayHeroResponse {
  success?: boolean;
  status?: string;
  reference?: string;
  provider_reference?: string;
  third_party_reference?: string;
  payment_reference?: string;
  CheckoutRequestID?: string;
  checkout_request_id?: string;
  external_reference?: string;
  provider?: string;
  phone_number?: string;
  amount?: number;
  fee?: number;
  merchant?: string;
  channel_id?: number;
  error_message?: string;
  message?: string;
  [key: string]: unknown;
}

interface CallbackResponseFields {
  Amount?: number | string;
  CheckoutRequestID?: string;
  checkout_request_id?: string;
  ExternalReference?: string;
  external_reference?: string;
  MerchantRequestID?: string;
  MpesaReceiptNumber?: string;
  mpesa_receipt_number?: string;
  Phone?: string;
  phone?: string;
  ResultCode?: number | string;
  ResultDesc?: string;
  Status?: string;
  User_Reference?: string;
  user_reference?: string;
  Transaction_Reference?: string;
  MPESA_Reference?: string;
  Source?: string;
  channel_id?: number | string;
  fee?: number | string;
  [key: string]: unknown;
}

interface CallbackBody {
  forward_url?: string;
  status?: boolean;
  response?: CallbackResponseFields;
  sent_at?: string;
}

const DEPOSIT_COLUMNS =
  "id,user_id,amount_kes,currency,phone_number,provider_reference,provider_checkout_request_id,external_reference,idempotency_key,mpesa_receipt_number,provider_status,internal_status,provider_fee_kes,provider_metadata,callback_received_at,verified_at,credited_at,failure_reason,status_poll_attempts,next_status_check_at,last_status_check_at,created_at,updated_at";
const FINAL_STATUSES: DepositStatus[] = ["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"];
const PAYHERO_API = "https://backend.payhero.co.ke";
const router = Router();
const inFlightReconciliations = new Map<string, Promise<void>>();

let adminClient: SupabaseClient | null = null;

function getAdminClient(): SupabaseClient | null {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !serviceKey) return null;
  adminClient = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return adminClient;
}

function getMissingAdminVars(): string[] {
  const missing: string[] = [];
  if (!process.env.SUPABASE_URL?.trim() && !process.env.VITE_SUPABASE_URL?.trim()) {
    missing.push("SUPABASE_URL");
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && !process.env.SUPABASE_SECRET_KEY?.trim()) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)");
  }
  return missing;
}

function getMissingPayHeroVars(): string[] {
  const missing: string[] = [];
  if (!resolveBasicAuthToken()) {
    missing.push("PAYHERO_BASIC_AUTH_TOKEN (or PAYHERO_API_USERNAME + PAYHERO_API_PASSWORD)");
  }
  const channelId = Number(process.env.PAYHERO_CHANNEL_ID);
  if (!Number.isSafeInteger(channelId) || channelId <= 0) {
    missing.push("PAYHERO_CHANNEL_ID");
  }
  if (process.env.NODE_ENV === "production" && !process.env.PAYHERO_CALLBACK_URL?.trim()) {
    const rawAppUrl = process.env.APP_URL?.trim();
    const hasHttpsAppUrl = (() => {
      try {
        return new URL(rawAppUrl || "").protocol === "https:";
      } catch {
        return false;
      }
    })();
    if (!hasHttpsAppUrl) missing.push("PAYHERO_CALLBACK_URL");
  }
  return missing;
}

function resolveBasicAuthToken(): string | null {
  const rawToken = process.env.PAYHERO_BASIC_AUTH_TOKEN?.trim();
  if (rawToken) {
    const stripped = rawToken.replace(/^Basic\s+/i, "").trim();
    if (!stripped) return null;
    return stripped.includes(":")
      ? Buffer.from(stripped, "utf8").toString("base64")
      : stripped;
  }
  const username = process.env.PAYHERO_API_USERNAME?.trim();
  const password = process.env.PAYHERO_API_PASSWORD?.trim();
  if (username && password) {
    return Buffer.from(`${username}:${password}`, "utf8").toString("base64");
  }
  return null;
}

function getPaymentConfig() {
  const token = resolveBasicAuthToken();
  const channelId = Number(process.env.PAYHERO_CHANNEL_ID);
  const rawCallbackUrl = process.env.PAYHERO_CALLBACK_URL?.trim();
  const rawAppUrl = process.env.APP_URL?.trim();
  const isProd = process.env.NODE_ENV === "production";

  let callbackUrl: string | undefined;
  if (rawCallbackUrl) {
    try {
      const parsed = new URL(rawCallbackUrl);
      if (parsed.protocol === "https:" || (!isProd && parsed.protocol === "http:")) {
        parsed.pathname = "/api/v1/payments/payhero/callback";
        parsed.search = "";
        parsed.hash = "";
        callbackUrl = parsed.toString();
      } else {
        return null;
      }
    } catch {
      return null;
    }
  } else if (rawAppUrl) {
    try {
      const parsedApp = new URL(rawAppUrl);
      if (parsedApp.protocol === "https:") {
        callbackUrl = `${parsedApp.origin}/api/v1/payments/payhero/callback`;
      }
    } catch {
      // Ignore invalid APP_URL when PAYHERO_CALLBACK_URL is unset
    }
  }

  if (isProd && !callbackUrl) {
    return null;
  }

  const rawMin = process.env.PAYHERO_MIN_DEPOSIT_KES?.trim();
  const rawMax = process.env.PAYHERO_MAX_DEPOSIT_KES?.trim();
  const minimum = rawMin ? Number(rawMin) : 10;
  const maximum = rawMax ? Number(rawMax) : 150000;
  if (
    !token ||
    !Number.isSafeInteger(channelId) ||
    channelId <= 0 ||
    !Number.isSafeInteger(minimum) ||
    !Number.isSafeInteger(maximum) ||
    minimum <= 0 ||
    maximum < minimum
  ) {
    return null;
  }
  return { token, channelId, callbackUrl, minimum, maximum };
}

function getPollingConfig() {
  const intervalSeconds = Number(process.env.PAYHERO_POLL_INTERVAL_SECONDS || 10);
  const maxAttempts = Number(process.env.PAYHERO_MAX_POLL_ATTEMPTS || 20);
  return {
    intervalSeconds: Number.isSafeInteger(intervalSeconds) && intervalSeconds >= 5 ? intervalSeconds : 10,
    maxAttempts: Number.isSafeInteger(maxAttempts) && maxAttempts > 0 ? maxAttempts : 20,
  };
}

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

function dbOrUnavailable(res: Response): SupabaseClient | null {
  const db = getAdminClient();
  if (!db) {
    const missing = getMissingAdminVars();
    res.status(503).json({
      error: `Deposit service is not configured. Set ${missing.join(" and ")} in your backend environment (.env).`,
    });
    return null;
  }
  return db;
}

function safeError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function logDatabaseError(operation: string, error: { code?: string } | null | undefined) {
  console.error(`[payhero] ${operation} failed`, error?.code || "database_error");
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  void (async () => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    const authorization = req.header("authorization") || "";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match) {
      safeError(res, 401, "Please sign in to use deposits.");
      return;
    }
    const { data, error } = await db.auth.getUser(match[1]);
    if (error || !data.user) {
      safeError(res, 401, "Your session is invalid or expired. Please sign in again.");
      return;
    }
    (req as AuthenticatedRequest).authUser = data.user;
    next();
  })().catch(next);
}

function currentUser(req: Request): User {
  const user = (req as AuthenticatedRequest).authUser;
  if (!user) throw new Error("Authenticated user missing.");
  return user;
}

function isFinanceAdmin(user: User) {
  return user.app_metadata?.role === "finance_admin";
}

function normalizeKenyanPhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const compact = input.trim().replace(/[\s\-()]/g, "");
  const digits = compact.startsWith("+") ? compact.slice(1) : compact;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  return null;
}

function toPayHeroLocalPhone(normalized254: string): string {
  return normalized254.startsWith("254") ? `0${normalized254.slice(3)}` : normalized254;
}

function maskPhone(phone: string | null | undefined) {
  if (!phone) return null;
  return `${phone.slice(0, 5)}••••${phone.slice(-2)}`;
}

function redactCallback(payload: CallbackBody) {
  if (!payload.response) return payload;
  const redacted: CallbackResponseFields = { ...payload.response };
  if (typeof redacted.Source === "string") {
    redacted.Source = maskPhone(normalizeKenyanPhone(redacted.Source)) ?? "[redacted]";
  }
  if (typeof redacted.Phone === "string") {
    redacted.Phone = maskPhone(normalizeKenyanPhone(redacted.Phone)) ?? "[redacted]";
  }
  if (typeof redacted.phone === "string") {
    redacted.phone = maskPhone(normalizeKenyanPhone(redacted.phone)) ?? "[redacted]";
  }
  return {
    ...payload,
    response: redacted,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function payHeroRequest(
  pathname: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>,
) {
  const config = getPaymentConfig();
  if (!config) throw new Error("PAYHERO_CONFIGURATION_MISSING");
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Number(process.env.PAYHERO_TIMEOUT_MS) || 12000,
  );
  try {
    const response = await fetch(`${PAYHERO_API}${pathname}`, {
      method,
      headers: {
        Authorization: `Basic ${config.token}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data: PayHeroResponse = {};
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) data = parsed as PayHeroResponse;
      } catch {
        return { httpStatus: response.status, ok: response.ok, data: null };
      }
    }
    return { httpStatus: response.status, ok: response.ok, data };
  } finally {
    clearTimeout(timeout);
  }
}

function providerMetadata(data: PayHeroResponse | null) {
  if (!data) return {};
  return {
    success: data.success === true,
    status: typeof data.status === "string" ? data.status.slice(0, 40) : null,
    reference: typeof data.reference === "string" ? data.reference.slice(0, 100) : null,
    provider_reference:
      typeof data.provider_reference === "string" ? data.provider_reference.slice(0, 100) : null,
    third_party_reference:
      typeof data.third_party_reference === "string"
        ? data.third_party_reference.slice(0, 100)
        : null,
    CheckoutRequestID:
      typeof data.CheckoutRequestID === "string"
        ? data.CheckoutRequestID.slice(0, 120)
        : null,
  };
}

function publicDeposit(deposit: PayHeroDeposit, includePhone = false) {
  return {
    id: deposit.id,
    amountKes: Number(deposit.amount_kes),
    currency: deposit.currency,
    phoneNumber: includePhone ? deposit.phone_number : maskPhone(deposit.phone_number),
    providerReference: deposit.provider_reference,
    checkoutRequestId: deposit.provider_checkout_request_id,
    externalReference: deposit.external_reference,
    mpesaReceiptNumber: deposit.mpesa_receipt_number,
    providerStatus: deposit.provider_status,
    status: deposit.internal_status,
    providerFeeKes:
      deposit.provider_fee_kes === null ? null : Number(deposit.provider_fee_kes),
    callbackReceivedAt: deposit.callback_received_at,
    verifiedAt: deposit.verified_at,
    creditedAt: deposit.credited_at,
    failureReason: deposit.failure_reason,
    attempts: deposit.status_poll_attempts,
    createdAt: deposit.created_at,
    updatedAt: deposit.updated_at,
  };
}

async function updateDeposit(
  db: SupabaseClient,
  id: string,
  values: Record<string, unknown>,
) {
  const { error } = await db.from("payhero_deposits").update(values).eq("id", id);
  if (error) {
    logDatabaseError("deposit update", error);
    throw new Error("DEPOSIT_UPDATE_FAILED");
  }
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 120
    ? value.trim()
    : null;
}

function providerMatchesDeposit(
  data: PayHeroResponse,
  deposit: PayHeroDeposit,
  requestedReference: string,
  providerStatus: string,
  callbackChannelId?: number,
  callbackReceipt?: string,
) {
  const actualExternalReference = nonEmptyString(data.external_reference);
  const actualPhone =
    typeof data.phone_number === "string" ? normalizeKenyanPhone(data.phone_number) : null;
  const actualCheckoutId = nonEmptyString(data.CheckoutRequestID ?? data.checkout_request_id);
  const providerReferences = [
    data.reference,
    data.provider_reference,
    data.third_party_reference,
    data.payment_reference,
  ]
    .map(nonEmptyString)
    .filter((value): value is string => value !== null);

  const config = getPaymentConfig();
  const hasAmount =
    data.amount !== undefined && data.amount !== null && String(data.amount).trim() !== "";
  const amount = hasAmount ? Number(data.amount) : null;

  return (
    String(data.provider || "").toLowerCase() === "m-pesa" &&
    (amount === null || (Number.isFinite(amount) && Math.round(amount) === Number(deposit.amount_kes))) &&
    providerReferences.includes(requestedReference) &&
    (!actualExternalReference || actualExternalReference === deposit.external_reference) &&
    (!actualPhone || actualPhone === deposit.phone_number) &&
    (!actualCheckoutId ||
      !deposit.provider_checkout_request_id ||
      actualCheckoutId === deposit.provider_checkout_request_id) &&
    (callbackChannelId === undefined ||
      !Number.isFinite(callbackChannelId) ||
      callbackChannelId === config?.channelId) &&
    (providerStatus !== "SUCCESS" || !callbackReceipt || providerReferences.includes(callbackReceipt))
  );
}

async function verifyAndApply(
  db: SupabaseClient,
  deposit: PayHeroDeposit,
  requestedReference: string,
  options?: {
    callbackChannelId?: number;
    callbackReceipt?: string;
    callbackFailureDesc?: string;
    allowRetry?: boolean;
  },
) {
  const statusPath = `/api/v2/transaction-status?reference=${encodeURIComponent(requestedReference)}`;
  const result = await payHeroRequest(statusPath, "GET");
  const data = result.data;
  const providerStatus = typeof data?.status === "string" ? data.status.toUpperCase() : "UNKNOWN";
  const persistedReference = deposit.provider_reference || requestedReference;

  if (!data || !result.ok) {
    const isTransient =
      result.httpStatus === 408 || result.httpStatus === 429 || result.httpStatus >= 500;
    if (options?.allowRetry && isTransient) {
      throw new Error(`PAYHERO_TRANSIENT_HTTP_${result.httpStatus}`);
    }
    await updateDeposit(db, deposit.id, {
      internal_status: "RECONCILIATION_REQUIRED",
      provider_status: "UNKNOWN",
      failure_reason: "PayHero status could not be verified. No wallet credit was made.",
      provider_reference: persistedReference,
      callback_received_at: deposit.callback_received_at || new Date().toISOString(),
      next_status_check_at: null,
      last_status_check_at: new Date().toISOString(),
      provider_metadata: providerMetadata(data),
    });
    return "RECONCILIATION_REQUIRED" as const;
  }

  const match = providerMatchesDeposit(
    data,
    deposit,
    requestedReference,
    providerStatus,
    options?.callbackChannelId,
    options?.callbackReceipt,
  );
  if (providerStatus === "QUEUED") {
    await updateDeposit(db, deposit.id, {
      provider_reference: persistedReference,
      provider_status: "QUEUED",
      internal_status: match ? "AWAITING_PAYMENT" : "RECONCILIATION_REQUIRED",
      failure_reason: match ? null : "Provider status details did not match the deposit.",
      next_status_check_at: match
        ? new Date(Date.now() + getPollingConfig().intervalSeconds * 1000).toISOString()
        : null,
      last_status_check_at: new Date().toISOString(),
      provider_metadata: providerMetadata(data),
    });
    return match
      ? ("AWAITING_PAYMENT" as const)
      : ("RECONCILIATION_REQUIRED" as const);
  }

  if (providerStatus === "FAILED") {
    if (!match) {
      await updateDeposit(db, deposit.id, {
        provider_reference: persistedReference,
        provider_status: "UNKNOWN",
        internal_status: "RECONCILIATION_REQUIRED",
        failure_reason: "PayHero failure details did not match this deposit.",
        next_status_check_at: null,
        last_status_check_at: new Date().toISOString(),
        provider_metadata: providerMetadata(data),
      });
      return "RECONCILIATION_REQUIRED" as const;
    }
    const safeDesc =
      options?.callbackFailureDesc && options.callbackFailureDesc.length <= 200
        ? options.callbackFailureDesc
        : "PayHero confirmed that this payment failed or was cancelled.";
    await updateDeposit(db, deposit.id, {
      provider_reference: persistedReference,
      provider_status: "FAILED",
      internal_status: "FAILED",
      verified_at: new Date().toISOString(),
      failure_reason: safeDesc,
      next_status_check_at: null,
      last_status_check_at: new Date().toISOString(),
      provider_metadata: providerMetadata(data),
    });
    return "FAILED" as const;
  }

  if (providerStatus !== "SUCCESS" || data.success !== true || !match) {
    await updateDeposit(db, deposit.id, {
      provider_reference: persistedReference,
      provider_status: providerStatus === "SUCCESS" ? "SUCCESS" : "UNKNOWN",
      internal_status: "RECONCILIATION_REQUIRED",
      failure_reason: "PayHero returned an unverified payment result. No wallet credit was made.",
      next_status_check_at: null,
      last_status_check_at: new Date().toISOString(),
      provider_metadata: providerMetadata(data),
    });
    return "RECONCILIATION_REQUIRED" as const;
  }

  const receiptCandidate =
    nonEmptyString(options?.callbackReceipt) ||
    nonEmptyString(data.provider_reference) ||
    nonEmptyString(data.third_party_reference) ||
    nonEmptyString(data.payment_reference);

  await updateDeposit(db, deposit.id, {
    provider_reference: persistedReference,
    provider_status: "SUCCESS",
    internal_status: "VERIFYING",
    verified_at: new Date().toISOString(),
    provider_fee_kes:
      typeof data.fee === "number" && Number.isFinite(data.fee) && data.fee >= 0
        ? data.fee
        : null,
    mpesa_receipt_number: receiptCandidate,
    failure_reason: null,
    next_status_check_at: null,
    last_status_check_at: new Date().toISOString(),
    provider_metadata: providerMetadata(data),
  });

  const { error } = await db.rpc("post_verified_payhero_deposit", {
    p_deposit_id: deposit.id,
  });
  if (error) {
    logDatabaseError("ledger posting", error);
    await updateDeposit(db, deposit.id, {
      internal_status: "RECONCILIATION_REQUIRED",
      failure_reason: "Payment verified, but ledger posting requires finance reconciliation.",
    });
    return "RECONCILIATION_REQUIRED" as const;
  }
  return "COMPLETED" as const;
}

async function reconcileDeposit(db: SupabaseClient, deposit: PayHeroDeposit) {
  if (!deposit.provider_reference || FINAL_STATUSES.includes(deposit.internal_status)) return;
  const { maxAttempts } = getPollingConfig();
  const attempt = deposit.status_poll_attempts + 1;
  await updateDeposit(db, deposit.id, {
    internal_status: "VERIFYING",
    status_poll_attempts: attempt,
    last_status_check_at: new Date().toISOString(),
  });

  try {
    const result = await verifyAndApply(db, deposit, deposit.provider_reference, {
      allowRetry: true,
    });
    if (
      result === "AWAITING_PAYMENT" &&
      attempt >= maxAttempts
    ) {
      await updateDeposit(db, deposit.id, {
        internal_status: "RECONCILIATION_REQUIRED",
        next_status_check_at: null,
        failure_reason: "Automatic status checks were exhausted. Finance reconciliation is required.",
      });
    }
  } catch (error) {
    const exhausted = attempt >= maxAttempts;
    const delay = Math.min(10 * 2 ** Math.min(attempt - 1, 8), 900);
    await updateDeposit(db, deposit.id, {
      internal_status: exhausted ? "RECONCILIATION_REQUIRED" : "AWAITING_PAYMENT",
      status_poll_attempts: attempt,
      next_status_check_at: exhausted
        ? null
        : new Date(Date.now() + delay * 1000).toISOString(),
      failure_reason: exhausted
        ? "Automatic status checks were exhausted. Finance reconciliation is required."
        : "PayHero could not be reached. The deposit remains pending verification.",
    });
    if (error instanceof Error && error.message === "DEPOSIT_UPDATE_FAILED") throw error;
  }
}

async function reconcileDepositOnce(db: SupabaseClient, deposit: PayHeroDeposit) {
  const existing = inFlightReconciliations.get(deposit.id);
  if (existing) {
    await existing;
    return;
  }
  const job = reconcileDeposit(db, deposit).finally(() => {
    inFlightReconciliations.delete(deposit.id);
  });
  inFlightReconciliations.set(deposit.id, job);
  await job;
}

function secretMatches(provided: string | undefined, expected: string | undefined) {
  if (!provided || !expected) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  return (
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
}

router.get("/api/openapi.json", (_req, res) => {
  res.json({
    openapi: "3.0.3",
    info: { title: "Traderprofx PayHero Deposits API", version: "1.0.0" },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        schedulerSecret: { type: "apiKey", in: "header", name: "x-reconciliation-secret" },
      },
    },
    paths: {
      "/api/v1/deposits/config": {
        get: { summary: "Get deposit availability and KES limits", security: [{ bearerAuth: [] }], responses: { "200": { description: "Deposit configuration" } } },
      },
      "/api/v1/deposits": {
        get: { summary: "List the authenticated user's deposits", security: [{ bearerAuth: [] }], responses: { "200": { description: "Paginated deposit history" } } },
      },
      "/api/v1/deposits/payhero/stk-push": {
        post: { summary: "Initiate an idempotent PayHero M-Pesa STK Push", security: [{ bearerAuth: [] }], responses: { "202": { description: "Pending provider confirmation" }, "400": { description: "Invalid request" } } },
      },
      "/api/v1/deposits/{depositId}": {
        get: { summary: "Get a deposit owned by the authenticated user", security: [{ bearerAuth: [] }], responses: { "200": { description: "Deposit status" }, "404": { description: "Not found" } } },
      },
      "/api/v1/payments/payhero/callback": {
        post: { summary: "Receive and independently verify a PayHero callback", responses: { "202": { description: "Callback accepted for verification" }, "400": { description: "Invalid payload" } } },
      },
      "/api/internal/payhero/reconcile": {
        post: { summary: "Reconcile pending deposits from a hosted scheduler", security: [{ schedulerSecret: [] }], responses: { "200": { description: "Reconciliation results" } } },
      },
      "/api/v1/admin/deposits": {
        get: { summary: "Finance-admin deposit listing with filters", security: [{ bearerAuth: [] }], responses: { "200": { description: "Filtered deposit records" }, "403": { description: "Finance-admin role required" } } },
      },
      "/api/v1/admin/deposits/{depositId}": {
        get: { summary: "Finance-admin deposit detail", security: [{ bearerAuth: [] }], responses: { "200": { description: "Deposit details and callback events" } } },
      },
      "/api/v1/admin/deposits/{depositId}/reconcile": {
        post: { summary: "Query PayHero and reconcile one deposit; never force-completes", security: [{ bearerAuth: [] }], responses: { "200": { description: "Provider reconciliation result" }, "403": { description: "Finance-admin role required" } } },
      },
    },
  });
});

router.get("/api/docs", (_req, res) => {
  res.type("html").send(`<!doctype html><html><head><title>Traderprofx Deposits API</title><link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head><body><div id="swagger-ui"></div><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script><script>SwaggerUIBundle({url:"/api/openapi.json",dom_id:"#swagger-ui"});</script></body></html>`);
});

router.post(
  "/api/v1/payments/payhero/callback",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    if (!isRecord(req.body) || typeof req.body.status !== "boolean") {
      safeError(res, 400, "Invalid payment callback.");
      return;
    }
    const payload = req.body as CallbackBody;
    const fingerprint = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const safePayload = redactCallback(payload);
    const callbackResponse = isRecord(payload.response)
      ? (payload.response as CallbackResponseFields)
      : {};
    const externalReference =
      nonEmptyString(callbackResponse.ExternalReference) ??
      nonEmptyString(callbackResponse.external_reference) ??
      nonEmptyString(callbackResponse.User_Reference) ??
      nonEmptyString(callbackResponse.user_reference);
    const checkoutRequestId =
      nonEmptyString(callbackResponse.CheckoutRequestID) ??
      nonEmptyString(callbackResponse.checkout_request_id);

    let deposit: PayHeroDeposit | null = null;
    if (externalReference) {
      const { data, error } = await db
        .from("payhero_deposits")
        .select(DEPOSIT_COLUMNS)
        .eq("external_reference", externalReference)
        .maybeSingle();
      if (error) {
        logDatabaseError("callback deposit lookup", error);
        safeError(res, 503, "Callback could not be processed yet.");
        return;
      }
      deposit = data as PayHeroDeposit | null;
    }
    if (!deposit && checkoutRequestId) {
      const { data, error } = await db
        .from("payhero_deposits")
        .select(DEPOSIT_COLUMNS)
        .eq("provider_checkout_request_id", checkoutRequestId)
        .maybeSingle();
      if (error) {
        logDatabaseError("callback checkout lookup", error);
        safeError(res, 503, "Callback could not be processed yet.");
        return;
      }
      deposit = data as PayHeroDeposit | null;
    }

    const { data: event, error: eventError } = await db
      .from("payhero_callback_events")
      .insert({
        event_fingerprint: fingerprint,
        deposit_id: deposit?.id ?? null,
        redacted_payload: safePayload,
        processing_status: deposit ? "RECEIVED" : "IGNORED",
        verification_status: deposit ? "UNVERIFIED" : "FAILED",
        error_details: deposit ? null : "No matching external reference or checkout request.",
      })
      .select("id")
      .single();
    if (eventError?.code === "23505") {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }
    if (eventError || !event) {
      logDatabaseError("callback event insert", eventError || {});
      safeError(res, 503, "Callback could not be stored yet.");
      return;
    }
    if (!deposit) {
      res.status(202).json({ received: true, verified: false });
      return;
    }

    if (FINAL_STATUSES.includes(deposit.internal_status)) {
      await db
        .from("payhero_callback_events")
        .update({
          verification_status: "VERIFIED",
          processing_status: "IGNORED",
          error_details: `Deposit already finalized as ${deposit.internal_status}.`,
          processed_at: new Date().toISOString(),
        })
        .eq("id", event.id);
      res.status(200).json({ received: true, status: deposit.internal_status });
      return;
    }

    const config = getPaymentConfig();
    const mpesaReceipt =
      nonEmptyString(callbackResponse.MpesaReceiptNumber) ??
      nonEmptyString(callbackResponse.MPESA_Reference) ??
      nonEmptyString(callbackResponse.mpesa_receipt_number) ??
      undefined;
    const txReference = nonEmptyString(callbackResponse.Transaction_Reference);
    const verificationRef = deposit.provider_reference || txReference || mpesaReceipt || null;

    const rawAmount = callbackResponse.Amount ?? callbackResponse.amount;
    const hasCallbackAmount =
      rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== "";
    const callbackAmount = hasCallbackAmount ? Number(rawAmount) : null;
    const rawChannel = callbackResponse.channel_id;
    const callbackChannel =
      rawChannel !== undefined && rawChannel !== null && String(rawChannel).trim() !== ""
        ? Number(rawChannel)
        : undefined;
    const rawPhone =
      callbackResponse.Phone ?? callbackResponse.phone ?? callbackResponse.Source;
    const callbackPhone = typeof rawPhone === "string" ? normalizeKenyanPhone(rawPhone) : null;
    const callbackFailureDesc = nonEmptyString(callbackResponse.ResultDesc) ?? undefined;

    const matches =
      Boolean(verificationRef) &&
      (callbackAmount === null ||
        (Number.isFinite(callbackAmount) && Math.round(callbackAmount) === Number(deposit.amount_kes))) &&
      (callbackChannel === undefined ||
        (Number.isFinite(callbackChannel) && callbackChannel === config?.channelId)) &&
      (!callbackPhone || callbackPhone === deposit.phone_number) &&
      (!checkoutRequestId ||
        !deposit.provider_checkout_request_id ||
        checkoutRequestId === deposit.provider_checkout_request_id);

    if (verificationRef) {
      await updateDeposit(db, deposit.id, {
        provider_reference: deposit.provider_reference || txReference || verificationRef,
        provider_checkout_request_id: deposit.provider_checkout_request_id || checkoutRequestId,
        callback_received_at: new Date().toISOString(),
        internal_status: matches ? "VERIFYING" : "RECONCILIATION_REQUIRED",
        next_status_check_at: new Date().toISOString(),
        failure_reason: matches
          ? null
          : "Callback fields did not match; awaiting independent provider verification.",
      });
    } else {
      await updateDeposit(db, deposit.id, {
        callback_received_at: new Date().toISOString(),
        internal_status: "RECONCILIATION_REQUIRED",
        failure_reason: "Callback has no verifiable transaction reference. No wallet credit was made.",
      });
    }

    let result: DepositStatus = "RECONCILIATION_REQUIRED";
    if (verificationRef && matches) {
      result = await verifyAndApply(db, deposit, verificationRef, {
        callbackChannelId: callbackChannel,
        callbackReceipt: mpesaReceipt,
        callbackFailureDesc,
      });
    }
    const { error: eventUpdateError } = await db
      .from("payhero_callback_events")
      .update({
        verification_status: result === "COMPLETED" || result === "FAILED" ? "VERIFIED" : "FAILED",
        processing_status: result === "COMPLETED" || result === "FAILED" ? "PROCESSED" : "RETRY",
        error_details:
          result === "COMPLETED" || result === "FAILED"
            ? null
            : "Provider verification is incomplete or requires reconciliation.",
        processed_at: new Date().toISOString(),
      })
      .eq("id", event.id);
    if (eventUpdateError) logDatabaseError("callback event update", eventUpdateError);
    res.status(202).json({ received: true, status: result });
  }),
);

router.post(
  "/api/internal/payhero/reconcile",
  asyncRoute(async (req, res) => {
    if (!secretMatches(req.header("x-reconciliation-secret"), process.env.PAYHERO_RECONCILE_SECRET)) {
      safeError(res, 401, "Invalid reconciliation authorization.");
      return;
    }
    const db = dbOrUnavailable(res);
    if (!db) return;
    const { data, error } = await db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS)
      .in("internal_status", ["AWAITING_PAYMENT", "VERIFYING", "RECONCILIATION_REQUIRED"])
      .not("provider_reference", "is", null)
      .not("next_status_check_at", "is", null)
      .lte("next_status_check_at", new Date().toISOString())
      .order("next_status_check_at", { ascending: true })
      .limit(50);
    if (error) {
      logDatabaseError("scheduled deposit selection", error);
      safeError(res, 503, "Pending deposits could not be loaded.");
      return;
    }
    const deposits = (data || []) as PayHeroDeposit[];
    let reconciled = 0;
    for (const deposit of deposits) {
      await reconcileDepositOnce(db, deposit);
      reconciled += 1;
    }
    res.json({ reconciled });
  }),
);

router.use(["/api/v1/deposits", "/api/v1/admin/deposits"], requireAuth);

router.get(
  "/api/v1/deposits/config",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    const config = getPaymentConfig();
    const userId = currentUser(req).id;
    const [balanceResult, accountResult] = await Promise.all([
      db.rpc("get_payhero_kes_balance", { p_user_id: userId }),
      db.from("trading_accounts").select("balance")
        .eq("user_id", userId).eq("account_type", "real").eq("currency", "USD").maybeSingle(),
    ]);
    if (balanceResult.error || accountResult.error) {
      const error = balanceResult.error || accountResult.error;
      logDatabaseError("wallet balance lookup", error);
      safeError(res, 503, "KES wallet is not available. Apply the PayHero database migration.");
      return;
    }
    res.json({
      available: Boolean(config),
      minimumKes: config?.minimum ?? null,
      maximumKes: config?.maximum ?? null,
      walletBalanceKes: Number(balanceResult.data || 0),
      tradingBalanceUsd: Number(accountResult.data?.balance || 0),
      conversionRateKesPerUsd: 125,
      currency: "KES",
    });
  }),
);

router.get(
  "/api/v1/deposits",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    const user = currentUser(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    let query = db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS, { count: "exact" })
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (typeof req.query.status === "string") {
      query = query.eq("internal_status", req.query.status.toUpperCase());
    }
    if (typeof req.query.from === "string") query = query.gte("created_at", req.query.from);
    if (typeof req.query.to === "string") query = query.lte("created_at", req.query.to);
    const [depositsResult, balanceResult, accountResult] = await Promise.all([
      query,
      db.rpc("get_payhero_kes_balance", { p_user_id: user.id }),
      db.from("trading_accounts").select("balance")
        .eq("user_id", user.id).eq("account_type", "real").eq("currency", "USD").maybeSingle(),
    ]);
    const { data, error, count } = depositsResult;
    if (error || balanceResult.error || accountResult.error) {
      logDatabaseError("deposit history lookup", error || balanceResult.error || accountResult.error);
      safeError(res, 503, "Deposit history is unavailable.");
      return;
    }
    res.json({
      deposits: (data || []).map((row) => publicDeposit(row as PayHeroDeposit)),
      total: count || 0,
      limit,
      offset,
      walletBalanceKes: Number(balanceResult.data || 0),
      tradingBalanceUsd: Number(accountResult.data?.balance || 0),
      depositAvailable: Boolean(getPaymentConfig()),
    });
  }),
);

router.post(
  "/api/v1/deposits/payhero/stk-push",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    const config = getPaymentConfig();
    if (!config) {
      safeError(res, 503, "M-Pesa deposits are not configured yet.");
      return;
    }
    const amount = req.body?.amount;
    const phoneNumber = normalizeKenyanPhone(req.body?.phoneNumber);
    const idempotencyKey = req.header("idempotency-key") || "";
    if (
      !Number.isSafeInteger(amount) ||
      amount < config.minimum ||
      amount > config.maximum ||
      !phoneNumber ||
      !/^[A-Za-z0-9._:-]{8,100}$/.test(idempotencyKey)
    ) {
      safeError(
        res,
        400,
        `Enter a valid Kenyan M-Pesa number and an amount between KES ${config.minimum} and KES ${config.maximum}.`,
      );
      return;
    }

    const { data: createdRows, error: createError } = await db.rpc("create_payhero_deposit", {
      p_user_id: currentUser(req).id,
      p_idempotency_key: idempotencyKey,
      p_amount_kes: amount,
      p_phone_number: phoneNumber,
      p_max_user_requests: Number(process.env.PAYHERO_MAX_USER_REQUESTS) || 5,
      p_max_phone_requests: Number(process.env.PAYHERO_MAX_PHONE_REQUESTS) || 3,
      p_rate_window_seconds: Number(process.env.PAYHERO_RATE_WINDOW_SECONDS) || 900,
    });
    if (createError) {
      if (createError.message.includes("RATE_LIMIT")) {
        safeError(res, 429, "Too many STK requests. Wait before trying again.");
      } else if (createError.message.includes("IDEMPOTENCY_KEY_REUSED")) {
        safeError(res, 409, "This request key was already used for different deposit details.");
      } else {
        logDatabaseError("deposit creation", createError);
        safeError(res, 503, "Deposit request could not be saved.");
      }
      return;
    }

    const created = Array.isArray(createdRows) ? createdRows[0] : createdRows;
    const { data: depositData, error: depositError } = await db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS)
      .eq("id", created.deposit_id)
      .single();
    if (depositError || !depositData) {
      logDatabaseError("created deposit lookup", depositError || {});
      safeError(res, 503, "Deposit request could not be loaded.");
      return;
    }
    const deposit = depositData as PayHeroDeposit;
    if (!created.is_new) {
      res.status(202).json({
        deposit: publicDeposit(deposit),
        message:
          "This request was already received. Do not submit another STK request; check its current status.",
      });
      return;
    }

    try {
      const user = currentUser(req);
      const rawCustomerName =
        typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()
          ? user.user_metadata.full_name.trim().slice(0, 80)
          : user.email?.split("@")[0]?.slice(0, 80);
      const stkPayload: Record<string, unknown> = {
        amount,
        phone_number: toPayHeroLocalPhone(phoneNumber),
        channel_id: config.channelId,
        provider: "m-pesa",
        external_reference: deposit.external_reference,
      };
      if (rawCustomerName) stkPayload.customer_name = rawCustomerName;
      if (config.callbackUrl) stkPayload.callback_url = config.callbackUrl;

      const result = await payHeroRequest("/api/v2/payments", "POST", stkPayload);
      const data = result.data;
      const stkStatus = typeof data?.status === "string" ? data.status.toUpperCase() : "";
      const stkReference = nonEmptyString(data?.reference);
      const stkCheckoutId = nonEmptyString(data?.CheckoutRequestID ?? data?.checkout_request_id);

      if (
        result.ok &&
        data?.success === true &&
        stkStatus === "QUEUED" &&
        stkReference
      ) {
        await updateDeposit(db, deposit.id, {
          provider_reference: stkReference,
          provider_checkout_request_id: stkCheckoutId,
          provider_status: "QUEUED",
          internal_status: "AWAITING_PAYMENT",
          provider_metadata: providerMetadata(data),
          next_status_check_at: new Date(
            Date.now() + getPollingConfig().intervalSeconds * 1000,
          ).toISOString(),
        });
        const { data: refreshed } = await db
          .from("payhero_deposits")
          .select(DEPOSIT_COLUMNS)
          .eq("id", deposit.id)
          .single();
        res.status(202).json({
          deposit: publicDeposit((refreshed || deposit) as PayHeroDeposit),
          message: "STK request queued. Check your phone and enter your M-Pesa PIN. This is not a payment confirmation.",
        });
        return;
      }

      const definitiveRejection =
        result.httpStatus >= 400 && result.httpStatus < 500 && result.httpStatus !== 429;
      const providerErrorText =
        nonEmptyString(data?.error_message) ?? nonEmptyString(data?.message);
      const rejectionReason = definitiveRejection
        ? providerErrorText || "PayHero rejected the STK request. Check the phone number and try again later."
        : "PayHero response was inconclusive. Do not retry until this request is reconciled.";
      console.error(
        "[payhero] STK Push rejected",
        JSON.stringify({
          httpStatus: result.httpStatus,
          success: data?.success,
          status: stkStatus || null,
          message: providerErrorText || null,
        }),
      );
      await updateDeposit(db, deposit.id, {
        provider_status: definitiveRejection ? "FAILED" : "UNKNOWN",
        internal_status: definitiveRejection ? "FAILED" : "RECONCILIATION_REQUIRED",
        provider_metadata: providerMetadata(data),
        failure_reason: rejectionReason,
      });
      res.status(definitiveRejection ? 400 : 202).json({
        deposit: {
          ...publicDeposit(deposit),
          status: definitiveRejection ? "FAILED" : "RECONCILIATION_REQUIRED",
        },
        error: definitiveRejection
          ? rejectionReason
          : "The request outcome is uncertain. Do not submit another payment; contact support for reconciliation.",
      });
    } catch {
      await updateDeposit(db, deposit.id, {
        provider_status: "UNKNOWN",
        internal_status: "RECONCILIATION_REQUIRED",
        failure_reason: "The STK request outcome is uncertain. It was not retried.",
      });
      res.status(202).json({
        deposit: { ...publicDeposit(deposit), status: "RECONCILIATION_REQUIRED" },
        error: "The request outcome is uncertain. Do not submit another payment; contact support for reconciliation.",
      });
    }
  }),
);

router.get(
  "/api/v1/deposits/:depositId",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    const user = currentUser(req);
    const { data, error } = await db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS)
      .eq("id", req.params.depositId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      logDatabaseError("deposit lookup", error);
      safeError(res, 503, "Deposit status is unavailable.");
      return;
    }
    if (!data) {
      safeError(res, 404, "Deposit was not found.");
      return;
    }
    let deposit = data as PayHeroDeposit;
    const dueForStatusCheck =
      !FINAL_STATUSES.includes(deposit.internal_status) &&
      deposit.internal_status !== "RECONCILIATION_REQUIRED" &&
      Boolean(deposit.provider_reference) &&
      (!deposit.next_status_check_at ||
        new Date(deposit.next_status_check_at).getTime() <= Date.now());
    if (dueForStatusCheck && getPaymentConfig()) {
      try {
        await reconcileDepositOnce(db, deposit);
        const { data: refreshed } = await db
          .from("payhero_deposits")
          .select(DEPOSIT_COLUMNS)
          .eq("id", deposit.id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (refreshed) deposit = refreshed as PayHeroDeposit;
      } catch (pollError) {
        console.error(
          "[payhero] live poll failed",
          pollError instanceof Error ? pollError.message : "unknown_error",
        );
      }
    }
    res.json({ deposit: publicDeposit(deposit) });
  }),
);

router.get(
  "/api/v1/admin/deposits",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    if (!isFinanceAdmin(currentUser(req))) {
      safeError(res, 403, "Finance administrator access is required.");
      return;
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    let query = db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (typeof req.query.status === "string") query = query.eq("internal_status", req.query.status.toUpperCase());
    if (typeof req.query.userId === "string") query = query.eq("user_id", req.query.userId);
    if (typeof req.query.from === "string") query = query.gte("created_at", req.query.from);
    if (typeof req.query.to === "string") query = query.lte("created_at", req.query.to);
    if (typeof req.query.reference === "string") {
      query = query.or(
        `provider_reference.eq.${req.query.reference},external_reference.eq.${req.query.reference},mpesa_receipt_number.eq.${req.query.reference}`,
      );
    }
    const { data, error, count } = await query;
    if (error) {
      logDatabaseError("admin deposit listing", error);
      safeError(res, 503, "Admin deposit listing is unavailable.");
      return;
    }
    res.json({
      deposits: (data || []).map((row) => publicDeposit(row as PayHeroDeposit)),
      total: count || 0,
      limit,
      offset,
    });
  }),
);

router.get(
  "/api/v1/admin/deposits/:depositId",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    if (!isFinanceAdmin(currentUser(req))) {
      safeError(res, 403, "Finance administrator access is required.");
      return;
    }
    const { data, error } = await db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS)
      .eq("id", req.params.depositId)
      .maybeSingle();
    if (error) {
      logDatabaseError("admin deposit detail", error);
      safeError(res, 503, "Deposit detail is unavailable.");
      return;
    }
    if (!data) {
      safeError(res, 404, "Deposit was not found.");
      return;
    }
    const { data: events, error: eventError } = await db
      .from("payhero_callback_events")
      .select("id,redacted_payload,verification_status,processing_status,error_details,received_at,processed_at")
      .eq("deposit_id", req.params.depositId)
      .order("received_at", { ascending: false });
    if (eventError) logDatabaseError("admin callback history", eventError);
    res.json({
      deposit: publicDeposit(data as PayHeroDeposit),
      callbackEvents: events || [],
    });
  }),
);

router.post(
  "/api/v1/admin/deposits/:depositId/reconcile",
  asyncRoute(async (req, res) => {
    const db = dbOrUnavailable(res);
    if (!db) return;
    if (!isFinanceAdmin(currentUser(req))) {
      safeError(res, 403, "Finance administrator access is required.");
      return;
    }
    const { data, error } = await db
      .from("payhero_deposits")
      .select(DEPOSIT_COLUMNS)
      .eq("id", req.params.depositId)
      .maybeSingle();
    if (error || !data) {
      if (error) logDatabaseError("admin reconciliation lookup", error);
      safeError(res, error ? 503 : 404, "Deposit was not found.");
      return;
    }
    const deposit = data as PayHeroDeposit;
    if (FINAL_STATUSES.includes(deposit.internal_status)) {
      res.json({ deposit: publicDeposit(deposit), message: "This deposit is already in a final state." });
      return;
    }
    if (!deposit.provider_reference) {
      await updateDeposit(db, deposit.id, {
        internal_status: "RECONCILIATION_REQUIRED",
        failure_reason: "No PayHero transaction reference is available for status verification.",
        next_status_check_at: null,
      });
      res.status(409).json({
        error: "PayHero cannot be queried without a transaction reference. Review this payment in the PayHero dashboard.",
      });
      return;
    }
    try {
      const status = await verifyAndApply(db, deposit, deposit.provider_reference);
      const { data: refreshed } = await db
        .from("payhero_deposits")
        .select(DEPOSIT_COLUMNS)
        .eq("id", deposit.id)
        .single();
      res.json({
        deposit: publicDeposit((refreshed || deposit) as PayHeroDeposit),
        verifiedStatus: status,
      });
    } catch {
      safeError(res, 503, "PayHero could not be queried. The deposit remains uncredited.");
    }
  }),
);

router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(
    "[payhero] request failed",
    error instanceof Error ? error.message : "unknown_error",
  );
  if (!res.headersSent) safeError(res, 500, "Deposit request could not be completed.");
});

export function startPayHeroReconciler(): () => void {
  const missingAdmin = getMissingAdminVars();
  const missingPayHero = getMissingPayHeroVars();
  if (missingAdmin.length > 0) {
    console.warn(`[payhero] Disabled: missing Supabase admin env vars: ${missingAdmin.join(", ")}`);
  }
  if (missingPayHero.length > 0) {
    console.warn(`[payhero] STK push disabled: missing PayHero env vars: ${missingPayHero.join(", ")}`);
  }

  if (process.env.PAYHERO_ENABLE_LOCAL_RECONCILER === "false") {
    return () => {};
  }
  const { intervalSeconds } = getPollingConfig();
  let running = false;
  const timer = setInterval(() => {
    if (running || !getPaymentConfig()) return;
    const db = getAdminClient();
    if (!db) return;
    running = true;
    void (async () => {
      try {
        const { data, error } = await db
          .from("payhero_deposits")
          .select(DEPOSIT_COLUMNS)
          .in("internal_status", ["AWAITING_PAYMENT", "VERIFYING"])
          .not("provider_reference", "is", null)
          .not("next_status_check_at", "is", null)
          .lte("next_status_check_at", new Date().toISOString())
          .order("next_status_check_at", { ascending: true })
          .limit(20);
        if (error || !data) return;
        for (const row of data as PayHeroDeposit[]) {
          await reconcileDepositOnce(db, row);
        }
      } catch (err) {
        console.error(
          "[payhero] background reconciler failed",
          err instanceof Error ? err.message : "unknown_error",
        );
      } finally {
        running = false;
      }
    })();
  }, intervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export const payHeroRouter = router;
