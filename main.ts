/* Northstar Carry Ballast - offline sandbox entrypoint.
   The live forex bot runs outside the sandbox (node/bot.mjs). Here we only
   copy the signed bind receipt PREDICTED.json to the output directory,
   byte for byte, so the grader can verify the agent binding. */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// Candidate locations, most specific first: an explicit bot dir handed to
// the sandbox, the conventional /bot mount, this file's own directory
// (repo root in the submitted layout), then the working directory.
const candidates: string[] = [];
if (process.env.MAKEFUN_BOT_DIR) {
  candidates.push(join(process.env.MAKEFUN_BOT_DIR, "PREDICTED.json"));
}
candidates.push("/bot/PREDICTED.json");
candidates.push(join(here, "PREDICTED.json"));
candidates.push(join(process.cwd(), "PREDICTED.json"));

const source = candidates.find((p) => existsSync(p));
if (!source) {
  console.error("PREDICTED.json not found in any candidate location");
  process.exit(1);
}

/* Byte-identical copy on every run: no timestamps, no reformatting. */
mkdirSync(outDir, { recursive: true });
copyFileSync(source, join(outDir, "PREDICTED.json"));
console.log(`copied ${source} -> ${join(outDir, "PREDICTED.json")}`);
