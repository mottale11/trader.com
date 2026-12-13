import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

interface AuthenticatedRequest extends Request { authUser?: User }
interface DarajaDeposit {
  id: string;
  user_id: string;
  amount_kes: number;
  phone_number: string;
  payment_provider: string;
  provider_checkout_request_id: string | null;
  merchant_request_id: string | null;
  external_reference: string;
  mpesa_receipt_number: string | null;
  internal_status: string;
  reconciliation_status: string;
  reconciliation_claim_token: string | null;
  reconciliation_attempts: number;
  next_status_check_at: string | null;
  provider_result_code: number | null;
  provider_result_description: string | null;
  provider_metadata: Record<string, unknown> | null;
  created_at: string;
  verified_at: string | null;
  credited_at: string | null;
  failure_reason: string | null;
  daraja_transaction_date: string | null;
}
interface ProviderResponse extends Record<string, unknown> {
  ResponseCode?: string | number;
  ResponseDescription?: string;
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: string | number;
  ResultDesc?: string;
}

const router = Router();
const tokenCache: { value: string; expiresAt: number } = { value: "", expiresAt: 0 };
let tokenRequest: Promise<string> | null = null;
let adminClient: SupabaseClient | null = null;
const DEPOSIT_COLUMNS = "id,user_id,amount_kes,phone_number,payment_provider,provider_checkout_request_id,merchant_request_id,external_reference,mpesa_receipt_number,internal_status,reconciliation_status,reconciliation_claim_token,reconciliation_attempts,next_status_check_at,provider_result_code,provider_result_description,provider_metadata,created_at,verified_at,credited_at,failure_reason,daraja_transaction_date";
const MAX_RECONCILE_BATCH = 3;

class DarajaPreRequestError extends Error {
  constructor(
    readonly code: string,
    readonly userMessage: string,
    readonly providerDetail?: string,
  ) {
    super(code);
    this.name = "DarajaPreRequestError";
  }
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

function dbClient() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) return null;
  adminClient = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  return adminClient;
}

function sendError(res: Response, status: number, message: string) { res.status(status).json({ error: message }); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function nonEmptyString(value: unknown, max = 160): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}
function asInteger(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function userOf(req: Request) {
  const user = (req as AuthenticatedRequest).authUser;
  if (!user) throw new Error("Verified user missing");
  return user;
}
function requireAuth(req: Request, res: Response, next: NextFunction) {
  const db = dbClient();
  if (!db) return sendError(res, 503, "M-Pesa deposits are not configured.");
  const match = /^Bearer\s+(.+)$/i.exec(req.header("authorization") || "");
  if (!match) return sendError(res, 401, "Please sign in to continue.");
  void db.auth.getUser(match[1]).then(({ data, error }) => {
    if (error || !data.user) return sendError(res, 401, "Your session is invalid or expired.");
    (req as AuthenticatedRequest).authUser = data.user;
    next();
  }).catch(() => sendError(res, 503, "Your session could not be verified."));
}
function requireAdmin(req: Request, res: Response) {
  if (userOf(req).app_metadata?.role === "finance_admin") return true;
  sendError(res, 403, "Finance administrator access is required.");
  return false;
}
export function normalizeKenyanPhone(value: unknown): string | null {
  if (typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value))) return null;
  const compact = String(value).trim().replace(/[\s\-()]/g, "");
  const digits = compact.startsWith("+") ? compact.slice(1) : compact;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  return /^254[17]\d{8}$/.test(digits) ? digits : null;
}
function environment() {
  const value = process.env.MPESA_ENVIRONMENT?.trim().toLowerCase();
  if (value === "sandbox") return { name: "sandbox" as const, baseUrl: "https://sandbox.safaricom.co.ke" };
  if (value === "production") return { name: "production" as const, baseUrl: "https://api.safaricom.co.ke" };
  return null;
}
function darajaConfig() {
  const env = environment();
  const shortcode = process.env.MPESA_SHORTCODE?.trim() ?? "";
  const passkey = process.env.MPESA_PASSKEY?.trim() ?? "";
  const consumerKey = process.env.MPESA_CONSUMER_KEY?.trim() ?? "";
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET?.trim() ?? "";
  const transactionType = process.env.MPESA_TRANSACTION_TYPE?.trim() || "CustomerPayBillOnline";
  const rawCallback = process.env.MPESA_CALLBACK_URL?.trim() || `${process.env.APP_URL?.trim() || ""}/api/payments/mpesa/callback`;
  let callbackUrl = "";
  try {
    const parsed = new URL(rawCallback);
    if (parsed.protocol === "https:") callbackUrl = parsed.toString();
  } catch { /* report missing configuration below */ }
  const min = Number(process.env.MPESA_MIN_DEPOSIT_KES || 10);
  const max = Number(process.env.MPESA_MAX_DEPOSIT_KES || 150000);
  if (!env || !/^\d{5,7}$/.test(shortcode) || !passkey || !consumerKey || !consumerSecret || !callbackUrl ||
    !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min <= 0 || max < min ||
    !["CustomerPayBillOnline", "CustomerBuyGoodsOnline"].includes(transactionType)) return null;
  return { ...env, shortcode, passkey, consumerKey, consumerSecret, transactionType, callbackUrl, min, max };
}
function depositsEnabled() { return process.env.MPESA_DEPOSITS_ENABLED?.trim().toLowerCase() !== "false"; }
export function kenyaTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}
export function stkPassword(shortcode: string, passkey: string, timestamp: string) {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`, "utf8").toString("base64");
}
export async function getAccessToken(force = false): Promise<string> {
  const config = darajaConfig();
  if (!config) {
    throw new DarajaPreRequestError("DARAJA_CONFIGURATION_MISSING", "M-Pesa Daraja deposits are not configured.");
  }
  if (!force && tokenCache.value && Date.now() < tokenCache.expiresAt - 30_000) return tokenCache.value;
  if (tokenRequest) return tokenRequest;
  tokenRequest = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(process.env.MPESA_TIMEOUT_MS) || 10000);
    try {
      const authorization = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
      const response = await fetch(`${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
        headers: { Authorization: `Basic ${authorization}` }, signal: controller.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(body) || typeof body.access_token !== "string") {
        const errorCode = isRecord(body) ? nonEmptyString(body.errorCode, 60) : null;
        const errorMessage = isRecord(body) ? nonEmptyString(body.errorMessage ?? body.error_description, 180) : null;
        console.error(`[daraja] OAuth failed (${config.name} HTTP ${response.status})`, { errorCode, errorMessage });
        throw new DarajaPreRequestError(
          `DARAJA_OAUTH_${response.status}`,
          `Safaricom M-Pesa authorization failed (${config.name} HTTP ${response.status}). Check Daraja credentials and MPESA_ENVIRONMENT.`,
          errorMessage ?? errorCode ?? undefined,
        );
      }
      const serverExpiry = Number(body.expires_in) || 3600;
      const configuredTtl = Number(process.env.MPESA_TOKEN_CACHE_TTL) || 3300;
      const ttl = Math.max(60, Math.min(serverExpiry, configuredTtl));
      tokenCache.value = body.access_token;
      tokenCache.expiresAt = Date.now() + ttl * 1000;
      return tokenCache.value;
    } finally { clearTimeout(timer); tokenRequest = null; }
  })();
  return tokenRequest;
}
export async function darajaRequest(path: string, body: Record<string, unknown>) {
  const config = darajaConfig();
  if (!config) {
    throw new DarajaPreRequestError("DARAJA_CONFIGURATION_MISSING", "M-Pesa Daraja deposits are not configured.");
  }
  const send = async (token: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(process.env.MPESA_TIMEOUT_MS) || 10000);
    try {
      const response = await fetch(`${config.baseUrl}${path}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: controller.signal,
      });
      const data: unknown = await response.json().catch(() => null);
      return { status: response.status, ok: response.ok, data: isRecord(data) ? data as ProviderResponse : null };
    } finally { clearTimeout(timer); }
  };
  let token = await getAccessToken();
  let result = await send(token);
  if (result.status === 401) {
    token = await getAccessToken(true);
    result = await send(token);
  }
  return result;
}
export function providerTimestamp(raw: unknown): string | null {
  const input = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
  if (!/^\d{14}$/.test(input)) return null;
  const year = Number(input.slice(0, 4)); const month = Number(input.slice(4, 6));
  const day = Number(input.slice(6, 8)); const hour = Number(input.slice(8, 10));
  const minute = Number(input.slice(10, 12)); const second = Number(input.slice(12, 14));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const local = new Date(Date.UTC(year, month - 1, day, hour - 3, minute, second));
  const dateCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (dateCheck.getUTCFullYear() !== year || dateCheck.getUTCMonth() !== month - 1 || dateCheck.getUTCDate() !== day) return null;
  return local.toISOString();
}
export function resetDarajaTokenCache() {
  tokenCache.value = "";
  tokenCache.expiresAt = 0;
  tokenRequest = null;
}
export function callbackEvidenceMatches(deposit: {
  amount_kes: number; phone_number: string; provider_checkout_request_id: string | null; merchant_request_id: string | null;
}, event: {
  result_code: number | null; callback_amount: number | null; callback_phone_number: string | null;
  mpesa_receipt_number: string | null; transaction_date_raw: string | null;
  checkout_request_id: string | null; merchant_request_id: string | null;
}) {
  return event.result_code === 0 && Number(event.callback_amount) === Number(deposit.amount_kes) &&
    event.callback_phone_number === deposit.phone_number && !!event.mpesa_receipt_number &&
    event.checkout_request_id === deposit.provider_checkout_request_id &&
    event.merchant_request_id === deposit.merchant_request_id &&
    !!providerTimestamp(event.transaction_date_raw);
}
function callbackMetadata(raw: unknown) {
  if (!Array.isArray(raw)) return new Map<string, unknown>();
  return new Map(raw.filter(isRecord).map((item) => [String(item.Name ?? ""), item.Value]));
}
function safeCallbackPayload(body: Record<string, unknown>) {
  const callback = isRecord(body.Body) && isRecord(body.Body.stkCallback) ? body.Body.stkCallback : {};
  const callbackMetadataContainer = isRecord(callback.CallbackMetadata) ? callback.CallbackMetadata : {};
  const metadata = callbackMetadata(callbackMetadataContainer.Item);
  const phone = normalizeKenyanPhone(metadata.get("PhoneNumber"));
  const items = Array.from(metadata.entries()).map(([Name, Value]) => ({
    Name, Value: Name === "PhoneNumber" ? (phone ? `${phone.slice(0, 5)}****${phone.slice(-2)}` : "[redacted]") : Value,
  }));
  return { Body: { stkCallback: { MerchantRequestID: callback.MerchantRequestID,
    CheckoutRequestID: callback.CheckoutRequestID, ResultCode: callback.ResultCode,
    ResultDesc: callback.ResultDesc, CallbackMetadata: { Item: items } } } };
}
function matchesSecret(received: string, expected: string) {
  const a = Buffer.from(received); const b = Buffer.from(expected);
  return b.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}
function audit(db: SupabaseClient, depositId: string, action: string, detail: Record<string, unknown>, actorUserId?: string) {
  return db.from("mpesa_daraja_payment_audit").insert({ deposit_id: depositId, action, detail, actor_user_id: actorUserId ?? null });
}
function queryPayload(deposit: DarajaDeposit) {
  const config = darajaConfig();
  if (!config || !deposit.provider_checkout_request_id) throw new Error("DARAJA_QUERY_NOT_AVAILABLE");
  const timestamp = kenyaTimestamp();
  return {
    BusinessShortCode: config.shortcode,
    Password: stkPassword(config.shortcode, config.passkey, timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: deposit.provider_checkout_request_id,
  };
}

async function processClaimed(db: SupabaseClient, deposit: DarajaDeposit, source: "callback" | "user" | "cron" | "admin", callbackEventId?: string) {
  const claimToken = deposit.reconciliation_claim_token;
  if (!claimToken || !deposit.provider_checkout_request_id || !deposit.merchant_request_id) {
    throw new Error("DARAJA_CLAIM_METADATA_INVALID");
  }
  let evidenceEventId = callbackEventId;
  if (!evidenceEventId) {
    const { data: evidenceEvent } = await db.from("mpesa_daraja_callback_events")
      .select("id").eq("deposit_id", deposit.id).eq("verification_status", "pending")
      .eq("checkout_request_id", deposit.provider_checkout_request_id)
      .order("received_at", { ascending: false }).limit(1).maybeSingle();
    evidenceEventId = typeof evidenceEvent?.id === "string" ? evidenceEvent.id : undefined;
  }
  const started = Date.now();
  try {
    const result = await darajaRequest("/mpesa/stkpushquery/v1/query", queryPayload(deposit));
    const response = result.data;
    if (!result.ok || !response || String(response.ResponseCode ?? "") !== "0") {
      throw new Error(`DARAJA_QUERY_HTTP_${result.status}`);
    }
    if (response.CheckoutRequestID !== deposit.provider_checkout_request_id ||
      response.MerchantRequestID !== deposit.merchant_request_id) {
      throw new Error("DARAJA_QUERY_ID_MISMATCH");
    }
    const resultCode = asInteger(response.ResultCode);
    if (evidenceEventId && resultCode === 0) {
      const { data: event, error: eventError } = await db.from("mpesa_daraja_callback_events")
        .select("id,result_code,callback_amount,callback_phone_number,mpesa_receipt_number,transaction_date_raw,checkout_request_id,merchant_request_id")
        .eq("id", evidenceEventId).eq("deposit_id", deposit.id).maybeSingle();
      if (eventError || !event) throw new Error("DARAJA_CALLBACK_LOOKUP_FAILED");
      const eventDate = providerTimestamp(event.transaction_date_raw);
      const matches = callbackEvidenceMatches(deposit, event);
      if (matches) {
        const { data: credited, error: creditError } = await db.rpc("settle_verified_mpesa_daraja_deposit", {
          p_deposit_id: deposit.id, p_claim_token: claimToken,
          p_merchant_request_id: deposit.merchant_request_id,
          p_checkout_request_id: deposit.provider_checkout_request_id,
          p_result_code: resultCode, p_result_description: nonEmptyString(response.ResultDesc, 240) ?? "Daraja confirmed payment.",
          p_amount_kes: Number(event.callback_amount), p_phone_number: event.callback_phone_number,
          p_receipt_number: event.mpesa_receipt_number, p_transaction_date: eventDate,
          p_callback_event_id: evidenceEventId,
        });
        if (creditError) throw new Error(`DARAJA_CREDIT_${creditError.code ?? "DATABASE"}`);
        return { status: "COMPLETED", amountKes: Number(credited) };
      }
      await db.from("mpesa_daraja_callback_events").update({
        verification_status: "requires_review", processing_status: "retry",
        error_details: "Callback amount, phone, receipt, timestamp or request IDs did not match the original request.",
      }).eq("id", evidenceEventId);
      await db.from("payhero_deposits").update({
        internal_status: "RECONCILIATION_REQUIRED", reconciliation_status: "requires_review",
        reconciliation_claim_token: null, reconciliation_claimed_at: null, next_status_check_at: null,
        provider_result_code: resultCode, provider_result_description: "Daraja query succeeded; callback details require review.",
        failure_reason: "Callback details did not match the stored amount, phone or request IDs. No wallet credit was made.",
      }).eq("id", deposit.id).eq("reconciliation_claim_token", claimToken);
      await db.from("mpesa_daraja_reconciliation_attempts").update({ status: "requires_review", completed_at: new Date().toISOString(), duration_ms: Date.now() - started, provider_result_code: resultCode, provider_result_description: "Callback data mismatch" }).eq("claim_token", claimToken);
      await audit(db, deposit.id, "requires_review", { reason: "callback_mismatch", source });
      return { status: "RECONCILIATION_REQUIRED" };
    }
    const { data: state, error } = await db.rpc("finish_mpesa_daraja_provider_result", {
      p_deposit_id: deposit.id, p_claim_token: claimToken, p_result_code: resultCode,
      p_result_description: nonEmptyString(response.ResultDesc, 240) ?? "Daraja query is processing.",
      p_expected_checkout_request_id: deposit.provider_checkout_request_id,
      p_expected_merchant_request_id: deposit.merchant_request_id,
    });
    if (error) throw new Error(`DARAJA_RESULT_${error.code ?? "DATABASE"}`);
    if (evidenceEventId) await db.from("mpesa_daraja_callback_events").update({
      verification_status: state === "FAILED" || state === "CANCELLED" || state === "EXPIRED" ? "verified" : "requires_review",
      processing_status: state === "FAILED" || state === "CANCELLED" || state === "EXPIRED" ? "processed" : "retry",
      error_details: state === "RECONCILIATION_REQUIRED" ? "Daraja confirms success, but callback metadata is incomplete; wallet remains uncredited." : null,
      processed_at: new Date().toISOString(),
    }).eq("id", evidenceEventId);
    return { status: String(state) };
  } catch (error) {
    const code = error instanceof Error ? error.message.split(":", 1)[0].slice(0, 100) : "DARAJA_QUERY_FAILED";
    await db.rpc("finish_mpesa_daraja_retry", { p_deposit_id: deposit.id, p_claim_token: claimToken, p_error_code: code, p_max_attempts: 8 });
    if (evidenceEventId) await db.from("mpesa_daraja_callback_events").update({
      verification_status: "pending", processing_status: "retry", error_details: "Daraja query could not be verified yet; queued for retry.",
    }).eq("id", evidenceEventId);
    console.error("[daraja] Reconciliation attempt failed", code);
    return { status: "AWAITING_PAYMENT" };
  }
}

async function claimAndProcess(db: SupabaseClient, depositId: string, source: "callback" | "user" | "admin", force: boolean, eventId?: string) {
  const { data, error } = await db.rpc("claim_mpesa_daraja_deposit", {
    p_deposit_id: depositId, p_source: source, p_force: force,
  });
  if (error) throw new Error("DARAJA_CLAIM_FAILED");
  const claim = Array.isArray(data) ? data[0] as DarajaDeposit | undefined : data as DarajaDeposit | null;
  if (!claim) return { status: "PROCESSING" };
  return processClaimed(db, claim, source, eventId);
}

router.post("/api/payments/mpesa/stk-push", requireAuth, asyncRoute(async (req, res) => {
  const db = dbClient(); const config = darajaConfig();
  if (!db || !config || !depositsEnabled()) return sendError(res, 503, "M-Pesa Daraja deposits are not configured or are temporarily disabled.");
  const amount = req.body?.amount;
  const phone = normalizeKenyanPhone(req.body?.phoneNumber);
  const idempotencyKey = req.header("idempotency-key") || "";
  if (!Number.isSafeInteger(amount) || amount < config.min || amount > config.max || !phone ||
    !/^[A-Za-z0-9._:-]{8,100}$/.test(idempotencyKey)) {
    return sendError(res, 400, `Enter a valid Kenyan M-Pesa number and amount from KES ${config.min} to KES ${config.max}.`);
  }
  const user = userOf(req);
  const { data: rows, error: createError } = await db.rpc("create_mpesa_daraja_deposit", {
    p_user_id: user.id, p_idempotency_key: idempotencyKey, p_amount_kes: amount, p_phone_number: phone,
    p_minimum_kes: config.min, p_maximum_kes: config.max,
    p_max_user_requests: Number(process.env.MPESA_MAX_USER_REQUESTS) || 5,
    p_max_phone_requests: Number(process.env.MPESA_MAX_PHONE_REQUESTS) || 3,
    p_rate_window_seconds: Number(process.env.MPESA_RATE_WINDOW_SECONDS) || 900,
  });
  if (createError) return sendError(res, createError.message.includes("RATE_LIMIT") ? 429 : 400,
    createError.message.includes("RATE_LIMIT") ? "Too many STK requests. Wait before trying again." : "Deposit request could not be saved.");
  const created = Array.isArray(rows) ? rows[0] : rows;
  const { data: depositData, error: lookupError } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS).eq("id", created.deposit_id).single();
  if (lookupError || !depositData) return sendError(res, 503, "Deposit request could not be loaded.");
  const deposit = depositData as DarajaDeposit;
  if (!created.is_new) return res.status(202).json({ deposit: publicDarajaDeposit(deposit), message: "This deposit request already exists; no second STK Push was sent." });
  await audit(db, deposit.id, "stk_requested", { environment: config.name, amountKes: amount }, user.id);
  try {
    const timestamp = kenyaTimestamp();
    const result = await darajaRequest("/mpesa/stkpush/v1/processrequest", {
      BusinessShortCode: config.shortcode, Password: stkPassword(config.shortcode, config.passkey, timestamp),
      Timestamp: timestamp, TransactionType: config.transactionType, Amount: amount,
      PartyA: phone, PartyB: config.shortcode, PhoneNumber: phone,
      CallBackURL: config.callbackUrl,
      AccountReference: (process.env.MPESA_ACCOUNT_REFERENCE?.trim() || "TRADERPROFX").slice(0, 12),
      TransactionDesc: (process.env.MPESA_TRANSACTION_DESCRIPTION?.trim() || "Wallet Deposit").slice(0, 20),
    });
    const body = result.data;
    const merchantId = nonEmptyString(body?.MerchantRequestID);
    const checkoutId = nonEmptyString(body?.CheckoutRequestID);
    const accepted = result.ok && body && String(body.ResponseCode ?? "") === "0" && merchantId && checkoutId;
    const definitiveFailure = result.status >= 400 && result.status < 500 && result.status !== 429;
    if (accepted) {
      const { error } = await db.from("payhero_deposits").update({
        merchant_request_id: merchantId, provider_checkout_request_id: checkoutId,
        provider_reference: checkoutId, provider_status: "QUEUED", internal_status: "AWAITING_PAYMENT",
        reconciliation_status: "pending", next_status_check_at: new Date(Date.now() + 2 * 60_000).toISOString(),
        provider_metadata: { environment: config.name, responseCode: body?.ResponseCode, responseDescription: nonEmptyString(body?.ResponseDescription, 240) },
      }).eq("id", deposit.id).eq("payment_provider", "MPESA_DARAJA");
      if (error) return sendError(res, 503, "STK Push was requested but could not be recorded. Check deposit status before retrying.");
      await audit(db, deposit.id, "stk_accepted", { merchantRequestId: merchantId, checkoutRequestId: checkoutId });
      const { data: refreshed } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS).eq("id", deposit.id).single();
      return res.status(202).json({ deposit: publicDarajaDeposit((refreshed || deposit) as DarajaDeposit), message: "STK Push sent. Please check your phone and enter your M-Pesa PIN." });
    }
    const status = definitiveFailure ? "FAILED" : "RECONCILIATION_REQUIRED";
    const providerDescription = nonEmptyString(body?.errorMessage ?? body?.ResponseDescription, 240);
    const failureReason = definitiveFailure
      ? providerDescription || "Safaricom rejected the STK request."
      : "The request outcome is unknown. Do not submit another STK Push until it is reconciled.";
    await db.from("payhero_deposits").update({ provider_status: definitiveFailure ? "FAILED" : "UNKNOWN",
      merchant_request_id: merchantId, provider_checkout_request_id: checkoutId,
      provider_reference: checkoutId, internal_status: status,
      reconciliation_status: definitiveFailure ? "complete" : checkoutId ? "pending" : "requires_review",
      next_status_check_at: !definitiveFailure ? new Date(Date.now() + (checkoutId ? 2 * 60_000 : 30_000)).toISOString() : null,
      provider_result_description: providerDescription,
      failure_reason: failureReason,
      provider_metadata: { environment: config.name, httpStatus: result.status, responseCode: body?.ResponseCode ?? null,
        responseDescription: providerDescription ?? null,
        merchantRequestId: merchantId, checkoutRequestId: checkoutId },
    }).eq("id", deposit.id);
    await audit(db, deposit.id, definitiveFailure ? "stk_rejected" : "requires_review", { httpStatus: result.status, outcome: status, detail: providerDescription });
    return res.status(definitiveFailure ? 400 : 202).json({
      deposit: { ...publicDarajaDeposit(deposit), status, failureReason },
      error: definitiveFailure
        ? providerDescription || "Safaricom could not start the payment. Please check your number and try again."
        : "The request outcome is uncertain; do not submit another STK Push until it is reconciled.",
    });
  } catch (error) {
    if (error instanceof DarajaPreRequestError) {
      await db.from("payhero_deposits").update({
        provider_status: "FAILED",
        internal_status: "FAILED",
        reconciliation_status: "complete",
        next_status_check_at: null,
        provider_result_description: error.providerDetail ?? error.code,
        failure_reason: error.userMessage,
      }).eq("id", deposit.id);
      await audit(db, deposit.id, "oauth_failed", { errorCode: error.code, detail: error.providerDetail ?? null });
      return res.status(502).json({
        deposit: { ...publicDarajaDeposit(deposit), status: "FAILED", failureReason: error.userMessage },
        error: error.userMessage,
      });
    }
    const errorCode = error instanceof Error ? error.message.split(":", 1)[0].slice(0, 80) : "DARAJA_INITIATION_UNKNOWN";
    await db.from("payhero_deposits").update({ provider_status: "UNKNOWN", internal_status: "RECONCILIATION_REQUIRED",
      reconciliation_status: "requires_review", next_status_check_at: new Date(Date.now() + 30_000).toISOString(),
      failure_reason: "Safaricom did not return a definite response. No duplicate STK Push was sent." }).eq("id", deposit.id);
    await audit(db, deposit.id, "requires_review", { errorCode });
    console.error("[daraja] STK initiation outcome uncertain", errorCode);
    return res.status(202).json({ deposit: { ...publicDarajaDeposit(deposit), status: "RECONCILIATION_REQUIRED" },
      error: "The request outcome is uncertain. Do not retry the STK Push; check status or contact support." });
  }
}));

router.post("/api/payments/mpesa/callback", asyncRoute(async (req, res) => {
  const db = dbClient();
  if (!db) return res.status(503).json({ ResultCode: 1, ResultDesc: "Callback storage is unavailable" });
  if (!isRecord(req.body) || !isRecord(req.body.Body) || !isRecord(req.body.Body.stkCallback)) return res.status(200).json({ ResultCode: 0, ResultDesc: "Invalid callback ignored" });
  const callback = req.body.Body.stkCallback;
  const callbackMetadataContainer = isRecord(callback.CallbackMetadata) ? callback.CallbackMetadata : {};
  const checkoutId = nonEmptyString(callback.CheckoutRequestID);
  const merchantId = nonEmptyString(callback.MerchantRequestID);
  const resultCode = asInteger(callback.ResultCode);
  const resultDesc = nonEmptyString(callback.ResultDesc, 240);
  const metadata = callbackMetadata(callbackMetadataContainer.Item);
  const amount = Number(metadata.get("Amount"));
  const phone = normalizeKenyanPhone(metadata.get("PhoneNumber"));
  const receipt = nonEmptyString(metadata.get("MpesaReceiptNumber"));
  const transactionDateRaw = metadata.get("TransactionDate");
  const fingerprint = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
  const safePayload = safeCallbackPayload(req.body);
  let deposit: DarajaDeposit | null = null;
  if (checkoutId) {
    const { data, error } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS)
      .eq("payment_provider", "MPESA_DARAJA").eq("provider_checkout_request_id", checkoutId).maybeSingle();
    if (error) {
      console.error("[daraja] Callback deposit lookup failed", error.code ?? "database_error");
      return res.status(503).json({ ResultCode: 1, ResultDesc: "Callback lookup unavailable" });
    }
    deposit = data as DarajaDeposit | null;
  }
  const { data: event, error: eventError } = await db.from("mpesa_daraja_callback_events").insert({
    deposit_id: deposit?.id ?? null, event_fingerprint: fingerprint,
    merchant_request_id: merchantId, checkout_request_id: checkoutId, result_code: resultCode,
    result_description: resultDesc, callback_amount: Number.isFinite(amount) ? amount : null,
    callback_phone_number: phone, mpesa_receipt_number: receipt,
    transaction_date_raw: typeof transactionDateRaw === "string" || typeof transactionDateRaw === "number" ? String(transactionDateRaw).slice(0, 24) : null,
    redacted_payload: safePayload, verification_status: deposit ? "pending" : "failed",
    processing_status: deposit ? "received" : "ignored", error_details: deposit ? null : "No matching Daraja checkout request.",
  }).select("id").single();
  if (eventError?.code === "23505") {
    if (deposit) {
      const { data: priorEvent } = await db.from("mpesa_daraja_callback_events").select("id")
        .eq("event_fingerprint", fingerprint).eq("deposit_id", deposit.id).maybeSingle();
      if (typeof priorEvent?.id === "string") {
        await claimAndProcess(db, deposit.id, "callback", true, priorEvent.id).catch(() => undefined);
      }
    }
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Duplicate accepted" });
  }
  if (eventError || !event) {
    console.error("[daraja] Callback could not be stored", eventError?.code ?? "database_error");
    return res.status(503).json({ ResultCode: 1, ResultDesc: "Callback storage unavailable" });
  }
  if (deposit) {
    await db.from("payhero_deposits").update({ callback_received_at: new Date().toISOString() })
      .eq("id", deposit.id).eq("payment_provider", "MPESA_DARAJA");
  }
  if (!deposit) return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
  await audit(db, deposit.id, "callback_received", { callbackEventId: event.id, resultCode, checkoutRequestId: checkoutId });
  if (deposit.merchant_request_id !== merchantId || deposit.provider_checkout_request_id !== checkoutId) {
    await db.from("mpesa_daraja_callback_events").update({ verification_status: "requires_review", processing_status: "retry", error_details: "Callback request IDs did not match the stored request." }).eq("id", event.id);
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
  }
  const claimed = await claimAndProcess(db, deposit.id, "callback", true, event.id).catch((error) => {
    console.error("[daraja] Callback verification deferred", error instanceof Error ? error.message : "unknown_error");
    return { status: "AWAITING_PAYMENT" };
  });
  return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted", status: claimed.status });
}));

router.use("/api/payments/mpesa/status", requireAuth);
router.get("/api/payments/mpesa/status/:depositId", asyncRoute(async (req, res) => {
  const db = dbClient(); if (!db) return sendError(res, 503, "Payment status is unavailable.");
  const user = userOf(req);
  const { data, error } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS)
    .eq("id", req.params.depositId).eq("user_id", user.id).maybeSingle();
  if (error) return sendError(res, 503, "Payment status is unavailable.");
  if (!data) return sendError(res, 404, "Deposit was not found.");
  let deposit = data as DarajaDeposit;
  if (deposit.payment_provider === "MPESA_DARAJA" && deposit.provider_checkout_request_id &&
    !["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(deposit.internal_status) &&
    ["pending", "retry"].includes(deposit.reconciliation_status) &&
    (!deposit.next_status_check_at || Date.parse(deposit.next_status_check_at) <= Date.now())) {
    await claimAndProcess(db, deposit.id, "user", false).catch(() => undefined);
    const refreshed = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS).eq("id", deposit.id).maybeSingle();
    if (refreshed.data) deposit = refreshed.data as DarajaDeposit;
  }
  return res.json({ deposit: publicDarajaDeposit(deposit) });
}));

router.post("/api/payments/mpesa/reconcile", asyncRoute(async (req, res) => {
  const expected = process.env.PAYMENT_RECONCILE_SECRET?.trim() ?? "";
  const received = req.header("x-payment-reconcile-secret") ?? "";
  if (!matchesSecret(received, expected)) return sendError(res, 401, "Reconciliation authorization failed.");
  const db = dbClient(); if (!db) return sendError(res, 503, "Reconciliation is not configured.");
  const { data, error } = await db.rpc("claim_due_mpesa_daraja_deposits", { p_batch_size: MAX_RECONCILE_BATCH });
  if (error) return sendError(res, 503, "Pending deposits could not be claimed.");
  const rows = Array.isArray(data) ? data as DarajaDeposit[] : [];
  const results = [];
  for (const deposit of rows) {
    const result = await processClaimed(db, deposit, "cron");
    results.push({ id: deposit.id, status: result.status });
  }
  return res.json({ processed: results.length, results });
}));

router.get("/api/payments/mpesa/config", requireAuth, asyncRoute(async (req, res) => {
  const db = dbClient(); const config = darajaConfig();
  if (!db) return sendError(res, 503, "M-Pesa deposits are unavailable.");
  const { data: balance, error } = await db.rpc("get_payhero_kes_balance", { p_user_id: userOf(req).id });
  const { data: tradingAccount, error: accountError } = await db.from("trading_accounts").select("balance")
    .eq("user_id", userOf(req).id).eq("account_type", "real").eq("currency", "USD").maybeSingle();
  if (error || accountError) console.error("[daraja] Could not load wallet balances for deposit config", error?.code ?? accountError?.code ?? "database_error");
  return res.json({ available: Boolean(config && depositsEnabled()), environment: config?.name ?? null,
    minimumKes: config?.min ?? null, maximumKes: config?.max ?? null,
    walletBalanceKes: Number(balance ?? 0), tradingBalanceUsd: Number(tradingAccount?.balance ?? 0),
    conversionRateKesPerUsd: 125, currency: "KES" });
}));

router.get("/api/payments/mpesa/deposits", requireAuth, asyncRoute(async (req, res) => {
  const db = dbClient(); if (!db) return sendError(res, 503, "Deposit history is unavailable.");
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const { data, error, count } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS, { count: "exact" })
    .eq("user_id", userOf(req).id).order("created_at", { ascending: false }).range(offset, offset + limit - 1);
  if (error) return sendError(res, 503, "Deposit history is unavailable.");
  const { data: balance, error: balanceError } = await db.rpc("get_payhero_kes_balance", { p_user_id: userOf(req).id });
  if (balanceError) return sendError(res, 503, "Wallet balance is unavailable.");
  return res.json({ deposits: (data ?? []).map((row) => publicDarajaDeposit(row as DarajaDeposit)), total: count ?? 0,
    walletBalanceKes: Number(balance ?? 0), depositAvailable: Boolean(darajaConfig() && depositsEnabled()) });
}));

router.use("/api/payments/mpesa/admin", requireAuth);
router.post("/api/payments/mpesa/admin/:depositId/reconcile", asyncRoute(async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const db = dbClient(); if (!db) return sendError(res, 503, "Payment reconciliation is unavailable.");
  const { data, error } = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS)
    .eq("id", req.params.depositId).eq("payment_provider", "MPESA_DARAJA").maybeSingle();
  if (error || !data) return sendError(res, error ? 503 : 404, "Daraja deposit was not found.");
  const result = await claimAndProcess(db, data.id, "admin", true);
  const refreshed = await db.from("payhero_deposits").select(DEPOSIT_COLUMNS).eq("id", data.id).single();
  return res.json({ deposit: refreshed.data ? publicDarajaDeposit(refreshed.data as DarajaDeposit) : publicDarajaDeposit(data as DarajaDeposit), result });
}));

router.use("/api/v1/admin/deposits", requireAuth);
router.get("/api/v1/admin/deposits/summary", asyncRoute(async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const db = dbClient();
  if (!db) return sendError(res, 503, "Payment summary is unavailable.");
  const { data, error } = await db.rpc("get_mpesa_daraja_admin_summary");
  if (error) return sendError(res, 503, "Payment summary is unavailable.");
  return res.json({ provider: "Safaricom Daraja", environment: environment()?.name ?? "not_configured",
    ...(isRecord(data) ? data : {}) });
}));

router.get("/api/v1/admin/deposits", asyncRoute(async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const db = dbClient(); if (!db) return sendError(res, 503, "Admin deposits are unavailable.");
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  let query = db.from("payhero_deposits").select("id,user_id,amount_kes,phone_number,payment_provider,provider_reference,provider_checkout_request_id,merchant_request_id,external_reference,mpesa_receipt_number,provider_status,provider_result_code,provider_result_description,internal_status,provider_fee_kes,failure_reason,created_at,credited_at,verified_at,daraja_transaction_date,reconciliation_status,reconciliation_attempts", { count: "exact" })
    .order("created_at", { ascending: false }).range(offset, offset + limit - 1);
  if (typeof req.query.status === "string") query = query.eq("internal_status", req.query.status.toUpperCase());
  if (typeof req.query.userId === "string") query = query.eq("user_id", req.query.userId);
  if (typeof req.query.from === "string") query = query.gte("created_at", req.query.from);
  if (typeof req.query.to === "string") query = query.lte("created_at", req.query.to);
  if (typeof req.query.phone === "string") query = query.ilike("phone_number", `%${req.query.phone.replace(/[%_,]/g, "")}%`);
  if (typeof req.query.reference === "string") {
    const value = req.query.reference.replace(/[%_,]/g, "");
    query = query.or(`provider_reference.ilike.%${value}%,external_reference.ilike.%${value}%,mpesa_receipt_number.ilike.%${value}%,provider_checkout_request_id.ilike.%${value}%`);
  }
  const { data, error, count } = await query;
  if (error) return sendError(res, 503, "Admin deposit listing is unavailable.");
  return res.json({ deposits: (data ?? []).map((row) => publicAdminDeposit(row as Record<string, unknown>)), total: count ?? 0, limit, offset });
}));

router.get("/api/v1/admin/deposits/:depositId", asyncRoute(async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const db = dbClient(); if (!db) return sendError(res, 503, "Admin payment details are unavailable.");
  const { data, error } = await db.from("payhero_deposits").select("*").eq("id", req.params.depositId).maybeSingle();
  if (error || !data) return sendError(res, error ? 503 : 404, "Deposit was not found.");
  const isDaraja = data.payment_provider === "MPESA_DARAJA";
  const table = isDaraja ? "mpesa_daraja_callback_events" : "payhero_callback_events";
  const select = isDaraja ? "id,redacted_payload,verification_status,processing_status,error_details,received_at,processed_at" : "id,redacted_payload,verification_status,processing_status,error_details,received_at,processed_at";
  const { data: events } = await db.from(table).select(select).eq("deposit_id", req.params.depositId).order("received_at", { ascending: false }).limit(50);
  let attempts: unknown[] = [];
  let paymentAuditEvents: unknown[] = [];
  if (isDaraja) {
    const { data: rows } = await db.from("mpesa_daraja_reconciliation_attempts").select("attempt_number,source,status,provider_result_code,provider_result_description,started_at,completed_at,duration_ms,error_code").eq("deposit_id", req.params.depositId).order("started_at", { ascending: false }).limit(30);
    attempts = rows ?? [];
    const { data: auditRows } = await db.from("mpesa_daraja_payment_audit").select("action,actor_user_id,detail,created_at").eq("deposit_id", req.params.depositId).order("created_at", { ascending: false }).limit(50);
    paymentAuditEvents = auditRows ?? [];
  }
  return res.json({ deposit: publicAdminDeposit(data as Record<string, unknown>), callbackEvents: events ?? [], reconciliationAttempts: attempts, paymentAuditEvents });
}));

router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[daraja] Request failed", error instanceof Error ? error.message : "unknown_error");
  if (!res.headersSent) sendError(res, 500, "M-Pesa payment request could not be completed.");
});

export function publicDarajaDeposit(deposit: DarajaDeposit) {
  return { id: deposit.id, amountKes: Number(deposit.amount_kes), currency: "KES", phoneNumber: maskPhone(deposit.phone_number),
    environment: isRecord(deposit.provider_metadata) && (deposit.provider_metadata.environment === "sandbox" || deposit.provider_metadata.environment === "production")
      ? deposit.provider_metadata.environment : null,
    provider: deposit.payment_provider, providerReference: deposit.provider_checkout_request_id,
    checkoutRequestId: deposit.provider_checkout_request_id, merchantRequestId: deposit.merchant_request_id,
    externalReference: deposit.external_reference, mpesaReceiptNumber: deposit.mpesa_receipt_number,
    providerStatus: deposit.provider_result_code === 0 ? "SUCCESS" : deposit.internal_status,
    providerResultCode: deposit.provider_result_code, status: deposit.internal_status,
    reconciliationStatus: deposit.reconciliation_status, reconciliationAttempts: deposit.reconciliation_attempts,
    verifiedAt: deposit.verified_at, creditedAt: deposit.credited_at, transactionDate: deposit.daraja_transaction_date,
    createdAt: deposit.created_at };
}
function publicAdminDeposit(row: Record<string, unknown>) {
  return { id: String(row.id), userId: String(row.user_id), amountKes: Number(row.amount_kes),
    phoneNumber: typeof row.phone_number === "string" ? row.phone_number : null,
    provider: String(row.payment_provider ?? "payhero"), providerReference: row.provider_reference as string | null,
    checkoutRequestId: row.provider_checkout_request_id as string | null, merchantRequestId: row.merchant_request_id as string | null,
    externalReference: String(row.external_reference), mpesaReceiptNumber: row.mpesa_receipt_number as string | null,
    providerStatus: String(row.provider_status), providerResultCode: row.provider_result_code as number | null,
    providerResultDescription: row.provider_result_description as string | null, status: String(row.internal_status),
    providerFeeKes: row.provider_fee_kes === null ? null : Number(row.provider_fee_kes),
    failureReason: row.failure_reason as string | null, createdAt: String(row.created_at),
    verifiedAt: row.verified_at as string | null, creditedAt: row.credited_at as string | null,
    transactionDate: row.daraja_transaction_date as string | null,
    reconciliationStatus: String(row.reconciliation_status ?? "not_applicable"),
    reconciliationAttempts: Number(row.reconciliation_attempts ?? 0) };
}
function maskPhone(phone: string | null | undefined) {
  if (!phone) return null;
  return `${phone.slice(0, 5)}****${phone.slice(-2)}`;
}

export const mpesaDarajaRouter = router;
