import type { Instrument } from "../types/trading";

export const PREFERRED_MARKET_SYMBOLS = [
  "R_10",
  "R_25",
  "R_50",
  "R_75",
  "R_100",
  "1HZ10V",
  "1HZ25V",
  "1HZ50V",
  "1HZ75V",
  "1HZ100V",
] as const;

export const INSTRUMENTS: Instrument[] = [
  ["1HZ10V", "Volatility 10 (1s) Index", "Volatility (1s)", 2],
  ["1HZ25V", "Volatility 25 (1s) Index", "Volatility (1s)", 2],
  ["1HZ50V", "Volatility 50 (1s) Index", "Volatility (1s)", 2],
  ["1HZ75V", "Volatility 75 (1s) Index", "Volatility (1s)", 2],
  ["1HZ100V", "Volatility 100 (1s) Index", "Volatility (1s)", 2],
  ["R_10", "Volatility 10 Index", "Volatility", 3],
  ["R_25", "Volatility 25 Index", "Volatility", 3],
  ["R_50", "Volatility 50 Index", "Volatility", 4],
  ["R_75", "Volatility 75 Index", "Volatility", 4],
  ["R_100", "Volatility 100 Index", "Volatility", 2],
].map(([symbol, name, category, decimals]) => ({
  symbol: String(symbol),
  name: String(name),
  shortName: String(name).replace(/\s+Index$/i, ""),
  category: category as Instrument["category"],
  decimals: Number(decimals),
  available: false,
  enabled: true,
}));

export function formatQuote(price: number, decimals: number) {
  const formatted = price.toFixed(decimals);
  const lastDigit = Number.parseInt(formatted.at(-1) ?? "", 10);
  return { formatted, lastDigit: Number.isInteger(lastDigit) ? lastDigit : 0 };
}
