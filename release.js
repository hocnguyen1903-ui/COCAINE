#!/usr/bin/env node
const fs = require("fs");
const readline = require("readline");
const { execFileSync, execSync } = require("child_process");
const { readPl01TableHeaderFixes, withGasStaging } = require("./scripts/gas-staging.cjs");

function runGit(args, inherit = false) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"]
  });
}

function askConfirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(["y", "yes"].includes(answer.trim().toLowerCase()));
    });
  });
}

async function main() {
  const currentBranch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (currentBranch !== "dev") {
    console.error(`❌ Chỉ chạy release khi đang ở nhánh "dev" (hiện tại: "${currentBranch}").`);
    process.exit(1);
  }

  const dirty = runGit(["status", "--porcelain"]).trim();
  if (dirty) {
    console.error("❌ Nhánh dev còn thay đổi chưa commit. Hãy commit trước khi release.");
    process.exit(1);
  }

  const diffStat = runGit([
    "diff",
    "--stat",
    "main..dev",
    "--",
    ".",
    ":(exclude).clasp.json",
    ":(exclude)gdp.js"
  ]).trim();

  if (!diffStat) {
    console.log("⏭️ Không có thay đổi nào mới trên dev (ngoài cấu hình DEV) để release.");
    process.exit(0);
  }

  const rawArgs = process.argv.slice(2);
  const autoYes = rawArgs.includes("-y") || rawArgs.includes("--yes");
  const customMsg = rawArgs
    .filter((a) => a !== "-y" && a !== "--yes")
    .join(" ")
    .trim();

  console.log("📦 Các thay đổi sẽ đưa lên Production (main):\n" + diffStat + "\n");

  const confirmed =
    autoYes ||
    (await askConfirm("Xác nhận merge dev -> main, deploy GAS (MAIN) và push GitHub (origin/main)? (y/N): "));
  if (!confirmed) {
    console.log("⏭️ Đã hủy release.");
    process.exit(0);
  }

  const commitMsg = customMsg || "release: cập nhật từ nhánh dev";

  try {
    runGit(["checkout", "main"], true);

    try {
      runGit(["merge", "--no-commit", "--no-ff", "dev"], true);
    } catch (mergeErr) {
      const unmerged = runGit(["diff", "--name-only", "--diff-filter=U"])
        .trim()
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const devOnlyConfigs = new Set([".clasp.json", "gdp.js"]);
      const realConflicts = unmerged.filter((f) => !devOnlyConfigs.has(f));
      if (unmerged.length === 0 || realConflicts.length > 0) {
        console.error(
          `❌ Merge dev -> main bị xung đột${realConflicts.length ? ` ở: ${realConflicts.join(", ")}` : ""}. Đang hủy merge và quay lại dev...`
        );
        try {
          runGit(["merge", "--abort"], true);
        } catch (_) {}
        try {
          runGit(["checkout", "dev"], true);
        } catch (_) {}
        process.exit(1);
      }
      runGit(["checkout", "--ours", "--", ...unmerged], true);
      runGit(["add", "--", ...unmerged], true);
    }

    // Giữ nguyên cấu hình GAS Prod của nhánh main
    runGit(["checkout", "HEAD", "--", ".clasp.json", "gdp.js"], true);

    const staged = runGit(["diff", "--cached", "--name-only"]).trim();
    if (!staged) {
      runGit(["merge", "--abort"], true);
      runGit(["checkout", "dev"], true);
      console.log("⏭️ Không có file code nào thay đổi sau khi giữ cấu hình Prod.");
      process.exit(0);
    }

    const stagedFiles = staged.split(/\r?\n/).map((file) => file.trim());
    const headerFixesChanged =
      stagedFiles.includes("Dictionary.json") &&
      JSON.stringify(JSON.parse(runGit(["show", "HEAD:Dictionary.json"])).pl01_table_header_fixes ?? {}) !==
        JSON.stringify(readPl01TableHeaderFixes(__dirname));
    const backendChanged = stagedFiles.some((file) => file.startsWith("backend/")) || headerFixesChanged;
    const depMatch =
      backendChanged && fs.readFileSync("gdp.js", "utf8").match(/const\s+DEPLOYMENT_ID\s*=\s*["']([^"']+)["']/);
    if (backendChanged && !depMatch) throw new Error("Không tìm thấy cấu hình deploy GAS MAIN trong gdp.js.");

    runGit(["commit", "-m", commitMsg], true);
    if (backendChanged) {
      withGasStaging(__dirname, (cwd) => {
        execSync("npx clasp push --force", { cwd, stdio: "inherit" });
        execSync(`npx clasp deploy -i ${depMatch[1]} -d "Quick update"`, { cwd, stdio: "inherit" });
      });
    } else {
      console.log("⏭️ Thư mục backend/ không có thay đổi — bỏ qua bước deploy GAS.");
    }
    runGit(["push", "origin", "main"], true);
    runGit(["checkout", "dev"], true);

    console.log(
      backendChanged
        ? "✅ Đã deploy xong lên GAS (MAIN), push GitHub (origin/main) và quay lại nhánh dev."
        : "✅ Đã push GitHub (origin/main) và quay lại nhánh dev (không cần deploy GAS)."
    );
  } catch (err) {
    const branchNow = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    console.error(`❌ Release dừng giữa chừng (đang ở nhánh "${branchNow}"): ${err.message}`);
    process.exit(1);
  }
}

main();
