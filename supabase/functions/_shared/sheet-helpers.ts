/**
 * Các hàm tiện ích tra cứu bảng và chuẩn hóa chuỗi cho Edge Functions tính biểu mẫu.
 */

export function cellStr(row: unknown[] | null | undefined, colIdx: number): string {
  if (!row || colIdx < 0 || colIdx >= row.length) return "";
  const val = row[colIdx];
  if (val === undefined || val === null) return "";
  return String(val);
}

/**
 * Chuẩn hóa Title Case khớp hàm PROPER() của Google Sheets trên tiếng Việt Unicode.
 */
export function toProperCase(input: string): string {
  const s = (input || "").toString();
  if (!s) return "";
  return s
    .toLocaleLowerCase("vi-VN")
    .replace(/(^|[^\p{L}\p{N}])([\p{L}])/gu, (_m, sep: string, ch: string) => {
      return sep + ch.toLocaleUpperCase("vi-VN");
    });
}

/**
 * Trích ngày dạng "ngày dd tháng mm năm yyyy" thành "dd/MM/yyyy".
 */
export function parseVnDateToDMY(dateStr: string): string {
  const s = (dateStr || "").toString().trim();
  if (!s) return "";
  const match = s.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/i);
  if (!match) return "";
  const dd = match[1].padStart(2, "0");
  const mm = match[2].padStart(2, "0");
  const yyyy = match[3];
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Tìm dòng đầu tiên có giá trị tại keyColIdx khớp targetKey (không phân biệt hoa/thường, như XLOOKUP).
 */
export function xlookupRow(
  rows: unknown[][],
  keyColIdx: number,
  targetKey: string,
  startRowIdx = 0
): unknown[] | null {
  const cleanTarget = (targetKey || "").toString().trim().toUpperCase();
  if (!cleanTarget) return null;
  for (let i = startRowIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const cellVal = cellStr(row, keyColIdx).trim().toUpperCase();
    if (cellVal === cleanTarget) {
      return row;
    }
  }
  return null;
}

/**
 * Lấy phần tử trước dấu phân cách "|" đầu tiên (dùng cho mã dự án, mã nhà thầu).
 */
export function splitPipeLeft(val: unknown): string {
  const s = (val ?? "").toString();
  const idx = s.indexOf("|");
  if (idx === -1) return "";
  return s.slice(0, idx).trim();
}

/**
 * Lấy phần sau chuỗi " | " (khớp MID(s; FIND(" | "; s)+2; LEN(s))).
 */
export function splitSpacedPipeRight(val: unknown): string {
  const s = (val ?? "").toString();
  const idx = s.indexOf(" | ");
  if (idx === -1) return "";
  return s.slice(idx + 3).trim();
}
