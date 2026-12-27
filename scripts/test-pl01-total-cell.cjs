const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const api = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../backend/API_Viewer.js"), "utf8"), api);

function token(str, x, midY, w) {
  return { str, x, midY, w, h: 10 };
}

function read(items) {
  const text = items.map((item) => item.str).join(" ");
  return Array.from(api.pl01TotalCellNumbers_Viewer_({ text, items }, true, "."));
}

const left = token("71.3", 0, 50, 22);
const right = token("12.424", 25, 51, 40);
assert.deepEqual(read([left, right]), [71312424]);
assert.deepEqual(read([left, { ...right, x: 90 }]), []);
assert.deepEqual(read([left, { ...right, midY: 65 }]), []);
assert.deepEqual(read([left, { ...right, x: 15 }]), []);
assert.deepEqual(read([token("2.538.1241", 20, 50, 64)]), []);

const separatedFirst = token("63.389", 0, 50, 38.9);
const separatedLast = token("231", 44.62, 50.2, 19.92);
const volumeOptions = [117619, 117.619];
function confirmSeparated(last, price = 538937, quantities = volumeOptions) {
  return api.confirmPl01SeparatedTotalGroup_Viewer_(
    { text: `${separatedFirst.str} ${last.str}`, items: [separatedFirst, last] },
    quantities,
    price,
    "."
  );
}
assert.deepEqual(read([separatedFirst, separatedLast]), []);
assert.deepEqual({ ...confirmSeparated(separatedLast) }, { quantity: 117.619, total: 63389231 });
assert.equal(confirmSeparated({ ...separatedLast, x: 70 }), null);
assert.equal(confirmSeparated({ ...separatedLast, midY: 57 }), null);
assert.equal(confirmSeparated(separatedLast, 538938), null);
assert.equal(confirmSeparated(separatedLast, 538937, []), null);

const amount = token("154.459,042", 20, 50, 60);
const stamp = token("C.T.TA", 18, 32, 40);
assert.deepEqual(read([stamp, amount]), [154459042]);
assert.deepEqual(read([{ ...stamp, midY: 50 }, amount]), []);
const matches = api
  .pl01SignedNumbers_Viewer_("75.449", "quantity")
  .filter((value) => Math.abs(value * 2047198 - read([stamp, amount])[0]) < 1);
assert.deepEqual(Array.from(matches), [75.449]);
assert.deepEqual(read([token("57.650.000", 10, 50, 60), token("DAL", 110, 51, 20)]), [57650000]);

console.log("Đã kiểm tra đọc thành tiền, dấu khối lượng và các ca không đủ bằng chứng.");
