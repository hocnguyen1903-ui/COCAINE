/**
 * Xử lý số tiền VNĐ và đọc số thành chữ tiếng Việt (port từ backend/API_PhuLuc.js).
 */

export function parseVndNumber(val: unknown): number {
  if (typeof val === "number") return Number.isNaN(val) ? 0 : val;
  const s = (val ?? "").toString().trim();
  if (!s) return 0;
  const cleaned = s.replace(/\./g, "").replace(/,/g, ".");
  const n = Number(cleaned);
  return Number.isNaN(n) ? 0 : n;
}

export function formatVndNumber(num: number): string {
  const n = Math.round(Number(num) || 0);
  const absStr = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return n < 0 ? "-" + absStr : absStr;
}

export function numberToVndWords(num: number): string {
  const n = Math.round(Number(num) || 0);
  if (n === 0) return "Bằng chữ: Không đồng chẵn./.";

  let remaining = Math.abs(n);
  const digits = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
  const units = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];

  function readThreeDigits(block: number, showZeroHundred: boolean): string {
    const tram = Math.floor(block / 100);
    const chuc = Math.floor((block % 100) / 10);
    const donvi = block % 10;
    const parts: string[] = [];

    if (tram > 0 || showZeroHundred) {
      parts.push(digits[tram] + " trăm");
      if (chuc === 0 && donvi > 0) parts.push("lẻ");
    }

    if (chuc === 1) {
      parts.push("mười");
      if (donvi === 5) parts.push("lăm");
      else if (donvi > 0) parts.push(digits[donvi]);
    } else if (chuc > 1) {
      parts.push(digits[chuc] + " mươi");
      if (donvi === 1) parts.push("mốt");
      else if (donvi === 5) parts.push("lăm");
      else if (donvi > 0) parts.push(digits[donvi]);
    } else if (donvi > 0) {
      parts.push(digits[donvi]);
    }

    return parts.join(" ");
  }

  const blocks: number[] = [];
  while (remaining > 0) {
    blocks.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const groupTexts: string[] = [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block === 0) continue;
    const hasHigherBlock = i < blocks.length - 1;
    const blockText = readThreeDigits(block, hasHigherBlock);
    const unit = units[i] || "";
    groupTexts.push(unit ? blockText + " " + unit : blockText);
  }

  let result = groupTexts.join(", ");
  result = result.charAt(0).toUpperCase() + result.slice(1);
  const suffix = Math.abs(n) % 1000 === 0 ? " đồng chẵn./." : " đồng./.";
  return "Bằng chữ: " + result + suffix;
}
