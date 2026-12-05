const { spawn } = require("child_process");
const { readStdinJson } = require("./hook-utils");

// Phát âm thanh + thông báo khi Antigravity trả lời xong hoặc đặt câu hỏi.
function run(cmd, args) {
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
  } catch (_) {}
}

function notify(message) {
  const title = "Antigravity";
  if (process.platform === "darwin") {
    run("afplay", ["/System/Library/Sounds/Glass.aiff"]);
    run("osascript", ["-e", `display notification "${message}" with title "${title}"`]);
  } else if (process.platform === "win32") {
    run("powershell", ["-NoProfile", "-Command", "[console]::beep(880,300)"]);
  } else {
    run("notify-send", [title, message]);
  }
}

(async () => {
  const payload = await readStdinJson();
  const isPreTool = Boolean(payload && payload.toolCall);

  if (isPreTool) {
    notify("Antigravity cần bạn phản hồi");
    process.stdout.write(JSON.stringify({ decision: "allow" }));
    return;
  }

  if (!payload.continuationActive && (!payload.terminationReason || payload.terminationReason === "NO_TOOL_CALL")) {
    notify("Antigravity đã trả lời xong");
  }
  process.stdout.write(JSON.stringify({ decision: "stop" }));
})();
