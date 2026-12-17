// =========================================================================
// CẦU NỐI GOOGLE APPS SCRIPT <-> SUPABASE (POSTGRES REST & EDGE FUNCTIONS)
// =========================================================================

/**
 * Đọc cấu hình Supabase và cờ kích hoạt từ Script Properties.
 */
function getSupabaseConfig_() {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty("SUPABASE_URL") || "").trim().replace(/\/+$/, "");
  const serviceRoleKey = (props.getProperty("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const edgeRaw = (props.getProperty("SUPABASE_EDGE_BASE_URL") || "").trim().replace(/\/+$/, "");
  const edgeBaseUrl = edgeRaw || (url ? url + "/functions/v1" : "");
  const internalApiKey = (props.getProperty("INTERNAL_API_KEY") || "").trim();

  return {
    url: url,
    serviceRoleKey: serviceRoleKey,
    edgeBaseUrl: edgeBaseUrl,
    internalApiKey: internalApiKey,
    useDb: (props.getProperty("USE_SUPABASE_DB") || "").trim().toLowerCase() === "true",
    useCalc: (props.getProperty("USE_SUPABASE_CALC") || "").trim().toLowerCase() === "true"
  };
}

function isSupabaseDbEnabled_() {
  // DEV ghi user, bản vẽ và công việc vào Sheet TEST khi chưa có Supabase riêng.
  if (IS_DEV_BACKEND) return false;
  const cfg = getSupabaseConfig_();
  return Boolean(cfg.useDb && cfg.url && cfg.serviceRoleKey);
}

function isSupabaseCalcEnabled_() {
  if (IS_DEV_BACKEND) return true;
  const cfg = getSupabaseConfig_();
  return Boolean(cfg.useCalc && cfg.edgeBaseUrl && cfg.internalApiKey);
}

function readDevCalculationRanges_(ranges, valueRenderOption, sheetId = SHEET_ID) {
  const result = Sheets.Spreadsheets.Values.batchGet(sheetId, {
    ranges: ranges,
    valueRenderOption: valueRenderOption,
    dateTimeRenderOption: "FORMATTED_STRING"
  });
  return (result.valueRanges || []).map((range) => range.values || []);
}

function calculateInDev_Backend_(fnName, payload, listSheetId = SHEET_ID) {
  // gdp.js đóng gói các hàm tính dùng chung khi deploy DEV.
  if (typeof KEN_DEV_CALCULATORS === "undefined") throw new Error("DEV chưa được deploy kèm bộ tính toán.");
  const calculators = KEN_DEV_CALCULATORS;
  const input = payload || {};
  switch (fnName) {
    case "calc-contracts-summary": {
      const isExport = input.mode === "export";
      const ranges = ["SO HDTCXD BCONS - NTP!B4:S"];
      if (isExport) ranges.push("DATABCONS!A3:B");
      const [contracts = [], projects = []] = readDevCalculationRanges_(
        ranges,
        "UNFORMATTED_VALUE",
        isExport ? SHEET_ID : listSheetId
      );
      const { buildSummaryRows, buildField0List, buildExportPayload } = calculators.summary;
      const rows = buildSummaryRows(contracts);
      if (isExport) {
        const filter = Array.isArray(input.filteredA) ? input.filteredA : [];
        const exported = buildExportPayload(
          rows,
          projects,
          filter,
          Boolean(input.groupByProject),
          Boolean(input.contractsOnly)
        );
        return { ok: true, ...exported };
      }
      return { ok: true, field0: buildField0List(rows) };
    }
    case "calc-hdtcxd": {
      const [contractors = [], projects = [], packages = []] = readDevCalculationRanges_(
        ["DATANTP!C3:Q", "DATABCONS!A2:AB", "DATAGOITHAU!A3:T"],
        "FORMATTED_VALUE"
      );
      return { ok: true, ...calculators.hdtcxd.computeHdtcxdPayload(input, contractors, projects, packages) };
    }
    case "calc-tbkqtt": {
      const [projects = []] = readDevCalculationRanges_(["DATABCONS!A2:W"], "FORMATTED_VALUE");
      return { ok: true, ...calculators.tbkqtt.computeTbkqttPayload(input, projects) };
    }
    case "calc-plhd": {
      const [contracts = []] = readDevCalculationRanges_(["SO HDTCXD BCONS - NTP!B4:M"], "UNFORMATTED_VALUE");
      const [contractors = [], projects = []] = readDevCalculationRanges_(
        ["DATANTP!C5:Q", "DATABCONS!A3:AA"],
        "FORMATTED_VALUE"
      );
      const { computePlhdPayload, FALLBACK_SIGNERS } = calculators.plhd;
      return { ok: true, ...computePlhdPayload(input, contracts, contractors, projects, FALLBACK_SIGNERS) };
    }
    default:
      throw new Error("DEV chưa có bộ tính toán cho " + fnName + ".");
  }
}

/**
 * Chuẩn hóa queryParams (chuỗi hoặc object) thành query string.
 */
function buildSupabaseQueryString_(queryParams) {
  if (!queryParams) return "";
  if (typeof queryParams === "string") {
    return queryParams.replace(/^\?/, "");
  }
  const parts = [];
  for (const key in queryParams) {
    if (!Object.prototype.hasOwnProperty.call(queryParams, key)) continue;
    const val = queryParams[key];
    if (val === undefined || val === null) continue;
    parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(val)));
  }
  return parts.join("&");
}

/**
 * Gọi Supabase PostgREST (/rest/v1/...) bằng Service Role Key.
 */
function callSupabaseRest_(tablePath, method, payload, queryParams, extraHeaders) {
  if (IS_DEV_BACKEND) throw new Error("DEV đang sử dụng Sheet TEST cho dữ liệu ứng dụng.");
  const cfg = getSupabaseConfig_();
  if (!cfg.url || !cfg.serviceRoleKey) {
    throw new Error("Chưa cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY trong Script Properties.");
  }

  const cleanPath = String(tablePath || "").replace(/^\/+/, "");
  const qs = buildSupabaseQueryString_(queryParams);
  const endpoint = cfg.url + "/rest/v1/" + cleanPath + (qs ? "?" + qs : "");

  const headers = {
    apikey: cfg.serviceRoleKey,
    "Content-Type": "application/json"
  };
  if (cfg.serviceRoleKey.indexOf("eyJ") === 0) {
    headers["Authorization"] = "Bearer " + cfg.serviceRoleKey;
  }
  if (extraHeaders) {
    for (const k in extraHeaders) {
      if (Object.prototype.hasOwnProperty.call(extraHeaders, k)) {
        headers[k] = extraHeaders[k];
      }
    }
  }

  const httpMethod = String(method || "get").toLowerCase();
  const options = {
    method: httpMethod,
    headers: headers,
    muteHttpExceptions: true
  };
  if (payload !== undefined && payload !== null && httpMethod !== "get" && httpMethod !== "head") {
    options.payload = typeof payload === "string" ? payload : JSON.stringify(payload);
  }

  const res = UrlFetchApp.fetch(endpoint, options);
  const code = res.getResponseCode();
  const text = res.getContentText() || "";

  let parsed = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      if (code >= 400) {
        throw new Error("Supabase REST lỗi (" + code + "): " + text.slice(0, 300));
      }
      return text;
    }
  }

  if (code >= 400) {
    const errMsg =
      (parsed && (parsed.message || parsed.error_description || parsed.error)) || text.slice(0, 300) || "HTTP " + code;
    throw new Error("Supabase REST lỗi (" + code + "): " + errMsg);
  }

  return parsed;
}

/**
 * Gọi Supabase Edge Function (/functions/v1/<fnName>) với xác thực x-internal-key.
 */
function callEdgeFunction_(fnName, payload) {
  if (IS_DEV_BACKEND) return calculateInDev_Backend_(fnName, payload);
  const cfg = getSupabaseConfig_();
  if (!cfg.edgeBaseUrl || !cfg.internalApiKey) {
    throw new Error("Chưa cấu hình SUPABASE_EDGE_BASE_URL hoặc INTERNAL_API_KEY trong Script Properties.");
  }

  const cleanFn = String(fnName || "").replace(/^\/+/, "");
  const endpoint = cfg.edgeBaseUrl + "/" + cleanFn;

  const headers = {
    "Content-Type": "application/json",
    "x-internal-key": cfg.internalApiKey
  };
  if (cfg.serviceRoleKey) {
    headers["apikey"] = cfg.serviceRoleKey;
    if (cfg.serviceRoleKey.indexOf("eyJ") === 0) {
      headers["Authorization"] = "Bearer " + cfg.serviceRoleKey;
    }
  }

  const res = UrlFetchApp.fetch(endpoint, {
    method: "post",
    headers: headers,
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  const text = res.getContentText() || "";

  let parsed = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new Error(
        "Edge Function '" + cleanFn + "' trả phản hồi không hợp lệ (" + code + "): " + text.slice(0, 300)
      );
    }
  }

  if (code >= 400) {
    const detail =
      (parsed && (parsed.error || parsed.message || (parsed.sheets && parsed.sheets.error))) ||
      text.slice(0, 300) ||
      "HTTP " + code;
    throw new Error("Edge Function '" + cleanFn + "' lỗi (" + code + "): " + detail);
  }

  return parsed;
}

/**
 * Hàm kiểm thử nhanh trong GAS Editor: kiểm tra kết nối Supabase + Google Sheets API v4.
 */
function testSupabaseConnection() {
  const result = callEdgeFunction_("health", { checkSheets: true });
  console.log("[Supabase Health OK] " + JSON.stringify(result));
  return result;
}

// =========================================================================
// PHASE 1 HELPERS: USERS, DRAWINGS, TASKS & MIGRATION
// =========================================================================

function sbQuoteInFilter_(values) {
  return (
    "in.(" +
    values
      .map(function (v) {
        return '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
      })
      .join(",") +
    ")"
  );
}

function sbFetchAll_(tablePath, baseQueryParams) {
  const pageSize = 1000;
  let offset = 0;
  const allRows = [];

  while (true) {
    const query = Object.assign({}, baseQueryParams || {}, {
      limit: pageSize,
      offset: offset
    });
    const batch = callSupabaseRest_(tablePath, "get", null, query) || [];
    for (let i = 0; i < batch.length; i++) {
      allRows.push(batch[i]);
    }
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

function sbUpsertChunked_(tablePath, onConflict, rows, chunkSize) {
  if (!rows || rows.length === 0) return;
  const size = chunkSize || 200;
  const query = onConflict ? { on_conflict: onConflict } : null;
  const prefer = onConflict ? "resolution=merge-duplicates,return=minimal" : "return=minimal";

  for (let i = 0; i < rows.length; i += size) {
    const slice = rows.slice(i, i + size);
    callSupabaseRest_(tablePath, "post", slice, query, { Prefer: prefer });
  }
}

function sbDeleteByIdsChunked_(tablePath, idColumn, ids, chunkSize) {
  if (!ids || ids.length === 0) return;
  const size = chunkSize || 50;
  for (let i = 0; i < ids.length; i += size) {
    const slice = ids.slice(i, i + size);
    const query = {};
    query[idColumn] = sbQuoteInFilter_(slice);
    callSupabaseRest_(tablePath, "delete", null, query, { Prefer: "return=minimal" });
  }
}

// --- USERS ---

function sbGetUserByEmail_(email) {
  const targetMail = (email || "").toString().toLowerCase().trim();
  if (!targetMail) return null;
  const rows = callSupabaseRest_("users", "get", null, {
    email: "eq." + targetMail,
    select: "email,name,pass_hash,status,role",
    limit: 1
  });
  return rows && rows.length > 0 ? rows[0] : null;
}

function sbGetUserByName_(name) {
  const targetName = (name || "").toString().toUpperCase().trim();
  if (!targetName) return null;
  const rows = callSupabaseRest_("users", "get", null, {
    name: "eq." + targetName,
    select: "email,name",
    limit: 1
  });
  return rows && rows.length > 0 ? rows[0] : null;
}

function sbGetPendingUsers_() {
  const rows = sbFetchAll_("users", {
    status: "eq.PENDING",
    select: "email,name",
    order: "created_at.asc"
  });
  return rows.map(function (r) {
    return {
      mail: (r.email || "").toString().toLowerCase().trim(),
      name: (r.name || "").toString().toUpperCase().trim()
    };
  });
}

function sbCreateUser_(email, name, passHash) {
  return callSupabaseRest_(
    "users",
    "post",
    {
      email: (email || "").toString().toLowerCase().trim(),
      name: (name || "").toString().toUpperCase().trim(),
      pass_hash: String(passHash || ""),
      status: "PENDING",
      role: "USER"
    },
    null,
    { Prefer: "return=minimal" }
  );
}

function sbUpdateUser_(email, fields) {
  const targetMail = (email || "").toString().toLowerCase().trim();
  if (!targetMail) return null;
  const payload = Object.assign({}, fields, { updated_at: new Date().toISOString() });
  return callSupabaseRest_("users", "patch", payload, { email: "eq." + targetMail }, { Prefer: "return=minimal" });
}

function sbDeleteUser_(email) {
  const targetMail = (email || "").toString().toLowerCase().trim();
  if (!targetMail) return null;
  return callSupabaseRest_("users", "delete", null, { email: "eq." + targetMail }, { Prefer: "return=minimal" });
}

// --- DRAWINGS ---

function sbGetDrawingsByProject_(projectCode) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  if (!cleanCode) return [];
  const rows = sbFetchAll_("drawings", {
    project_code: "eq." + cleanCode,
    select: "file_id,file_name,date_label,sort_value,type,branch,dept,url"
  });
  return rows.map(function (r) {
    return {
      fileId: r.file_id || "",
      fileName: r.file_name || "",
      dateLabel: r.date_label || "",
      sortValue: parseInt(r.sort_value, 10) || 0,
      type: r.type || "",
      branch: r.branch || "",
      dept: r.dept || "",
      url: r.url || ""
    };
  });
}

function sbGetActiveProjectCodes_() {
  const rows = sbFetchAll_("drawings", { select: "project_code" });
  const projectSet = new Set();
  for (let i = 0; i < rows.length; i++) {
    const code = (rows[i].project_code || "").toString().toUpperCase().trim();
    if (code) projectSet.add(code);
  }
  return Array.from(projectSet).sort();
}

function sbDrawingExists_(fileId) {
  const cleanId = (fileId || "").toString().trim();
  if (!cleanId) return false;
  const rows = callSupabaseRest_("drawings", "get", null, {
    file_id: "eq." + cleanId,
    select: "file_id",
    limit: 1
  });
  return Boolean(rows && rows.length > 0);
}

function sbSyncProjectDrawings_(projectCode, files) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  if (!cleanCode) return;

  const list = Array.isArray(files) ? files : [];
  const keepSet = new Set();
  const dbRows = [];

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (!f || !f.fileId) continue;
    const fId = String(f.fileId).trim();
    if (keepSet.has(fId)) continue;
    keepSet.add(fId);
    dbRows.push({
      file_id: fId,
      project_code: cleanCode,
      file_name: f.fileName || "",
      date_label: f.dateLabel || "",
      sort_value: parseInt(f.sortValue, 10) || 0,
      type: f.type || "",
      branch: f.branch || "",
      dept: f.dept || "",
      url: f.url || ""
    });
  }

  // Upsert trước để không kích hoạt ON DELETE CASCADE lên các file còn tồn tại
  if (dbRows.length > 0) {
    sbUpsertChunked_("drawings", "file_id", dbRows, 200);
  }

  // Chỉ xóa những file_id không còn trên Drive của dự án
  const existing = sbFetchAll_("drawings", {
    project_code: "eq." + cleanCode,
    select: "file_id"
  });
  const staleIds = [];
  for (let j = 0; j < existing.length; j++) {
    const eId = (existing[j].file_id || "").toString().trim();
    if (eId && !keepSet.has(eId)) staleIds.push(eId);
  }
  if (staleIds.length > 0) {
    sbDeleteByIdsChunked_("drawings", "file_id", staleIds, 50);
  }
}

function sbDeleteDrawing_(fileId) {
  const cleanId = (fileId || "").toString().trim();
  if (!cleanId) return;
  callSupabaseRest_("drawings", "delete", null, { file_id: "eq." + cleanId }, { Prefer: "return=minimal" });
}

// --- TASKS ---

function sbGetTasksByFileId_(fileId) {
  const cleanId = (fileId || "").toString().trim();
  if (!cleanId) return [];
  const rows = sbFetchAll_("tasks", {
    file_id: "eq." + cleanId,
    select: "task_id,description,team",
    order: "sort_order.asc,created_at.asc"
  });
  return rows.map(function (r) {
    return {
      taskId: r.task_id || "",
      description: r.description || "",
      team: r.team || "XD"
    };
  });
}

function sbGetAllTasksByProject_(projectCode) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  if (!cleanCode) return [];
  const rows = sbFetchAll_("tasks", {
    project_code: "eq." + cleanCode,
    select: "task_id,file_id,description,team",
    order: "sort_order.asc,created_at.asc"
  });
  return rows.map(function (r) {
    return {
      taskId: r.task_id || "",
      fileId: r.file_id || "",
      description: r.description || "",
      team: r.team || "XD"
    };
  });
}

function sbBatchAddTasks_(projectCode, fileId, tasksArray, isOverwrite) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  const cleanFileId = (fileId || "").toString().trim();
  if (!cleanFileId) return true;

  if (isOverwrite) {
    callSupabaseRest_("tasks", "delete", null, { file_id: "eq." + cleanFileId }, { Prefer: "return=minimal" });
  }

  if (!tasksArray || tasksArray.length === 0) return true;

  let startOrder = 0;
  if (!isOverwrite) {
    const maxRows = callSupabaseRest_("tasks", "get", null, {
      file_id: "eq." + cleanFileId,
      select: "sort_order",
      order: "sort_order.desc",
      limit: 1
    });
    if (maxRows && maxRows.length > 0) {
      startOrder = (parseInt(maxRows[0].sort_order, 10) || 0) + 1;
    }
  }

  const now = Date.now();
  const dbRows = tasksArray.map(function (t, i) {
    return {
      task_id: "T-" + now + "-" + i,
      project_code: cleanCode,
      file_id: cleanFileId,
      description: String(t.note || ""),
      team: String(t.dept || "XD"),
      sort_order: startOrder + i
    };
  });

  sbUpsertChunked_("tasks", "task_id", dbRows, 200);
  return true;
}

function sbReplaceFileTasksOrder_(projectCode, fileId, orderedTasks) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  const cleanFileId = (fileId || "").toString().trim();
  const list = Array.isArray(orderedTasks) ? orderedTasks : [];

  const keepSet = new Set();
  const dbRows = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || !t.taskId) continue;
    const tId = String(t.taskId).trim();
    if (keepSet.has(tId)) continue;
    keepSet.add(tId);
    dbRows.push({
      task_id: tId,
      project_code: cleanCode,
      file_id: cleanFileId,
      description: String(t.description || ""),
      team: String(t.team || "XD"),
      sort_order: i
    });
  }

  if (dbRows.length > 0) {
    sbUpsertChunked_("tasks", "task_id", dbRows, 200);
  }

  const existing = sbFetchAll_("tasks", {
    file_id: "eq." + cleanFileId,
    select: "task_id"
  });
  const staleIds = [];
  for (let j = 0; j < existing.length; j++) {
    const eId = (existing[j].task_id || "").toString().trim();
    if (eId && !keepSet.has(eId)) staleIds.push(eId);
  }
  if (staleIds.length > 0) {
    sbDeleteByIdsChunked_("tasks", "task_id", staleIds, 50);
  }
  return true;
}

function sbEditTask_(taskId, newDesc, newTeam) {
  const cleanId = (taskId || "").toString().trim();
  if (!cleanId) return false;
  callSupabaseRest_(
    "tasks",
    "patch",
    { description: String(newDesc || ""), team: String(newTeam || "XD") },
    { task_id: "eq." + cleanId },
    { Prefer: "return=minimal" }
  );
  return true;
}

function sbDeleteTask_(taskId) {
  const cleanId = (taskId || "").toString().trim();
  if (!cleanId) return false;
  callSupabaseRest_("tasks", "delete", null, { task_id: "eq." + cleanId }, { Prefer: "return=minimal" });
  return true;
}

function sbAddTask_(projectCode, fileId, desc, team) {
  const cleanCode = (projectCode || "").toString().toUpperCase().trim();
  const cleanFileId = (fileId || "").toString().trim();
  const maxRows = callSupabaseRest_("tasks", "get", null, {
    file_id: "eq." + cleanFileId,
    select: "sort_order",
    order: "sort_order.desc",
    limit: 1
  });
  const nextOrder = maxRows && maxRows.length > 0 ? (parseInt(maxRows[0].sort_order, 10) || 0) + 1 : 0;

  callSupabaseRest_(
    "tasks",
    "post",
    {
      task_id: "T-" + Date.now(),
      project_code: cleanCode,
      file_id: cleanFileId,
      description: String(desc || ""),
      team: String(team || "XD"),
      sort_order: nextOrder
    },
    null,
    { Prefer: "return=minimal" }
  );
  return true;
}

// --- ONE-TIME MIGRATION (PHASE 1) ---

/**
 * Đổ toàn bộ dữ liệu từ User_Registry, Drawing_Log, Task_Log sang Supabase Postgres và kiểm đếm.
 * Chạy trực tiếp từ GAS Editor (Menu Run).
 */
function migratePhase1ToSupabase() {
  const validStatuses = new Set(["ACTIVE", "PENDING", "REJECTED", "LOCKED"]);
  const validRoles = new Set(["ADMIN", "USER"]);

  const res = Sheets.Spreadsheets.Values.batchGet(SHEET_ID, {
    ranges: ["User_Registry!A2:E", "Drawing_Log!A2:I", "Task_Log!A2:E"],
    valueRenderOption: "FORMATTED_VALUE"
  });
  const ranges = res.valueRanges || [];
  const rawUsers = ranges[0]?.values || [];
  const rawDrawings = ranges[1]?.values || [];
  const rawTasks = ranges[2]?.values || [];

  // 1. Chuẩn hóa Users (dedup theo email)
  const userMap = new Map();
  for (let i = 0; i < rawUsers.length; i++) {
    const r = rawUsers[i];
    const email = (r[0] || "").toString().toLowerCase().trim();
    if (!email) continue;
    const name = (r[1] || "").toString().toUpperCase().trim() || email;
    const passHash = (r[2] || "").toString();
    const rawStatus = (r[3] || "PENDING").toString().toUpperCase().trim();
    const rawRole = (r[4] || "USER").toString().toUpperCase().trim();
    userMap.set(email, {
      email: email,
      name: name,
      pass_hash: passHash,
      status: validStatuses.has(rawStatus) ? rawStatus : "PENDING",
      role: validRoles.has(rawRole) ? rawRole : "USER"
    });
  }
  const userRows = Array.from(userMap.values());

  // 2. Chuẩn hóa Drawings (dedup theo file_id)
  const drawingMap = new Map();
  for (let i = 0; i < rawDrawings.length; i++) {
    const r = rawDrawings[i];
    const fileId = (r[1] || "").toString().trim();
    if (!fileId) continue;
    drawingMap.set(fileId, {
      file_id: fileId,
      project_code: (r[0] || "").toString().toUpperCase().trim(),
      file_name: (r[2] || "").toString(),
      date_label: (r[3] || "").toString(),
      sort_value: parseInt(r[4], 10) || 0,
      type: (r[5] || "").toString(),
      branch: (r[6] || "").toString(),
      dept: (r[7] || "").toString(),
      url: (r[8] || "").toString()
    });
  }
  const drawingRows = Array.from(drawingMap.values());

  // 3. Chuẩn hóa Tasks (chỉ lấy task có file_id tồn tại trong drawings, giữ nguyên thứ tự)
  const taskMap = new Map();
  const orderPerFile = new Map();
  let orphanCount = 0;
  for (let i = 0; i < rawTasks.length; i++) {
    const r = rawTasks[i];
    const taskId = (r[1] || "").toString().trim();
    const fileId = (r[2] || "").toString().trim();
    if (!taskId || !fileId) continue;
    if (!drawingMap.has(fileId)) {
      orphanCount++;
      console.warn("[Phase 1 Migrate] Bỏ qua task mồ côi không có file trong Drawing_Log: " + taskId);
      continue;
    }
    const curOrder = orderPerFile.get(fileId) || 0;
    orderPerFile.set(fileId, curOrder + 1);
    taskMap.set(taskId, {
      task_id: taskId,
      project_code: (r[0] || "").toString().toUpperCase().trim(),
      file_id: fileId,
      description: (r[3] || "").toString(),
      team: (r[4] || "XD").toString().trim() || "XD",
      sort_order: curOrder
    });
  }
  const taskRows = Array.from(taskMap.values());

  // 4. Upsert đúng thứ tự khóa ngoại: users -> drawings -> tasks
  sbUpsertChunked_("users", "email", userRows, 200);
  sbUpsertChunked_("drawings", "file_id", drawingRows, 200);
  sbUpsertChunked_("tasks", "task_id", taskRows, 200);

  // 5. Kiểm đếm đối chiếu
  const dbUsersCount = sbFetchAll_("users", { select: "email" }).length;
  const dbDrawingsCount = sbFetchAll_("drawings", { select: "file_id" }).length;
  const dbTasksCount = sbFetchAll_("tasks", { select: "task_id" }).length;

  const summary = {
    sheet: {
      users: userRows.length,
      drawings: drawingRows.length,
      tasks: taskRows.length,
      orphanTasksSkipped: orphanCount
    },
    supabase: { users: dbUsersCount, drawings: dbDrawingsCount, tasks: dbTasksCount }
  };

  if (dbUsersCount < userRows.length || dbDrawingsCount < drawingRows.length || dbTasksCount < taskRows.length) {
    throw new Error("[Phase 1 Migrate] Số lượng bản ghi trên Supabase ít hơn Sheet: " + JSON.stringify(summary));
  }

  console.log("[Phase 1 Migrate OK] " + JSON.stringify(summary));
  return summary;
}

// =========================================================================
// PHASE 2 SHADOW TEST: ĐỐI CHIẾU SHEET X <-> EDGE FUNCTION calc-contracts-summary
// =========================================================================

/**
 * So sánh 1-1 kết quả từ sheet X cũ và Edge Function calc-contracts-summary (không ghi sửa dữ liệu).
 * Chạy trực tiếp trong GAS Editor trước khi bật USE_SUPABASE_CALC=true.
 */
function testPhase2ShadowCompare() {
  const res = Sheets.Spreadsheets.Values.batchGet(SHEET_ID, {
    ranges: ["X!A4:V", "DATABCONS!A3:B"],
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "FORMATTED_STRING"
  });
  const ranges = res.valueRanges || [];
  const dataX = ranges[0]?.values || [];
  const bconsData = ranges[1]?.values || [];

  const legacyField0 = dataX
    .map(function (r) {
      const valA = (r[0] || "").toString().trim();
      if (!valA) return null;
      const scanRaw = (r[15] || "").toString().trim();
      const strDate = (r[7] || "").toString().trim();
      const rawValC = r[2] !== undefined && r[2] !== null ? r[2].toString().trim() : "";
      const rawValD = r[3] !== undefined && r[3] !== null ? r[3].toString().trim() : "";
      const effectiveValue = rawValC !== "" ? rawValC : rawValD;

      return {
        maHD: valA,
        display: valA + " | " + (r[6] || "").toString().trim() + " | " + effectiveValue,
        note: (r[1] || "").toString().trim(),
        searchK: (r[10] || "").toString().trim(),
        dateH: strDate,
        packageI: (r[1] || "").toString().trim(),
        valueK: effectiveValue,
        searchM: (r[12] || "").toString().trim(),
        transferred: (r[14] || "").toString().trim() !== "",
        scanId: scanRaw,
        fileName: scanRaw.includes("|") ? scanRaw.split(";;")[0].split("|")[1].trim() : "",
        c: effectiveValue,
        hasQ: (r[16] || "").toString().trim().toLowerCase() === "x",
        hasR: (r[17] || "").toString().trim().toLowerCase() === "x",
        hasS: (r[18] || "").toString().trim().toLowerCase() === "x"
      };
    })
    .filter(Boolean);

  const sbListRes = callEdgeFunction_("calc-contracts-summary", { mode: "list" });
  const sbField0 = (sbListRes && sbListRes.field0) || [];

  const keys = [
    "maHD",
    "display",
    "note",
    "searchK",
    "dateH",
    "packageI",
    "valueK",
    "searchM",
    "transferred",
    "scanId",
    "fileName",
    "c",
    "hasQ",
    "hasR",
    "hasS"
  ];
  const mismatches = [];
  const minLen = Math.min(legacyField0.length, sbField0.length);
  for (let i = 0; i < minLen; i++) {
    const a = legacyField0[i];
    const b = sbField0[i];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (a[key] !== b[key]) {
        mismatches.push({ idx: i, maHD: a.maHD, key: key, legacy: a[key], supabase: b[key] });
        break;
      }
    }
  }

  // Test thử mode=export trên tối đa 10 mã (chọn ưu tiên các mã có PL)
  const sampleCodes = [];
  for (let i = 0; i < legacyField0.length && sampleCodes.length < 10; i++) {
    if (legacyField0[i].maHD.startsWith("PL")) sampleCodes.push(legacyField0[i].maHD);
  }
  for (let i = 0; i < legacyField0.length && sampleCodes.length < 10; i++) {
    if (!sampleCodes.includes(legacyField0[i].maHD)) sampleCodes.push(legacyField0[i].maHD);
  }

  const sbExportFlat = callEdgeFunction_("calc-contracts-summary", {
    mode: "export",
    filteredA: sampleCodes,
    groupByProject: true,
    contractsOnly: false
  });
  const sbExportGrouped = callEdgeFunction_("calc-contracts-summary", {
    mode: "export",
    filteredA: sampleCodes,
    groupByProject: true,
    contractsOnly: true
  });

  const report = {
    listTotalLegacy: legacyField0.length,
    listTotalSupabase: sbField0.length,
    mismatchCount: mismatches.length,
    sampleMismatches: mismatches.slice(0, 5),
    exportCheck: {
      sampleCount: sampleCodes.length,
      bconsProjectsLoaded: bconsData.length,
      flatRows: (sbExportFlat && sbExportFlat.rowsToAdd && sbExportFlat.rowsToAdd.length) || 0,
      groupedRows: (sbExportGrouped && sbExportGrouped.rowsToAdd && sbExportGrouped.rowsToAdd.length) || 0
    }
  };

  console.log("[Phase 2 Shadow Compare] " + JSON.stringify(report));
  return report;
}

// =========================================================================
// PHASE 3 SHADOW TEST: ĐỐI CHIẾU TBKQTT & HDTCXD <-> SUPABASE EDGE FUNCTIONS
// =========================================================================

/**
 * So sánh 1-1 kết quả hiện có trên sheet TBKQTT & HDTCXD với Edge Functions calc-tbkqtt & calc-hdtcxd.
 * Không ghi sửa sổ theo dõi và không tạo file Google Docs.
 */
function testPhase3ShadowCompare() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const mismatches = [];

  // 1. Shadow test TBKQTT dựa trên dữ liệu hiện tại ở hàng 3
  const tbSheet = ss.getSheetByName(SHEET_NAME_TBKQ);
  let tbPlaceholderLen = 0;
  let tbSectionsMatch = false;
  if (tbSheet) {
    const tbLastCol = tbSheet.getLastColumn();
    const tbBatch = tbSheet.getRange(2, 1, 2, tbLastCol).getDisplayValues();
    const tbRow = tbBatch[1];
    const tbInput = {
      location: tbRow[0] || "",
      date: tbRow[1] || "",
      field6: tbRow[2] || "",
      field1: tbRow[3] || "",
      field2: tbRow[4] || "",
      field3: tbRow[5] || "",
      field0: tbRow[6] || "",
      field4: tbRow[7] || "",
      field5: tbRow[8] || "",
      fieldPkgName: tbRow[10] || ""
    };

    const sbTb = callEdgeFunction_("calc-tbkqtt", tbInput);
    const legacyTbPlaceholders = tbBatch[0].slice(1);
    const legacyTbVals = tbBatch[1].slice(1);
    const sbTbVals = (sbTb && sbTb.values) || [];
    tbPlaceholderLen = legacyTbPlaceholders.length;

    for (let i = 0; i < legacyTbPlaceholders.length; i++) {
      if (String(legacyTbVals[i] || "") !== String(sbTbVals[i] || "")) {
        mismatches.push({
          fn: "calc-tbkqtt",
          colIdx: i + 1,
          key: legacyTbPlaceholders[i],
          legacy: legacyTbVals[i],
          supabase: sbTbVals[i]
        });
      }
    }

    const legacyTbSections = legacyTbVals
      .slice(24, 28)
      .map(function (v) {
        return v ? v.toString().trim() : "";
      })
      .filter(Boolean);
    const sbTbSections = (sbTb && sbTb.validSections) || [];
    tbSectionsMatch = JSON.stringify(legacyTbSections) === JSON.stringify(sbTbSections);
    if (!tbSectionsMatch) {
      mismatches.push({
        fn: "calc-tbkqtt",
        key: "validSections",
        legacy: legacyTbSections,
        supabase: sbTbSections
      });
    }
  }

  // 2. Shadow test HDTCXD dựa trên dữ liệu hiện tại ở hàng 3 & 4
  const hdSheet = ss.getSheetByName("HDTCXD");
  let hdPlaceholderLen = 0;
  let hdSectionsMatch = false;
  if (hdSheet) {
    const hdLastCol = hdSheet.getLastColumn();
    const hdBatch = hdSheet.getRange(2, 1, 3, hdLastCol).getDisplayValues();
    const hdPlaceholders = hdBatch[0];
    const hdRow3 = hdBatch[1];
    const hdRow4 = hdBatch[2];
    const hdInput = {
      location: hdRow3[0] || "",
      date: hdRow3[1] || "",
      field8: hdRow3[2] || "",
      field2: hdRow3[3] || "",
      field0: hdRow3[4] || "",
      field4: hdRow3[5] || "",
      field6: hdRow3[6] || "",
      field5: hdRow3[7] || "",
      field7: hdRow3[8] || "",
      field3: hdRow3[9] || "",
      field1: hdRow3[10] || "",
      radioOption2: hdRow4[59] || "",
      pl01: hdRow4[60] || "",
      radioOption: hdRow4[61] || ""
    };

    const sbHd = callEdgeFunction_("calc-hdtcxd", hdInput);
    const sbHdVals = (sbHd && sbHd.values) || [];
    hdPlaceholderLen = hdPlaceholders.length;

    for (let i = 0; i < hdPlaceholders.length; i++) {
      if (String(hdRow3[i] || "") !== String(sbHdVals[i] || "")) {
        mismatches.push({
          fn: "calc-hdtcxd",
          colIdx: i,
          key: hdPlaceholders[i],
          legacy: hdRow3[i],
          supabase: sbHdVals[i]
        });
      }
    }

    const legacyHdSections = hdRow3
      .slice(54, 76)
      .map(function (v) {
        return v ? v.toString().trim() : "";
      })
      .filter(Boolean);
    const sbHdSections = (sbHd && sbHd.validSections) || [];
    hdSectionsMatch = JSON.stringify(legacyHdSections) === JSON.stringify(sbHdSections);
    if (!hdSectionsMatch) {
      mismatches.push({
        fn: "calc-hdtcxd",
        key: "validSections",
        legacy: legacyHdSections,
        supabase: sbHdSections
      });
    }
  }

  // 3. Test thêm 2 case tổng hợp có số liệu thật (không chạm Sheet)
  const syntheticHd = callEdgeFunction_("calc-hdtcxd", {
    location: "BCONS",
    date: "ngày 05 tháng 12 năm 2026",
    field8: "999/2026/HĐTCXD-BBD/BCONS-QUANGHUY",
    field2: "BBD | Khu dân cư Bình An Đông Tây",
    field0: "10 | Shoring, cừ larsen",
    field4: "1.000.000.000",
    field6: "QT95 | 12 tháng bằng tiền mặt, 12 tháng bằng chứng thư",
    field5: "15",
    field7: "120",
    field3: "QUANGHUY | Công ty TNHH Công nghệ - Sản xuất & Thương mại Quang Huy",
    field1: "Cung cấp và lắp đặt hệ shoring, cừ larsen",
    radioOption2: "TT85",
    pl01: "PL01",
    radioOption: "BLTU"
  });

  const syntheticTb = callEdgeFunction_("calc-tbkqtt", {
    location: "BCONS",
    date: "ngày 05 tháng 12 năm 2026",
    field6: "999/2026/TB/KĐT-BCONS",
    field1: "BBD | Khu dân cư Bình An Đông Tây",
    field2: "BCT | Chung cư Bcons City",
    field3: "",
    field0: "10 | Shoring, cừ larsen",
    field4: "QUANGHUY | Công ty Quang Huy",
    field5: "VEDA | Công ty VEDA",
    fieldPkgName: "Cung cấp và lắp đặt hệ shoring"
  });

  const report = {
    tbCheckedCols: tbPlaceholderLen,
    tbSectionsMatch: tbSectionsMatch,
    hdCheckedCols: hdPlaceholderLen,
    hdSectionsMatch: hdSectionsMatch,
    mismatchCount: mismatches.length,
    sampleMismatches: mismatches.slice(0, 10),
    syntheticCheck: {
      hdOk: Boolean(syntheticHd && syntheticHd.ok && syntheticHd.logRow && syntheticHd.logRow.tickR === "x"),
      tbOk: Boolean(
        syntheticTb && syntheticTb.ok && syntheticTb.validSections && syntheticTb.validSections.length === 3
      )
    }
  };

  console.log("[Phase 3 Shadow Compare] " + JSON.stringify(report));
  return report;
}

// =========================================================================
// PHASE 4 SHADOW TEST: ĐỐI CHIẾU SHEET PLHD <-> EDGE FUNCTION calc-plhd
// =========================================================================

/**
 * So sánh 1-1 kết quả hiện có trên sheet PLHD (68 cột B2:BQ2) với Edge Function calc-plhd
 * và test thêm 3 kịch bản tổng hợp (không ghi sửa sheet và không tạo file Docs).
 */
function testPhase4ShadowCompare() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const plSheet = ss.getSheetByName("PLHD");
  const targetSheet = ss.getSheetByName("SO HDTCXD BCONS - NTP");
  if (!plSheet || !targetSheet) {
    throw new Error("Không tìm thấy sheet PLHD hoặc SO HDTCXD BCONS - NTP");
  }

  // Đọc đúng 69 cột A:BQ (index 0..68 -> slice(1) ra 68 cột B:BQ khớp với placeholders của calc-plhd)
  const batchDisplay = plSheet.getRange(2, 1, 2, 69).getDisplayValues();
  const row3Values = plSheet.getRange(3, 1, 1, 69).getValues()[0];
  const headers = batchDisplay[0].slice(1);
  const legacyVals = batchDisplay[1].slice(1);

  const plInput = {
    date: batchDisplay[1][1] || "",
    field8: batchDisplay[1][2] || "",
    field2: batchDisplay[1][3] || "",
    field9: batchDisplay[1][4] || "",
    selectedBF3: batchDisplay[1][57] || "",
    field10: batchDisplay[1][59] || "",
    adjustmentIds: batchDisplay[1][63] || ""
  };

  const adjIdSet = new Set(
    (plInput.adjustmentIds || "")
      .toString()
      .split(",")
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean)
  );
  const effectiveField2 = adjIdSet.has("6") ? plInput.field2 : "";
  const effectiveField9 = adjIdSet.has("7") ? plInput.field9 : "";
  const metrics = computeContractMetrics_PL_(targetSheet, {
    date: plInput.date,
    field8: plInput.field8,
    field2: effectiveField2,
    field9: effectiveField9
  });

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
      "[PL gia hạn]": metrics.plExtDays === "" ? "" : String(metrics.plExtDays)
    };
    for (let i = 0; i < headers.length; i++) {
      const key = (headers[i] || "").toString().trim();
      if (Object.prototype.hasOwnProperty.call(computedOverrides, key)) {
        legacyVals[i] = computedOverrides[key];
      }
    }
  }

  const sbRes = callEdgeFunction_("calc-plhd", plInput);
  const sbHeaders = (sbRes && sbRes.placeholders) || [];
  const sbVals = (sbRes && sbRes.values) || [];

  const mismatches = [];
  for (let i = 0; i < headers.length; i++) {
    const kOld = String(headers[i] || "").trim();
    const kNew = String(sbHeaders[i] || "").trim();
    const vOld = String(legacyVals[i] || "");
    const vNew = String(sbVals[i] || "");
    if (kOld !== kNew || vOld !== vNew) {
      mismatches.push({ idx: i, headerOld: kOld, headerNew: kNew, legacy: vOld, supabase: vNew });
    }
  }

  const computedIds = typeof computeAllActiveIds === "function" ? computeAllActiveIds(row3Values[63] || "") : [];
  const otherSections = row3Values
    .slice(64, 67)
    .map(function (v) {
      return v ? v.toString().trim() : "";
    })
    .filter(Boolean);
  const legacySections = Array.from(
    new Set(
      computedIds
        .concat(otherSections)
        .concat(metrics.sectionIds || [])
        .map(String)
    )
  ).sort();
  const sbSections = ((sbRes && sbRes.validSections) || []).slice().sort();
  const sectionsMatch = JSON.stringify(legacySections) === JSON.stringify(sbSections);
  if (!sectionsMatch) {
    mismatches.push({ key: "validSections", legacy: legacySections, supabase: sbSections });
  }

  // Test thêm các kịch bản tổng hợp (bao gồm dynamic [404PLxx] và đổi NDD theo mốc ngày)
  const casePl01 = callEdgeFunction_("calc-plhd", {
    date: "ngày 05 tháng 12 năm 2026",
    field8: "PL01 - 126/2026/HĐTCXD-BBT/BCONS-NTT",
    field2: "50.000.000",
    field9: "",
    selectedBF3: "giá trị hợp đồng",
    adjustmentIds: "6"
  });
  const casePl04 = callEdgeFunction_("calc-plhd", {
    date: "ngày 05 tháng 12 năm 2026",
    field8: "PL04 - 126/2026/HĐTCXD-BBT/BCONS-NTT",
    field2: "10.000.000",
    field9: "",
    selectedBF3: "giá trị hợp đồng",
    adjustmentIds: "6"
  });
  const caseOldDate = callEdgeFunction_("calc-plhd", {
    date: "ngày 15 tháng 06 năm 2025",
    field8: "PL02 - 126/2026/HĐTCXD-BBT/BCONS-NTT",
    field2: "",
    field9: "15/10/2026",
    selectedBF3: "người đại diện Bên A | tiến độ thực hiện",
    adjustmentIds: "1, 7"
  });

  const report = {
    checkedCols: headers.length,
    sectionsMatch: sectionsMatch,
    mismatchCount: mismatches.length,
    sampleMismatches: mismatches.slice(0, 10),
    dynamicTagsSample: {
      currentDynamic: (sbRes && sbRes.dynamicPlaceholders) || [],
      pl04DynamicTags: (casePl04 && casePl04.dynamicPlaceholders) || [],
      pl04DynamicVals: (casePl04 && casePl04.dynamicValues) || []
    },
    syntheticCheck: {
      pl01Ok: Boolean(casePl01 && casePl01.ok && (casePl01.validSections || []).indexOf("404") !== -1),
      pl04Ok: Boolean(casePl04 && casePl04.ok && (casePl04.dynamicPlaceholders || []).length >= 2),
      oldDateAddrOk: Boolean(
        caseOldDate && caseOldDate.ok && String((caseOldDate.values || [])[55] || "").indexOf("Phường 25") !== -1
      )
    }
  };

  console.log("[Phase 4 Shadow Compare] " + JSON.stringify(report));
  return report;
}
