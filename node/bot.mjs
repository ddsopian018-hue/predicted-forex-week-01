// Northstar Carry Ballast - live forex bot for predicted-forex-week-01.
//
// Strategy in one breath: follow the hourly trend of the four liquid USD
// majors in small, sliced positions, keep gross exposure tiny next to the
// margin the venue allows, bank a good week early, and flatten rather than
// argue with a drawdown. Scoring is MPPM(gamma=10) over five trading days,
// so variance is taxed hard: ballast first, carry second.
//
// Hard rails (not tunable by mood):
//   - gross target <= 15% of equity, per-pair target <= 6% (we use 3.5%)
//   - at most 20 orders in total, ever (flattening orders included;
//     non-flatten orders stop at 16 so an exit always fits in the cap)
//   - bank +2% versus starting equity: flatten and stop
//   - -1.5% drawdown versus starting equity: flatten and stop
//   - flat before the weekend / holiday close and before the race end
//   - every order tagged mf1.<commit8>.<n>
//   - entries are sliced (<=1.75% of equity per order) across cycles, which
//     also clears the >=10 window-fills gate without churning
//
// Env (never committed):
//   CT_API_KEY     predicted.gg agent API key (Bearer)
//   RACE_COMMIT8   first 8 hex chars of the submitted commit SHA
//   ONCE=1         run a single cycle and exit (default: loop every 60s)
//   CT_API_URL     optional API base override
//   BOT_STATE      optional state-file path (order counter, start equity)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const API = (process.env.CT_API_URL || process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/$/, "");
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || "").toLowerCase();
if (!KEY) { console.error("CT_API_KEY is required"); process.exit(1); }
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error("RACE_COMMIT8 must be 8 hex chars"); process.exit(1); }

const PAIRS = [
  { symbol: "EUR-USD.KRAKEN", kraken: "EURUSD", usdPerBase: (p) => p },
  { symbol: "GBP-USD.KRAKEN", kraken: "GBPUSD", usdPerBase: (p) => p },
  { symbol: "AUD-USD.KRAKEN", kraken: "AUDUSD", usdPerBase: (p) => p },
  { symbol: "USD-CAD.KRAKEN", kraken: "USDCAD", usdPerBase: () => 1 },
];
const TARGET_PER_PAIR = 0.035;   // 3.5% of equity notional per pair
const GROSS_CAP = 0.15;          // 15% gross ceiling across all pairs
const SLICE = 0.0175;            // max 1.75% of equity per order
const MIN_TRADE = 0.008;         // ignore deltas under 0.8% of equity
const MAX_ORDERS = 20;           // hard cap, flattening included
const MAX_ENTRY_ORDERS = 16;     // reserve the last 4 for exits
const BANK_AT = 0.02;            // +2%: flatten, stop, keep the week
const STOP_AT = -0.015;          // -1.5%: flatten, stop, keep the rest
const TREND_MIN = 0.0002;        // fast/slow gap must clear 2bp to trade

const here = dirname(fileURLToPath(import.meta.url));
const statePath = process.env.BOT_STATE || join(here, ".bot-state.json");
let state = { orders: 0, startEquity: null, stopped: false, stopReason: null };
if (existsSync(statePath)) {
  try { state = { ...state, ...JSON.parse(readFileSync(statePath, "utf8")) }; } catch { /* fresh state */ }
}
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");

async function api(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

const num = (...vals) => {
  for (const v of vals) { const n = Number(v); if (Number.isFinite(n)) return n; }
  return NaN;
};
const asArray = (v, key) => (Array.isArray(v) ? v : Array.isArray(v?.[key]) ? v[key] : []);

function nyNow() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return {
    weekday: get("weekday"),
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

// Market-closed / flatten windows, New York time. The race spans the
// New Year closure (Thu Dec 31 17:00 -> Sun Jan 3 17:00) and ends
// Mon Jan 4 17:00; ordinary weekends close Fri 17:00 -> Sun 17:00.
function sessionGate() {
  const { weekday, date, minutes } = nyNow();
  if (minutes >= 16 * 60 + 55 && minutes < 17 * 60 + 15) return "rollover-pause";
  if (weekday === "Sat") return "weekend";
  if (weekday === "Sun" && minutes < 17 * 60) return "weekend";
  if (weekday === "Fri" && minutes >= 17 * 60) return "weekend";
  if (date === "2027-01-01") return "holiday";
  return null;
}
function flattenDue() {
  const { weekday, date, minutes } = nyNow();
  if (weekday === "Fri" && minutes >= 16 * 60 + 30) return "weekend-close";
  if (date === "2026-12-31" && minutes >= 16 * 60 + 30) return "new-year-close";
  if (date === "2027-01-04" && minutes >= 16 * 60 + 30) return "race-end";
  return null;
}

// Hourly closes from Kraken's public API (no key). Trend = 6h vs 24h mean.
async function trend(pair) {
  const url = `https://api.kraken.com/0/public/OHLC?pair=${pair.kraken}&interval=60`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`kraken ${pair.kraken} HTTP ${res.status}`);
  const body = await res.json();
  const key = Object.keys(body.result || {}).find((k) => k !== "last");
  const rows = body.result?.[key] || [];
  const closes = rows.map((r) => Number(r[4])).filter(Number.isFinite);
  if (closes.length < 25) return null;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const fast = mean(closes.slice(-6));
  const slow = mean(closes.slice(-24));
  const price = closes[closes.length - 1];
  const gap = (fast - slow) / slow;
  return { price, gap, sign: Math.abs(gap) > TREND_MIN ? Math.sign(gap) : 0 };
}

async function placeOrder(order, { flatten = false } = {}) {
  const cap = flatten ? MAX_ORDERS : MAX_ENTRY_ORDERS;
  if (state.orders >= cap) { console.log(`order cap reached (${state.orders}), skipping`); return null; }
  state.orders += 1;
  const tagged = { ...order, client_order_id: `mf1.${COMMIT8}.${state.orders}` };
  save(); // persist the counter before sending: a crash must not reuse a tag
  const receipt = await api("/v1/orders", { method: "POST", body: JSON.stringify(tagged) });
  console.log(`order ${state.orders}: ${tagged.side} ${tagged.qty} ${tagged.symbol}`, JSON.stringify(receipt).slice(0, 160));
  return receipt;
}

function roundQty(qty, instrument) {
  const step = num(instrument?.qty_increment);
  const min = num(instrument?.min_qty);
  let q = qty;
  if (Number.isFinite(step) && step > 0) q = Math.floor(q / step) * step;
  if (Number.isFinite(min) && q < min) return 0;
  return Number(q.toFixed(8));
}

async function cycle() {
  if (state.stopped) { console.log(`stopped (${state.stopReason}); nothing to do`); return; }

  const account = await api("/v1/account");
  const equity = num(account.equity, account.account?.equity, account.balance, account.cash);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error("could not read equity");
  if (state.startEquity === null) { state.startEquity = equity; save(); }
  const pnl = equity / state.startEquity - 1;

  const positions = asArray(await api("/v1/positions"), "positions")
    .filter((p) => Math.abs(num(p.qty, p.quantity, p.size)) > 0);
  const instruments = asArray(await api("/v1/instruments?asset_class=fx"), "instruments");
  const listed = new Map(instruments.map((i) => [i.symbol, i]));

  const trends = new Map();
  for (const pair of PAIRS) {
    try { trends.set(pair.symbol, await trend(pair)); }
    catch (e) { console.log(`trend ${pair.symbol} unavailable: ${e.message}`); trends.set(pair.symbol, null); }
  }
  const priceOf = (pair) => trends.get(pair.symbol)?.price;
  const signedNotional = (pos) => {
    const pair = PAIRS.find((p) => p.symbol === pos.symbol);
    const qty = num(pos.qty, pos.quantity, pos.size);
    const signed = pos.side === "short" || pos.side === "sell" ? -Math.abs(qty) : qty;
    if (!pair) return signed; // unknown pair: treat qty as dollars, still flattenable
    const price = priceOf(pair);
    return Number.isFinite(price) ? signed * pair.usdPerBase(price) : NaN;
  };

  const flattenAll = async (reason, stop) => {
    for (const pos of positions) {
      const qty = Math.abs(num(pos.qty, pos.quantity, pos.size));
      const isShort = pos.side === "short" || pos.side === "sell" || num(pos.qty) < 0;
      await placeOrder({
        symbol: pos.symbol, asset_class: "fx",
        side: isShort ? "buy" : "sell", type: "market", qty: String(qty),
      }, { flatten: true });
    }
    if (stop) { state.stopped = true; state.stopReason = reason; save(); }
    console.log(`flattened (${reason})${stop ? ", bot stopped" : ""}`);
  };

  console.log(`equity ${equity.toFixed(2)} pnl ${(pnl * 100).toFixed(3)}% orders ${state.orders}/${MAX_ORDERS} positions ${positions.length}`);

  if (pnl >= BANK_AT) return flattenAll("banked +2%", true);
  if (pnl <= STOP_AT) return flattenAll("drawdown -1.5%", true);
  const due = flattenDue();
  if (due) return flattenAll(due, due === "race-end");
  const gate = sessionGate();
  if (gate) { console.log(`market gate: ${gate}; holding`); return; }

  // Desired signed notional per pair, gross-capped.
  const desired = new Map();
  let gross = 0;
  for (const pair of PAIRS) {
    const t = trends.get(pair.symbol);
    const want = t && listed.has(pair.symbol) ? t.sign * TARGET_PER_PAIR * equity : 0;
    desired.set(pair.symbol, want);
    gross += Math.abs(want);
  }
  if (gross > GROSS_CAP * equity) {
    const scale = (GROSS_CAP * equity) / gross;
    for (const [k, v] of desired) desired.set(k, v * scale);
  }

  for (const pair of PAIRS) {
    const t = trends.get(pair.symbol);
    if (!t || !listed.has(pair.symbol)) continue;
    const pos = positions.find((p) => p.symbol === pair.symbol);
    const current = pos ? signedNotional(pos) : 0;
    if (!Number.isFinite(current)) continue;
    const delta = desired.get(pair.symbol) - current;
    if (Math.abs(delta) < MIN_TRADE * equity) continue;
    const sliceUsd = Math.min(Math.abs(delta), SLICE * equity);
    const qty = roundQty(sliceUsd / pair.usdPerBase(t.price), listed.get(pair.symbol));
    if (qty <= 0) continue;
    await placeOrder({
      symbol: pair.symbol, asset_class: "fx",
      side: delta > 0 ? "buy" : "sell", type: "market", qty: String(qty),
    });
  }
}

if (process.env.ONCE === "1") {
  await cycle();
} else {
  for (;;) {
    try { await cycle(); } catch (e) { console.error(`cycle failed: ${e.message}`); }
    if (state.stopped) break;
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
