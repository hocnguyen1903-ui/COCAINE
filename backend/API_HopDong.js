// =========================================================================
// 3. LOGIC XUẤT FILE HỢP ĐỒNG GỐC (HDTCXD) & THÔNG BÁO KẾT QUẢ (TBKQ)
// =========================================================================

// ==========================================
// --- NHÓM HÀM HỖ TRỢ DÙNG CHUNG (HELPERS) ---
// ==========================================

function extractYearFromDateString(dateStr) {
  if (!dateStr) return new Date().getFullYear().toString();
  const match = dateStr.match(/\b(20\d{2})\b/);
  if (match) return match[1];
  return new Date().getFullYear().toString();
}

function getNextRowAfterLastData_SO(sheet, startRow, colB, colE) {
  const lastRow = sheet.getLastRow();
  if (lastRow < startRow) return startRow;
  const minCol = Math.min(colB, colE);
  const maxCol = Math.max(colB, colE);
  const values = sheet.getRange(startRow, minCol, lastRow - startRow + 1, maxCol - minCol + 1).getValues();
  const idxB = colB - minCol;
  const idxE = colE - minCol;

  let lastDataRowOffset = -1;
  for (let i = 0; i < values.length; i++) {
    const valB = values[i][idxB].toString().trim();
    const valE = values[i][idxE].toString().trim();
    if (valB !== "" || valE !== "") {
      lastDataRowOffset = i;
    }
  }
  return lastDataRowOffset === -1 ? startRow : startRow + lastDataRowOffset + 1;
}

function getContractTemplateId_HD(type) {
  const ids = {
    BCONS: "1DghIQwP3P5YmsHPKjyw1Uw1ZnOskLKAN3yR18TAgkZM",
    DBCONS: "1gQ1RqteS09IURX4O63KcQZ1BbpHMBMiEtD7jtO31l3Y",
    CTYA: "13Qlnya4asZuC4S4DAcZ4Fd4GVVsd4Te_QHk6TjjCbZQ"
  };
  const key = String(type || "")
    .trim()
    .toUpperCase();
  return ids[key] || ids[type];
}

function createExportedDocCopy_(templateId, name, folderErrMsg, copyErrMsg) {
  let destinationFolder;
  try {
    destinationFolder = DriveApp.getFolderById(EXPORT_FOLDER_ID);
  } catch (e) {
    throw new Error(folderErrMsg || "Tài khoản không có quyền truy cập Thư mục xuất file (EXPORT_FOLDER_ID).");
  }

  try {
    return DriveApp.getFileById(templateId).makeCopy(name, destinationFolder);
  } catch (e) {
    throw new Error((copyErrMsg || "Không thể nhân bản File Mẫu: ") + e.message);
  }
}

function replaceDocPlaceholders_(body, placeholders, values) {
  const bodyText = body.getText();
  for (let i = 0; i < placeholders.length; i++) {
    const rawKey = placeholders[i];
    if (!rawKey) continue;
    const key = rawKey.trim();
    if (!key.startsWith("[") || bodyText.indexOf(key) === -1) continue;
    body.replaceText(escapeSpecialChars(key), values[i] || "");
  }
}

function escapeSpecialChars(s) {
  return s.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
}

// ==========================================
// --- PHÂN HỆ: HỢP ĐỒNG GỐC (HDTCXD) ---
// ==========================================

function getLatestContractNumber_HD(targetYear, ss) {
  const year = String(targetYear || new Date().getFullYear()).trim();
  const spreadsheet = ss || SpreadsheetApp.openById(SHEET_ID);
  const sheet = spreadsheet.getSheetByName("SO HDTCXD BCONS - NTP");
  if (!sheet) return "00";
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return "00";

  // Đọc Cột B (Ngày ký) đến Cột E (Số HĐ): data[i][0] = Cột B, data[i][3] = Cột E
  const data = sheet.getRange(3, 2, lastRow - 2, 4).getDisplayValues();
  let maxStt = 0;

  for (let i = 0; i < data.length; i++) {
    const strDate = (data[i][0] || "").toString().trim();
    const valHD = (data[i][3] || "").toString().replace(/\s+/g, "");

    // Chỉ bắt HĐ gốc dạng "STT/YYYY/..." hoặc "STT/..." (tự động loại các dòng "PLxx - ...")
    const match = valHD.match(/^(\d+)\/(?:(\d{4})\/)?/);
    if (!match) continue;

    const stt = parseInt(match[1], 10);
    const stringYear = match[2];
    const isSameYear = stringYear ? stringYear === year : strDate.includes(year);

    if (isSameYear && stt > maxStt) {
      maxStt = stt;
    }
  }

  return String(maxStt).padStart(2, "0");
}

function handleFullExportProcess_HD(formData) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    var targetYear = extractYearFromDateString(formData.date);
    var extractedField2 = formData.field2.includes(" | ") ? formData.field2.split(" | ")[0].trim() : formData.field2;
    var extractedField3 = formData.field3.includes(" | ") ? formData.field3.split(" | ")[0].trim() : formData.field3;

    // Đưa ra ngoài để dùng chung cho cả Hợp đồng gốc và Dự thảo
    var packageNameRaw = formData.field0.includes("|") ? formData.field0.split("|")[1].trim() : formData.field0;

    if (!formData.draftContract) {
      var lastNumber = getLatestContractNumber_HD(targetYear, ss);
      var nextNo = String(parseInt(lastNumber, 10) + 1).padStart(2, "0");

      formData.field8 = `${nextNo}/${targetYear}/HĐTCXD-${extractedField2}/${formData.location}-${extractedField3}`;

      var packageName = packageNameRaw
        .toUpperCase()
        .replace(/[^A-Z0-9\sĐƯÁÀẢÃẠÂẤẦẨẪẬĂẮẰẲẴẶÉÈẺẼẸÊẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÚÙỦŨỤƯỨỪỬỮỰÝỲỶỸỴ]/g, "");
      formData.fileName = `${extractedField2}_${nextNo}_${targetYear}_${packageName}_${extractedField3}`;
    } else {
      formData.field8 = `.../${targetYear}/HĐTCXD-${extractedField2}/${formData.location}-${extractedField3}`;
      // Cấu trúc mới: Mã dự án_Dự thảo hợp đồng_Tên viết tắt của gói thầu
      formData.fileName = `${extractedField2}_Dự thảo hợp đồng_${packageNameRaw}`;
    }

    return writeToSheetAndExportDoc_HD(formData, ss);
  } catch (e) {
    throw new Error(e.message);
  } finally {
    lock.releaseLock();
  }
}

function writeToSheetAndExportDoc_HD(data, ss) {
  try {
    const spreadsheet = ss || SpreadsheetApp.openById(SHEET_ID);
    let placeholders = [];
    let allRow3Displays = [];
    let validSections = new Set();
    let logRowValues = null;

    if (isSupabaseCalcEnabled_()) {
      const calcRes = callEdgeFunction_("calc-hdtcxd", data);
      placeholders = (calcRes && calcRes.placeholders) || [];
      allRow3Displays = (calcRes && calcRes.values) || [];
      validSections = new Set(
        ((calcRes && calcRes.validSections) || []).map((v) => (v ? v.toString().trim() : null)).filter(Boolean)
      );
      const lr = (calcRes && calcRes.logRow) || {};
      if (!data.draftContract) {
        const jValue = getCurrentStaffName();
        logRowValues = [
          [
            lr.dateStr || "",
            lr.progress || "",
            "",
            data.field8,
            "",
            lr.projectCode || "",
            lr.contractorUpper || "",
            lr.packageUpper || "",
            jValue,
            lr.contractVal !== undefined ? lr.contractVal : "",
            lr.warranty || "",
            "",
            "",
            "",
            "",
            lr.tickQ || "",
            lr.tickR || "",
            lr.tickS || ""
          ]
        ];
      }
    } else {
      const sourceSheet = spreadsheet.getSheetByName("HDTCXD");
      if (!sourceSheet) throw new Error("Không tìm thấy sheet HDTCXD.");

      // 1. GHI SHEET MỒI
      const inputValues = [
        [
          data.location || "",
          data.date || "",
          data.field8 || "",
          data.field2 || "",
          data.field0 || "",
          data.field4 || "",
          data.field6 || "",
          data.field5 || "",
          data.field7 || "",
          data.field3 || "",
          data.field1 || ""
        ]
      ];
      sourceSheet.getRange("A3:K3").setValues(inputValues);

      const radioValues = [[data.radioOption2 || "", data.pl01 || "", data.radioOption || ""]];
      sourceSheet.getRange("BH4:BJ4").setValues(radioValues);

      const isPlaceholderContractor = (data.field3 || "").toString().trim() === "... | Công ty ...";
      const contractVal = parseVndNumber_PL_(data.field4);
      const advancePct = parseVndNumber_PL_(data.field5);
      const advanceVal = Math.round((contractVal * advancePct) / 100);
      const hasContractVal = (data.field4 || "").toString().trim() !== "";
      const valX3 = isPlaceholderContractor
        ? "Bằng chữ: ... đồng./."
        : hasContractVal
          ? numberToVndWords_PL_(contractVal)
          : "";
      const valY3 = isPlaceholderContractor ? "..." : advanceVal;
      const valZ3 = isPlaceholderContractor
        ? "Bằng chữ: ... đồng./."
        : advanceVal !== 0
          ? numberToVndWords_PL_(advanceVal)
          : "";
      sourceSheet.getRange("X3:Z3").setValues([[valX3, valY3, valZ3]]);

      SpreadsheetApp.flush();

      const lastCol = sourceSheet.getLastColumn();
      const allRow3Values = sourceSheet.getRange(3, 1, 1, lastCol).getValues()[0];
      const batchDisplay = sourceSheet.getRange(2, 1, 2, lastCol).getDisplayValues();
      placeholders = batchDisplay[0];
      allRow3Displays = batchDisplay[1];

      const sectionData = allRow3Values.slice(54, 76);
      validSections = new Set(sectionData.map((v) => (v ? v.toString().trim() : null)).filter(Boolean));

      if (!data.draftContract) {
        const jValue = getCurrentStaffName();
        const valH3 = allRow3Values[7];
        const valBI3 = allRow3Values[60];
        const valBJ3 = allRow3Values[61];

        const tickQ = valH3 !== "" && valH3 !== 0 && valH3 !== "0" ? "x" : "";
        const tickR = valBI3 == 303 ? "x" : "";
        const tickS = valBJ3 == 309 ? "x" : "";

        logRowValues = [
          [
            allRow3Values[49],
            allRow3Values[8],
            "",
            data.field8,
            "",
            allRow3Values[45],
            allRow3Values[21],
            allRow3Values[26],
            jValue,
            allRow3Values[5],
            allRow3Values[6],
            "",
            "",
            "",
            "",
            tickQ,
            tickR,
            tickS // Cột O (Bàn giao), P (Scan File), Q, R, S
          ]
        ];
      }
    }

    // 2. GHI SỔ THEO DÕI (SO HDTCXD BCONS - NTP)
    if (!data.draftContract && logRowValues) {
      const targetSheet = spreadsheet.getSheetByName("SO HDTCXD BCONS - NTP");
      const targetRow = getNextRowAfterLastData_SO(targetSheet, 3, 2, 5);
      targetSheet.getRange(targetRow, 2, 1, 18).setValues(logRowValues);
    }

    // 3. TẠO VÀ XỬ LÝ DOCS (Xóa đoạn thừa trước, chỉ replaceText placeholder còn trong văn bản)
    const docTemplateId = getContractTemplateId_HD(data.location);
    if (!docTemplateId) throw new Error("Không tìm thấy mẫu hợp đồng: " + data.location);

    const copiedFile = createExportedDocCopy_(
      docTemplateId,
      data.fileName,
      "Tài khoản không có quyền truy cập Thư mục xuất file (EXPORT_FOLDER_ID).",
      "Không thể nhân bản File Mẫu Hợp đồng. Kiểm tra quyền truy cập Template: "
    );
    const doc = DocumentApp.openById(copiedFile.getId());
    const body = doc.getBody();

    optimizeDocSections(body, validSections);

    replaceDocPlaceholders_(body, placeholders, allRow3Displays);

    doc.saveAndClose();

    return { link: copiedFile.getUrl() };
  } catch (error) {
    throw new Error("Hệ thống không thể xuất file: " + error.message);
  }
}

// ==========================================
// --- PHÂN HỆ: THÔNG BÁO KẾT QUẢ (TBKQ) ---
// ==========================================

function getLatestContractNumber_TB(targetYear, ss) {
  const year = String(targetYear || new Date().getFullYear()).trim();
  const spreadsheet = ss || SpreadsheetApp.openById(SHEET_ID);
  const sheet = spreadsheet.getSheetByName(SHEET_NAME_SO_TB);
  if (!sheet) return "00";
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) return "00";

  // SỬ DỤNG getDisplayValues() ĐỂ ÉP ĐỌC ĐÚNG CHUỖI KÝ TỰ HIỂN THỊ (TRÁNH LỖI ĐỊNH DẠNG DATE)
  const data = sheet.getRange(3, 2, lastRow - 2, 2).getDisplayValues();
  let maxStt = 0;

  for (let i = 0; i < data.length; i++) {
    const strDate = (data[i][0] || "").toString().trim(); // Ví dụ: "24/11/2026"
    const valCV = (data[i][1] || "").toString().replace(/\s+/g, ""); // Ví dụ: "115/TB/..."

    // Bắt số thứ tự ở ngay đầu chuỗi (Ví dụ: lấy "115" từ "115/TB/...")
    const match = valCV.match(/^(\d+)\//);
    if (!match) continue;
    const stt = parseInt(match[1], 10);

    let isSameYear = false;

    // ƯU TIÊN 1: Kiểm tra xem trong mã có chứa số năm không (Ví dụ bắt "2026" từ "112/2026/TB/...")
    const yearMatchInCV = valCV.match(/^\d+\/(\d{4})\//);

    if (yearMatchInCV) {
      // Nếu có năm trong mã số, bắt buộc phải khớp với năm mục tiêu (year)
      isSameYear = yearMatchInCV[1] === year;
    } else {
      // ƯU TIÊN 2: Nếu mã số KHÔNG có năm (Ví dụ: "115/TB/..."), đối chiếu với cột Ngày ký
      isSameYear = strDate.includes(year);
    }

    // Nếu dòng này thuộc đúng năm mục tiêu, so sánh để tìm số lớn nhất
    if (isSameYear && stt > maxStt) {
      maxStt = stt;
    }
  }

  return String(maxStt).padStart(2, "0");
}

function handleFullExportProcess_TB(formData) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const targetYear = extractYearFromDateString(formData.date);
    const lastNumber = getLatestContractNumber_TB(targetYear, ss);
    const nextNo = String(parseInt(lastNumber, 10) + 1).padStart(2, "0");

    formData.field6 = `${nextNo}/${targetYear}/TB/KĐT-BCONS`;

    // Tách Mã dự án và Tên viết tắt gói thầu
    const projectName = formData.field1.includes(" | ")
      ? formData.field1.split(" | ")[0].trim()
      : formData.field1.trim();
    const packageNameRaw = formData.field0.includes("|")
      ? formData.field0.split("|")[1].trim()
      : formData.field0.trim();

    // Cấu trúc mới: Mã dự án_TBKQGT_Tên viết tắt gói thầu
    formData.fileName = `${projectName}_TBKQGT_${packageNameRaw}`;

    return writeToSheetAndExportDoc_TB(formData, ss);
  } catch (e) {
    throw new Error(e.message);
  } finally {
    lock.releaseLock();
  }
}

function writeToSheetAndExportDoc_TB(data, ss) {
  try {
    const spreadsheet = ss || SpreadsheetApp.openById(SHEET_ID);
    let placeholders = [];
    let rowValues = [];
    let validSections = new Set();
    let logDateStr = "";
    let combinedProjects = "";
    let logContent = "";

    if (isSupabaseCalcEnabled_()) {
      const calcRes = callEdgeFunction_("calc-tbkqtt", data);
      placeholders = (calcRes && calcRes.placeholders) || [];
      rowValues = (calcRes && calcRes.values) || [];
      validSections = new Set(
        ((calcRes && calcRes.validSections) || []).map((v) => (v ? v.toString().trim() : null)).filter(Boolean)
      );
      const lr = (calcRes && calcRes.logRow) || {};
      logDateStr = lr.dateStr || "";
      combinedProjects = lr.combinedProjects || "";
      logContent = lr.logContent || "";
    } else {
      const sourceSheet = spreadsheet.getSheetByName(SHEET_NAME_TBKQ);

      sourceSheet
        .getRange("A3:I3")
        .setValues([
          [
            data.location,
            data.date,
            data.field6,
            data.field1,
            data.field2,
            data.field3,
            data.field0,
            data.field4,
            data.field5
          ]
        ]);

      sourceSheet.getRange("K3").setValue(data.fieldPkgName);

      SpreadsheetApp.flush();

      const lastCol = sourceSheet.getLastColumn();
      const batchData = sourceSheet.getRange(2, 2, 2, lastCol - 1).getDisplayValues();
      placeholders = batchData[0];
      rowValues = batchData[1];

      logDateStr = rowValues[13];
      combinedProjects = [rowValues[15], rowValues[18], rowValues[21]].filter(Boolean).join(", ");
      logContent = "TB TRÚNG THẦU + THƯ CẢM ƠN VÀ THÔNG BÁO KẾT QUẢ GÓI THẦU: " + rowValues[8];

      const validSectionsArray = rowValues
        .slice(24, 28)
        .map((v) => (v ? v.toString().trim() : null))
        .filter(Boolean);
      validSections = new Set(validSectionsArray);
    }

    // GHI SỔ THEO DÕI (SO THONG BAO)
    const targetSheet = spreadsheet.getSheetByName(SHEET_NAME_SO_TB);
    const targetRow = getNextRowAfterLastData_SO(targetSheet, 3, 2, 3);
    const sender = getCurrentStaffName();

    targetSheet
      .getRange(targetRow, 2, 1, 5)
      .setValues([[logDateStr, data.field6, combinedProjects, logContent, sender]]);

    // TẠO VÀ XỬ LÝ DOCS
    const docTemplateId = "1oyp4fMSu-AJuLY6Dvb7zZX6R1FjYLDreLBaoOsEDhEc";
    const copiedFile = createExportedDocCopy_(
      docTemplateId,
      data.fileName,
      "Tài khoản không có quyền chỉnh sửa Thư mục đích (EXPORT_FOLDER).",
      "Không thể nhân bản File Mẫu Thông báo. Kiểm tra lại quyền truy cập: "
    );

    const doc = DocumentApp.openById(copiedFile.getId());
    const body = doc.getBody();

    if (validSections.size > 0) {
      optimizeDocSections(body, validSections);
    }

    replaceDocPlaceholders_(body, placeholders, rowValues);

    doc.saveAndClose();
    return { link: copiedFile.getUrl() };
  } catch (e) {
    throw new Error("Lỗi Backend TBKQ: " + e.message);
  }
}
