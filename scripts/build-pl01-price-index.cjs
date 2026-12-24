const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { createPl01PriceAudit } = require("./audit-pl01-price-coverage.cjs");
const { readPl01TableHeaderFixes } = require("./gas-staging.cjs");

function decodeJson(text) {
  const json = text.startsWith("GZ:") ? zlib.gunzipSync(Buffer.from(text.slice(3), "base64")).toString("utf8") : text;
  return JSON.parse(json);
}

const [searchDirectory, manifestSource, outputDirectory, mode, ...options] = process.argv.slice(2);
const reviewFile = options[0] && options[0] !== "--table-layouts" ? options.shift() : null;
const [layoutFlag, layoutFile, ...extra] = options;
if (
  !searchDirectory ||
  !manifestSource ||
  !outputDirectory ||
  (mode && mode !== "--main-test") ||
  extra.length ||
  (layoutFlag && (layoutFlag !== "--table-layouts" || !layoutFile || mode !== "--main-test"))
) {
  throw new Error(
    "Cách dùng: node scripts/build-pl01-price-index.cjs <thư mục index #> <thư mục hồ sơ hoặc danh sách JSON OCR> <thư mục kết quả> [--main-test [tệp đối chiếu OCR] [--table-layouts tệp bố cục bảng]]"
  );
}
const readJson = (file) => decodeJson(fs.readFileSync(file, "utf8").trim());
const review = reviewFile ? readJson(reviewFile) : null;
if (reviewFile && (mode !== "--main-test" || review?.version !== 1 || !review.files))
  throw new Error("Tệp đối chiếu OCR chỉ áp dụng khi DEV đọc dữ liệu MAIN.");
const tableLayouts = layoutFile ? readJson(layoutFile) : null;
if (layoutFile && (tableLayouts?.version !== 1 || !tableLayouts.files))
  throw new Error("Tệp bố cục bảng PL01 không hợp lệ.");

const parser = vm.createContext({
  console,
  PL01_TABLE_HEADER_FIXES_VIEWER: readPl01TableHeaderFixes(path.join(__dirname, ".."))
});
const parserPath = path.join(__dirname, "../backend/API_Viewer.js");
vm.runInContext(fs.readFileSync(parserPath, "utf8"), parser, { filename: parserPath });
const parserVersion = vm.runInContext("PL01_PRICE_RULE_VERSION_VIEWER", parser);
const audit = createPl01PriceAudit(parser);
const targetsById = new Map();
const shards = [];

for (const name of fs.readdirSync(searchDirectory).sort()) {
  const match = name.match(/^Index_PL01_(\d{4})\.json$/);
  if (!match) continue;
  const { updatedAt, files } = readJson(path.join(searchDirectory, name));
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0 || !files) {
    throw new Error(`Chỉ mục tìm kiếm không hợp lệ: ${name}`);
  }
  const shard = { version: 1, parserVersion, year: match[1], revision: updatedAt, files: {} };
  shards.push(shard);
  for (const [fileId, entry] of Object.entries(files)) {
    if (!targetsById.has(fileId)) targetsById.set(fileId, []);
    targetsById.get(fileId).push({ shard, entry });
  }
}
if (!shards.length) throw new Error("Không tìm thấy file Index_PL01 theo năm.");

const source = path.resolve(manifestSource);
const manifests = fs.statSync(source).isDirectory()
  ? fs
      .readdirSync(source, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /^\[Số hóa\].*\.json$/iu.test(entry.name.normalize("NFC")))
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
  : Array.from(
      new Set(
        fs
          .readFileSync(source, "utf8")
          .split(/\r?\n/)
          .map((name) => name.trim())
          .filter(Boolean)
          .map((name) => path.resolve(path.dirname(source), name))
      )
    );
audit.report.summary.sourceFiles = manifests.length;
for (const file of manifests) {
  const text = fs.readFileSync(file, "utf8").trim();
  const manifest = decodeJson(text);
  const targets = targetsById.get(manifest.fileId);
  if (!targets) {
    const start = Number(manifest.appendixStartPage);
    if (start > 0 && start <= Number(manifest.numPages || manifest.pages?.length)) {
      audit.report.unindexedPl01.push({ fileName: path.basename(file), appendixStartPage: start });
    }
    continue;
  }
  for (const { shard, entry } of targets) {
    if (Object.hasOwn(shard.files, manifest.fileId)) {
      throw new Error(`Có nhiều tệp JSON OCR cho ${entry.maHD}.`);
    }
    const quantityProofs = [];
    const rows = parser.extractPl01PriceRows_Viewer_(manifest, manifest.fileId, entry.apStart, quantityProofs);
    if (!rows) throw new Error(`Không đọc được JSON OCR của ${entry.maHD}.`);
    let hash;
    const getHash = () => (hash ??= crypto.createHash("sha256").update(text, "utf8").digest("hex"));
    const verifiedReview = review?.files[manifest.fileId];
    const excluded = parser.applyPl01PriceOcrReview_Viewer_(rows, entry, verifiedReview, getHash, manifest);
    for (const { reason, ...row } of excluded) {
      const record = { contract: entry.maHD, fileId: manifest.fileId, ...row };
      if (reason === "noQuantity") audit.report.excludedWithoutQuantity.push(record);
      else audit.report.excludedFromComparison.push({ ...record, reason });
    }
    const grid = tableLayouts?.files[manifest.fileId];
    const tablePages =
      grid &&
      grid.jsonId === entry.jsonId &&
      manifest.mapsOriginalPdf &&
      grid.pdfByteLength === manifest.pdfByteLength &&
      grid.manifestHash === getHash()
        ? grid.pages
        : null;
    const priceGrids =
      verifiedReview?.priceGrids && verifiedReview.jsonId === entry.jsonId && verifiedReview.manifestHash === getHash()
        ? verifiedReview.priceGrids
        : null;
    audit.auditManifest(manifest, entry, rows, path.basename(file), tablePages, priceGrids);
    shard.files[manifest.fileId] = {
      sourceUpdatedAt: Number(entry.sourceUpdatedAt) || 0,
      rows: parser.getPl01RowsWithUnit_Viewer_(rows),
      quantityProofs
    };
  }
}

audit.report.missingOcr = Array.from(targetsById, ([id, targets]) =>
  targets.filter(({ shard }) => !Object.hasOwn(shard.files, id))
)
  .flat()
  .map(({ entry }) => entry.maHD);
fs.mkdirSync(outputDirectory, { recursive: true });
const reportFile = path.join(outputDirectory, "PL01_Price_Audit.json");
const outputs = shards.map((shard) => ({
  shard,
  file: path.join(outputDirectory, parser.getPl01PriceIndexFileName_Viewer_(shard.year, mode === "--main-test"))
}));
for (const file of [reportFile, ...outputs.map((output) => output.file)]) {
  if (fs.existsSync(file)) throw new Error(`Tệp kết quả đã tồn tại: ${file}`);
}
audit.report.parserVersion = parserVersion;
audit.report.searchRevisions = Object.fromEntries(shards.map((shard) => [shard.year, shard.revision]));
const pending = audit.report.unverifiedPrices.length;
const checked = audit.report.summary.verified + pending;
audit.report.reviewMetrics = {
  checked,
  pending,
  pendingPercent: checked ? (pending / checked) * 100 : null,
  pendingWithReviewBox: audit.report.unverifiedPrices.filter((row) => row.reviewBox).length
};
const reviewByContract = new Map();
for (const category of [
  "missingFromPriceIndex",
  "priceColumnsToReview",
  "unverifiedPrices",
  "rowsWithoutComparableUnit",
  "namesToReview",
  "tablePricesToReview",
  "tableWorkContentToReview",
  "tablePagesToReview",
  "sourceContractsToReview",
  "pagesToReview"
]) {
  for (const { contract } of audit.report[category]) {
    if (!reviewByContract.has(contract)) reviewByContract.set(contract, { contract });
    const group = reviewByContract.get(contract);
    group[category] = (group[category] || 0) + 1;
  }
}
audit.report.reviewByContract = Array.from(reviewByContract.values()).sort(
  (a, b) =>
    (b.missingFromPriceIndex ?? 0) - (a.missingFromPriceIndex ?? 0) ||
    (b.unverifiedPrices ?? 0) - (a.unverifiedPrices ?? 0) ||
    a.contract.localeCompare(b.contract, "vi", { numeric: true })
);
fs.writeFileSync(reportFile, JSON.stringify(audit.report, null, 2), { flag: "wx" });
console.log(
  JSON.stringify({
    audit: path.basename(reportFile),
    ...audit.report.summary,
    reviewMetrics: audit.report.reviewMetrics,
    missingFromPriceIndex: audit.report.missingFromPriceIndex.length,
    priceColumnsToReview: audit.report.priceColumnsToReview.length,
    unverifiedPrices: audit.report.unverifiedPrices.length,
    rowsWithoutComparableUnit: audit.report.rowsWithoutComparableUnit.length,
    excludedWithoutQuantity: audit.report.excludedWithoutQuantity.length,
    excludedFromComparison: audit.report.excludedFromComparison.length,
    namesToReview: audit.report.namesToReview.length,
    tablePricesToReview: audit.report.tablePricesToReview.length,
    tableWorkContentToReview: audit.report.tableWorkContentToReview.length,
    tablePagesToReview: audit.report.tablePagesToReview.length,
    sourceContractsToReview: audit.report.sourceContractsToReview.length,
    pagesToReview: audit.report.pagesToReview.length,
    unindexedPl01: audit.report.unindexedPl01.length,
    missingOcr: audit.report.missingOcr.length
  })
);
if (audit.report.missingOcr.length) {
  const missing = audit.report.missingOcr;
  throw new Error(`Thiếu JSON OCR của ${missing.length} hồ sơ: ${missing.join(", ")}.`);
}
if (audit.report.unindexedPl01.length) {
  console.warn(`Có ${audit.report.unindexedPl01.length} tệp PL01 đã số hóa chưa nằm trong chỉ mục #.`);
}
if (audit.report.missingFromPriceIndex.length) {
  console.warn(
    `Có ${audit.report.missingFromPriceIndex.length} dòng cần đối chiếu ưu tiên. Xem ${path.basename(reportFile)}.`
  );
}
for (const { shard, file } of outputs) {
  const rowsByFile = Object.values(shard.files).map(({ rows }) => rows);
  const rows = rowsByFile.flat();
  const data = "GZ:" + zlib.gzipSync(JSON.stringify(shard)).toString("base64");
  fs.writeFileSync(file, data, { flag: "wx" });
  console.log(
    JSON.stringify({
      year: shard.year,
      files: rowsByFile.length,
      filesWithoutVerifiedPrices: rowsByFile.filter((list) => !list.some((row) => row.verified)).length,
      rows: rows.length,
      verified: rows.filter((row) => row.verified).length,
      included: rows.filter((row) => row.included).length,
      bytes: data.length
    })
  );
}
