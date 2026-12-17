import "./verify-t04.mjs";
import { readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { zipSync, strToU8, unzipSync } from "fflate";
const primaryFiles = [
  "README.md",
  "app/review/page.tsx",
  "app/review/Replay.tsx",
  "lib/review.ts",
  "lib/t04.ts",
  "lib/review-evidence.json",
  "tests/review.test.mjs",
  "tests/t04.test.mjs",
  "scripts/verify-t04.mjs",
  "fixtures/aleph-t04/public-contract.json",
  "fixtures/aleph-t04/asset-manifest.json",
  "fixtures/aleph-t04/fixture-manifest.json",
  "lib/market.ts",
  "lib/browser.ts",
  "lib/analysis.ts",
  "lib/candles.ts",
  "lib/scenarios.ts",
  "lib/derivatives.ts",
  "lib/perp.ts",
  "lib/ai.ts",
  "lib/returns.ts",
  "tests/returns.test.mjs",
  "lib/quarterClock.ts",
  "tests/quarterClock.test.mjs",
  "tests/quarterData.test.mjs",
  "lib/adaptive.ts",
  "app/StrategyCompare.tsx",
  "app/strategy.css",
  "lib/tradeMarks.ts",
  "app/TradeLayer.tsx",
  "app/PerpChart.tsx",
  "app/trades.css",
  "tests/tradeMarks.test.mjs",
  "lib/paperServer.ts",
  "app/api/paper/route.ts",
  "app/api/paper/clock/route.ts",
  "app/usePaper.ts",
  "app/AccountSettings.tsx",
  "app/LeverageRange.tsx",
  "lib/leverageRange.ts",
  "app/account.css",
  "tests/server.test.mjs",
  "app/AITrader.tsx",
  "app/ai.css",
  "tests/ai.test.mjs",
  "app/Futures.tsx",
  "app/PerpRecords.tsx",
  "app/usePerp.ts",
  "app/futures.css",
  "tests/perp.test.mjs",
  "app/Scenarios.tsx",
  "app/scenarios.css",
  "app/PriceBoard.tsx",
  "app/CandlePlot.tsx",
  "app/SpikeRail.tsx",
  "app/spikes.css",
  "app/usePrices.ts",
  "app/prices.css",
  "app/MarketData.tsx",
  "app/Trend.tsx",
  "app/Heatmap.tsx",
  "app/Collection.tsx",
  "app/analysis.css",
  "app/api/market/route.ts",
  "db/schema.ts",
  "app/page.tsx",
  "app/Charts.tsx",
  "app/History.tsx",
  "app/globals.css",
  "tests/market.test.mjs",
  "app/source/page.tsx",
  "app/layout.tsx",
  "scripts/source-bundle.mjs",
];
const list = Object.fromEntries(
  primaryFiles.map((p) => [p, readFileSync(p, "utf8")]),
);
writeFileSync("lib/source-list.json", JSON.stringify(list));
const files = {};
function include(p) {
  if (statSync(p).isDirectory()) {
    for (const name of readdirSync(p))
      if (!name.startsWith(".")) include(p + "/" + name);
  } else files[p] = new Uint8Array(readFileSync(p));
}
for (const p of [
  "README.md",
  ".gitattributes",
  "fixtures",
  "components",
  "components.json",
  "eslint.config.mjs",
  "examples",
  "hooks",
  "vendor",
  "app",
  "db",
  "lib",
  "scripts",
  "drizzle",
  "worker",
  "tests",
  "tsconfig.json",
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "drizzle.config.ts",
  "postcss.config.mjs",
  "vite.config.ts",
  "cloudflare-env.d.ts",
  "public/favicon.svg",
  "public/charts-license.txt",
  "public/PretendardVariable.woff2",
  "public/Pretendard-LICENSE.txt",
  ".gitignore",
  ".npmrc",
])
  include(p);
files[".openai/hosting.json"] = strToU8(
  JSON.stringify({ d1: "DB", r2: null }, null, 2),
);
for (const [name, b] of Object.entries(files)) {
  if (/(\.env|\.pem|\.dev\.vars|\.sqlite|\.wrangler|\.git\/)/.test(name))
    throw new Error("Private path " + name);
  if (
    !name.endsWith(".woff2") &&
    /(?:ghp_[\w]{30,}|sk-[a-zA-Z0-9_-]{28,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|appgprj_[0-9a-f]{12,}|[Cc]:[\\/]+Users[\\/])/i.test(
      new TextDecoder().decode(b),
    )
  )
    throw new Error("Check " + name);
}
const archive = zipSync(files, { level: 6 });
if (Object.keys(unzipSync(archive)).length !== Object.keys(files).length)
  throw new Error("ZIP integrity");
writeFileSync("public/LiquidScope-source.zip", archive);
console.log(
  "Verified source files:",
  Object.keys(files).length,
  "ZIP bytes:",
  archive.length,
);
