import { errorResponse, jsonResponse, requireInternalAuth } from "../_shared/auth.ts";
import { sheetsBatchGetValues } from "../_shared/google-sheets.ts";
import { parseVndNumber } from "../_shared/vnd-words.ts";

interface SummaryRow {
  valA: string; // X!A (SO!E)
  packageI: string; // X!B (SO!I)
  rawC: unknown; // X!C (SO!K)
  rawD: unknown; // X!D (SO!M)
  colE: string; // X!E (mã HĐ gốc nếu là dòng PL)
  colG: number | ""; // X!G (tổng giá trị HĐ + PLHĐ)
  dateH: string; // X!H (SO!B)
  contractorK: string; // X!K (SO!H)
  staffM: string; // X!M (SO!J)
  projCodeN: string; // X!N (tách mã dự án từ valA)
  statusO: string; // X!O (SO!O)
  scanP: string; // X!P (SO!P)
  colQ: string; // X!Q (SO!Q)
  colR: string; // X!R (SO!R)
  colS: string; // X!S (SO!S)
}

function toTrimmedStr(val: unknown): string {
  if (val === undefined || val === null) return "";
  return String(val).trim();
}

function toRawCellStr(val: unknown): string {
  if (val === undefined || val === null) return "";
  return String(val);
}

function toNumericCell(val: unknown): number | null {
  if (typeof val === "number") return Number.isNaN(val) ? null : val;
  const s = toTrimmedStr(val);
  if (!s) return null;
  const parsed = parseVndNumber(s);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Tái hiện toàn bộ logic của sheet X từ dải SO HDTCXD BCONS - NTP!B4:S.
 */
function buildSummaryRows(soRows: unknown[][]): SummaryRow[] {
  const plCountMap = new Map<string, number>();
  const plSumMap = new Map<string, number>();

  const interim = soRows.map((s) => {
    const valA = toRawCellStr(s[3]);
    const valATrimmed = valA.trim();
    const rawC = s[9] !== undefined && s[9] !== null ? s[9] : "";
    const rawD = s[11] !== undefined && s[11] !== null ? s[11] : "";

    let colE = "";
    const plMatch = valA.match(/^PL\d+\s*-(.*)$/);
    if (plMatch && plMatch[1] !== undefined) {
      colE = plMatch[1].replace(/[\x00-\x1F]/g, "").trim();
    }

    if (colE !== "") {
      const key = colE.toUpperCase();
      plCountMap.set(key, (plCountMap.get(key) || 0) + 1);
      const numC = toNumericCell(rawC) || 0;
      plSumMap.set(key, (plSumMap.get(key) || 0) + numC);
    }

    let projCodeN = "";
    if (valA !== "") {
      const projMatch = valA.match(/-([^/-]*)\/[^/]*$/);
      if (projMatch && projMatch[1] !== undefined) {
        projCodeN = projMatch[1].trim();
      }
    }

    return {
      valA,
      valATrimmed,
      packageI: toRawCellStr(s[7]),
      rawC,
      rawD,
      colE,
      dateH: toRawCellStr(s[0]),
      contractorK: toRawCellStr(s[6]),
      staffM: toRawCellStr(s[8]),
      projCodeN,
      statusO: toRawCellStr(s[13]),
      scanP: toRawCellStr(s[14]),
      colQ: toRawCellStr(s[15]),
      colR: toRawCellStr(s[16]),
      colS: toRawCellStr(s[17])
    };
  });

  return interim.map((item) => {
    let colG: number | "" = "";
    if (item.valA !== "") {
      const key = item.valATrimmed.toUpperCase();
      if ((plCountMap.get(key) || 0) > 0) {
        const baseVal = toNumericCell(item.rawC) || 0;
        const plSum = plSumMap.get(key) || 0;
        colG = Math.round((baseVal + plSum) * 100) / 100;
      }
    }
    return {
      valA: item.valA,
      packageI: item.packageI,
      rawC: item.rawC,
      rawD: item.rawD,
      colE: item.colE,
      colG,
      dateH: item.dateH,
      contractorK: item.contractorK,
      staffM: item.staffM,
      projCodeN: item.projCodeN,
      statusO: item.statusO,
      scanP: item.scanP,
      colQ: item.colQ,
      colR: item.colR,
      colS: item.colS
    };
  });
}

function buildField0List(rows: SummaryRow[]) {
  const result = [];
  for (const r of rows) {
    const valA = r.valA.trim();
    if (!valA) continue;

    const scanRaw = r.scanP.trim();
    const strDate = r.dateH.trim();
    const rawValC = toTrimmedStr(r.rawC);
    const rawValD = toTrimmedStr(r.rawD);
    const effectiveValue = rawValC !== "" ? rawValC : rawValD;
    const colGStr = r.colG ? String(r.colG).trim() : "";

    result.push({
      maHD: valA,
      display: `${valA} | ${colGStr} | ${effectiveValue}`,
      note: r.packageI.trim(),
      searchK: r.contractorK.trim(),
      dateH: strDate,
      packageI: r.packageI.trim(),
      valueK: effectiveValue,
      searchM: r.staffM.trim(),
      transferred: r.statusO.trim() !== "",
      scanId: scanRaw,
      fileName: scanRaw.includes("|") ? scanRaw.split(";;")[0].split("|")[1].trim() : "",
      c: effectiveValue,
      hasQ: r.colQ.trim().toLowerCase() === "x",
      hasR: r.colR.trim().toLowerCase() === "x",
      hasS: r.colS.trim().toLowerCase() === "x"
    });
  }
  return result;
}

function parseDateToTime(val: unknown): number {
  if (!val) return 0;
  const s = String(val).trim();
  const dmy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    return Date.UTC(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10));
  }
  const ymd = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) {
    return Date.UTC(parseInt(ymd[1], 10), parseInt(ymd[2], 10) - 1, parseInt(ymd[3], 10));
  }
  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function buildExportPayload(
  rows: SummaryRow[],
  bconsData: unknown[][],
  filteredA: string[],
  groupByProject: boolean,
  contractsOnly: boolean
) {
  const projectNameMap = new Map<string, string>();
  for (const r of bconsData) {
    const pCode = toTrimmedStr(r[0]).toUpperCase();
    const pName = toTrimmedStr(r[1]);
    if (pCode) {
      projectNameMap.set(pCode, pName ? `Dự án ${pCode} - ${pName}` : `Dự án ${pCode}`);
    }
  }

  const extractedRows: Array<{ projCode: string; rowData: unknown[] }> = [];

  if (!contractsOnly) {
    for (const valA of filteredA) {
      const target = String(valA || "").trim();
      const matchedRow = rows.find((row) => row.valA.trim() === target);
      if (matchedRow) {
        const giaTriRaw = matchedRow.rawC || "";
        const giaTriNum =
          giaTriRaw === "" || Number.isNaN(Number(giaTriRaw)) ? "" : Number(giaTriRaw);
        const projCode = matchedRow.projCodeN.trim().toUpperCase();
        extractedRows.push({
          projCode,
          rowData: [
            matchedRow.dateH || "",
            matchedRow.valA || "",
            matchedRow.projCodeN || "",
            matchedRow.contractorK || "",
            matchedRow.packageI || "",
            giaTriNum,
            matchedRow.staffM || ""
          ]
        });
      }
    }
  } else {
    const uniqueParentCodes: string[] = [];
    const seenParents = new Set<string>();

    for (const code of filteredA) {
      let parentCode = String(code || "").trim();
      const plMatch = parentCode.match(/^PL\d+\s*-\s*(.*)$/i);
      if (plMatch && plMatch[1]) {
        parentCode = plMatch[1].trim();
      }
      if (!seenParents.has(parentCode.toUpperCase())) {
        seenParents.add(parentCode.toUpperCase());
        uniqueParentCodes.push(parentCode);
      }
    }

    for (const parentCode of uniqueParentCodes) {
      const parentUpper = parentCode.toUpperCase();
      const parentRow = rows.find((row) => row.valA.trim().toUpperCase() === parentUpper);
      if (parentRow) {
        let totalContractValue = Number(parentRow.rawC) || 0;
        for (const r of rows) {
          const rCode = r.valA.trim().toUpperCase();
          if (rCode.startsWith("PL") && rCode.includes(parentUpper)) {
            totalContractValue += Number(r.rawC) || 0;
          }
        }
        const projCode = parentRow.projCodeN.trim().toUpperCase();
        extractedRows.push({
          projCode,
          rowData: [
            parentRow.dateH || "",
            parentRow.valA || "",
            parentRow.projCodeN || "",
            parentRow.contractorK || "",
            parentRow.packageI || "",
            totalContractValue,
            parentRow.staffM || ""
          ]
        });
      }
    }
  }

  const rowsToAdd: unknown[][] = [];
  const groupHeaderRowMeta: Array<{ rowIdx: number; title: string }> = [];

  if (!groupByProject) {
    extractedRows.sort((a, b) => parseDateToTime(a.rowData[0]) - parseDateToTime(b.rowData[0]));
    for (const item of extractedRows) rowsToAdd.push(item.rowData);
  } else {
    const groupsMap = new Map<string, unknown[][]>();
    for (const item of extractedRows) {
      const key = item.projCode || "KHAC";
      if (!groupsMap.has(key)) groupsMap.set(key, []);
      groupsMap.get(key)!.push(item.rowData);
    }

    const sortedProjectGroups = Array.from(groupsMap.entries()).sort((a, b) => {
      const countDiff = b[1].length - a[1].length;
      if (countDiff !== 0) return countDiff;
      return a[0].localeCompare(b[0], "vi", { numeric: true });
    });

    for (const [pCode, rowsInGroup] of sortedProjectGroups) {
      rowsInGroup.sort((a, b) => {
        const tA = parseDateToTime(a[0]);
        const tB = parseDateToTime(b[0]);
        if (tA !== tB) return tA - tB;
        return String(a[1] || "").localeCompare(String(b[1] || ""), "vi", { numeric: true });
      });

      const headerTitle = projectNameMap.get(pCode) || (pCode === "KHAC" ? "Dự án khác" : `Dự án ${pCode}`);
      const headerRowIdx = rowsToAdd.length + 2;
      const startRow = headerRowIdx + 1;
      const endRow = headerRowIdx + rowsInGroup.length;
      const projectFormula = rowsInGroup.length > 0 ? `=SUBTOTAL(9; F${startRow}:F${endRow})` : 0;

      groupHeaderRowMeta.push({ rowIdx: headerRowIdx, title: headerTitle });
      rowsToAdd.push([headerTitle, "", "", "", "", projectFormula, ""]);
      for (const r of rowsInGroup) rowsToAdd.push(r);
    }
  }

  let grandTotalRowIdx = 0;
  if (rowsToAdd.length > 0) {
    grandTotalRowIdx = rowsToAdd.length + 2;
    const grandTotalFormula = `=SUBTOTAL(9; F2:F${grandTotalRowIdx - 1})`;
    rowsToAdd.push(["TỔNG GIÁ TRỊ HỢP ĐỒNG TRƯỚC VAT", "", "", "", "", grandTotalFormula, ""]);
  }

  return { rowsToAdd, groupHeaderRowMeta, grandTotalRowIdx };
}

/**
 * Edge Function thay thế hoàn toàn sheet X cho getSystemData và exportToNewSpreadsheet_PL.
 */
Deno.serve(async (req: Request) => {
  const authError = requireInternalAuth(req);
  if (authError) return authError;

  let body: {
    mode?: "list" | "export";
    filteredA?: string[];
    groupByProject?: boolean;
    contractsOnly?: boolean;
  } = {};

  if (req.method === "POST") {
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return errorResponse("Invalid JSON payload", 400);
    }
  }

  const mode = body.mode || "list";
  const ranges =
    mode === "export"
      ? ["SO HDTCXD BCONS - NTP!B4:S", "DATABCONS!A3:B"]
      : ["SO HDTCXD BCONS - NTP!B4:S"];

  try {
    const dataMap = await sheetsBatchGetValues(ranges, "UNFORMATTED_VALUE", "FORMATTED_STRING");
    const soRows = dataMap["SO HDTCXD BCONS - NTP!B4:S"] || [];
    const summaryRows = buildSummaryRows(soRows);

    if (mode === "export") {
      const bconsData = dataMap["DATABCONS!A3:B"] || [];
      const filteredA = Array.isArray(body.filteredA) ? body.filteredA : [];
      const groupByProject = Boolean(body.groupByProject);
      const contractsOnly = Boolean(body.contractsOnly);
      const exportResult = buildExportPayload(summaryRows, bconsData, filteredA, groupByProject, contractsOnly);
      return jsonResponse({ ok: true, ...exportResult }, 200);
    }

    const field0 = buildField0List(summaryRows);
    return jsonResponse({ ok: true, field0 }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(message, 502);
  }
});
