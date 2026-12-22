// ==========================================
// --- PHÂN HỆ: PHỤ LỤC HỢP ĐỒNG (PLHD) ---
// ==========================================

function writeToSheetAndExportDoc_PL(data) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const targetSheet = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    const jValue = getCurrentStaffName();

    let placeholders = [];
    let replaceVals = [];
    let validSectionsSet = new Set();
    let valuesToWrite = null;

    if (isSupabaseCalcEnabled_()) {
      const calcRes = callEdgeFunction_("calc-plhd", data);
      const basePlaceholders = (calcRes && calcRes.placeholders) || [];
      const baseValues = (calcRes && calcRes.values) || [];
      const dynPlaceholders = (calcRes && calcRes.dynamicPlaceholders) || [];
      const dynValues = (calcRes && calcRes.dynamicValues) || [];

      placeholders = basePlaceholders.concat(dynPlaceholders);
      replaceVals = baseValues.concat(dynValues);
      validSectionsSet = new Set(
        ((calcRes && calcRes.validSections) || []).map((v) => String(v || "").trim()).filter(Boolean)
      );

      const lr = (calcRes && calcRes.logRow) || {};
      const hasValue = lr.hasValueTick === "x";
      valuesToWrite = [
        [
          lr.dateStr || "",
          lr.plExtDays !== undefined ? lr.plExtDays : "",
          "",
          data.field8,
          "",
          lr.projectCode || "",
          lr.contractorUpper || "",
          lr.packageUpper || "",
          jValue,
          lr.deltaVal !== undefined ? lr.deltaVal : "",
          "",
          lr.selectedBF3 || "",
          lr.field10 || "",
          "",
          "",
          hasValue ? "x" : "",
          "",
          ""
        ]
      ];
    } else {
      const sheet = ss.getSheetByName("PLHD");
      if (!sheet) throw new Error("Không tìm thấy sheet PLHD!");

      // 1. TÍNH CHỈ SỐ TỪ SỔ GỐC & GHI SHEET MỒI
      const adjIdSet = new Set(
        (data.adjustmentIds || "")
          .toString()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
      const effectiveField2 = adjIdSet.has("6") ? data.field2 || "" : "";
      const effectiveField9 = adjIdSet.has("7") ? data.field9 || "" : "";

      const metrics = computeContractMetrics_PL_(targetSheet, {
        ...data,
        field2: effectiveField2,
        field9: effectiveField9
      });

      const dateVal = data.date || "Không có ngày";
      sheet.getRange("B3:E3").setValues([[dateVal, data.field8 || "Không có số HĐ", effectiveField2, effectiveField9]]);
      sheet.getRange("BF3:BG3").setValues([[data.selectedBF3 || "", data.field10 || ""]]);
      const blCell = sheet.getRange("BL3");
      blCell.setNumberFormat("@");
      blCell.setValue(data.adjustmentIds || "");

      if (metrics.parentFound) {
        sheet.getRange("H3:I3").setValues([[metrics.parentDate || metrics.contractDateStr, metrics.goiThauCap]]);
        sheet.getRange("T3:U3").setValues([[metrics.totalValue, metrics.baseValue]]);
        sheet
          .getRange("AK3:AM3")
          .setValues([[metrics.signedProgress, metrics.signedExtDateStr, metrics.totalProgressDays]]);
        sheet.getRange("AR3:AS3").setValues([[metrics.tbcGtps, metrics.tbcTgthd]]);
        sheet.getRange("AZ3:BA3").setValues([[metrics.plExtDays, metrics.prevPlDate || ""]]);
        sheet.getRange("BP3:BQ3").setValues([[metrics.bpId, metrics.bqId]]);
      }

      SpreadsheetApp.flush();

      const lastCol = sheet.getLastColumn();
      const row3Data = sheet.getRange(3, 1, 1, Math.max(78, lastCol)).getValues()[0];
      const dataRange = sheet.getRange(2, 2, 2, lastCol - 1).getDisplayValues();
      placeholders = dataRange[0];
      replaceVals = dataRange[1];

      const hasValue = (parseFloat(effectiveField2.toString().replace(/\./g, "")) || 0) !== 0;

      valuesToWrite = [
        [
          row3Data[1],
          metrics.parentFound ? metrics.plExtDays : row3Data[51],
          "",
          data.field8,
          "",
          row3Data[6],
          row3Data[21],
          metrics.parentFound && metrics.goiThauUpper ? metrics.goiThauUpper : row3Data[31],
          jValue,
          row3Data[3],
          "",
          row3Data[57],
          row3Data[59],
          "",
          "",
          hasValue ? "x" : "",
          "",
          ""
        ]
      ];

      const selectedNDs = data.selectedNDs || [];
      const rawIds = row3Data[63] || "";
      const computedIds = typeof computeAllActiveIds === "function" ? computeAllActiveIds(rawIds) : [];
      const otherSections = row3Data
        .slice(64, 67)
        .map((v) => v.toString().trim())
        .filter(Boolean);
      validSectionsSet = new Set([...computedIds, ...otherSections, ...metrics.sectionIds, ...selectedNDs].map(String));

      if (metrics.parentFound) {
        const computedOverrides = {
          "[Số HĐ]": metrics.parentCode,
          "[Contract Date]": metrics.contractDateStr,
          "[Gói thầu]": metrics.goiThauCap,
          GOITHAU: metrics.goiThauUpper,
          "[Giá trị HĐ đã ký]": formatVndNumber_PL_(metrics.baseValue),
          "[Tổng giá trị HĐ]": formatVndNumber_PL_(metrics.totalValue),
          "[Tbc GTPS]": metrics.tbcGtps,
          "[Tbc TGTHĐ]": metrics.tbcTgthd,
          "[Tiến độ đã ký]": String(metrics.signedProgress),
          "[Gia hạn tiến độ đã ký]": metrics.signedExtDateStr,
          "[Tổng tiến độ]": metrics.totalProgressDays === "" ? "" : String(metrics.totalProgressDays),
          "[PL gia hạn]": metrics.plExtDays === "" ? "" : String(metrics.plExtDays),
          ...metrics.signedValuePlaceholders
        };

        const existingKeys = new Set();
        for (let i = 0; i < placeholders.length; i++) {
          const key = (placeholders[i] || "").toString().trim();
          existingKeys.add(key);
          if (!Object.prototype.hasOwnProperty.call(computedOverrides, key)) continue;
          replaceVals[i] = computedOverrides[key];
        }
        for (const [key, value] of Object.entries(metrics.signedValuePlaceholders)) {
          if (existingKeys.has(key)) continue;
          placeholders.push(key);
          replaceVals.push(value);
        }
      }
    }

    // 2. GHI SỔ THEO DÕI
    const targetRow = getNextRowAfterLastData_SO(targetSheet, 3, 2, 5);
    targetSheet.getRange(targetRow, 2, 1, 18).setValues(valuesToWrite);

    // 3. TẠO VÀ XỬ LÝ DOCS (Folder đã share sẵn nên không cần gọi setSharing)
    const docTemplateId = "1S02EAglGKBo55f4TT_oMKawDyZcNF-Wl2GZRjO-e5G4";
    const fileName = generateFileName_PL(data.field8);

    const copiedFile = createExportedDocCopy_(
      docTemplateId,
      fileName,
      "Tài khoản không có quyền truy cập Thư mục đích (EXPORT_FOLDER_ID).",
      "Không thể nhân bản File Mẫu Phụ lục. Vui lòng kiểm tra quyền truy cập Template ID: "
    );

    const copiedDoc = DocumentApp.openById(copiedFile.getId());
    const body = copiedDoc.getBody();

    // Xóa đoạn thừa trước để giảm số lượng replaceText cần thực thi
    optimizeDocSections(body, validSectionsSet);

    replaceDocPlaceholders_(body, placeholders, replaceVals);

    const isEmptyDoc = body.getText().trim() === "";
    copiedDoc.saveAndClose();

    if (isEmptyDoc) {
      try {
        copiedFile.setTrashed(true);
      } catch (trashErr) {
        console.warn("Bỏ qua lỗi setTrashed do giới hạn quyền Shared Drive: " + trashErr.message);
      }
      return { link: "" };
    }

    return { link: copiedFile.getUrl() };
  } catch (error) {
    throw new Error("Lỗi xử lý Phụ lục: " + error.message);
  } finally {
    lock.releaseLock();
  }
}

function parseVndNumber_PL_(val) {
  if (typeof val === "number") return isNaN(val) ? 0 : val;
  const s = (val || "").toString().trim();
  if (!s) return 0;
  const cleaned = s.replace(/\./g, "").replace(/,/g, ".");
  const n = Number(cleaned);
  return isNaN(n) ? 0 : n;
}

function formatVndNumber_PL_(num) {
  const n = Math.round(Number(num) || 0);
  const absStr = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return n < 0 ? "-" + absStr : absStr;
}

function parseDateValue_PL_(val) {
  if (!val) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : new Date(val.getFullYear(), val.getMonth(), val.getDate(), 12, 0, 0);
  }
  const s = val.toString().trim();
  if (!s) return null;
  const vnMatch = s.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/i);
  if (vnMatch) {
    return new Date(parseInt(vnMatch[3], 10), parseInt(vnMatch[2], 10) - 1, parseInt(vnMatch[1], 10), 12, 0, 0);
  }
  const dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    return new Date(parseInt(dmyMatch[3], 10), parseInt(dmyMatch[2], 10) - 1, parseInt(dmyMatch[1], 10), 12, 0, 0);
  }
  const ymdMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    return new Date(parseInt(ymdMatch[1], 10), parseInt(ymdMatch[2], 10) - 1, parseInt(ymdMatch[3], 10), 12, 0, 0);
  }
  return null;
}

function formatDateDMY_PL_(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return "";
  if (typeof Utilities !== "undefined" && Utilities.formatDate) {
    return Utilities.formatDate(dateObj, "Asia/Bangkok", "dd/MM/yyyy");
  }
  const dd = String(dateObj.getDate()).padStart(2, "0");
  const mm = String(dateObj.getMonth() + 1).padStart(2, "0");
  const yyyy = dateObj.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function numberToVndWords_PL_(num) {
  const n = Math.round(Number(num) || 0);
  if (n === 0) return "Bằng chữ: Không đồng chẵn./.";

  let remaining = Math.abs(n);
  const digits = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
  const units = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];

  function readThreeDigits(block, showZeroHundred) {
    const tram = Math.floor(block / 100);
    const chuc = Math.floor((block % 100) / 10);
    const donvi = block % 10;
    const parts = [];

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

  const blocks = [];
  while (remaining > 0) {
    blocks.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const groupTexts = [];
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

function computeContractMetrics_PL_(targetSheet, data) {
  const plCode = (data.field8 || "").toString().trim();
  const plCodeUpper = plCode.toUpperCase();
  const parentCode = plCode.replace(/^PL\d+\s*-\s*/i, "").trim();
  const parentCodeUpper = parentCode.toUpperCase();
  const plNumMatch = plCode.match(/^PL(\d+)/i);
  const plNum = plNumMatch ? parseInt(plNumMatch[1], 10) : 0;

  if (!targetSheet || !parentCodeUpper || targetSheet.getLastRow() < 4) {
    return { parentFound: false, sectionIds: [], bpId: "", bqId: "", parentDate: "", prevPlDate: "" };
  }

  const rows = targetSheet.getRange(4, 2, targetSheet.getLastRow() - 3, 10).getValues();
  let parentRow = null;
  const prevPlRows = [];
  const previousAdjustments = new Map();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const eStr = (row[3] || "").toString().trim();
    if (!eStr) continue;
    const eUpper = eStr.toUpperCase();
    if (eUpper === parentCodeUpper && !parentRow) {
      parentRow = row;
      continue;
    }
    const previousCode = eStr.match(/^PL(\d+)\s*-\s*(.+)$/i);
    if (eUpper === plCodeUpper || previousCode?.[2].trim().toUpperCase() !== parentCodeUpper) continue;
    prevPlRows.push(row);
    const prevNo = Number(previousCode[1]);
    if (prevNo > 0 && (!plNum || prevNo < plNum)) {
      previousAdjustments.set(prevNo, (previousAdjustments.get(prevNo) || 0) + parseVndNumber_PL_(row[9]));
    }
  }

  if (!parentRow) {
    return { parentFound: false, sectionIds: [], bpId: "", bqId: "", parentDate: "", prevPlDate: "" };
  }

  const parentDate = parseDateValue_PL_(parentRow[0]);
  let prevPlDate = "";
  for (let i = 0; i < prevPlRows.length; i++) {
    const d = parseDateValue_PL_(prevPlRows[i][0]);
    if (d && (!prevPlDate || d.getTime() > prevPlDate.getTime())) {
      prevPlDate = d;
    }
  }
  const contractDateStr = formatDateDMY_PL_(parentDate) || (parentRow[0] || "").toString().trim();
  const rawGoiThau = (parentRow[7] || "").toString().trim();
  const goiThauCap = rawGoiThau ? rawGoiThau.charAt(0).toUpperCase() + rawGoiThau.slice(1).toLowerCase() : "";
  const goiThauUpper = goiThauCap.toUpperCase();

  const baseValue = parseVndNumber_PL_(parentRow[9]);
  const prevPlValueSum = Array.from(previousAdjustments.values()).reduce((sum, adjustment) => sum + adjustment, 0);
  const deltaValue = parseVndNumber_PL_(data.field2);
  const totalValue = baseValue + prevPlValueSum + deltaValue;

  const hasField2Input = (data.field2 || "").toString().trim() !== "";
  const tbcGtps = hasField2Input ? numberToVndWords_PL_(deltaValue) : "";
  const tbcTgthd = numberToVndWords_PL_(totalValue);

  const signedProgress =
    parseVndNumber_PL_(parentRow[1]) + prevPlRows.reduce((sum, r) => sum + parseVndNumber_PL_(r[1]), 0);
  const signedExtDate = parentDate
    ? new Date(parentDate.getFullYear(), parentDate.getMonth(), parentDate.getDate() + signedProgress, 12, 0, 0)
    : null;
  const signedExtDateStr = formatDateDMY_PL_(signedExtDate);

  const extDate = parseDateValue_PL_(data.field9);
  const totalProgressDays =
    parentDate && extDate && extDate.getTime() >= parentDate.getTime()
      ? Math.round((extDate.getTime() - parentDate.getTime()) / 86400000)
      : "";
  const plExtDays =
    totalProgressDays !== "" && totalProgressDays - signedProgress > 0 ? totalProgressDays - signedProgress : "";

  const sectionIds = [];
  const hasPl01 = plNum === 1 || previousAdjustments.has(1);
  let bpId = "";
  let bqId = "";
  if (deltaValue !== 0) {
    const bp = hasPl01 ? 404 : 410;
    bpId = String(bp);
    sectionIds.push(bpId);
    if (bp === 404 && plNum >= 2 && plNum <= 6) {
      bqId = String(403 + plNum);
      sectionIds.push(bqId);
    } else if (bp === 410 && plNum >= 2 && plNum <= 12) {
      bqId = String(408 + plNum);
      sectionIds.push(bqId);
    }
  }

  const signedValuePlaceholders = {};
  if (bqId) {
    let signedValue = baseValue;
    for (let k = hasPl01 ? 1 : 2; k < plNum; k++) {
      const adjustment = previousAdjustments.get(k);
      signedValue += adjustment ?? 0;
      signedValuePlaceholders[`[${bpId}PL${String(k).padStart(2, "0")}]`] =
        adjustment === undefined ? "" : formatVndNumber_PL_(signedValue);
    }
  }

  return {
    parentFound: true,
    parentCode: parentCode,
    parentDate: parentDate || "",
    prevPlDate: prevPlDate || "",
    contractDateStr: contractDateStr,
    goiThauCap: goiThauCap,
    goiThauUpper: goiThauUpper,
    baseValue: baseValue,
    deltaValue: deltaValue,
    totalValue: totalValue,
    signedValuePlaceholders,
    tbcGtps: tbcGtps,
    tbcTgthd: tbcTgthd,
    signedProgress: signedProgress,
    signedExtDateStr: signedExtDateStr,
    totalProgressDays: totalProgressDays,
    plExtDays: plExtDays,
    bpId: bpId,
    bqId: bqId,
    sectionIds: sectionIds
  };
}

function updateContractData_PL(maHD, editType, newValue) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000); // Khóa luồng 20 giây tránh tranh chấp trượt dòng với lệnh xóa
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (!sheetLog) throw new Error("Không tìm thấy Sổ gốc!");

    const lastRow = sheetLog.getLastRow();
    const dataE = sheetLog.getRange(1, 5, lastRow, 1).getValues();
    const maClean = maHD.trim().toUpperCase();

    let targetRow = -1;
    for (let i = dataE.length - 1; i >= 0; i--) {
      if (dataE[i][0].toString().trim().toUpperCase() === maClean) {
        targetRow = i + 1;
        break;
      }
    }

    if (targetRow === -1) return false;

    if (editType === "DATE") {
      sheetLog.getRange(targetRow, 2).setValue(newValue);
    } else if (editType === "PACKAGE") {
      sheetLog.getRange(targetRow, 9).setValue(newValue);
    } else if (editType === "VALUE") {
      const num = Number(newValue.toString().replace(/\./g, ""));
      sheetLog.getRange(targetRow, 11).setValue(num);
    } else if (editType === "CONTRACT_NO") {
      sheetLog.getRange(targetRow, 5).setValue(newValue.trim());
    }

    SpreadsheetApp.flush();
    return true;
  } catch (e) {
    throw new Error("Lỗi Backend: " + e.message);
  } finally {
    lock.releaseLock(); // Giải phóng khóa
  }
}

/**
 * Xuất dữ liệu ra Google Spreadsheet:
 * - Dùng dấu chấm phẩy (;) cho hàm =SUBTOTAL(9; ...)
 * - Sắp xếp cấp Dự án: Nhiều hợp đồng nhất xếp trên cùng, ít hợp đồng nhất xuống dưới cùng
 * - Sắp xếp cấp Hợp đồng nội bộ: Ngày ký từ cũ nhất đến mới nhất
 * - Hàng cuối cùng chèn "TỔNG GIÁ TRỊ" tính bằng =SUBTOTAL(9; ...)
 */
function exportToNewSpreadsheet_PL(payload) {
  try {
    let filteredA = [];
    let contractsOnly = false;
    let groupByProject = false;

    if (Array.isArray(payload)) {
      filteredA = payload;
    } else if (payload && typeof payload === "object") {
      filteredA = payload.codes || [];
      contractsOnly = !!payload.contractsOnly;
      groupByProject = !!payload.groupByProject;
    }

    if (!filteredA || filteredA.length === 0) {
      throw new Error("Hệ thống không nhận được mảng dữ liệu xuất tệp Spreadsheet hợp lệ!");
    }

    let titleSS = "DATA HỢP ĐỒNG";
    if (contractsOnly && groupByProject) titleSS = "DATA HỢP ĐỒNG GỐC THEO DỰ ÁN";
    else if (contractsOnly) titleSS = "DATA HỢP ĐỒNG GỐC (CỘNG DỒN PL)";
    else if (groupByProject) titleSS = "DATA HỢP ĐỒNG THEO DỰ ÁN";

    const newSS = SpreadsheetApp.create(titleSS);
    const file = DriveApp.getFileById(newSS.getId());
    const destinationFolder = DriveApp.getFolderById(EXPORT_FOLDER_ID);
    file.moveTo(destinationFolder);

    // BẬT CHẾ ĐỘ: BẤT KỲ AI CÓ LINK ĐỀU CÓ THỂ CHỈNH SỬA
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.EDIT);
    } catch (shareErr) {
      console.warn("Bỏ qua cảnh báo setSharing do chính sách bảo mật Workspace: " + shareErr.message);
    }

    const sheet = newSS.getActiveSheet();
    sheet.appendRow([
      "NGÀY KÝ",
      "SỐ HỢP ĐỒNG / PLHĐ",
      "DỰ ÁN",
      "TÊN NHÀ THẦU",
      "TÊN GÓI THẦU",
      "GIÁ TRỊ (VND)",
      "NGƯỜI THỰC HIỆN"
    ]);

    sheet
      .getRange("A1:G1")
      .setFontWeight("bold")
      .setBackground("#00B050")
      .setFontColor("white")
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle");
    sheet.setRowHeight(1, 35);

    let rowsToAdd = [];
    let groupHeaderRowMeta = [];
    let grandTotalRowIdx = 0;

    if (isSupabaseCalcEnabled_()) {
      const calcRes = callEdgeFunction_("calc-contracts-summary", {
        mode: "export",
        filteredA: filteredA,
        groupByProject: groupByProject,
        contractsOnly: contractsOnly
      });
      rowsToAdd = (calcRes && calcRes.rowsToAdd) || [];
      groupHeaderRowMeta = (calcRes && calcRes.groupHeaderRowMeta) || [];
      grandTotalRowIdx = (calcRes && calcRes.grandTotalRowIdx) || 0;
    } else {
      const ss = SpreadsheetApp.openById(SHEET_ID);
      const sourceSheet = ss.getSheetByName("X");
      const data = sourceSheet.getRange(`A4:N${sourceSheet.getLastRow()}`).getValues();

      // Tra cứu danh mục Tên dự án từ Sheet DATABCONS
      const bconsSheet = ss.getSheetByName("DATABCONS");
      const bconsData = bconsSheet
        ? bconsSheet.getRange(3, 1, Math.max(1, bconsSheet.getLastRow() - 2), 2).getValues()
        : [];
      const projectNameMap = new Map();
      bconsData.forEach((r) => {
        const pCode = (r[0] || "").toString().trim().toUpperCase();
        const pName = (r[1] || "").toString().trim();
        if (pCode) {
          projectNameMap.set(pCode, pName ? `Dự án ${pCode} - ${pName}` : `Dự án ${pCode}`);
        }
      });

      function parseDateToTime(val) {
        if (!val) return 0;
        if (val instanceof Date) return val.getTime();
        const s = val.toString().trim();
        const dmy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (dmy) {
          return new Date(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10)).getTime();
        }
        const ymd = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (ymd) {
          return new Date(parseInt(ymd[1], 10), parseInt(ymd[2], 10) - 1, parseInt(ymd[3], 10)).getTime();
        }
        const parsed = Date.parse(s);
        return isNaN(parsed) ? 0 : parsed;
      }

      // 1. TRÍCH XUẤT DỮ LIỆU
      let extractedRows = [];

      if (!contractsOnly) {
        filteredA.forEach((valA) => {
          const matchedRow = data.find((row) => (row[0]?.toString().trim() || "") === valA.trim());
          if (matchedRow) {
            const giaTriRaw = matchedRow[2] || "";
            const projCode = (matchedRow[13] || "").toString().trim().toUpperCase();
            extractedRows.push({
              projCode: projCode,
              rowData: [
                matchedRow[7] || "",
                matchedRow[0] || "",
                matchedRow[13] || "",
                matchedRow[10] || "",
                matchedRow[1] || "",
                giaTriRaw === "" || isNaN(giaTriRaw) ? "" : Number(giaTriRaw),
                matchedRow[12] || ""
              ]
            });
          }
        });
      } else {
        const uniqueParentCodes = [];
        const seenParents = new Set();

        filteredA.forEach((code) => {
          let parentCode = code.trim();
          const plMatch = parentCode.match(/^PL\d+\s*-\s*(.*)$/i);
          if (plMatch && plMatch[1]) {
            parentCode = plMatch[1].trim();
          }
          if (!seenParents.has(parentCode.toUpperCase())) {
            seenParents.add(parentCode.toUpperCase());
            uniqueParentCodes.push(parentCode);
          }
        });

        uniqueParentCodes.forEach((parentCode) => {
          const parentUpper = parentCode.toUpperCase();
          const parentRow = data.find((row) => (row[0]?.toString().trim() || "").toUpperCase() === parentUpper);

          if (parentRow) {
            let totalContractValue = Number(parentRow[2]) || 0;
            data.forEach((r) => {
              const rCode = (r[0] || "").toString().trim().toUpperCase();
              if (rCode.startsWith("PL") && rCode.includes(parentUpper)) {
                totalContractValue += Number(r[2]) || 0;
              }
            });

            const projCode = (parentRow[13] || "").toString().trim().toUpperCase();
            extractedRows.push({
              projCode: projCode,
              rowData: [
                parentRow[7] || "",
                parentRow[0] || "",
                parentRow[13] || "",
                parentRow[10] || "",
                parentRow[1] || "",
                totalContractValue,
                parentRow[12] || ""
              ]
            });
          }
        });
      }

      // 2. TẠO CẤU TRÚC HÀNG VÀ CHÈN HÀM SUBTOTAL(9; ...)
      if (!groupByProject) {
        extractedRows.sort((a, b) => parseDateToTime(a.rowData[0]) - parseDateToTime(b.rowData[0]));
        extractedRows.forEach((item) => rowsToAdd.push(item.rowData));
      } else {
        // Gom nhóm theo mã dự án
        const groupsMap = new Map();
        extractedRows.forEach((item) => {
          const key = item.projCode || "KHAC";
          if (!groupsMap.has(key)) groupsMap.set(key, []);
          groupsMap.get(key).push(item.rowData);
        });

        // SẮP XẾP CÁC DỰ ÁN: NHIỀU HỢP ĐỒNG NHẤT XẾP TRÊN CÙNG, ÍT HỢP ĐỒNG NHẤT XUỐNG DƯỚI CÙNG
        const sortedProjectGroups = Array.from(groupsMap.entries()).sort((a, b) => {
          const countDiff = b[1].length - a[1].length; // Sắp xếp giảm dần theo số lượng hợp đồng
          if (countDiff !== 0) return countDiff;
          return a[0].localeCompare(b[0], "vi", { numeric: true });
        });

        sortedProjectGroups.forEach(([pCode, rowsInGroup]) => {
          // A. Sắp xếp ngày ký từ cũ nhất đến mới nhất cho từng dự án
          rowsInGroup.sort((a, b) => {
            const tA = parseDateToTime(a[0]);
            const tB = parseDateToTime(b[0]);
            if (tA !== tB) return tA - tB;
            return (a[1] || "").toString().localeCompare((b[1] || "").toString(), "vi", { numeric: true });
          });

          const headerTitle = projectNameMap.get(pCode) || (pCode === "KHAC" ? "Dự án khác" : `Dự án ${pCode}`);
          const headerRowIdx = rowsToAdd.length + 2; // Hàng 1 là tiêu đề cột chính
          const startRow = headerRowIdx + 1;
          const endRow = headerRowIdx + rowsInGroup.length;

          // B. Chèn hàm SUBTOTAL(9; ...) dùng dấu chấm phẩy (;)
          const projectFormula = rowsInGroup.length > 0 ? `=SUBTOTAL(9; F${startRow}:F${endRow})` : 0;

          groupHeaderRowMeta.push({
            rowIdx: headerRowIdx,
            title: headerTitle
          });

          // Chèn dòng tiêu đề dự án chứa công thức SUBTOTAL tại Cột F
          rowsToAdd.push([headerTitle, "", "", "", "", projectFormula, ""]);

          // Chèn các hợp đồng thuộc dự án
          rowsInGroup.forEach((r) => rowsToAdd.push(r));
        });
      }

      // C. HÀNG TỔNG GIÁ TRỊ TOÀN BỘ CÁC DỰ ÁN: SUBTOTAL(9; ...) dùng dấu chấm phẩy (;)
      if (rowsToAdd.length > 0) {
        grandTotalRowIdx = rowsToAdd.length + 2;
        const grandTotalFormula = `=SUBTOTAL(9; F2:F${grandTotalRowIdx - 1})`;
        rowsToAdd.push(["TỔNG GIÁ TRỊ HỢP ĐỒNG TRƯỚC VAT", "", "", "", "", grandTotalFormula, ""]);
      }
    }

    if (rowsToAdd.length > 0) {
      sheet.getRange(2, 1, rowsToAdd.length, 7).setValues(rowsToAdd);
    }

    const lastDataRow = sheet.getLastRow();
    if (lastDataRow >= 2) {
      const fullRange = sheet.getRange(1, 1, lastDataRow, 7);
      fullRange
        .setVerticalAlignment("middle")
        .setFontFamily("Arial")
        .setFontSize(11)
        .setWrap(true)
        .setBorder(true, true, true, true, true, true, "#000000", SpreadsheetApp.BorderStyle.SOLID);

      sheet.getRange("A2:A" + lastDataRow).setHorizontalAlignment("center");
      sheet.getRange("B2:B" + lastDataRow).setHorizontalAlignment("left");
      sheet.getRange("C2:C" + lastDataRow).setHorizontalAlignment("center");
      sheet.getRange("D2:E" + lastDataRow).setHorizontalAlignment("left");
      sheet
        .getRange("F2:F" + lastDataRow)
        .setNumberFormat("#,##0")
        .setHorizontalAlignment("right");
      sheet.getRange("G2:G" + lastDataRow).setHorizontalAlignment("center");

      // 3. ĐỊNH DẠNG DÒNG TIÊU ĐỀ DỰ ÁN VÀ CỘT F
      groupHeaderRowMeta.forEach((item) => {
        const rIdx = item.rowIdx;
        sheet
          .getRange(rIdx, 1, 1, 5)
          .merge()
          .setValue(item.title)
          .setFontWeight("bold")
          .setBackground("#D9E1F2")
          .setFontColor("#1F4E79")
          .setHorizontalAlignment("left");

        sheet
          .getRange(rIdx, 6)
          .setFontWeight("bold")
          .setBackground("#D9E1F2")
          .setFontColor("#1F4E79")
          .setNumberFormat("#,##0")
          .setHorizontalAlignment("right");

        sheet.getRange(rIdx, 7).setBackground("#D9E1F2");
        sheet.setRowHeight(rIdx, 30);
      });

      // 4. ĐỊNH DẠNG HÀNG "TỔNG GIÁ TRỊ" CUỐI CÙNG
      if (grandTotalRowIdx > 0) {
        sheet
          .getRange(grandTotalRowIdx, 1, 1, 5)
          .merge()
          .setFontWeight("bold")
          .setBackground("#C6E0B4")
          .setFontColor("#274E13")
          .setHorizontalAlignment("left");

        sheet
          .getRange(grandTotalRowIdx, 6)
          .setFontWeight("bold")
          .setBackground("#C6E0B4")
          .setFontColor("#274E13")
          .setNumberFormat("#,##0")
          .setHorizontalAlignment("right");

        sheet.getRange(grandTotalRowIdx, 7).setBackground("#C6E0B4");
        sheet.setRowHeight(grandTotalRowIdx, 32);
      }
    }

    const colWidths = [110, 350, 75, 500, 800, 170, 170];
    colWidths.forEach((width, index) => {
      sheet.setColumnWidth(index + 1, width);
    });

    sheet.setFrozenRows(1);
    return newSS.getUrl();
  } catch (e) {
    throw new Error("Lỗi xuất Sheet: " + e.message);
  }
}

function updateTransferStatus_PL(contractNumber, isTransferred, docTypes) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const logSheet = ss.getSheetByName("CHUYEN HO SO");
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (!sheetLog || !logSheet) throw new Error("Hệ thống thiếu Sổ gốc hoặc CHUYEN HO SO");

    const lastRowLog = sheetLog.getLastRow();
    const dataE = sheetLog.getRange(1, 5, lastRowLog, 1).getValues(); // Cột E (Mã HĐ)
    const targetMa = contractNumber.trim().toUpperCase();
    let targetRow = -1;
    let ngayKyStr = "";

    for (let i = 0; i < dataE.length; i++) {
      if (dataE[i][0].toString().trim().toUpperCase() === targetMa) {
        targetRow = i + 1;
        let rawDate = sheetLog.getRange(targetRow, 2).getValue(); // Lấy ngày ký ở cột B
        if (rawDate instanceof Date) ngayKyStr = Utilities.formatDate(rawDate, "GMT+7", "dd/MM/yyyy");
        else ngayKyStr = rawDate ? rawDate.toString() : "";
        break;
      }
    }

    if (targetRow === -1) return false;

    // SỬA TẠI ĐÂY: Ghi dấu "x" bàn giao vào trực tiếp Cột O (Cột 15 - STATUS) trên Sổ Gốc
    sheetLog.getRange(targetRow, 15).setValue(isTransferred ? "x" : "");

    const lastRowLogChuyen = logSheet.getLastRow();

    if (isTransferred) {
      const senderName = getCurrentStaffName();
      const now = new Date();
      if (now.getHours() >= 17) now.setDate(now.getDate() + 1);
      if (now.getDay() === 6) now.setDate(now.getDate() + 2);
      else if (now.getDay() === 0) now.setDate(now.getDate() + 1);

      const timeString = Utilities.formatDate(now, "GMT+7", "dd/MM/yyyy");

      let loaiHoSo = "HỢP ĐỒNG";
      let soHopDongGoc = targetMa;
      let maDuAn = "";

      if (soHopDongGoc.match(/^PL\d{2}\s*-/)) {
        const parts = soHopDongGoc.split(" - ");
        loaiHoSo = parts[0].trim();
        soHopDongGoc = parts.slice(1).join(" - ").trim();
      }
      const projectMatch = soHopDongGoc.match(/-(.*?)\//);
      if (projectMatch && projectMatch[1]) maDuAn = projectMatch[1].trim();

      const newRowData = [["", maDuAn, loaiHoSo, soHopDongGoc, ngayKyStr, senderName, timeString, "", docTypes]];

      const nextRow = getNextRowAfterLastData_SO(logSheet, 4, 2, 4);
      logSheet.getRange(nextRow, 1, 1, 9).setValues(newRowData);
    } else {
      // Xóa trực tiếp hàng vật lý: An toàn tuyệt đối 100% kể cả khi Sheet đang bị Filter/Sort
      if (lastRowLogChuyen >= 4) {
        const dataRange = logSheet.getRange(4, 1, lastRowLogChuyen - 3, 4).getValues();

        let contractToFind = targetMa;
        if (contractToFind.match(/^PL\d{2}\s*-/)) {
          contractToFind = contractToFind.split(" - ").slice(1).join(" - ").trim();
        }

        // Quét từ dưới lên để tìm đúng dòng cần hủy và xóa hàng vật lý
        for (let i = dataRange.length - 1; i >= 0; i--) {
          const loaiC = dataRange[i][2]?.toString().trim() || "";
          const valD = dataRange[i][3]?.toString().trim() || "";

          const isMatchMa = valD === contractToFind;
          const isMatchLoai = targetMa.match(/^PL\d{2}\s*-/) ? loaiC.startsWith("PL") : loaiC === "HỢP ĐỒNG";

          if (isMatchMa && isMatchLoai) {
            logSheet.deleteRow(i + 4); // Xóa chính xác hàng, Google Sheets tự động cập nhật bộ lọc
            break;
          }
        }
      }
    }

    return true;
  } finally {
    lock.releaseLock();
  }
}

// ==========================================
// --- NHÓM HÀM HỖ TRỢ PHỤ LỤC (HELPERS) ---
// ==========================================

function generateFileName_PL(field8) {
  if (!field8) return "BDH_PLXX_XXX_YYYY_TEN GOI THAU_XXX";
  const parts = field8.split(" - ");
  const annexNumber = parts[0]?.trim() || "PLXX";
  const contractPart = parts[1]?.trim() || "160/2025/HĐTCXD-BDH/BCONS-TĐT";
  const contractNumber = (contractPart.match(/^([^/]+)/) || [])[1] || "XXX";
  const contractYear = (contractPart.match(/^[^/]+\/((?:19|20)\d{2})\//) || [])[1] || "YYYY";
  const contractType = (contractPart.match(/-(.*?)\//) || [])[1] || "BDH";
  const slashTail = (contractPart.match(/\/([^/]+)$/) || [])[1] || "";
  const lastPart = (slashTail.match(/-([^/]+)$/) || [])[1] || slashTail || "XXX";
  return `${contractType}_${annexNumber}_${contractNumber}_${contractYear}_TEN GOI THAU_${lastPart}`;
}

function computeAllActiveIds(rawIdsString) {
  if (!rawIdsString) return [];

  const selected = rawIdsString
    .toString()
    .split(",")
    .map((id) => id.trim());
  const set = new Set(selected);
  let finalIds = [...selected];

  const hasA = set.has("1") || set.has("2");
  const hasB = set.has("3") || set.has("4") || set.has("5");

  if (hasA && hasB) finalIds.push("200");
  else if (hasA) finalIds.push("201");
  else if (hasB) finalIds.push("202");

  if (hasA) finalIds.push("300");
  if (hasB) finalIds.push("301");

  return finalIds;
}

// ==========================================
// --- PHÂN HỆ: QUẢN LÝ FILE & SCAN UTILITIES ---
// ==========================================

const ROOT_FOLDER_ID = "1SmlwbdIfTTQAaGTl2sEtRU-KFEYmx9Xc";

function resolveScanProjectFolder_PL_(maHD) {
  let projectName = "DEFAULT";
  const match = String(maHD || "").match(/H[ĐÐD]TCXD\s*-\s*([^\/\s]+)/i);
  if (match) {
    projectName = match[1].trim().toUpperCase();
  }
  const rootFolder = DriveApp.getFolderById(IS_DEV_BACKEND ? "1qB2MDI_xhpEkoAEaOljSRTDuJKqtG3-6" : ROOT_FOLDER_ID);
  const folderIterator = rootFolder.getFoldersByName(projectName);
  if (folderIterator.hasNext()) {
    return { folder: folderIterator.next(), created: false };
  }
  return { folder: rootFolder.createFolder(projectName), created: true };
}

function appendScanLinkToSheet_PL_(maHD, fileId, fileName) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
  const lastRowLog = sheetLog.getLastRow();
  const dataE = sheetLog.getRange(1, 5, lastRowLog, 1).getValues().flat(); // Cột E (Mã HĐ)
  const targetIndex = dataE.findIndex(
    (val) =>
      val.toString().trim().toUpperCase() ===
      String(maHD || "")
        .trim()
        .toUpperCase()
  );

  if (targetIndex !== -1) {
    const cell = sheetLog.getRange(targetIndex + 1, 16); // Cột P (16 - LINK HĐ)
    SpreadsheetApp.flush();
    const currentVal = cell.getValue().toString();
    const newEntry = fileId + "|" + fileName;
    const newVal = currentVal && currentVal.trim() !== "" ? currentVal + ";;" + newEntry : newEntry;
    cell.setValue(newVal);
    SpreadsheetApp.flush();
  }
}

function uploadScanToDrive(base64Data, maHD, fileName) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const { folder: targetFolder } = resolveScanProjectFolder_PL_(maHD);

    let mimeType = "application/pdf";
    const lowerName = fileName.toLowerCase();
    if (lowerName.endsWith(".xlsx")) {
      mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else if (lowerName.endsWith(".xls")) {
      mimeType = "application/vnd.ms-excel";
    }

    const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), mimeType, fileName);
    const file = targetFolder.createFile(blob);

    // Bảo vệ file gốc: chỉ cho phép xem (VIEW), không cho phép chỉnh sửa/xóa trực tiếp trên Drive
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (shareErr) {
      console.warn("Bỏ qua cảnh báo setSharing trên file Scan: " + shareErr.message);
    }

    const fileId = file.getId();
    appendScanLinkToSheet_PL_(maHD, fileId, fileName);

    return { success: true, id: fileId, fileName: fileName };
  } catch (e) {
    return { success: false, error: e.toString() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Khởi tạo phiên Resumable Upload trực tiếp lên Drive cho file Scan > 20MB
 */
function getScanUploadSession_Backend(maHD, fileName, fileSize, mimeType, clientOrigin) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (!maHD || !fileName || !fileSize) {
      throw new Error("Thiếu thông tin hồ sơ hoặc tệp tin.");
    }
    if (Number(fileSize) > 30 * 1024 * 1024) {
      throw new Error("Dung lượng tệp vượt quá giới hạn tối đa 30MB.");
    }

    const { folder: targetFolder, created } = resolveScanProjectFolder_PL_(maHD);
    if (created) {
      SpreadsheetApp.flush();
      Utilities.sleep(1000);
    }

    const targetFolderId = targetFolder.getId();
    const apiURL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true";
    const headers = {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mimeType || "application/pdf",
      "X-Upload-Content-Length": String(fileSize)
    };
    if (clientOrigin) {
      headers["Origin"] = String(clientOrigin).trim();
    }

    const response = UrlFetchApp.fetch(apiURL, {
      method: "post",
      headers: headers,
      payload: JSON.stringify({ name: fileName, parents: [targetFolderId] }),
      muteHttpExceptions: true
    });

    if (response.getResponseCode() !== 200) {
      throw new Error("Drive từ chối phiên tải lên (" + response.getResponseCode() + "): " + response.getContentText());
    }

    const respHeaders = response.getHeaders();
    const uploadUrl = respHeaders["Location"] || respHeaders["location"];
    if (!uploadUrl) throw new Error("Không nhận được đường dẫn Resumable Upload.");

    return { success: true, uploadUrl: uploadUrl, targetFolderId: targetFolderId };
  } catch (e) {
    return { success: false, error: e.message || e.toString() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Hoàn tất upload file Scan > 20MB: xác nhận file trên Drive, set VIEW & ghi link vào Sheet
 */
function finalizeScanUpload_Backend(maHD, fileId, fileName, targetFolderId) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    let resolvedId = String(fileId || "").trim();

    if (!resolvedId && targetFolderId && fileName) {
      for (let attempt = 0; attempt < 2 && !resolvedId; attempt++) {
        if (attempt > 0) Utilities.sleep(1000);
        const folder = DriveApp.getFolderById(targetFolderId);
        assertDevDriveItem_Backend_(folder);
        const iter = folder.getFilesByName(fileName);
        let newestTime = 0;
        while (iter.hasNext()) {
          const f = iter.next();
          const created = f.getDateCreated() ? f.getDateCreated().getTime() : 0;
          if (!resolvedId || created >= newestTime) {
            newestTime = created;
            resolvedId = f.getId();
          }
        }
      }
    }

    if (!resolvedId) {
      throw new Error("Không tìm thấy tệp đã tải lên trên Google Drive.");
    }
    if (IS_DEV_BACKEND) assertDevDriveItem_Backend_(DriveApp.getFileById(resolvedId));

    try {
      DriveApp.getFileById(resolvedId).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (shareErr) {
      console.warn("Bỏ qua cảnh báo setSharing trên file Scan: " + shareErr.message);
    }

    appendScanLinkToSheet_PL_(maHD, resolvedId, fileName);
    return { success: true, id: resolvedId, fileName: fileName };
  } catch (e) {
    return { success: false, error: e.message || e.toString() };
  } finally {
    lock.releaseLock();
  }
}

function deleteContractRow_Backend(maHD) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const maClean = maHD.toString().trim().toUpperCase();
    let fileIds = [];

    // 1. XỬ LÝ TRÊN SỔ GỐC (Tìm mã tại cột E để lấy file ID tại cột P và xóa hàng)
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (sheetLog) {
      const lastRowLog = sheetLog.getLastRow();
      const dataE = sheetLog.getRange(1, 5, lastRowLog, 1).getValues();
      const dataP = sheetLog.getRange(1, 16, lastRowLog, 1).getValues(); // Cột P (Cột 16 - LINK HĐ)

      for (let j = dataE.length - 1; j >= 0; j--) {
        if (dataE[j][0].toString().trim().toUpperCase() === maClean && maClean !== "") {
          const scanData = (dataP[j][0] || "").toString();
          if (scanData.includes("|")) {
            scanData.split(";;").forEach((e) => {
              const fId = (e.split("|")[0] || "").trim();
              if (fId) fileIds.push(fId);
            });
          }
          // Xóa hàng sổ gốc
          sheetLog.deleteRow(j + 1);
          break;
        }
      }
    }

    // 2. DỌN DRIVE
    if (fileIds.length > 0) {
      fileIds.forEach((id) => {
        try {
          const file = DriveApp.getFileById(id);
          assertDevDriveItem_Backend_(file);
          file.setTrashed(true);
        } catch (e) {}
      });
    }

    SpreadsheetApp.flush();
    return true;
  } catch (e) {
    throw new Error("Lỗi Backend xóa Cột E: " + e.message);
  } finally {
    lock.releaseLock();
  }
}

function deleteScanFilePermanently(maHD, fileIdToDelete) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const cleanMaHD = String(maHD || "").trim();
    const cleanFileId = String(fileIdToDelete || "").trim();
    if (!cleanFileId || !cleanMaHD) throw new Error("Thông tin yêu cầu không hợp lệ.");
    if (IS_DEV_BACKEND) assertDevDriveItem_Backend_(DriveApp.getFileById(cleanFileId));

    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (!sheetLog) throw new Error("Không tìm thấy Sổ gốc!");

    const lastRowLog = sheetLog.getLastRow();
    if (lastRowLog < 1) throw new Error("Không tìm thấy hồ sơ hợp đồng tương ứng.");

    const dataE = sheetLog.getRange(1, 5, lastRowLog, 1).getValues();
    const dataP = sheetLog.getRange(1, 16, lastRowLog, 1).getValues(); // Cột P (16 - LINK HĐ)
    const normMa = (s) =>
      String(s || "")
        .normalize("NFC")
        .replace(/[\s\u00A0]+/g, " ")
        .trim()
        .toUpperCase();
    const compactMa = (s) =>
      String(s || "")
        .normalize("NFC")
        .replace(/[\s\u00A0]+/g, "")
        .toUpperCase();
    const targetNorm = normMa(cleanMaHD);
    const targetCompact = compactMa(cleanMaHD);

    const matchedRows = [];
    let hasMaHD = false;
    let firstMatchedEntry = null;

    // 1. Quét tất cả các dòng khớp mã HĐ (so khớp chuẩn và so khớp bỏ khoảng trắng) trên cột P (16)
    for (let i = 0; i < dataE.length; i++) {
      const rowMaRaw = dataE[i][0];
      const isMatch = normMa(rowMaRaw) === targetNorm || compactMa(rowMaRaw) === targetCompact;
      if (!isMatch) continue;

      hasMaHD = true;
      const valCell = String(dataP[i][0] || "");
      if (!valCell || !valCell.includes("|")) continue;
      const rowEntries = valCell.split(";;").filter(Boolean);
      const found = rowEntries.find((f) => f.split("|")[0].trim() === cleanFileId);
      if (found) {
        if (!firstMatchedEntry) firstMatchedEntry = found;
        matchedRows.push({ rowNum: i + 1, entries: rowEntries });
      }
    }

    // 2. Nếu không khớp theo mã HĐ, kiểm tra fileId thực chất nằm ở đâu trong Sổ gốc (không bao giờ xóa Drive nếu không tìm thấy)
    if (matchedRows.length === 0) {
      let foundAnywhereInSheet = false;
      let ownerMaHD = "";
      for (let i = 0; i < dataP.length; i++) {
        const valCell = String(dataP[i][0] || "");
        if (!valCell || !valCell.includes(cleanFileId)) continue;
        const rowEntries = valCell.split(";;").filter(Boolean);
        if (rowEntries.some((f) => f.split("|")[0].trim() === cleanFileId)) {
          foundAnywhereInSheet = true;
          ownerMaHD = String(dataE[i][0] || "").trim();
          break;
        }
      }

      if (!foundAnywhereInSheet) {
        return {
          success: false,
          alreadyMissingInSheet: true,
          error:
            'Không tìm thấy link file này trong cột P sheet "SO HDTCXD BCONS - NTP" (dữ liệu hiển thị bị cũ hoặc sai nguồn).'
        };
      }
      if (!hasMaHD) {
        throw new Error("Không tìm thấy hồ sơ hợp đồng tương ứng.");
      }
      throw new Error(
        `BẢO MẬT: File thuộc hồ sơ "${ownerMaHD || "(trống)"}", không thuộc "${cleanMaHD}", từ chối xóa!`
      );
    }

    const primaryRowNum = matchedRows[0].rowNum;
    const entryFileName = (firstMatchedEntry.split("|")[1] || "").trim();
    const rawDate = sheetLog.getRange(primaryRowNum, 2).getDisplayValue();

    // Xóa file [Số hóa] *.json và cập nhật Index_PL01 trước khi xóa file PDF gốc (vì cần đọc thư mục cha của PDF)
    deleteDigitizedJsonForFile_Viewer_(cleanFileId, entryFileName);
    removeFileFromPl01Index_Viewer_(cleanFileId, cleanMaHD, rawDate);

    // Sau khi xác thực hợp lệ mới thực hiện xóa vật lý file gốc trên Drive (Drive API v3 dùng .delete, fallback setTrashed)
    let driveDeleted = true;
    let driveError = "";
    try {
      if (Drive.Files && typeof Drive.Files.delete === "function") {
        Drive.Files.delete(cleanFileId, { supportsAllDrives: true });
      } else {
        DriveApp.getFileById(cleanFileId).setTrashed(true);
      }
    } catch (driveErr) {
      try {
        DriveApp.getFileById(cleanFileId).setTrashed(true);
      } catch (trashErr) {
        const msg = String(
          (trashErr && trashErr.message) || (driveErr && driveErr.message) || trashErr || driveErr || ""
        );
        if (/not found|no item with the given id/i.test(msg)) {
          driveDeleted = true;
        } else {
          driveDeleted = false;
          driveError = msg;
          console.warn("Không thể xóa/trash file trên Drive: " + msg);
        }
      }
    }

    // Gỡ link khỏi tất cả các dòng khớp mã HĐ có chứa cleanFileId tại cột P (16)
    matchedRows.forEach((rowInfo) => {
      const cell = sheetLog.getRange(rowInfo.rowNum, 16);
      const updatedFiles = rowInfo.entries.filter((f) => f.split("|")[0].trim() !== cleanFileId);
      if (updatedFiles.length > 0) {
        cell.setValue(updatedFiles.join(";;"));
      } else {
        cell.clearContent();
      }
    });

    SpreadsheetApp.flush();
    return { success: true, driveDeleted: driveDeleted, driveError: driveError };
  } catch (e) {
    return { success: false, error: e && e.message ? e.message : String(e) };
  } finally {
    lock.releaseLock();
  }
}

function optimizeDocSections(body, validSections) {
  const paragraphs = body.getParagraphs();
  let isDeleting = false;
  let currentBlock = [];
  let elementsToRemove = [];

  for (let i = 0; i < paragraphs.length; i++) {
    let p = paragraphs[i];
    let text = p.getText().trim();

    if (!isDeleting && text.includes("{")) {
      isDeleting = true;
      currentBlock = [p];
    } else if (isDeleting) {
      currentBlock.push(p);
    }

    if (isDeleting && text.includes("}")) {
      let match = text.match(/\}\s*(\d+)/);
      if (match && match[1]) {
        if (!validSections.has(match[1].toString())) {
          elementsToRemove.push(...currentBlock);
        }
      }
      isDeleting = false;
      currentBlock = [];
    }
  }

  elementsToRemove.forEach((el) => {
    try {
      el.removeFromParent();
    } catch (e) {}
  });

  body.replaceText("\\{", "");
  body.replaceText("\\}\\s*\\d+", "");
}

function markScanDigitized_PL(fileId) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (!fileId) return false;
    const targetId = fileId.toString().trim();
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (!sheetLog) return false;

    const lastRow = sheetLog.getLastRow();
    if (lastRow < 3) return false;

    const valuesP = sheetLog.getRange(3, 16, lastRow - 2, 1).getValues(); // Cột P (16 - LINK HĐ)
    let updated = false;

    for (let i = 0; i < valuesP.length; i++) {
      const raw = (valuesP[i][0] || "").toString().trim();
      if (!raw || !raw.includes(targetId + "|")) continue;

      const entries = raw.split(";;").filter(Boolean);
      let rowChanged = false;
      const newEntries = entries.map((entry) => {
        const parts = entry.split("|");
        if (parts[0].trim() === targetId && (parts[2] || "").trim() !== "1") {
          rowChanged = true;
          return `${parts[0].trim()}|${(parts[1] || "").trim()}|1`;
        }
        return entry;
      });

      if (rowChanged) {
        sheetLog.getRange(i + 3, 16).setValue(newEntries.join(";;"));
        updated = true;
      }
    }

    if (updated) SpreadsheetApp.flush();
    return updated;
  } catch (e) {
    console.warn("Lỗi markScanDigitized_PL: " + e.message);
    return false;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Ghi đè nội dung nhị phân PDF sạch lên đúng fileId gốc trên Drive (giữ nguyên ID & quyền chia sẻ)
 */
function overwritePdfFile_Backend(fileId, base64Data) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (!fileId || !base64Data) throw new Error("Thiếu fileId hoặc dữ liệu PDF.");

    const targetId = String(fileId).trim();
    if (IS_DEV_BACKEND) assertDevDriveItem_Backend_(DriveApp.getFileById(targetId));
    const ss = SpreadsheetApp.openById(SHEET_ID);

    // CHỐNG IDOR: Xác minh fileId có tồn tại trong hệ thống quản lý trước khi ghi đè
    let isPermitted = false;

    // 1. Kiểm tra trong Sổ Hợp Đồng (Cột P - LINK HĐ)
    const sheetLog = ss.getSheetByName("SO HDTCXD BCONS - NTP");
    if (sheetLog && sheetLog.getLastRow() >= 3) {
      const scans = sheetLog
        .getRange(3, 16, sheetLog.getLastRow() - 2, 1)
        .getValues()
        .flat();
      if (scans.some((v) => v && String(v).includes(targetId + "|"))) {
        isPermitted = true;
      }
    }

    // 2. Kiểm tra trong Drawing_Log (Cột B) hoặc Supabase nếu chưa thấy ở Sổ HĐ
    if (!isPermitted) {
      if (isSupabaseDbEnabled_()) {
        if (sbDrawingExists_(targetId)) {
          isPermitted = true;
        }
      } else {
        const drawSheet = ss.getSheetByName("Drawing_Log");
        if (drawSheet && drawSheet.getLastRow() >= 2) {
          const drawFiles = drawSheet
            .getRange(2, 2, drawSheet.getLastRow() - 1, 1)
            .getValues()
            .flat();
          if (drawFiles.some((v) => v && String(v).trim() === targetId)) {
            isPermitted = true;
          }
        }
      }
    }

    if (!isPermitted) {
      throw new Error("BẢO MẬT: Tệp tin không thuộc phạm vi hồ sơ được quản lý!");
    }

    const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), "application/pdf");
    Drive.Files.update({}, targetId, blob, { supportsAllDrives: true });
    return { success: true };
  } catch (e) {
    throw new Error("Không thể ghi đè file PDF trên Drive: " + e.message);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Khởi tạo phiên Resumable PATCH dùng 1 lần để Client ghi đè trực tiếp PDF sạch lên Drive
 * (Không lộ OAuth Token + Kiểm tra IDOR siêu tốc bằng Sheets REST API)
 */
function getPdfOverwriteSession_Backend(fileId, fileSize, clientOrigin) {
  try {
    if (!fileId || !fileSize) throw new Error("Thiếu fileId hoặc kích thước tệp.");
    const targetId = String(fileId).trim();
    if (IS_DEV_BACKEND) assertDevDriveItem_Backend_(DriveApp.getFileById(targetId));

    // 1. CHỐNG IDOR SIÊU TỐC (~150ms) qua Google Sheets REST API v4 / Supabase
    const useSbDb = isSupabaseDbEnabled_();
    const resSheets = Sheets.Spreadsheets.Values.batchGet(SHEET_ID, {
      ranges: useSbDb ? ["SO HDTCXD BCONS - NTP!P3:P"] : ["SO HDTCXD BCONS - NTP!P3:P", "Drawing_Log!B2:B"]
    });
    const ranges = resSheets.valueRanges || [];
    const scanRows = (ranges[0]?.values || []).flat();
    const drawRows = useSbDb ? [] : (ranges[1]?.values || []).flat();

    let isPermitted =
      scanRows.some((v) => v && String(v).includes(targetId + "|")) ||
      drawRows.some((v) => v && String(v).trim() === targetId);

    if (!isPermitted && useSbDb) {
      isPermitted = sbDrawingExists_(targetId);
    }

    if (!isPermitted) {
      throw new Error("BẢO MẬT: Tệp tin không thuộc phạm vi hồ sơ được quản lý!");
    }

    // 2. Xin phiên Resumable PATCH chỉ áp dụng cho đúng targetId
    const apiURL = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(targetId)}?uploadType=resumable&supportsAllDrives=true`;
    const headers = {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "application/pdf",
      "X-Upload-Content-Length": String(fileSize)
    };
    if (clientOrigin) {
      headers["Origin"] = String(clientOrigin).trim();
    }

    const response = UrlFetchApp.fetch(apiURL, {
      method: "patch",
      headers: headers,
      payload: "{}",
      muteHttpExceptions: true
    });

    if (response.getResponseCode() !== 200) {
      throw new Error("Drive từ chối phiên ghi đè (" + response.getResponseCode() + "): " + response.getContentText());
    }

    const respHeaders = response.getHeaders();
    const uploadUrl = respHeaders["Location"] || respHeaders["location"];
    if (!uploadUrl) throw new Error("Không nhận được đường dẫn Resumable PATCH.");

    return { success: true, uploadUrl: uploadUrl };
  } catch (e) {
    throw new Error("Lỗi khởi tạo phiên ghi đè PDF: " + e.message);
  }
}
