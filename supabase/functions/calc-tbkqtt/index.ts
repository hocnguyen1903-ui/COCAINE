import { errorResponse, jsonResponse, requireInternalAuth } from "../_shared/auth.ts";
import { sheetsGetValues } from "../_shared/google-sheets.ts";
import {
  cellStr,
  parseVnDateToDMY,
  splitPipeLeft,
  splitSpacedPipeRight,
  xlookupRow
} from "../_shared/sheet-helpers.ts";

interface TbkqttInput {
  location?: string;
  date?: string;
  field6?: string;
  field1?: string;
  field2?: string;
  field3?: string;
  field0?: string;
  field4?: string;
  field5?: string;
  fieldPkgName?: string;
}

/**
 * Tính toàn bộ 28 cột dữ liệu của sheet TBKQTT (bỏ qua cột A khi trả placeholders thay cho B2:AB2).
 */
export function computeTbkqttPayload(input: TbkqttInput, dataconsRows: unknown[][]) {
  const location = String(input.location || "");
  const dateStr = String(input.date || "");
  const field6 = String(input.field6 || "");
  const field1 = String(input.field1 || "");
  const field2 = String(input.field2 || "");
  const field3 = String(input.field3 || "");
  const field0 = String(input.field0 || "");
  const field4 = String(input.field4 || "");
  const field5 = String(input.field5 || "");
  const fieldPkgName = String(input.fieldPkgName || "");

  const goiThauShortUpper = splitSpacedPipeRight(field0).toUpperCase();
  const tenCongTy1 = splitSpacedPipeRight(field4);
  const tenCongTy2 = splitSpacedPipeRight(field5);
  const goiThauUpper = fieldPkgName.toUpperCase();
  const ngayThang = parseVnDateToDMY(dateStr);

  // DATABCONS!A2:W -> hàng 3 trở đi tương ứng index >= 1; cột R = 17, cột W = 22
  const benARow = xlookupRow(dataconsRows, 17, location, 1);
  const diaDiemBenA = cellStr(benARow, 22).trim();

  const maDa1 = splitPipeLeft(field1);
  const da1Row = xlookupRow(dataconsRows, 0, maDa1, 0);
  const tenDa1 = da1Row ? cellStr(da1Row, 1) : "Dự án 1";
  const tenDa1Upper = tenDa1.toUpperCase();

  const maDa2 = splitPipeLeft(field2);
  const da2Row = xlookupRow(dataconsRows, 0, maDa2, 0);
  const tenDa2 = da2Row ? cellStr(da2Row, 1) : "Dự án 2";
  const tenDa2Upper = tenDa2.toUpperCase();

  const maDa3 = splitPipeLeft(field3);
  const da3Row = xlookupRow(dataconsRows, 0, maDa3, 0);
  const tenDa3 = da3Row ? cellStr(da3Row, 1) : "Dự án 3";
  const tenDa3Upper = tenDa3.toUpperCase();

  const flagA = field5 !== "" ? "1" : "2";
  const projCount = [field1, field2, field3].filter((v) => v.trim() !== "").length;
  const flagB = projCount === 0 ? "" : String(projCount + 2);
  const flagC = flagA === "1" && projCount >= 1 && projCount <= 3 ? String(projCount + 5) : "";

  const placeholders = [
    "[Date]",
    "[Số TB]",
    "Dự án 1",
    "Dự án 2",
    "Dự án 3",
    "Gói thầu",
    "Tên công ty",
    "Tên công ty 2",
    "GÓI THẦU",
    "[Gói thầu]",
    "[Tên công ty]",
    "[Tên công ty 2]",
    "[GOITHAU]",
    "Ngày tháng",
    "[Địa điểm]",
    "Mã dự án 1",
    "[Tên dự án 1]",
    "[TEN_DU_AN1]",
    "Mã dự án 2",
    "[Tên dự án 2]",
    "[TEN_DU_AN2]",
    "Mã dự án 3",
    "[Tên dự án 3]",
    "[TEN_DU_AN3]",
    "A",
    "B",
    "C"
  ];

  const values = [
    dateStr,
    field6,
    field1,
    field2,
    field3,
    field0,
    field4,
    field5,
    goiThauShortUpper,
    fieldPkgName,
    tenCongTy1,
    tenCongTy2,
    goiThauUpper,
    ngayThang,
    diaDiemBenA,
    maDa1,
    tenDa1,
    tenDa1Upper,
    maDa2,
    tenDa2,
    tenDa2Upper,
    maDa3,
    tenDa3,
    tenDa3Upper,
    flagA,
    flagB,
    flagC
  ];

  const validSections = [flagA, flagB, flagC].map((v) => v.trim()).filter(Boolean);
  const combinedProjects = [maDa1, maDa2, maDa3].filter(Boolean).join(", ");
  const logContent = "TB TRÚNG THẦU + THƯ CẢM ƠN VÀ THÔNG BÁO KẾT QUẢ GÓI THẦU: " + goiThauShortUpper;

  return {
    placeholders,
    values,
    validSections,
    logRow: {
      dateStr: ngayThang,
      combinedProjects,
      logContent
    }
  };
}

Deno.serve(async (req: Request) => {
  const authError = requireInternalAuth(req);
  if (authError) return authError;

  let body: TbkqttInput = {};
  if (req.method === "POST") {
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return errorResponse("Invalid JSON payload", 400);
    }
  }

  try {
    const dataconsRows = await sheetsGetValues("DATABCONS!A2:W", "FORMATTED_VALUE");
    const result = computeTbkqttPayload(body, dataconsRows);
    return jsonResponse({ ok: true, ...result }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(message, 502);
  }
});
