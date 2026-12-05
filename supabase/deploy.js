#!/usr/bin/env node
/**
 * Script deploy Edge Functions lên Supabase (mặc định deploy toàn bộ 5 functions).
 * Ví dụ:
 *   npm run deploy:sb
 *   npm run deploy:sb -- calc-plhd
 *   npm run deploy:sb -- --yes
 */
const { execFileSync } = require("child_process");

const DEFAULT_PROJECT_REF = "jwdxyqduxreijxufyged";
const DEFAULT_FUNCTIONS = ["health", "calc-contracts-summary", "calc-tbkqtt", "calc-hdtcxd", "calc-plhd"];

function main() {
  const rawArgs = process.argv.slice(2);
  const autoYes = rawArgs.includes("-y") || rawArgs.includes("--yes");
  const targetFns = rawArgs.filter((arg) => arg !== "-y" && arg !== "--yes" && !arg.startsWith("-"));
  const functionsToDeploy = targetFns.length > 0 ? targetFns : DEFAULT_FUNCTIONS;

  const projectRef = (process.env.SUPABASE_PROJECT_REF || DEFAULT_PROJECT_REF).trim();
  if (!projectRef) {
    console.error("❌ Thiếu SUPABASE_PROJECT_REF.");
    process.exit(1);
  }

  for (const fnName of functionsToDeploy) {
    const cliArgs = ["functions", "deploy", fnName, `--remote=${projectRef}`, "--no-verify-jwt"];
    if (autoYes) cliArgs.push("--yes");

    console.log(`🚀 Đang deploy Edge Function: ${fnName} -> ${projectRef}`);
    execFileSync("supabase", cliArgs, { stdio: "inherit" });
  }

  console.log(`✅ Đã deploy xong ${functionsToDeploy.length} Edge Function(s).`);
}

main();
