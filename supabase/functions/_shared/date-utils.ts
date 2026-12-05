/**
 * Tiện ích xử lý ngày tháng theo lịch dương (UTC 12:00 để không bị lệch múi giờ trên Deno server).
 */

const SHEETS_EPOCH_MS = Date.UTC(1899, 11, 30, 12, 0, 0);

/**
 * Parse giá trị ngày từ Date, chuỗi Việt Nam/DMY/YMD hoặc Google Sheets serial number.
 */
export function parseDateValue(val: unknown): Date | null {
  if (val === null || val === undefined || val === "") return null;

  if (val instanceof Date) {
    return Number.isNaN(val.getTime())
      ? null
      : new Date(Date.UTC(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate(), 12, 0, 0));
  }

  if (typeof val === "number" && !Number.isNaN(val) && val > 1000) {
    const days = Math.floor(val);
    const d = new Date(SHEETS_EPOCH_MS + days * 86400000);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0));
  }

  const s = val.toString().trim();
  if (!s) return null;

  if (/^\d{4,6}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    const d = new Date(SHEETS_EPOCH_MS + serial * 86400000);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0));
  }

  const vnMatch = s.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/i);
  if (vnMatch) {
    return new Date(
      Date.UTC(parseInt(vnMatch[3], 10), parseInt(vnMatch[2], 10) - 1, parseInt(vnMatch[1], 10), 12, 0, 0)
    );
  }

  const dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    return new Date(
      Date.UTC(parseInt(dmyMatch[3], 10), parseInt(dmyMatch[2], 10) - 1, parseInt(dmyMatch[1], 10), 12, 0, 0)
    );
  }

  const ymdMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    return new Date(
      Date.UTC(parseInt(ymdMatch[1], 10), parseInt(ymdMatch[2], 10) - 1, parseInt(ymdMatch[3], 10), 12, 0, 0)
    );
  }

  return null;
}

export function formatDateDMY(dateObj: Date | null): string {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return "";
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateISO(dateObj: Date | null): string {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return "";
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getUTCFullYear();
  return `${yyyy}-${mm}-${dd}`;
}

export function extractYearFromDateString(dateStr: unknown): string {
  if (!dateStr) return new Date().getUTCFullYear().toString();
  const match = dateStr.toString().match(/\b(20\d{2})\b/);
  if (match) return match[1];
  return new Date().getUTCFullYear().toString();
}
