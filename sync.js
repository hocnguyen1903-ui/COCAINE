#!/usr/bin/env node
const readline = require("readline");
const { execFileSync } = require("child_process");

function runGit(args, inherit = false) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"]
  });
}

function askInput(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  const currentBranch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (currentBranch !== "dev") {
    console.error(`❌ Chỉ chạy sync khi đang ở nhánh "dev" (hiện tại: "${currentBranch}").`);
    process.exit(1);
  }

  const rawArgs = process.argv.slice(2);
  const autoYes = rawArgs.includes("-y") || rawArgs.includes("--yes");
  const customMsg = rawArgs
    .filter((a) => a !== "-y" && a !== "--yes")
    .join(" ")
    .trim();

  console.log("🔄 Đang fetch dữ liệu từ origin...");
  runGit(["fetch", "origin"], true);

  const dirty = runGit(["status", "--porcelain"]).trim();
  if (dirty) {
    console.log("📝 Nhánh dev đang có thay đổi chưa commit:\n" + dirty + "\n");
    let confirmed = autoYes;
    if (!confirmed) {
      const ans = await askInput("Commit toàn bộ thay đổi trên và push lên origin/dev? (y/N): ");
      confirmed = ["y", "yes"].includes(ans.toLowerCase());
    }
    if (!confirmed) {
      console.log("⏭️ Đã hủy sync. Hãy xử lý thay đổi trước rồi chạy lại npm run sync.");
      process.exit(0);
    }

    let commitMsg = customMsg;
    if (!commitMsg && !autoYes) {
      commitMsg = await askInput('Commit message (Enter dùng mặc định "chore: sync dev across machines"): ');
    }
    if (!commitMsg) commitMsg = "chore: sync dev across machines";

    runGit(["add", "-A"], true);
    runGit(["commit", "-m", commitMsg], true);
  }

  let remoteDevExists = true;
  try {
    runGit(["rev-parse", "--verify", "origin/dev"]);
  } catch (_) {
    remoteDevExists = false;
  }

  if (!remoteDevExists) {
    console.log("⬆️ Đang push nhánh dev mới lên origin/dev...");
    runGit(["push", "-u", "origin", "dev"], true);
  } else {
    const counts = runGit(["rev-list", "--left-right", "--count", "HEAD...origin/dev"]).trim().split(/\s+/);
    const ahead = Number(counts[0]) || 0;
    const behind = Number(counts[1]) || 0;

    if (ahead > 0 && behind > 0) {
      console.error(
        `❌ Nhánh dev đã phân nhánh với origin/dev (ahead ${ahead}, behind ${behind}). Hãy rebase/merge thủ công để tránh mất code.`
      );
      process.exit(1);
    } else if (ahead > 0) {
      console.log(`⬆️ dev đang đi trước ${ahead} commit — đang push lên origin/dev...`);
      runGit(["push", "-u", "origin", "dev"], true);
    } else if (behind > 0) {
      console.log(`⬇️ dev đang chậm hơn ${behind} commit — đang pull (--ff-only) từ origin/dev...`);
      runGit(["pull", "--ff-only", "origin", "dev"], true);
    } else {
      console.log("✅ Nhánh dev đã khớp với origin/dev.");
    }
  }

  try {
    runGit(["fetch", "origin", "main:main"], true);
    console.log("✅ Nhánh main cục bộ đã đồng bộ với origin/main.");
  } catch (_) {
    console.warn("⚠️ Không thể fast-forward nhánh main cục bộ (bỏ qua, không ghi đè).");
  }

  const statusOut = runGit(["status", "-sb"]).trim();
  console.log("\n" + statusOut);
}

main();
