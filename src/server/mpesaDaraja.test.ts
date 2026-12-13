import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  callbackEvidenceMatches,
  darajaRequest,
  getAccessToken,
  kenyaTimestamp,
  normalizeKenyanPhone,
  providerTimestamp,
  resetDarajaTokenCache,
  stkPassword,
} from "./mpesaDaraja";

const envNames = [
  "MPESA_ENVIRONMENT", "MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE",
  "MPESA_PASSKEY", "MPESA_CALLBACK_URL", "MPESA_TOKEN_CACHE_TTL", "MPESA_TIMEOUT_MS",
] as const;
const previousEnv = new Map<string, string | undefined>();
const originalFetch = globalThis.fetch;

beforeEach(() => {
  for (const name of envNames) previousEnv.set(name, process.env[name]);
  process.env.MPESA_ENVIRONMENT = "sandbox";
  process.env.MPESA_CONSUMER_KEY = "sandbox-consumer-key";
  process.env.MPESA_CONSUMER_SECRET = "sandbox-consumer-secret";
  process.env.MPESA_SHORTCODE = "174379";
  process.env.MPESA_PASSKEY = "sandbox-passkey";
  process.env.MPESA_CALLBACK_URL = "https://www.traderprofx.site/api/payments/mpesa/callback";
  process.env.MPESA_TOKEN_CACHE_TTL = "3300";
  process.env.MPESA_TIMEOUT_MS = "1000";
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

test("normalizes common Kenyan mobile formats and rejects invalid numbers", () => {
  assert.equal(normalizeKenyanPhone("0712345678"), "254712345678");
  assert.equal(normalizeKenyanPhone("0112345678"), "254112345678");
  assert.equal(normalizeKenyanPhone("254712345678"), "254712345678");
  assert.equal(normalizeKenyanPhone("+254 112 345 678"), "254112345678");
  assert.equal(normalizeKenyanPhone("254912345678"), null);
  assert.equal(normalizeKenyanPhone("071234567"), null);
  assert.equal(normalizeKenyanPhone(254712345678), "254712345678");
});

test("builds the timestamp and password using the Kenyan local transaction time", () => {
  const timestamp = kenyaTimestamp(new Date("2026-05-01T21:15:00.000Z"));
  assert.equal(timestamp, "20260502001500");
  assert.equal(stkPassword("174379", "pass", timestamp),
    Buffer.from("174379pass20260502001500").toString("base64"));
});

test("converts Daraja transaction timestamp from East Africa Time to UTC", () => {
  assert.equal(providerTimestamp("20260502001500"), "2026-05-01T21:15:00.000Z");
  assert.equal(providerTimestamp("20260230001500"), null);
  assert.equal(providerTimestamp("not-a-date"), null);
});

test("requires callback amount, phone, receipt, IDs, result code, and valid date to match", () => {
  const deposit = { amount_kes: 500, phone_number: "254712345678",
    provider_checkout_request_id: "ws-checkout-1", merchant_request_id: "merchant-1" };
  const event = { result_code: 0, callback_amount: 500, callback_phone_number: "254712345678",
    mpesa_receipt_number: "QAB1234567", transaction_date_raw: "20260502001500",
    checkout_request_id: "ws-checkout-1", merchant_request_id: "merchant-1" };
  assert.equal(callbackEvidenceMatches(deposit, event), true);
  assert.equal(callbackEvidenceMatches(deposit, { ...event, callback_amount: 499 }), false);
  assert.equal(callbackEvidenceMatches(deposit, { ...event, callback_phone_number: "254711111111" }), false);
  assert.equal(callbackEvidenceMatches(deposit, { ...event, mpesa_receipt_number: null }), false);
  assert.equal(callbackEvidenceMatches(deposit, { ...event, result_code: 1032 }), false);
});

test("obtains and caches OAuth tokens until refresh is requested", async () => {
  let calls = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    assert.match(String(init?.headers && (init.headers as Record<string, string>).Authorization), /^Basic /);
    return Response.json({ access_token: `token-${calls}`, expires_in: "3600" });
  }) as typeof fetch;
  assert.equal(await getAccessToken(), "token-1");
  assert.equal(await getAccessToken(), "token-1");
  assert.equal(await getAccessToken(true), "token-2");
  assert.equal(calls, 2);
});

test("retries a Daraja request once after an expired bearer token", async () => {
  let tokenCalls = 0;
  const authorizationHeaders: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("oauth")) {
      tokenCalls += 1;
      return Response.json({ access_token: `token-${tokenCalls}`, expires_in: "3600" });
    }
    const auth = (init?.headers as Record<string, string>).Authorization;
    authorizationHeaders.push(auth);
    return auth === "Bearer token-1"
      ? Response.json({ errorCode: "InvalidAccessToken" }, { status: 401 })
      : Response.json({ ResponseCode: "0", MerchantRequestID: "merchant", CheckoutRequestID: "checkout" });
  }) as typeof fetch;
  const response = await darajaRequest("/mpesa/stkpushquery/v1/query", { CheckoutRequestID: "checkout" });
  assert.equal(response.ok, true);
  assert.deepEqual(authorizationHeaders, ["Bearer token-1", "Bearer token-2"]);
  assert.equal(tokenCalls, 2);
});
