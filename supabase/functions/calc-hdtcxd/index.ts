import { errorResponse, jsonResponse, requireInternalAuth } from "../_shared/auth.ts";
import { sheetsBatchGetValues } from "../_shared/google-sheets.ts";
import { cellStr, parseVnDateToDMY, splitPipeLeft, toProperCase, xlookupRow } from "../_shared/sheet-helpers.ts";
import { formatVndNumber, numberToVndWords, parseVndNumber } from "../_shared/vnd-words.ts";

interface HdtcxdInput {
  location?: string;
  date?: string;
  field8?: string;
  field2?: string;
  field0?: string;
  field4?: string;
  field6?: string;
  field5?: string;
  field7?: string;
  field3?: string;
  field1?: string;
  radioOption2?: string;
  pl01?: string;
  radioOption?: string;
}

function extractContractorNameFromField3(field3: string): string {
  const pipeIdx = field3.indexOf("|");
  if (pipeIdx === -1) return "";
  const afterPipe = field3.slice(pipeIdx + 1);
  const parenIdx = afterPipe.indexOf("(");
  const sliced = parenIdx !== -1 ? afterPipe.slice(0, parenIdx) : afterPipe;
  return sliced.trim();
}

/**
 * Tính toàn bộ 67 cột dữ liệu của sheet HDTCXD và 13 mã điều khoản Docs.
 */
export function computeHdtcxdPayload(
  input: HdtcxdInput,
  datantpRows: unknown[][],
  databconsRows: unknown[][],
  datagoithauRows: unknown[][]
) {
  const location = String(input.location || "");
  const dateStr = String(input.date || "");
  const field8 = String(input.field8 || "");
  const field2 = String(input.field2 || "");
  const field0 = String(input.field0 || "");
  const field4 = String(input.field4 || "");
  const field6 = String(input.field6 || "");
  const field5 = String(input.field5 || "");
  const field7 = String(input.field7 || "");
  const field3 = String(input.field3 || "");
  const field1 = String(input.field1 || "");
  const radioOption2 = String(input.radioOption2 || "");
  const pl01 = String(input.pl01 || "");
  const radioOption = String(input.radioOption || "");

  // L3, M3
  const tenCongTyB = extractContractorNameFromField3(field3);
  const maCongTyB = splitPipeLeft(field3);

  // N3..S3 từ DATANTP!C3:Q (C=0, D=1, E..J=2..7, K=8, Q=14)
  const ntpByCode = xlookupRow(datantpRows, 1, maCongTyB, 0) || xlookupRow(datantpRows, 14, maCongTyB, 0);
  const hoTenB = cellStr(ntpByCode, 2);
  const chucVuB = cellStr(ntpByCode, 3);
  const diaChiB = cellStr(ntpByCode, 4);
  const sdtB = cellStr(ntpByCode, 5);
  const mstB = cellStr(ntpByCode, 6);
  const taiKhoanB = cellStr(ntpByCode, 7);

  // V3, W3
  const tenCongTyBUpper = tenCongTyB.toUpperCase();
  const hoTenBProper = toProperCase(hoTenB);

  // X3, Y3, Z3 (khớp chính xác API_HopDong.js)
  const isPlaceholderContractor = field3.trim() === "... | Công ty ...";
  const contractVal = parseVndNumber(field4);
  const advancePct = parseVndNumber(field5);
  const advanceVal = Math.round((contractVal * advancePct) / 100);
  const hasContractVal = field4.trim() !== "";

  const tienBangChu = isPlaceholderContractor
    ? "Bằng chữ: ... đồng./."
    : hasContractVal
    ? numberToVndWords(contractVal)
    : "";
  const soTienTamUngDisplay = isPlaceholderContractor ? "..." : formatVndNumber(advanceVal);
  const tienTamUngBangChu = isPlaceholderContractor
    ? "Bằng chữ: ... đồng./."
    : advanceVal !== 0
    ? numberToVndWords(advanceVal)
    : "";

  // AA3
  const goiThauUpper = field1.toUpperCase();

  // AB3..AK3 từ DATABCONS!A2:AB (hàng 3 trở đi -> startRowIdx = 1; R=17, S..AB=18..27)
  const benARow = xlookupRow(databconsRows, 17, location, 1);
  const tenCongTyA = cellStr(benARow, 18);
  const hoTenA = cellStr(benARow, 19);
  const chucVuA = cellStr(benARow, 20);
  const guqA = cellStr(benARow, 21);
  const diaChiA = cellStr(benARow, 22);
  const mstA = cellStr(benARow, 23);
  const tk1A = cellStr(benARow, 24);
  const tk2A = cellStr(benARow, 25);
  const sdtA = cellStr(benARow, 26);
  const emailA = cellStr(benARow, 27);

  // AL3, AM3
  const tenGdtcAProper = toProperCase(hoTenA);
  const congTyAUpper = tenCongTyA.toUpperCase();

  // AT3, AN3..AS3, AU3, AV3
  const maDuAn = splitPipeLeft(field2);
  const daRow = xlookupRow(databconsRows, 0, maDuAn, 0);
  const tenDuAn = cellStr(daRow, 1);
  const diaDiemDuAn = cellStr(daRow, 2);
  const ngayNopHstt = cellStr(daRow, 3);
  const tenCht = cellStr(daRow, 4);
  const sdtCht = cellStr(daRow, 5);
  const emailCht = cellStr(daRow, 6);
  const tenDuAnUpper = tenDuAn.toUpperCase();
  const diaDiemDuAnUpper = diaDiemDuAn.toUpperCase();

  // AW3 từ DATAGOITHAU!A3:T (N=13, O=14)
  const bhRow = xlookupRow(datagoithauRows, 13, field6, 0);
  const thoiGianBH = cellStr(bhRow, 14).trim();

  // AX3
  const ngayThang = parseVnDateToDMY(dateStr);

  // AY3 từ DATANTP!C5:C (trong C3:Q là index >= 2; C=0, K=8)
  const ntpByName = xlookupRow(datantpRows, 0, tenCongTyB, 2);
  const guqB = cellStr(ntpByName, 8);

  // AZ3
  const giaTriHopDongDisplay = isPlaceholderContractor
    ? "..."
    : hasContractVal
    ? formatVndNumber(contractVal)
    : "";

  // BA3, BB3
  const chucVuAUpper = chucVuA.toUpperCase();
  const chucVuBUpper = chucVuB.toUpperCase();

  // BC3..BO3 (13 section IDs): DATAGOITHAU!A3:T (A=0, H=7, M=12, N=13, T=19)
  const packRow = xlookupRow(datagoithauRows, 19, field0, 0);
  const bc3 = cellStr(packRow, 0).trim();
  const bd3 = cellStr(bhRow, 12).trim();
  const be3 = cellStr(packRow, 7).trim();

  const isHZero = field5.trim() === "" || parseVndNumber(field5) === 0;
  const isIZero = field7.trim() === "" || parseVndNumber(field7) === 0;

  const bf3 = isHZero ? "3" : "4";
  const bg3 =
    radioOption2 === "TT85" ? (isHZero ? "7" : "6") : radioOption2 === "TT90" ? (isHZero ? "9" : "8") : "5";
  const bh3 = bc3 === "28" || bc3 === "32" || bc3 === "24" ? "304" : bd3 === "109" ? "300" : "301";
  const bi3 = isHZero ? "" : radioOption === "BLTU" ? "303" : "302";
  const bj3 = isHZero || radioOption !== "BLHD" ? "308" : "309";
  const bk3 = !isIZero ? "306" : bc3 !== "51" && bc3 !== "52" ? "307" : "";
  const bl3 = location === "BCONS" ? "400" : "";
  const bm3 = pl01 === "PL01" ? "401" : "402";
  const bn3 = ["26", "27", "28", "33", "48", "68", "71"].includes(bc3) ? "" : "404";
  const bo3 = guqB !== "" ? "403" : "";

  const validSections = [bc3, bd3, be3, bf3, bg3, bh3, bi3, bj3, bk3, bl3, bm3, bn3, bo3]
    .map((v) => v.trim())
    .filter(Boolean);

  const placeholders = [
    "[Mã công ty bên A]",
    "[Date]",
    "[Số HĐ]",
    "Dự án",
    "Gói thầu",
    "Giá trị hợp đồng",
    "Quyết toán",
    "[Tạm ứng %]",
    "[Tiến độ]",
    "Tên công ty B",
    "[Gói thầu]",
    "[Tên công ty]",
    "Mã công ty",
    "[HO_TEN]",
    "[Chức vụ]",
    "[Địa chỉ]",
    "[SĐT]",
    "[Mã số thuế]",
    "[Tài khoản]",
    "",
    "",
    "[TEN_CONG_TY]",
    "[Họ tên]",
    "[Tiền bằng chữ]",
    "[Số tiền tạm ứng]",
    "[Tiền tạm ứng bằng chữ]",
    "[GOITHAU]",
    "[Tên công ty A]",
    "[HO_TEN A]",
    "[Chức vụ A]",
    "[Giấy ủy quyền A]",
    "[Địa chỉ A]",
    "[Mã số thuế A]",
    "[Tài khoản 1]",
    "[Tài khoản 2]",
    "[SĐT A]",
    "[Email A]",
    "[Tên gdtc A]",
    "[CONG_TY A]",
    "[Tên dự án]",
    "[Địa điểm dự án]",
    "[Ngày nộp HSTT]",
    "[Tên CHT]",
    "[SĐT CHT]",
    "[Email CHT]",
    "[Mã dự án]",
    "[TEN_DU_AN]",
    "[DIA_DIEM_DU_AN]",
    "[Thời gian BH]",
    "Ngày tháng",
    "[Giấy ủy quyền B]",
    "[Giá trị hợp đồng]",
    "[CHUCVU_A]",
    "[CHUCVU]",
    "Phạm vi cv",
    "Bảo hành/QT",
    "Loại hợp đồng",
    "Tạm ứng",
    "Thanh toán",
    "BHCT",
    "BLTU",
    "BLHD",
    "Tiến độ",
    "TKNH",
    "PL01",
    "SPECIAL",
    "GUQ B"
  ];

  const values = [
    location,
    dateStr,
    field8,
    field2,
    field0,
    field4,
    field6,
    field5,
    field7,
    field3,
    field1,
    tenCongTyB,
    maCongTyB,
    hoTenB,
    chucVuB,
    diaChiB,
    sdtB,
    mstB,
    taiKhoanB,
    "",
    "",
    tenCongTyBUpper,
    hoTenBProper,
    tienBangChu,
    soTienTamUngDisplay,
    tienTamUngBangChu,
    goiThauUpper,
    tenCongTyA,
    hoTenA,
    chucVuA,
    guqA,
    diaChiA,
    mstA,
    tk1A,
    tk2A,
    sdtA,
    emailA,
    tenGdtcAProper,
    congTyAUpper,
    tenDuAn,
    diaDiemDuAn,
    ngayNopHstt,
    tenCht,
    sdtCht,
    emailCht,
    maDuAn,
    tenDuAnUpper,
    diaDiemDuAnUpper,
    thoiGianBH,
    ngayThang,
    guqB,
    giaTriHopDongDisplay,
    chucVuAUpper,
    chucVuBUpper,
    bc3,
    bd3,
    be3,
    bf3,
    bg3,
    bh3,
    bi3,
    bj3,
    bk3,
    bl3,
    bm3,
    bn3,
    bo3
  ];

  const tickQ = !isHZero ? "x" : "";
  const tickR = bi3 === "303" ? "x" : "";
  const tickS = bj3 === "309" ? "x" : "";

  return {
    placeholders,
    values,
    validSections,
    logRow: {
      dateStr: ngayThang,
      progress: field7,
      contractNo: field8,
      projectCode: maDuAn,
      contractorUpper: tenCongTyBUpper,
      packageUpper: goiThauUpper,
      contractVal: hasContractVal ? contractVal : "",
      warranty: field6,
      tickQ,
      tickR,
      tickS
    }
  };
}

Deno.serve(async (req: Request) => {
  const authError = requireInternalAuth(req);
  if (authError) return authError;

  let body: HdtcxdInput = {};
  if (req.method === "POST") {
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return errorResponse("Invalid JSON payload", 400);
    }
  }

  try {
    const dataMap = await sheetsBatchGetValues(
      ["DATANTP!C3:Q", "DATABCONS!A2:AB", "DATAGOITHAU!A3:T"],
      "FORMATTED_VALUE"
    );
    const result = computeHdtcxdPayload(
      body,
      dataMap["DATANTP!C3:Q"] || [],
      dataMap["DATABCONS!A2:AB"] || [],
      dataMap["DATAGOITHAU!A3:T"] || []
    );
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(message, 502);
  }
});
