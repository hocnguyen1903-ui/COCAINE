import { errorResponse, jsonResponse, requireInternalAuth } from "../_shared/auth.ts";
import { formatDateDMY, formatDateISO, parseDateValue } from "../_shared/date-utils.ts";
import { sheetsBatchGetValues, sheetsGetValues } from "../_shared/google-sheets.ts";
import { cellStr, toProperCase, xlookupRow } from "../_shared/sheet-helpers.ts";
import { formatVndNumber, numberToVndWords, parseVndNumber } from "../_shared/vnd-words.ts";

interface PlhdInput {
  date?: string;
  field0?: string;
  field2?: string;
  field8?: string;
  field9?: string;
  field10?: string;
  selectedBF3?: string;
  adjustmentIds?: string;
  selectedNDs?: string[];
}

interface SignerRow {
  effective_from: string;
  signer_name: string;
  role_title: string;
  auth_doc: string;
}

const FALLBACK_SIGNERS: SignerRow[] = [
  {
    effective_from: "2026-09-21",
    signer_name: "NGUYỄN XUÂN LUẬN",
    role_title: "Phó Tổng Giám đốc",
    auth_doc: "25/UQ-BCONS ngày 21/09/2026"
  },
  {
    effective_from: "2026-05-10",
    signer_name: "NGUYỄN XUÂN LUẬN",
    role_title: "Phó Tổng Giám đốc",
    auth_doc: "11/UQ-BCONS ngày 10/05/2026"
  },
  {
    effective_from: "2025-06-30",
    signer_name: "NGUYỄN VIẾT ĐẠT",
    role_title: "Phó Giám đốc Khối thi công",
    auth_doc: "09/UQ-BCONS ngày 30/06/2025"
  },
  {
    effective_from: "2024-12-28",
    signer_name: "VƯƠNG HUY THĂNG",
    role_title: "Giám đốc Khối thi công",
    auth_doc: "25/UQ-BCONS ngày 28/12/2024"
  },
  {
    effective_from: "2024-10-02",
    signer_name: "HỒ KỲ LÂN",
    role_title: "Giám đốc Khối thi công",
    auth_doc: "19/UQ-BCONS ngày 02/10/2024"
  },
  {
    effective_from: "2024-05-02",
    signer_name: "NGUYỄN XUÂN LUẬN",
    role_title: "Giám đốc Khối thi công",
    auth_doc: "06/UQ-BCONS ngày 02/05/2024"
  },
  {
    effective_from: "2023-08-24",
    signer_name: "NGUYỄN XUÂN LUẬN",
    role_title: "Giám đốc Khối thi công",
    auth_doc: "10/UQ-BCONS ngày 24/08/2023"
  },
  {
    effective_from: "2022-06-25",
    signer_name: "NGUYỄN XUÂN LUẬN",
    role_title: "Giám đốc Khối thi công",
    auth_doc: "07/2022/UQ-BCONS ngày 25/06/2022"
  }
];

async function fetchBconsSigners(companyCode = "BCONS"): Promise<SignerRow[]> {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim().replace(/\/+$/, "");
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceRoleKey) return FALLBACK_SIGNERS;

  const endpoint =
    `${supabaseUrl}/rest/v1/bcons_signers` +
    `?company_code=eq.${encodeURIComponent(companyCode.toUpperCase())}` +
    `&select=effective_from,signer_name,role_title,auth_doc&order=effective_from.desc`;

  const headers: Record<string, string> = {
    apikey: serviceRoleKey,
    "Content-Type": "application/json"
  };
  if (serviceRoleKey.startsWith("eyJ")) {
    headers["Authorization"] = `Bearer ${serviceRoleKey}`;
  }

  try {
    const res = await fetch(endpoint, { headers });
    if (!res.ok) return FALLBACK_SIGNERS;
    const rows = await res.json();
    if (Array.isArray(rows) && rows.length > 0) return rows as SignerRow[];
  } catch {
    // Fallback sang bảng mốc tĩnh nếu truy vấn REST lỗi tạm thời
  }
  return FALLBACK_SIGNERS;
}

function resolveSignerAtDate(signers: SignerRow[], dateObj: Date | null): SignerRow {
  const iso = formatDateISO(dateObj);
  if (!iso) return { effective_from: "", signer_name: "", role_title: "", auth_doc: "" };
  for (const s of signers) {
    if (s.effective_from && iso >= s.effective_from) {
      return s;
    }
  }
  return { effective_from: "", signer_name: "", role_title: "", auth_doc: "" };
}

function computeAllActiveIds(rawIdsString: string): string[] {
  if (!rawIdsString) return [];
  const selected = rawIdsString
    .toString()
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const set = new Set(selected);
  const finalIds = [...selected];

  const hasA = set.has("1") || set.has("2");
  const hasB = set.has("3") || set.has("4") || set.has("5");

  if (hasA && hasB) finalIds.push("200");
  else if (hasA) finalIds.push("201");
  else if (hasB) finalIds.push("202");

  if (hasA) finalIds.push("300");
  if (hasB) finalIds.push("301");

  return finalIds;
}

function stripOldSuffix(name: string): string {
  const idx = name.indexOf(" (Cũ)");
  return (idx !== -1 ? name.slice(0, idx) : name).trim();
}

function extractCompanyA(contractNo: string): string {
  const lastSlash = contractNo.lastIndexOf("/");
  const lastDash = contractNo.lastIndexOf("-");
  if (lastSlash === -1 || lastDash <= lastSlash) return "";
  return contractNo.slice(lastSlash + 1, lastDash);
}

function extractProjectCode(contractNo: string): string {
  const match = contractNo.match(/-([^/-]+)\/[^/]*$/);
  return match ? match[1].trim() : "";
}

function extractContractorCode(contractNo: string): string {
  const lastDash = contractNo.lastIndexOf("-");
  if (lastDash === -1) return "";
  return contractNo.slice(lastDash + 1).trim();
}

/**
 * Tính toàn bộ 81 cột dữ liệu của sheet PLHD, metrics lũy kế, dynamic tags [404PLxx]/[410PLxx] và logRow.
 */
export function computePlhdPayload(
  input: PlhdInput,
  soRows: unknown[][],
  datantpRows: unknown[][],
  databconsRows: unknown[][],
  signers: SignerRow[]
) {
  const dateInput = String(input.date || "Không có ngày");
  const field8 = String(input.field8 || "Không có số HĐ");
  const adjustmentIdsStr = String(input.adjustmentIds || "");
  const adjIdSet = new Set(
    adjustmentIdsStr
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const effectiveField2 = adjIdSet.has("6") ? String(input.field2 || "") : "";
  const effectiveField9 = adjIdSet.has("7") ? String(input.field9 || "") : "";
  const selectedBF3 = String(input.selectedBF3 || "");
  const field10 = String(input.field10 || "");
  const selectedNDs = Array.isArray(input.selectedNDs) ? input.selectedNDs : [];

  // Tách các thành phần từ Số PLHĐ (C3)
  const companyA = extractCompanyA(field8);
  const plNumMatch = field8.match(/^PL(\d+)/i);
  const plNum = plNumMatch ? parseInt(plNumMatch[1], 10) : 0;
  const plNoStr = plNum > 0 ? String(plNum).padStart(2, "0") : "";
  const projectCode = extractProjectCode(field8);
  const contractorCode = extractContractorCode(field8);
  const parentCode = field8.replace(/^PL\d+\s*-\s*/i, "").trim();
  const parentCodeUpper = parentCode.toUpperCase();
  const plCodeUpper = field8.trim().toUpperCase();

  // Ngày ký PL hiện tại (B3 & J3)
  const plDate = parseDateValue(dateInput);
  const plDateDMY = formatDateDMY(plDate);

  // Metrics từ Sổ gốc (SO HDTCXD BCONS - NTP!B4:M -> B=0, C=1, D=2, E=3, I=7, K=9)
  let parentRow: unknown[] | null = null;
  const prevPlRows: unknown[][] = [];
  const prevPlValueByNum = new Map<number, number>();

  for (const row of soRows) {
    const eStr = cellStr(row, 3).trim();
    if (!eStr) continue;
    const eUpper = eStr.toUpperCase();
    if (eUpper === parentCodeUpper && !parentRow) {
      parentRow = row;
    } else if (eUpper !== plCodeUpper && /^PL\d+\s*-\s*/i.test(eStr)) {
      const rowParentUpper = eStr.replace(/^PL\d+\s*-\s*/i, "").trim().toUpperCase();
      if (rowParentUpper === parentCodeUpper) {
        prevPlRows.push(row);
        const m = eStr.match(/^PL(\d+)/i);
        if (m) {
          const prevNo = parseInt(m[1], 10);
          prevPlValueByNum.set(prevNo, (prevPlValueByNum.get(prevNo) || 0) + parseVndNumber(row[9]));
        }
      }
    }
  }

  const parentFound = Boolean(parentRow);
  const parentDate = parentRow ? parseDateValue(parentRow[0]) : null;
  let prevPlDate: Date | null = null;
  for (const pr of prevPlRows) {
    const d = parseDateValue(pr[0]);
    if (d && (!prevPlDate || d.getTime() > prevPlDate.getTime())) {
      prevPlDate = d;
    }
  }

  const contractDateStr = parentRow ? formatDateDMY(parentDate) || cellStr(parentRow, 0).trim() : "";
  const rawGoiThau = parentRow ? cellStr(parentRow, 7).trim() : "";
  const goiThauCap = rawGoiThau ? rawGoiThau.charAt(0).toUpperCase() + rawGoiThau.slice(1).toLowerCase() : "";
  const goiThauUpper = goiThauCap.toUpperCase();

  const baseValue = parentRow ? parseVndNumber(parentRow[9]) : 0;
  const prevPlValueSum = prevPlRows.reduce((sum, r) => sum + parseVndNumber(r[9]), 0);
  const deltaValue = parseVndNumber(effectiveField2);
  const totalValue = baseValue + prevPlValueSum + deltaValue;

  const hasField2Input = effectiveField2.trim() !== "";
  const tbcGtps = hasField2Input ? numberToVndWords(deltaValue) : "";
  const tbcTgthd = parentFound ? numberToVndWords(totalValue) : "";

  const signedProgress = parentRow
    ? parseVndNumber(parentRow[1]) + prevPlRows.reduce((sum, r) => sum + parseVndNumber(r[1]), 0)
    : 0;
  const signedExtDate = parentDate ? new Date(parentDate.getTime() + signedProgress * 86400000) : null;
  const signedExtDateStr = formatDateDMY(signedExtDate);

  const extDate = parseDateValue(effectiveField9);
  const totalProgressDays =
    parentDate && extDate && extDate.getTime() >= parentDate.getTime()
      ? Math.round((extDate.getTime() - parentDate.getTime()) / 86400000)
      : "";
  const plExtDays =
    totalProgressDays !== "" && totalProgressDays - signedProgress > 0 ? totalProgressDays - signedProgress : "";

  // Tra cứu Nhà thầu phụ (DATANTP!C5:Q -> C=0, D=1, E..I=2..6, J=7, K=8, Q=14)
  const ntpByD = xlookupRow(datantpRows, 1, contractorCode, 0);
  const ntpByQ = ntpByD ? null : xlookupRow(datantpRows, 14, contractorCode, 0);
  const ntpLookup = ntpByD || ntpByQ;
  const tenCongTyB = stripOldSuffix(cellStr(ntpLookup, 0));

  const ntpByName = xlookupRow(datantpRows, 0, tenCongTyB, 0);
  const maCongTyBOut = cellStr(ntpByName, 1);
  const hoTenB = cellStr(ntpByName, 2);
  const chucVuB = cellStr(ntpByName, 3);
  const diaChiB = cellStr(ntpByName, 4);
  const sdtB = cellStr(ntpByName, 5);
  const mstB = cellStr(ntpByName, 6);
  const tknhB = cellStr(ntpLookup, 7);
  const tenCongTyBUpper = tenCongTyB.toUpperCase();
  const guqB = cellStr(xlookupRow(datantpRows, 0, tenCongTyBUpper, 0) || ntpByName, 8);

  // Tra cứu Bên A & Dự án (DATABCONS!A3:AA -> A=0, B=1, C=2, R=17, S..AA=18..26)
  const benARow = xlookupRow(databconsRows, 17, companyA, 0);
  const tenCongTyA = cellStr(benARow, 18);
  const hoTenA = cellStr(benARow, 19);
  const chucVuA = cellStr(benARow, 20);
  const guqA = cellStr(benARow, 21);
  const diaChiA = cellStr(benARow, 22);
  const mstA = cellStr(benARow, 23);
  const tk1A = cellStr(benARow, 24);
  const tk2A = cellStr(benARow, 25);
  const sdtA = cellStr(benARow, 26);

  const tenGdtcAProper = toProperCase(hoTenA);
  const congTyAUpper = tenCongTyA.toUpperCase();

  const daRow = xlookupRow(databconsRows, 0, projectCode, 0);
  const tenDuAn = cellStr(daRow, 1);
  const diaDiemDuAn = cellStr(daRow, 2);
  const tenDuAnUpper = tenDuAn.toUpperCase();
  const diaDiemDuAnUpper = diaDiemDuAn.toUpperCase();

  // [A], [B], [Loại HĐ]
  const textA = plNum === 1 ? " " : plNum === 2 ? " và phụ lục hợp đồng số 01 " : plNum > 2 ? " " : "";
  const textB = plNum === 1 || plNum === 2 ? " " : plNum > 2 ? " và các phụ lục hợp đồng " : "";
  const loaiHD = field8.includes("TCXD") ? "thi công xây dựng" : field8.includes("DV") ? "dịch vụ" : "";

  // 2 mốc người đại diện Bên A
  const milestone1Date = prevPlDate || parentDate;
  const signer1 = resolveSignerAtDate(signers, milestone1Date);
  const signer2 = resolveSignerAtDate(signers, plDate);
  const plDateISO = formatDateISO(plDate);
  const diaChi2 =
    plDateISO && plDateISO >= "2025-07-01"
      ? "176/1-176/3 Nguyễn Văn Thương, Phường Thạnh Mỹ Tây, TP. HCM"
      : "176/1-176/3 Nguyễn Văn Thương, Phường 25, Q. Bình Thạnh, TP. HCM";

  // Nhánh 404 vs 410 & Dynamic placeholders [404PLxx] / [410PLxx]
  const hasPl01 = plNum === 1 || prevPlRows.some((r) => /^PL01\s*-/i.test(cellStr(r, 3).trim()));
  const bpId = hasPl01 ? "404" : "410";
  let bqId = "";
  const valueSectionIds: string[] = [];

  if (deltaValue !== 0) {
    valueSectionIds.push(bpId);
    if (bpId === "404" && plNum >= 2 && plNum <= 6) {
      bqId = String(403 + plNum);
      valueSectionIds.push(bqId);
    } else if (bpId === "410" && plNum >= 2 && plNum <= 12) {
      bqId = String(408 + plNum);
      valueSectionIds.push(bqId);
    }
  }

  const dynamicPlaceholders: string[] = [];
  const dynamicValues: string[] = [];
  if (bpId === "404" && bqId) {
    const bqNum = parseInt(bqId, 10);
    if (bqNum >= 405 && bqNum <= 409) {
      const count = bqNum - 404;
      for (let k = 1; k <= count; k++) {
        dynamicPlaceholders.push(`[404PL${String(k).padStart(2, "0")}]`);
        const val = prevPlValueByNum.get(k);
        dynamicValues.push(val !== undefined ? formatVndNumber(val) : "");
      }
    }
  } else if (bpId === "410" && bqId) {
    const bqNum = parseInt(bqId, 10);
    if (bqNum >= 411 && bqNum <= 420) {
      const maxPl = bqNum - 409;
      for (let k = 2; k <= maxPl; k++) {
        dynamicPlaceholders.push(`[410PL${String(k).padStart(2, "0")}]`);
        const val = prevPlValueByNum.get(k);
        dynamicValues.push(val !== undefined ? formatVndNumber(val) : "");
      }
    }
  }

  const sectionY = companyA === "BCONS" ? "400" : "";
  const sectionGuqB = guqB !== "" ? "403" : "";
  const validSections = Array.from(
    new Set(
      [
        ...computeAllActiveIds(adjustmentIdsStr),
        sectionY,
        sectionGuqB,
        ...valueSectionIds,
        ...selectedNDs.map((s) => String(s).trim())
      ].filter(Boolean)
    )
  );

  // 68 cột B2..BQ2 của sheet PLHD
  const placeholders = [
    "[Date]",
    "Số HĐ",
    "[Giá trị ps]",
    "[Gia hạn tiến độ]",
    "[PLHĐ Số]",
    "Mã dự án",
    "[Contract Date]",
    "[Gói thầu]",
    "ngày tháng ký PL",
    "[Mã công ty]",
    "[Tên công ty]",
    "Mã công ty",
    "[HO_TEN]",
    "[Chức vụ]",
    "[Địa chỉ]",
    "[SĐT]",
    "[Mã số thuế]",
    "[TKNH]",
    "[Tổng giá trị HĐ]",
    "[Giá trị HĐ đã ký]",
    "[TEN_CONG_TY]",
    "[Tên công ty A]",
    "[HO_TEN A]",
    "[Chức vụ A]",
    "[Giấy ủy quyền A]",
    "[Địa chỉ A]",
    "[Mã số thuế A]",
    "[Tài khoản 1]",
    "[Tài khoản 2]",
    "[SĐT A]",
    "GOITHAU",
    "[Tên gđtc A]",
    "[CONG_TY A]",
    "[Tên dự án]",
    "[Địa điểm dự án]",
    "[Tiến độ đã ký]",
    "[Gia hạn tiến độ đã ký]",
    "[Tổng tiến độ]",
    "[TEN_DU_AN]",
    "[DIA_DIEM_DU_AN]",
    "[A]",
    "[B]",
    "[Tbc GTPS]",
    "[Tbc TGTHĐ]",
    "[NDD 1]",
    "[GUQ 1]",
    "[Chức vụ 1]",
    "[Loại HĐ]",
    "[Giấy ủy quyền B]",
    "[Số HĐ]",
    "[PL gia hạn]",
    "NDD A time",
    "[NDD 2]",
    "[GUQ 2]",
    "[Chức vụ 2]",
    "[Địa chỉ 2]",
    "ND điều chỉnh",
    "Tài khoản",
    "",
    "",
    "[CHUC_VU2]",
    "[CHUC_VU]",
    "Options",
    "",
    "Y",
    "GUQ B",
    "PL01",
    "404"
  ];

  const giaTriPsDisplay = hasField2Input ? formatVndNumber(deltaValue) : "";
  const giaHanTienDoDisplay = formatDateDMY(extDate) || effectiveField9;
  const totalValDisplay = parentFound ? formatVndNumber(totalValue) : "";
  const baseValDisplay = parentFound ? formatVndNumber(baseValue) : "";

  const values = [
    dateInput,
    field8,
    giaTriPsDisplay,
    giaHanTienDoDisplay,
    plNoStr,
    projectCode,
    contractDateStr,
    goiThauCap,
    plDateDMY,
    contractorCode,
    tenCongTyB,
    maCongTyBOut,
    hoTenB,
    chucVuB,
    diaChiB,
    sdtB,
    mstB,
    tknhB,
    totalValDisplay,
    baseValDisplay,
    tenCongTyBUpper,
    tenCongTyA,
    hoTenA,
    chucVuA,
    guqA,
    diaChiA,
    mstA,
    tk1A,
    tk2A,
    sdtA,
    goiThauUpper,
    tenGdtcAProper,
    congTyAUpper,
    tenDuAn,
    diaDiemDuAn,
    parentFound ? String(signedProgress) : "",
    signedExtDateStr,
    totalProgressDays === "" ? "" : String(totalProgressDays),
    tenDuAnUpper,
    diaDiemDuAnUpper,
    textA,
    textB,
    tbcGtps,
    tbcTgthd,
    signer1.signer_name,
    signer1.auth_doc,
    signer1.role_title,
    loaiHD,
    guqB,
    parentCode,
    plExtDays === "" ? "" : String(plExtDays),
    "",
    signer2.signer_name,
    signer2.auth_doc,
    signer2.role_title,
    diaChi2,
    selectedBF3,
    "",
    field10,
    "",
    signer2.role_title.toUpperCase(),
    chucVuB.toUpperCase(),
    adjustmentIdsStr,
    "",
    sectionY,
    sectionGuqB,
    bpId,
    bqId || bpId
  ];

  const hasValue = deltaValue !== 0;
  return {
    placeholders,
    values,
    dynamicPlaceholders,
    dynamicValues,
    validSections,
    logRow: {
      dateStr: plDateDMY || dateInput,
      plExtDays: parentFound ? plExtDays : "",
      contractNo: field8,
      projectCode,
      contractorUpper: tenCongTyBUpper,
      packageUpper: goiThauUpper,
      deltaVal: hasField2Input ? deltaValue : "",
      selectedBF3,
      field10,
      hasValueTick: hasValue ? "x" : ""
    }
  };
}

Deno.serve(async (req: Request) => {
  const authError = requireInternalAuth(req);
  if (authError) return authError;

  let body: PlhdInput = {};
  if (req.method === "POST") {
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return errorResponse("Invalid JSON payload", 400);
    }
  }

  try {
    const [soRows, lookupMap, signers] = await Promise.all([
      sheetsGetValues("SO HDTCXD BCONS - NTP!B4:M", "UNFORMATTED_VALUE", "FORMATTED_STRING"),
      sheetsBatchGetValues(["DATANTP!C5:Q", "DATABCONS!A3:AA"], "FORMATTED_VALUE"),
      fetchBconsSigners("BCONS")
    ]);

    const result = computePlhdPayload(
      body,
      soRows,
      lookupMap["DATANTP!C5:Q"] || [],
      lookupMap["DATABCONS!A3:AA"] || [],
      signers
    );
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(message, 502);
  }
});
