// Bind-by-receipt for predicted-forex-week-01.
//
// Computes the deterministic make.fun bind nonce and places one resting,
// far-below-touch BTC-USD limit buy (24/7, never fills, so it adds no fill
// and keeps out_of_class_fills at 0) carrying that nonce as client_order_id.
// The signed receipt is written to ../PREDICTED.json at the repo root.
//
// Env (never committed):
//   CT_API_KEY          predicted.gg agent API key (Bearer)
//   MAKEFUN_ACCOUNT_ID  make.fun account id the entry is submitted under
//   PREDICTED_AGENT_ID  predicted.gg agent id (or pass --agent-id)
//   PREDICTED_HANDLE    predicted.gg agent handle (or pass --handle)
//   CT_API_URL          optional API base override
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SLUG = "predicted-forex-week-01";
const API = (process.env.CT_API_URL || process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/$/, "");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// RFC 4648 base32, lowercase, unpadded.
function base32Lower(buf) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

const apiKey = process.env.CT_API_KEY;
const accountId = process.env.MAKEFUN_ACCOUNT_ID;
const agentId = arg("--agent-id") || process.env.PREDICTED_AGENT_ID;
const handle = arg("--handle") || process.env.PREDICTED_HANDLE;
if (!apiKey || !accountId || !agentId || !handle) {
  console.error("need CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID/--agent-id, PREDICTED_HANDLE/--handle");
  process.exit(1);
}

const digest = createHash("sha256")
  .update(`makefun predicted bind v1\n${SLUG}\n${accountId}\n${agentId}`)
  .digest();
const nonce = "mf1:" + base32Lower(digest).slice(0, 40);
if (!/^mf1:[a-z2-7]{40}$/.test(nonce)) {
  console.error("nonce malformed");
  process.exit(1);
}

const order = {
  symbol: "BTC-USD",
  asset_class: "crypto",
  side: "buy",
  type: "limit",
  qty: "0.0001",
  limit_price: "1",
  time_in_force: "gtc",
  client_order_id: nonce,
};

const res = await fetch(`${API}/v1/orders`, {
  method: "POST",
  headers: {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
  },
  body: JSON.stringify(order),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`bind order refused: HTTP ${res.status}`, JSON.stringify(body).slice(0, 400));
  process.exit(1);
}
// The API answers { order, receipt }; PREDICTED.json carries those two
// objects directly so receipt.signature sits where the gate reads it.
const placedOrder = body.order ?? order;
const receipt = body.receipt ?? body;
if (!receipt.signature) {
  console.error("bind response carried no signed receipt");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const outPath = join(here, "..", "PREDICTED.json");
writeFileSync(outPath, JSON.stringify({ handle, order: placedOrder, receipt }, null, 2) + "\n");
console.log(`bound ${handle} -> ${outPath} (nonce ${nonce})`);
