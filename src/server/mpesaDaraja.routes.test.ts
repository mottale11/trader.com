import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer, type Server } from "node:http";
import { mpesaDarajaRouter, resetDarajaTokenCache } from "./mpesaDaraja";

const envNames = [
  "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "MPESA_ENVIRONMENT", "MPESA_DEPOSITS_ENABLED",
  "MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY",
  "MPESA_CALLBACK_URL", "MPESA_TRANSACTION_TYPE", "MPESA_TOKEN_CACHE_TTL",
  "MPESA_MIN_DEPOSIT_KES", "MPESA_MAX_DEPOSIT_KES", "MPESA_ACCOUNT_REFERENCE",
  "MPESA_TRANSACTION_DESCRIPTION", "MPESA_TIMEOUT_MS",
] as const;
const previousEnv = new Map<string, string | undefined>();
const originalFetch = globalThis.fetch;
const depositId = "8c701a82-eabd-4b50-a512-82458e564f27";
const eventId = "9c701a82-eabd-4b50-a512-82458e564f27";
const depositRow = {
  id: depositId, user_id: "f5e95eb9-7d49-4f97-82cc-e78a65a5aec0", amount_kes: 500,
  phone_number: "254712345678", payment_provider: "MPESA_DARAJA",
  provider_checkout_request_id: "ws_CO_checkout_123", merchant_request_id: "merchant-123",
  external_reference: "TPFX-ABC123", mpesa_receipt_number: null, internal_status: "AWAITING_PAYMENT",
  reconciliation_status: "pending", reconciliation_claim_token: null, reconciliation_attempts: 0,
  next_status_check_at: null, provider_result_code: null, provider_result_description: null,
  provider_fee_kes: null, provider_metadata: {}, status_poll_attempts: 0, created_at: "2026-12-13T10:00:00.000Z",
  verified_at: null, credited_at: null, failure_reason: null, daraja_transaction_date: null,
};
const callbackEventRow = {
  id: eventId, deposit_id: depositId, result_code: 0, callback_amount: 500,
  callback_phone_number: "254712345678", mpesa_receipt_number: "QAB1234567",
  transaction_date_raw: "20261213130000", checkout_request_id: "ws_CO_checkout_123",
  merchant_request_id: "merchant-123", verification_status: "pending",
};

beforeEach(() => {
  for (const name of envNames) previousEnv.set(name, process.env[name]);
  Object.assign(process.env, {
    SUPABASE_URL: "http://supabase.test", SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    MPESA_ENVIRONMENT: "sandbox", MPESA_DEPOSITS_ENABLED: "true",
    MPESA_CONSUMER_KEY: "sandbox-consumer-key", MPESA_CONSUMER_SECRET: "sandbox-consumer-secret",
    MPESA_SHORTCODE: "174379", MPESA_PASSKEY: "sandbox-passkey",
    MPESA_CALLBACK_URL: "https://www.traderprofx.site/api/payments/mpesa/callback",
    MPESA_TRANSACTION_TYPE: "CustomerPayBillOnline", MPESA_TOKEN_CACHE_TTL: "3300",
    MPESA_MIN_DEPOSIT_KES: "10", MPESA_MAX_DEPOSIT_KES: "150000",
    MPESA_ACCOUNT_REFERENCE: "TRADERPROFX", MPESA_TRANSACTION_DESCRIPTION: "Wallet Deposit",
    MPESA_TIMEOUT_MS: "1000",
  });
  resetDarajaTokenCache();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of envNames) {
    const value = previousEnv.get(name);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetDarajaTokenCache();
});

async function withApi(fetchMock: typeof fetch, run: (url: string) => Promise<void>) {
  globalThis.fetch = fetchMock;
  const app = express();
  app.use(express.json());
  app.use(mpesaDarajaRouter);
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind TCP port.");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

function jsonResponse(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "content-range": "0-0/1" } });
}

test("authenticated STK initiation persists the request before calling Daraja", async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url, method, body });
    if (url.endsWith("/auth/v1/user")) return jsonResponse({ id: depositRow.user_id, email: "trader@example.com", app_metadata: {}, user_metadata: {} });
    if (url.includes("/oauth/v1/generate")) return jsonResponse({ access_token: "sandbox-token", expires_in: "3600" });
    if (url.includes("/mpesa/stkpush/v1/processrequest")) return jsonResponse({
      ResponseCode: "0", ResponseDescription: "Accepted", MerchantRequestID: "merchant-123", CheckoutRequestID: "ws_CO_checkout_123",
    });
    if (url.includes("/rpc/create_mpesa_daraja_deposit")) return jsonResponse([{ deposit_id: depositId, is_new: true }]);
    if (url.includes("/payhero_deposits")) {
      if (method === "GET") return jsonResponse(depositRow);
      return new Response(null, { status: 204 });
    }
    if (url.includes("/mpesa_daraja_payment_audit")) return new Response(null, { status: 201 });
    throw new Error(`Unexpected mocked request: ${method} ${url}`);
  }) as typeof fetch;

  await withApi(mockFetch, async (baseUrl) => {
    const response = await originalFetch(`${baseUrl}/api/payments/mpesa/stk-push`, {
      method: "POST", headers: { Authorization: "Bearer user-session", "Content-Type": "application/json", "Idempotency-Key": "request-key-0001" },
      body: JSON.stringify({ amount: 500, phoneNumber: "0712345678", userId: "forged-user-id" }),
    });
    assert.equal(response.status, 202);
    const result = await response.json() as { deposit: { status: string }; message: string };
    assert.equal(result.deposit.status, "AWAITING_PAYMENT");
    assert.match(result.message, /STK Push sent/);
    const createCall = calls.find((call) => call.url.includes("/rpc/create_mpesa_daraja_deposit"));
    const stkCall = calls.find((call) => call.url.includes("/mpesa/stkpush/v1/processrequest"));
    assert.ok(createCall && stkCall);
    assert.ok(calls.findIndex((call) => call.url.includes("/rpc/create_mpesa_daraja_deposit")) < calls.findIndex((call) => call.url.includes("/mpesa/stkpush/v1/processrequest")));
    assert.equal(createCall.body?.p_user_id, depositRow.user_id);
    assert.equal(createCall.body?.p_phone_number, "254712345678");
    assert.equal(stkCall.body?.PartyA, "254712345678");
    assert.equal(stkCall.body?.CallBackURL, "https://www.traderprofx.site/api/payments/mpesa/callback");
    assert.equal(stkCall.body?.TransactionType, "CustomerPayBillOnline");
    assert.equal(stkCall.body?.Password, Buffer.from(`174379sandbox-passkey${String(stkCall.body?.Timestamp)}`).toString("base64"));
  });
});

test("successful callback is queried before the atomic wallet credit RPC", async () => {
  const calls: string[] = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url.includes("/mpesa/stkpushquery/v1/query")) return jsonResponse({
      ResponseCode: "0", MerchantRequestID: "merchant-123", CheckoutRequestID: "ws_CO_checkout_123",
      ResultCode: "0", ResultDesc: "Payment confirmed",
    });
    if (url.includes("/oauth/v1/generate")) return jsonResponse({ access_token: "sandbox-token", expires_in: "3600" });
    if (url.includes("/payhero_deposits")) return jsonResponse(depositRow);
    if (url.includes("/mpesa_daraja_callback_events")) {
      if (method === "POST") return jsonResponse({ id: eventId }, 201);
      return jsonResponse(callbackEventRow);
    }
    if (url.includes("/rpc/claim_mpesa_daraja_deposit")) return jsonResponse([{ ...depositRow, reconciliation_claim_token: "d045d828-c6dc-4dbd-bcd8-c7f6a1234567" }]);
    if (url.includes("/rpc/settle_verified_mpesa_daraja_deposit")) return jsonResponse(500);
    if (url.includes("/mpesa_daraja_payment_audit")) return new Response(null, { status: 201 });
    if (method === "PATCH") return new Response(null, { status: 204 });
    throw new Error(`Unexpected mocked request: ${method} ${url}`);
  }) as typeof fetch;

  await withApi(mockFetch, async (baseUrl) => {
    const response = await originalFetch(`${baseUrl}/api/payments/mpesa/callback`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ Body: { stkCallback: {
        MerchantRequestID: "merchant-123", CheckoutRequestID: "ws_CO_checkout_123", ResultCode: 0,
        ResultDesc: "The service request is processed successfully.", CallbackMetadata: { Item: [
          { Name: "Amount", Value: 500 }, { Name: "MpesaReceiptNumber", Value: "QAB1234567" },
          { Name: "TransactionDate", Value: 20261213130000 }, { Name: "PhoneNumber", Value: 254712345678 },
        ] },
      } } }),
    });
    assert.equal(response.status, 200);
    assert.ok(calls.some((call) => call.includes("/mpesa/stkpushquery/v1/query")));
    assert.ok(calls.some((call) => call.includes("/rpc/settle_verified_mpesa_daraja_deposit")));
    assert.ok(calls.findIndex((call) => call.includes("/mpesa/stkpushquery/v1/query")) < calls.findIndex((call) => call.includes("/rpc/settle_verified_mpesa_daraja_deposit")));
  });
});

test("Daraja OAuth 400 before STK dispatch marks deposit FAILED and does not block with RECONCILIATION_REQUIRED", async () => {
  const patches: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    if (url.endsWith("/auth/v1/user")) return jsonResponse({ id: depositRow.user_id, email: "trader@example.com", app_metadata: {}, user_metadata: {} });
    if (url.includes("/oauth/v1/generate")) return jsonResponse({ errorCode: "400.008.02", errorMessage: "Invalid Authentication passed" }, 400);
    if (url.includes("/rpc/create_mpesa_daraja_deposit")) return jsonResponse([{ deposit_id: depositId, is_new: true }]);
    if (url.includes("/payhero_deposits")) {
      if (method === "GET") return jsonResponse({ ...depositRow, internal_status: "INITIATED", provider_checkout_request_id: null, merchant_request_id: null });
      patches.push({ url, body });
      return new Response(null, { status: 204 });
    }
    if (url.includes("/mpesa_daraja_payment_audit")) return new Response(null, { status: 201 });
    throw new Error(`Unexpected mocked request: ${method} ${url}`);
  }) as typeof fetch;

  await withApi(mockFetch, async (baseUrl) => {
    const response = await originalFetch(`${baseUrl}/api/payments/mpesa/stk-push`, {
      method: "POST",
      headers: { Authorization: "Bearer user-session", "Content-Type": "application/json", "Idempotency-Key": "request-key-oauth-400" },
      body: JSON.stringify({ amount: 500, phoneNumber: "0712345678" }),
    });
    assert.equal(response.status, 502);
    const result = await response.json() as { deposit: { status: string }; error: string };
    assert.equal(result.deposit.status, "FAILED");
    assert.match(result.error, /authorization failed/i);
    assert.equal(patches[0]?.body?.internal_status, "FAILED");
  });
});
