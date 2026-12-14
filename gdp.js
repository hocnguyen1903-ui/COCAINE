#!/usr/bin/env node
const { execSync } = require("child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");

const DEPLOYMENT_ID = "AKfycbzMmNisco-nc38nk9cDn80TJBhakJEMVf6g2NiEiq-JxsdFVFQD6ilsgIPf8gqk-LCR";
const DEV_SCRIPT_ID = "1y--mhtap792H4Pm07uPJJEFKja4IM7R9vmVIf0RoBc1BcWqTjyaMWtqy";

function devCalculatorSource(file) {
  const source = fs.readFileSync(path.join(__dirname, "supabase", "functions", file), "utf8");
  const calculation = source
    .split(/\r?\nDeno\.serve\(/)[0]
    .replace(/^import[\s\S]*?;\r?$/gm, "")
    .replace(/^export /gm, "");
  return stripTypeScriptTypes(calculation);
}

function buildDevCalculatorBundle() {
  const shared = ["date-utils", "sheet-helpers", "vnd-words"]
    .map((name) => devCalculatorSource(`_shared/${name}.ts`))
    .join("\n");
  const modules = [
    ["summary", "calc-contracts-summary", "buildSummaryRows, buildField0List, buildExportPayload"],
    ["hdtcxd", "calc-hdtcxd", "computeHdtcxdPayload"],
    ["tbkqtt", "calc-tbkqtt", "computeTbkqttPayload"],
    ["plhd", "calc-plhd", "computePlhdPayload, FALLBACK_SIGNERS"]
  ];
  const calculators = modules.map(([key, moduleName, exports]) => {
    const source = devCalculatorSource(`${moduleName}/index.ts`).replace(
      /async function fetchBconsSigners\([\s\S]*?\n}\r?\n/,
      ""
    );
    return `${key}: (() => {\n${source}\nreturn { ${exports} };\n})()`;
  });
  return `var KEN_DEV_CALCULATORS = (() => {\n${shared}\nreturn {\n${calculators.join(",\n")}\n};\n})();\n`;
}

function main() {
  const claspConfig = path.join(__dirname, ".clasp.json");
  const project = JSON.parse(fs.readFileSync(claspConfig, "utf8"));
  if (project.scriptId !== DEV_SCRIPT_ID) throw new Error("Script deploy này chỉ dùng cho dự án GAS DEV.");
  if (!stripTypeScriptTypes) throw new Error("Cần Node.js 22.13 trở lên để dựng bộ tính toán GAS DEV.");

  const tempRoot = fs.realpathSync(os.tmpdir());
  const staging = fs.mkdtempSync(path.join(tempRoot, "ken-gas-dev-"));
  try {
    fs.copyFileSync(claspConfig, path.join(staging, ".clasp.json"));
    const ignore = path.join(__dirname, ".claspignore");
    if (fs.existsSync(ignore)) fs.copyFileSync(ignore, path.join(staging, ".claspignore"));
    fs.cpSync(path.join(__dirname, project.rootDir), path.join(staging, project.rootDir), { recursive: true });
    fs.writeFileSync(path.join(staging, project.rootDir, "DEV_Calculators.js"), buildDevCalculatorBundle());

    const pushOut = execSync("npx clasp push --force", { cwd: staging, encoding: "utf8" });
    process.stdout.write(pushOut);
    if (/already up to date|skipping push/i.test(pushOut)) {
      console.log("⏭️ Code không có gì thay đổi — bỏ qua bước deploy.");
      return;
    }
    execSync(`npx clasp deploy -i ${DEPLOYMENT_ID} -d "Quick update"`, { cwd: staging, stdio: "inherit" });
  } finally {
    const resolved = fs.realpathSync(staging);
    if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith("ken-gas-dev-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

if (require.main === module) main();
module.exports = { buildDevCalculatorBundle };
