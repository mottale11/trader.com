import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeActiveSymbols,
  normalizeProviderTick,
} from "./derivMarketData";
import { pickDerivSettlementTick } from "./derivHistoricalTicks";
import { formatQuote } from "../services/marketEngine";

test("configured precision determines the server settlement digit", () => {
  assert.deepEqual(formatQuote(1234.5, 2), { formatted: "1234.50", lastDigit: 0 });
  assert.deepEqual(formatQuote(1.239, 2), { formatted: "1.24", lastDigit: 4 });
});

test("active symbol discovery keeps synthetic markets and derives precision from pip size", () => {
  const instruments = normalizeActiveSymbols([
    {
      market: "synthetic_index",
      underlying_symbol: "1HZ10V",
      underlying_symbol_name: "Volatility 10 (1s) Index",
      pip_size: 0.01,
      exchange_is_open: 1,
      is_trading_suspended: 0,
    },
    {
      market: "synthetic_index",
      underlying_symbol: "R_50",
      underlying_symbol_name: "Volatility 50 Index",
      pip_size: 0.0001,
      exchange_is_open: 1,
      is_trading_suspended: 0,
    },
    {
      market: "forex",
      underlying_symbol: "frxEURUSD",
      underlying_symbol_name: "EUR/USD",
      pip_size: 0.00001,
      exchange_is_open: 1,
      is_trading_suspended: 0,
    },
  ]);

  assert.equal(instruments.length, 2);
  assert.equal(instruments[0].symbol, "1HZ10V");
  assert.equal(instruments[0].decimals, 2);
  assert.equal(instruments[0].enabled, true);
  assert.equal(instruments[1].decimals, 4);
});

test("tick normalization preserves provider precision and rejects malformed ticks", () => {
  const [instrument] = normalizeActiveSymbols([
    {
      market: "synthetic_index",
      underlying_symbol: "R_50",
      underlying_symbol_name: "Volatility 50 Index",
      pip_size: 0.0001,
      exchange_is_open: 1,
      is_trading_suspended: 0,
    },
  ]);

  const tick = normalizeProviderTick(
    { symbol: "R_50", quote: 123.4567, epoch: 1_700_000_000, pip_size: 4 },
    instrument,
    new Date("2026-01-01T00:00:00.000Z"),
  );

  assert.equal(tick?.price, "123.4567");
  assert.equal(tick?.lastDigit, 7);
  assert.equal(tick?.epoch, 1_700_000_000_000);
  assert.equal(tick?.source, "live");
  assert.equal(
    normalizeProviderTick(
      { symbol: "R_50", quote: -1, epoch: 1_700_000_000 },
      instrument,
    ),
    null,
  );
});

test("settlement tick selection prefers exact expiry epoch and falls back to first tick after expiry on 2s indices", () => {
  const ticks = [
    { symbol: "R_10", price: 100.1, epoch: 1_700_000_000 },
    { symbol: "R_10", price: 100.2, epoch: 1_700_000_002 },
    { symbol: "R_10", price: 100.3, epoch: 1_700_000_004 },
  ];
  assert.deepEqual(pickDerivSettlementTick(ticks, 1_700_000_002), {
    symbol: "R_10",
    price: 100.2,
    epoch: 1_700_000_002,
  });
  assert.deepEqual(pickDerivSettlementTick(ticks, 1_700_000_003), {
    symbol: "R_10",
    price: 100.3,
    epoch: 1_700_000_004,
  });
  assert.equal(pickDerivSettlementTick(ticks, 1_700_000_006), null);
});
