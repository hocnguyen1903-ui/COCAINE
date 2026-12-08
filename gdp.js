#!/usr/bin/env node
const { execSync } = require("child_process");

const DEPLOYMENT_ID = "AKfycbzMmNisco-nc38nk9cDn80TJBhakJEMVf6g2NiEiq-JxsdFVFQD6ilsgIPf8gqk-LCR";

const pushOut = execSync("npx clasp push --force", { encoding: "utf8" });
process.stdout.write(pushOut);

if (/already up to date|skipping push/i.test(pushOut)) {
  console.log("⏭️ Code không có gì thay đổi — bỏ qua bước deploy.");
  process.exit(0);
}

execSync(`npx clasp deploy -i ${DEPLOYMENT_ID} -d "Quick update"`, { stdio: "inherit" });
