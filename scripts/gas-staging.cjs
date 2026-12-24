const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function readPl01TableHeaderFixes(projectRoot) {
  const dictionary = JSON.parse(fs.readFileSync(path.join(projectRoot, "Dictionary.json"), "utf8"));
  return dictionary.pl01_table_header_fixes ?? {};
}

function withGasStaging(projectRoot, run) {
  const claspConfig = path.join(projectRoot, ".clasp.json");
  const { rootDir } = JSON.parse(fs.readFileSync(claspConfig, "utf8"));
  const backend = path.resolve(projectRoot, rootDir);
  const relative = path.relative(projectRoot, backend);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Thư mục mã GAS phải nằm trong dự án.");
  }

  const tempRoot = fs.realpathSync(os.tmpdir());
  const staging = fs.mkdtempSync(path.join(tempRoot, "ken-gas-"));
  try {
    const stagedBackend = path.join(staging, relative);
    fs.copyFileSync(claspConfig, path.join(staging, ".clasp.json"));
    const ignore = path.join(projectRoot, ".claspignore");
    if (fs.existsSync(ignore)) fs.copyFileSync(ignore, path.join(staging, ".claspignore"));
    fs.cpSync(backend, stagedBackend, { recursive: true });
    const fixes = readPl01TableHeaderFixes(projectRoot);
    fs.writeFileSync(
      path.join(stagedBackend, "PL01_Table_Header_Fixes.js"),
      `var PL01_TABLE_HEADER_FIXES_VIEWER = ${JSON.stringify(fixes, null, 2)};\n`
    );
    return run(staging, stagedBackend);
  } finally {
    const resolved = fs.realpathSync(staging);
    if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith("ken-gas-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

module.exports = { readPl01TableHeaderFixes, withGasStaging };
