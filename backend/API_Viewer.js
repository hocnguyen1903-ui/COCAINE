// =========================================================================
// MODULE VIEWER: CLOUD VISION AI & FAST DRIVE CACHING
// =========================================================================

const VIEWER_CHUNK_SIZE = 2500000;
const VIEWER_RAW_PER_CHUNK = (VIEWER_CHUNK_SIZE / 4) * 3;

function getJsonCacheName_Viewer_(fileName) {
  const cleanBase = (fileName || "")
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    .trim();
  return "[Số hóa] " + (cleanBase || "TaiLieu") + ".json";
}

function getFolderForFile_Viewer_(fileId) {
  if (!fileId || String(fileId).indexOf("local_") === 0) {
    return IS_DEV_BACKEND ? DriveApp.getFolderById(getIndexRootFolderId_Viewer_()) : DriveApp.getRootFolder();
  }
  const file = DriveApp.getFileById(fileId);
  const parents = file.getParents();
  if (parents.hasNext()) return parents.next();
  throw new Error("Không tìm thấy thư mục chứa tệp trên Drive.");
}

function findFileByName_Viewer_(folder, name) {
  if (!name || !folder) return null;
  const files = folder.getFilesByName(name);
  while (files.hasNext()) {
    const f = files.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

function findDriveCacheFile_Viewer_(folder, fileName) {
  const targetJsonName = getJsonCacheName_Viewer_(fileName);
  const cleanBase = (fileName || "")
    .normalize("NFC")
    .replace(/\.pdf$/i, "")
    .trim();
  return (
    findFileByName_Viewer_(folder, targetJsonName) ||
    findFileByName_Viewer_(folder, targetJsonName.normalize("NFD")) ||
    (cleanBase &&
      (findFileByName_Viewer_(folder, cleanBase + ".json") ||
        findFileByName_Viewer_(folder, (cleanBase + ".json").normalize("NFD")))) ||
    null
  );
}

function getDriveCacheFast(fileId, fileName) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    locked = lock.tryLock(1500);
  } catch (e) {
    locked = false;
  }
  if (!locked) return { found: false, isOptimizing: false, busy: true };

  try {
    const scriptCache = CacheService.getScriptCache();
    const folder = getFolderForFile_Viewer_(fileId);
    const targetFile = findDriveCacheFile_Viewer_(folder, fileName);

    if (targetFile) {
      scriptCache.remove("LOCK_OPT_" + fileId);
      return {
        found: true,
        isOptimizing: false,
        jsonId: targetFile.getId(),
        data: targetFile.getBlob().getDataAsString()
      };
    }

    if (scriptCache.get("LOCK_OPT_" + fileId)) {
      return { found: false, isOptimizing: true };
    }

    scriptCache.put("LOCK_OPT_" + fileId, String(Date.now()), 600);
    return { found: false, isOptimizing: false };
  } catch (e) {
    // Ném lỗi thật để Client retry thay vì hiểu nhầm là "chưa số hóa" rồi đốt Vision API
    throw new Error("Lỗi đọc cache Drive: " + e.message);
  } finally {
    lock.releaseLock();
  }
}

function saveDriveCacheFast(fileId, fileName, jsonDataString) {
  const lock = LockService.getScriptLock();
  let priceUpdate;
  let jsonId;
  try {
    lock.waitLock(10000);
  } catch (e) {
    throw new Error("Hệ thống bận ghi dữ liệu, vui lòng thử lại.");
  }

  const scriptCache = CacheService.getScriptCache();
  try {
    const folder = getFolderForFile_Viewer_(fileId);
    assertDevDriveItem_Backend_(folder);
    const targetJsonName = getJsonCacheName_Viewer_(fileName);
    let targetFile = findFileByName_Viewer_(folder, targetJsonName);

    if (targetFile) {
      targetFile.setContent(jsonDataString);
    } else {
      targetFile = folder.createFile(targetJsonName, jsonDataString, MimeType.PLAIN_TEXT);
    }

    const cleanBase = (fileName || "").replace(/\.pdf$/i, "").trim();
    if (cleanBase) {
      const oldFiles = folder.getFilesByName(cleanBase + ".json");
      while (oldFiles.hasNext()) {
        const oldF = oldFiles.next();
        if (!oldF.isTrashed() && oldF.getId() !== targetFile.getId()) oldF.setTrashed(true);
      }
    }

    if (!isPdgFile_Viewer_(fileName)) {
      try {
        const sourceUpdatedAt = IS_DEV_BACKEND ? targetFile.getLastUpdated().getTime() : 0;
        priceUpdate = updatePl01IndexInternal_(fileId, jsonDataString, null, targetFile.getId(), sourceUpdatedAt);
      } catch (idxErr) {
        console.warn("Bỏ qua lỗi cập nhật Index_PL01:", idxErr.message);
      }
    }

    jsonId = targetFile.getId();
    scriptCache.remove("LOCK_OPT_" + fileId);
  } catch (e) {
    scriptCache.remove("LOCK_OPT_" + fileId);
    throw new Error("Lỗi lưu cache: " + e.message);
  } finally {
    lock.releaseLock();
  }

  const result = { success: true, jsonId };
  if (priceUpdate) {
    try {
      const { year, revision, previousRevision, manifest, apStart, sourceUpdatedAt } = priceUpdate;
      const quantityProofs = [];
      const rows = extractPl01PriceRows_Viewer_(manifest, fileId, apStart, quantityProofs);
      if (rows) {
        const files = { [fileId]: { sourceUpdatedAt, rows, quantityProofs } };
        savePl01PriceIndexes_Viewer_(new Map([[year, { revision, previousRevision, files }]]), false);
        if (quantityProofs.length) result.quantityProofs = quantityProofs;
      }
    } catch (err) {
      console.warn("Bỏ qua cập nhật chỉ mục đơn giá PL01:", err.message);
    }
  }
  return result;
}

function getServiceAccountReadOnlyToken_() {
  const cache = CacheService.getScriptCache();
  const cachedToken = cache.get("SA_DRIVE_RO_TOKEN");
  if (cachedToken) return cachedToken;

  const props = PropertiesService.getScriptProperties();
  const clientEmail = (props.getProperty("SA_CLIENT_EMAIL") || "").trim();
  const rawPrivateKey = props.getProperty("SA_PRIVATE_KEY") || "";
  const privateKey = rawPrivateKey.replace(/\\n/g, "\n").trim();

  if (!clientEmail || !privateKey) {
    throw new Error("Chưa cấu hình SA_CLIENT_EMAIL hoặc SA_PRIVATE_KEY trong Script Properties!");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/drive.readonly",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
  };

  const toB64Url = (input) => Utilities.base64EncodeWebSafe(input).replace(/=+$/, "");
  const signingInput = toB64Url(JSON.stringify(header)) + "." + toB64Url(JSON.stringify(claimSet));
  const signatureBytes = Utilities.computeRsaSha256Signature(signingInput, privateKey);
  const jwt = signingInput + "." + toB64Url(signatureBytes);

  const res = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    contentType: "application/x-www-form-urlencoded",
    payload: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + encodeURIComponent(jwt),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  const data = JSON.parse(res.getContentText());
  if (code !== 200 || !data.access_token) {
    throw new Error("Không thể cấp Service Account Token: " + (data.error_description || data.error || code));
  }

  cache.put("SA_DRIVE_RO_TOKEN", data.access_token, 2400);
  return data.access_token;
}

function getDriveAccessToken() {
  return getServiceAccountReadOnlyToken_();
}

function makeFilePublicAndGetLink(fileId) {
  try {
    if (!fileId || String(fileId).indexOf("local_") === 0) {
      return { success: false, error: "File cục bộ chưa có trên Drive" };
    }
    const file = DriveApp.getFileById(fileId);
    assertDevDriveItem_Backend_(file);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return {
      success: true,
      url: "https://drive.google.com/file/d/" + fileId + "/preview"
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

function callCloudVisionApiBatch(imagesBase64Array) {
  try {
    enforceAiGuard_("VISION", imagesBase64Array, 16, 20);
    const rawKey = PropertiesService.getScriptProperties().getProperty("VISION_API_KEY");
    if (!rawKey) throw new Error("Chưa cài đặt khóa 'VISION_API_KEY' trong Script Properties!");

    // Tự động làm sạch khoảng trắng thừa
    const apiKey = rawKey.trim();

    const url = "https://vision.googleapis.com/v1/images:annotate?key=" + apiKey;
    const MAX_VISION_BATCH = 16;
    let allResponses = [];

    for (let i = 0; i < imagesBase64Array.length; i += MAX_VISION_BATCH) {
      const slice = imagesBase64Array.slice(i, i + MAX_VISION_BATCH);
      const requests = slice.map(function (b64) {
        return {
          image: { content: String(b64).replace(/^data:image\/\w+;base64,/, "") },
          features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          imageContext: { languageHints: ["vi", "en"] }
        };
      });

      const res = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ requests: requests }),
        muteHttpExceptions: true
      });

      const resJson = JSON.parse(res.getContentText());
      if (resJson.error) {
        const errorDetail = resJson.error.details ? JSON.stringify(resJson.error.details) : "";
        throw new Error(resJson.error.message + (errorDetail ? " -> Details: " + errorDetail : ""));
      }
      if (resJson.responses) {
        allResponses = allResponses.concat(resJson.responses);
      }
    }

    return allResponses.map(function (resp) {
      if (resp && resp.error) {
        throw new Error(
          "AI lỗi (" + (resp.error.code || "") + "): " + (resp.error.message || JSON.stringify(resp.error))
        );
      }
      if (!resp || !resp.fullTextAnnotation || !resp.fullTextAnnotation.pages) {
        return { words: [], rotation: 0 };
      }

      const pObj = resp.fullTextAnnotation.pages[0];
      const imgW = pObj.width || 0;
      const imgH = pObj.height || 0;

      let angle0 = 0,
        angle90 = 0,
        angle180 = 0,
        angle270 = 0;
      const rawWords = [];

      const getVerticesBBox_ = function (vertices) {
        if (!vertices || vertices.length === 0) return null;
        let minX = null,
          minY = null,
          maxX = null,
          maxY = null;
        for (let i = 0; i < vertices.length; i++) {
          const vx = vertices[i].x || 0;
          const vy = vertices[i].y || 0;
          if (minX === null || vx < minX) minX = vx;
          if (minY === null || vy < minY) minY = vy;
          if (maxX === null || vx > maxX) maxX = vx;
          if (maxY === null || vy > maxY) maxY = vy;
        }
        return minX === null ? null : { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
      };

      const shouldDropLowConfSingleLetter_ = function (trimmedText, wordConf) {
        const isSingleLetter = trimmedText.length === 1 && /^[A-Za-zÀ-ỹ]$/.test(trimmedText);
        if (!isSingleLetter) return false;
        const hasAccent = removeDiacriticsLower_Viewer_(trimmedText) !== trimmedText.toLowerCase();
        return wordConf < (hasAccent ? 0.2 : 0.25);
      };

      pObj.blocks.forEach(function (b) {
        b.paragraphs.forEach(function (p) {
          p.words.forEach(function (w) {
            const syms = w.symbols || [];
            if (syms.length === 0) return;

            const v = (w.boundingBox && w.boundingBox.vertices) || [];
            let isHoriz = true;
            let votedDir = 0;
            if (v.length >= 2 && v[0] && v[1]) {
              const dx = (v[1].x || 0) - (v[0].x || 0);
              const dy = (v[1].y || 0) - (v[0].y || 0);
              isHoriz = Math.abs(dx) >= Math.abs(dy);
              if (isHoriz) {
                votedDir = dx >= 0 ? 0 : 180;
              } else {
                votedDir = dy > 0 ? 90 : 270;
              }
            }

            // Tách word khi Vision gom nhầm 2 ký tự/từ cách nhau qua vách cột (vd: "V" + "VÁCH" -> "VVÁCH")
            const symbolGroups = [];
            let curGroup = [];
            for (let si = 0; si < syms.length; si++) {
              const s = syms[si];
              const sBox = s.boundingBox && s.boundingBox.vertices ? getVerticesBBox_(s.boundingBox.vertices) : null;
              if (curGroup.length > 0) {
                const prevBox = curGroup[curGroup.length - 1].box;
                if (prevBox && sBox) {
                  let gap = 0;
                  let charH = 4;
                  if (isHoriz) {
                    gap = Math.max(sBox.minX - prevBox.maxX, prevBox.minX - sBox.maxX);
                    charH = Math.max(4, (prevBox.maxY - prevBox.minY + (sBox.maxY - sBox.minY)) / 2);
                  } else {
                    gap = Math.max(sBox.minY - prevBox.maxY, prevBox.minY - sBox.maxY);
                    charH = Math.max(4, (prevBox.maxX - prevBox.minX + (sBox.maxX - sBox.minX)) / 2);
                  }
                  if (gap > Math.max(6, charH * 0.6)) {
                    symbolGroups.push(curGroup);
                    curGroup = [];
                  }
                }
              }
              curGroup.push({ sym: s, box: sBox });
            }
            if (curGroup.length > 0) symbolGroups.push(curGroup);

            const wordConf = typeof w.confidence === "number" ? w.confidence : 1;
            const voteAngle_ = function () {
              if (v.length >= 2 && v[0] && v[1]) {
                if (votedDir === 0) angle0++;
                else if (votedDir === 90) angle90++;
                else if (votedDir === 180) angle180++;
                else angle270++;
              }
            };

            if (symbolGroups.length <= 1) {
              const str = syms
                .map(function (s) {
                  return s.text;
                })
                .join("");
              const trimmedStr = str.trim();
              if (!trimmedStr || shouldDropLowConfSingleLetter_(trimmedStr, wordConf)) return;
              voteAngle_();
              const wBox = getVerticesBBox_(v) || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
              rawWords.push({
                str: str,
                x: wBox.minX,
                y: wBox.minY,
                w: Math.max(1, wBox.maxX - wBox.minX),
                h: Math.max(1, wBox.maxY - wBox.minY),
                conf: wordConf
              });
              return;
            }

            let anyGroupKept = false;
            for (let gi = 0; gi < symbolGroups.length; gi++) {
              const grp = symbolGroups[gi];
              const grpStr = grp
                .map(function (g) {
                  return g.sym.text;
                })
                .join("");
              const grpTrimmed = grpStr.trim();
              if (!grpTrimmed) continue;

              let confSum = 0;
              let confCnt = 0;
              let minX = null,
                minY = null,
                maxX = null,
                maxY = null;
              for (let k = 0; k < grp.length; k++) {
                const sConf = grp[k].sym.confidence;
                if (typeof sConf === "number") {
                  confSum += sConf;
                  confCnt++;
                }
                const gb = grp[k].box;
                if (gb) {
                  if (minX === null || gb.minX < minX) minX = gb.minX;
                  if (minY === null || gb.minY < minY) minY = gb.minY;
                  if (maxX === null || gb.maxX > maxX) maxX = gb.maxX;
                  if (maxY === null || gb.maxY > maxY) maxY = gb.maxY;
                }
              }

              const grpConf = confCnt > 0 ? confSum / confCnt : wordConf;
              if (shouldDropLowConfSingleLetter_(grpTrimmed, grpConf)) continue;

              anyGroupKept = true;
              const fallbackBox = minX === null ? getVerticesBBox_(v) : null;
              const fx0 = minX !== null ? minX : fallbackBox ? fallbackBox.minX : 0;
              const fy0 = minY !== null ? minY : fallbackBox ? fallbackBox.minY : 0;
              const fx1 = maxX !== null ? maxX : fallbackBox ? fallbackBox.maxX : fx0;
              const fy1 = maxY !== null ? maxY : fallbackBox ? fallbackBox.maxY : fy0;

              rawWords.push({
                str: grpStr,
                x: fx0,
                y: fy0,
                w: Math.max(1, fx1 - fx0),
                h: Math.max(1, fy1 - fy0),
                conf: grpConf
              });
            }
            if (anyGroupKept) voteAngle_();
          });
        });
      });

      let detectedAngle = 0;
      const maxVotes = Math.max(angle0, angle90, angle180, angle270);
      if (maxVotes > 0) {
        if (maxVotes === angle90) detectedAngle = 90;
        else if (maxVotes === angle270) detectedAngle = 270;
        else if (maxVotes === angle180) detectedAngle = 180;
      }

      let pdfRotation = 0;
      if (detectedAngle === 90) pdfRotation = 270;
      else if (detectedAngle === 270) pdfRotation = 90;
      else if (detectedAngle === 180) pdfRotation = 180;

      const correctedWords = rawWords.map(function (w) {
        let nx = w.x,
          ny = w.y,
          nw = w.w,
          nh = w.h;

        if (pdfRotation === 270) {
          nx = w.y;
          ny = Math.max(0, imgW - (w.x + w.w));
          nw = w.h;
          nh = w.w;
        } else if (pdfRotation === 90) {
          nx = Math.max(0, imgH - (w.y + w.h));
          ny = w.x;
          nw = w.h;
          nh = w.w;
        } else if (pdfRotation === 180) {
          nx = Math.max(0, imgW - (w.x + w.w));
          ny = Math.max(0, imgH - (w.y + w.h));
        }

        return { str: w.str, x: nx, y: ny, w: nw, h: nh, conf: w.conf };
      });

      const rotW = pdfRotation === 90 || pdfRotation === 270 ? imgH : imgW;
      const noDupWords = filterVisionOverlappingDuplicates_Viewer_(correctedWords);
      const noBorderIWords = filterVisionBorderGluedLeadingI_Viewer_(noDupWords, rotW);
      const noBleedWords = filterVisionBleedThroughWords_Viewer_(noBorderIWords);
      const cleanWords = filterVisionSingleCharWords_Viewer_(noBleedWords);

      return { words: cleanWords, rotation: pdfRotation };
    });
  } catch (e) {
    throw new Error("Lỗi AI Batch: " + e.message);
  }
}

function getPdfBase64Fast(fileId) {
  return Utilities.base64Encode(DriveApp.getFileById(fileId).getBlob().getBytes());
}

function fetchDriveByteRange_Viewer_(fileId, start, endInclusive) {
  const token = ScriptApp.getOAuthToken();
  const res = UrlFetchApp.fetch(
    "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(fileId) + "?alt=media&supportsAllDrives=true",
    {
      method: "get",
      headers: {
        Authorization: "Bearer " + token,
        Range: "bytes=" + start + "-" + endInclusive
      },
      muteHttpExceptions: true
    }
  );
  const code = res.getResponseCode();
  if (code !== 200 && code !== 206) throw new Error("Drive range HTTP " + code);
  return { code: code, bytes: res.getContent() };
}

function getPdfBase64Chunk(fileId, chunkIndex) {
  const size = DriveApp.getFileById(fileId).getSize();
  const b64Len = Math.ceil(size / 3) * 4;
  const totalChunks = Math.max(1, Math.ceil(b64Len / VIEWER_CHUNK_SIZE));
  const idx = Math.max(0, Number(chunkIndex) || 0);
  const rawStart = idx * VIEWER_RAW_PER_CHUNK;
  if (!size || rawStart >= size) return { totalChunks: totalChunks, chunk: "" };

  const rawEnd = Math.min(size, rawStart + VIEWER_RAW_PER_CHUNK) - 1;
  const ranged = fetchDriveByteRange_Viewer_(fileId, rawStart, rawEnd);
  let bytes = ranged.bytes;
  const expect = rawEnd - rawStart + 1;
  if (ranged.code === 200 && bytes.length > expect) {
    bytes = bytes.slice(rawStart, rawEnd + 1);
  }
  return {
    totalChunks: totalChunks,
    chunk: Utilities.base64Encode(bytes).replace(/\s+/g, "")
  };
}

// =========================================================================
// HẠ TẦNG INDEX SHARDING THEO NĂM (Index_PL01_<YEAR>.json) & BACKFILL
// =========================================================================

const PL01_INDEX_FOLDER_ID_VIEWER = "1MwHH66jXjXZycSYvyAmC9DeVq0XvKwgW";
// Tăng phiên bản khi thay đổi cách tách hoặc xác nhận đơn giá.
const PL01_PRICE_RULE_VERSION_VIEWER = 52;
const PL01_MAIN_PRICE_OCR_REVIEW_FILE_VIEWER = "Index_PL01_Price_OCR_MAIN_TEST_v19.json";
const PL01_PRICE_ANCHORS_VIEWER_ = new WeakMap();

function getIndexRootFolderId_Viewer_() {
  return IS_DEV_BACKEND ? "1I1qi-vF_KVk-CV8mzQN1bJBjCPwXgHuC" : PL01_INDEX_FOLDER_ID_VIEWER;
}

function getIndexFileName_Viewer_(year) {
  return "Index_PL01_" + String(year).trim() + ".json";
}

function isPdgFile_Viewer_(fileName) {
  if (!fileName) return false;
  const clean = String(fileName).normalize("NFC").toLowerCase();
  if (/pdg|pđg|phe\s*duyet\s*gia|phê\s*duyệt\s*giá/i.test(clean)) return true;
  const spaced = clean
    .replace(/\.pdf$/i, "")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/(?:^|\s)(?:gia|giá)(?=$|\s)/i.test(spaced)) return false;
  if (/(?:^|\s)(?:gia|giá)\s+(?:han|hạn|cong|công|co|cố|tri|trị)(?=$|\s)/i.test(spaced)) return false;
  if (
    /(?:^|\s)(?:dieu\s*chinh|điều\s*chỉnh|don|đơn|giam|giảm|tang|tăng|bo\s*sung|bổ\s*sung)\s+(?:gia|giá)(?=$|\s)/i.test(
      spaced
    )
  ) {
    return false;
  }
  return true;
}

function removeDiacriticsLower_Viewer_(str) {
  if (!str) return "";
  return String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function compressGzipString_Viewer_(rawStr) {
  const blob = Utilities.newBlob(String(rawStr || ""), "application/json", "index.json");
  const gzBytes = Utilities.gzip(blob).getBytes();
  return "GZ:" + Utilities.base64Encode(gzBytes);
}

function decompressGzipString_Viewer_(payloadStr) {
  if (!payloadStr || typeof payloadStr !== "string") return "";
  const trimmed = payloadStr.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return trimmed;
  if (trimmed.startsWith("GZ:")) {
    const rawBytes = Utilities.base64Decode(trimmed.slice(3));
    const gzBlob = Utilities.newBlob(rawBytes, "application/x-gzip");
    return Utilities.ungzip(gzBlob).getDataAsString("UTF-8");
  }
  return trimmed;
}

function isStandaloneNumberOrMoney_Viewer_(tok) {
  if (!tok) return false;
  const s = tok.trim();
  if (!s) return false;
  if (/^[-–—]+$/.test(s)) return true;
  if (/^[₫đ%]+$/i.test(s)) return true;
  if (/^\(?-?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?%?\)?$/.test(s)) return true;
  if (/^-?\d+(?:[.,]\d+)?%?$/.test(s)) return true;
  return false;
}

function cleanPl01Punctuation_Viewer_(str) {
  if (!str) return "";
  const PH_DOT = "\uE001";
  const PH_COMMA = "\uE002";
  const PH_VV = "\uE003";
  let s = String(str)
    .replace(/(^|[^a-zA-ZÀ-ỹ0-9])v\s*\.\s*v\.?(?=[^a-zA-ZÀ-ỹ0-9]|$)/gi, "$1" + PH_VV)
    .replace(/(\d)\.(?=\d)/g, "$1" + PH_DOT)
    .replace(/(\d),(?=\d)/g, "$1" + PH_COMMA);

  s = s.replace(/[^a-zA-ZÀ-ỹ0-9\uE001\uE002\uE003]+/g, " ");

  return s
    .replace(/\uE003/g, "v.v")
    .replace(/\uE001/g, ".")
    .replace(/\uE002/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

function isCrossColumnBoundary_Viewer_(items, leftIt, rightIt) {
  const leftEnd = leftIt.x + leftIt.w;
  const rightStart = rightIt.x;
  const rightEnd = rightStart + rightIt.w;
  const rightCenter = (rightStart + rightEnd) / 2;
  const gap = rightStart - leftEnd;
  const avgH = Math.max(6, (leftIt.h + rightIt.h) / 2);

  const hardMaxGap = Math.max(18, avgH * 1.9);
  if (gap > hardMaxGap) return true;
  if (gap <= Math.max(3.5, avgH * 0.42)) return false;

  // Tách nhanh khi từ bên phải là đơn vị / số liệu đứng sau chữ thuần túy (Nội dung -> ĐVT / Số)
  const rightRaw = (rightIt.str || "").trim();
  const leftRaw = (leftIt.str || "").trim();
  if (
    gap > Math.max(7, avgH * 0.75) &&
    leftRaw &&
    !/\d/.test(leftRaw) &&
    (isStandaloneNumberOrMoney_Viewer_(rightRaw) || isUnitCell_Viewer_(rightRaw))
  ) {
    return true;
  }

  const midX = (leftEnd + rightStart) / 2;
  const yCenter = (leftIt.y + rightIt.y) / 2;

  let crossingWords = 0;
  let alignedRightColCount = 0;
  const distinctY = new Set();

  for (let idx = 0; idx < items.length; idx++) {
    const t = items[idx];
    if (!t.str) continue;

    const yDiff = Math.abs(t.y - yCenter);
    if (yDiff > 5 && yDiff <= 120) {
      distinctY.add(Math.round(t.y / 6));
      if (t.w <= avgH * 14 && t.x < midX - 1.5 && t.x + t.w > midX + 1.5) crossingWords++;
      const tEnd = t.x + t.w;
      const tCenter = (t.x + tEnd) / 2;
      if (
        Math.abs(t.x - rightStart) <= 3.5 ||
        Math.abs(tEnd - rightEnd) <= 3.5 ||
        Math.abs(tCenter - rightCenter) <= 3.5
      ) {
        alignedRightColCount++;
      }
    }
  }

  if (distinctY.size >= 2) {
    if (crossingWords === 0 && (alignedRightColCount >= 1 || gap > avgH * 0.85)) return true;
    if (crossingWords <= 1 && alignedRightColCount >= 2 && gap > avgH * 0.65) return true;
  }

  if (gap > Math.max(12, avgH * 1.25)) return true;
  return false;
}

function normalizeSingleCharNeighbor_Viewer_(rawStr) {
  return removeDiacriticsLower_Viewer_(rawStr).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

function isPurePunctuationToken_Viewer_(rawStr) {
  const s = String(rawStr || "").trim();
  return !s || /^[.,;:–—\-/\\()[\]"'“”‘’|]+$/.test(s);
}

function hasVietnameseAccentChar_Viewer_(rawChar) {
  const s = String(rawChar || "").trim();
  return Boolean(s && removeDiacriticsLower_Viewer_(s) !== s.toLowerCase());
}

/**
 * Bảo vệ ký tự đơn hợp lệ theo ngữ cảnh BOQ (vd: "Ô Văng", "Ô thoáng", "Khu O", "Block A").
 */
function isProtectedSingleCharContext_Viewer_(rawChar, prevRaw, nextRaw) {
  const s = String(rawChar || "").trim();
  if (s.length !== 1 || !/^[A-Za-zÀ-ỹ]$/.test(s)) return false;

  const norm = removeDiacriticsLower_Viewer_(s);
  const prev = normalizeSingleCharNeighbor_Viewer_(prevRaw);
  const next = normalizeSingleCharNeighbor_Viewer_(nextRaw);

  if (norm === "o") {
    if (
      /^(vang|san|thoang|cho|cua|kinh|lay|thang|gieng|luoi|gach|da|co|trong|dat|luong|vuong|tron|chu|ep|cot|dam|mai|tuong|vach|khung|nep|phang|hoc)$/.test(
        next
      )
    ) {
      return true;
    }
    if (
      /^(khu|lo|truc|block|thap|can|loai|mat|so|dam|cot|vach|tang|ham|o|trong|tai|giua|cac|nhung|mot|tung|moi|theo|cho|bang|va|hay|hoac)$/.test(
        prev
      )
    ) {
      return true;
    }
    return false;
  }

  if (
    /^(block|thap|khu|lo|truc|mat|tang|can|loai|nhom|phan|muc|hang|cap|bac|he|pha|mac|thep|be|cua|cot|dam|vach|san|mai|nha|so|phu|luc|hinh|bang|diem|doan|tuyen|tram|buong|phong|cum|kenh|nhanh|a|b|c|d)$/.test(
      prev
    )
  ) {
    return true;
  }
  if (/^(va|hoac|den|toi)$/.test(next) || /^\d/.test(next) || /^\d/.test(prev)) {
    return true;
  }
  return false;
}

/**
 * Nhận diện ký hiệu bullet tròn (○/•) ở đầu dòng bị OCR đọc nhầm thành "o"/"O".
 */
function isLeadingCircleBulletNoise_Viewer_(rawChar, curW, curH, medH, gapToNext, nextRaw, rawNextTok) {
  const s = String(rawChar || "").trim();
  if (!/^[oO]$/.test(s) || hasVietnameseAccentChar_Viewer_(s)) return false;
  if (/^[.)]$/.test(String(rawNextTok || "").trim())) return false;

  const nextTrim = String(nextRaw || "").trim();
  if (!nextTrim) return false;
  const nextStartsUpper = /^[A-ZÀ-Ỹ]/.test(nextTrim) && nextTrim[0] !== nextTrim[0].toLowerCase();
  const nextNorm = normalizeSingleCharNeighbor_Viewer_(nextTrim);
  const isBoqActionNext =
    /^(do|dao|dap|xay|trat|lat|op|son|ba|lap|san|sxld|cung|ccld|gia|thi|van|thao|khoan|ep|can|chong|lam|hoan|kiem|thu|ve|don|cat|han|uon|rai|boc|quet|phun|bom|nen|lu|dam)$/.test(
      nextNorm
    );

  if (s === "o" && (nextStartsUpper || isBoqActionNext)) return true;
  if (curH < medH * 0.78 && (nextStartsUpper || isBoqActionNext || gapToNext > medH * 0.45)) return true;
  if (isBoqActionNext && gapToNext > medH * 0.75 && curW < medH * 0.9) return true;
  return false;
}

function has2dOverlapRatio_Viewer_(a, b, minRatio) {
  const aw = Math.max(1, a.w || 1);
  const ah = Math.max(1, a.h || 1);
  const bw = Math.max(1, b.w || 1);
  const bh = Math.max(1, b.h || 1);
  const ix = Math.min(a.x + aw, b.x + bw) - Math.max(a.x, b.x);
  if (ix <= 0) return false;
  const iy = Math.min(a.y + ah, b.y + bh) - Math.max(a.y, b.y);
  if (iy <= 0) return false;
  return (ix * iy) / (aw * ah) >= minRatio;
}

function getLineVerticalBand_Viewer_(items) {
  const multi = items.filter((it) => (it.str || "").trim().length >= 2);
  const ref = multi.length >= 2 ? multi : items;
  const hs = ref.map((it) => it.h || 10).sort((a, b) => a - b);
  const tops = ref.map((it) => it.y || 0).sort((a, b) => a - b);
  const bots = ref.map((it) => (it.y || 0) + (it.h || 10)).sort((a, b) => a - b);
  const mid = Math.floor(ref.length / 2);
  return {
    medH: hs[mid] || 10,
    medTop: tops[mid] || 0,
    medBot: bots[mid] || 10
  };
}

function findNeighborWordsAroundIndex_Viewer_(items, idx, maxGap) {
  const cur = items[idx];
  const curEnd = cur.x + Math.max(1, cur.w || 1);
  let prevWord = null;
  for (let i = idx - 1; i >= 0; i--) {
    const it = items[i];
    if (isPurePunctuationToken_Viewer_(it.str)) continue;
    if (maxGap > 0 && cur.x - (it.x + Math.max(1, it.w || 1)) > maxGap) break;
    prevWord = it;
    break;
  }
  let nextWord = null;
  for (let i = idx + 1; i < items.length; i++) {
    const it = items[i];
    if (isPurePunctuationToken_Viewer_(it.str)) continue;
    if (maxGap > 0 && it.x - curEnd > maxGap) break;
    nextWord = it;
    break;
  }
  return { prevWord, nextWord };
}

/**
 * Lọc token 1 chữ cái sau khi Cloud Vision trả tọa độ đã xoay chuẩn hướng đọc.
 * Giữ lại "Ô"/"O" có dấu hoặc nằm trong ngữ cảnh BOQ, chỉ loại nhiễu chồng nét/đốm nhỏ/bullet.
 */
/**
 * Lọc token trùng/bóng dọc do Cloud Vision đọc lặp cùng một ô (1 bbox ngang bình thường + 1 bbox dọc/cao chồng đè),
 * như cột STT ("10" đè "10", "22" đè "27") hoặc ĐVT ("HU"/"TU"/"22" đè "m2", "90" đè "Bộ").
 * Bảo vệ con dấu đỏ ngang (aspect thấp, rộng) và tiêu đề lớn (short.h > 1.8× pageMedH).
 */
function filterVisionOverlappingDuplicates_Viewer_(correctedWords) {
  if (!Array.isArray(correctedWords) || correctedWords.length < 2) return correctedWords;
  const bodyHeights = [];
  for (let i = 0; i < correctedWords.length; i++) {
    const w = correctedWords[i];
    if (!w) continue;
    const s = String(w.str || "").trim();
    const h = Number(w.h) || 0;
    if (s.length >= 2 && h > 2 && !isPurePunctuationToken_Viewer_(s)) {
      bodyHeights.push(h);
    }
  }
  bodyHeights.sort(function (a, b) {
    return a - b;
  });
  const pageMedH = bodyHeights.length > 0 ? bodyHeights[Math.floor(bodyHeights.length / 2)] : 10;

  const drop = new Array(correctedWords.length).fill(false);
  for (let i = 0; i < correctedWords.length; i++) {
    const a = correctedWords[i];
    if (!a) continue;
    const sa = String(a.str || "").trim();
    if (isPurePunctuationToken_Viewer_(sa)) continue;
    const ax1 = a.x || 0;
    const ay1 = a.y || 0;
    const aw = Math.max(1, a.w || 1);
    const ah = Math.max(1, a.h || 1);
    const ax2 = ax1 + aw;
    const ay2 = ay1 + ah;
    const aArea = aw * ah;

    for (let j = i + 1; j < correctedWords.length; j++) {
      const b = correctedWords[j];
      if (!b) continue;
      const sb = String(b.str || "").trim();
      if (isPurePunctuationToken_Viewer_(sb)) continue;
      const bx1 = b.x || 0;
      const by1 = b.y || 0;
      const bw = Math.max(1, b.w || 1);
      const bh = Math.max(1, b.h || 1);
      const bx2 = bx1 + bw;
      const by2 = by1 + bh;

      const ix = Math.min(ax2, bx2) - Math.max(ax1, bx1);
      if (ix <= 0) continue;
      const iy = Math.min(ay2, by2) - Math.max(ay1, by1);
      if (iy <= 0) continue;

      const minArea = Math.min(aArea, bw * bh);
      if (minArea <= 0 || (ix * iy) / minArea < 0.55) continue;

      const aIsTall = ah >= bh;
      const th = aIsTall ? ah : bh;
      const tw = aIsTall ? aw : bw;
      const sh = aIsTall ? bh : ah;
      const sw = aIsTall ? bw : aw;
      const tallIdx = aIsTall ? i : j;

      if (sh > pageMedH * 1.8) continue;

      const ratioH = th / sh;
      const aspectT = th / tw;
      const widthR = tw / sw;
      const sameTxt = sa.toLowerCase() === sb.toLowerCase();

      if (
        (sameTxt && ratioH >= 1.35) ||
        (ratioH >= 1.65 && aspectT >= 1.15) ||
        (ratioH >= 1.45 && widthR <= 1.25 && aspectT >= 0.9)
      ) {
        drop[tallIdx] = true;
      }
    }
  }

  return correctedWords.filter(function (_w, idx) {
    return !drop[idx];
  });
}

/**
 * Tách chữ hoa "I" ở đầu từ khi Cloud Vision đọc dính đường kẻ dọc "|" biên cột vào chữ thường phía sau
 * (ví dụ: "Imm" -> "mm", "Imàu" -> "màu", "Imã" -> "mã").
 * Chỉ áp dụng khi tọa độ trái nằm sát cụm vạch dọc "|" lặp lại (>= 2 vạch cùng x) và phần sau là:
 *   - phụ âm đôi giống nhau ở đầu (mm, cc, kk...), hoặc
 *   - bắt đầu bằng phụ âm và chứa nguyên âm tiếng Việt có dấu (màu, mã...).
 * Bảo vệ hoàn toàn các từ thật như Inox, Internet, Isolaytor, Interior, Insee, Indonesia...
 */
function filterVisionBorderGluedLeadingI_Viewer_(correctedWords, pageWidth) {
  if (!Array.isArray(correctedWords) || correctedWords.length < 3) return correctedWords;
  const pw = Math.max(100, Number(pageWidth) || 595);
  const tol = Math.max(2.5, pw * (4.5 / 595));
  const pipeXs = [];
  for (let i = 0; i < correctedWords.length; i++) {
    const w = correctedWords[i];
    if (w && String(w.str || "").trim() === "|") {
      pipeXs.push(Number(w.x) || 0);
    }
  }
  if (pipeXs.length < 2) return correctedWords;
  pipeXs.sort(function (a, b) {
    return a - b;
  });
  const ruleXs = [];
  let cluster = [];
  for (let i = 0; i < pipeXs.length; i++) {
    const x = pipeXs[i];
    if (cluster.length === 0 || x - cluster[cluster.length - 1] <= tol * 0.8) {
      cluster.push(x);
    } else {
      if (cluster.length >= 2) {
        ruleXs.push(cluster.reduce((acc, v) => acc + v, 0) / cluster.length);
      }
      cluster = [x];
    }
  }
  if (cluster.length >= 2) {
    ruleXs.push(cluster.reduce((acc, v) => acc + v, 0) / cluster.length);
  }
  if (ruleXs.length === 0) return correctedWords;

  const viDiacRe = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/;
  const leadingIRe = /^I([a-zà-ỹ]{2,})$/;

  return correctedWords.map(function (cw) {
    if (!cw) return cw;
    const raw = String(cw.str || "").trim();
    const m = leadingIRe.exec(raw);
    if (!m) return cw;
    const x = Number(cw.x) || 0;
    const nearRule = ruleXs.some(function (rx) {
      return Math.abs(x - rx) <= tol;
    });
    if (!nearRule) return cw;

    const rest = m[1];
    if (/^[aeiouyà-ỹ]/i.test(rest[0])) return cw;
    const isDoubleCons = rest.length >= 2 && rest[0] === rest[1] && !viDiacRe.test(rest[0]);
    const hasDiac = viDiacRe.test(rest);
    if (!isDoubleCons && !hasDiac) return cw;

    const totalLen = Math.max(2, raw.length);
    const estBorderW = Math.min(Math.max(1, (cw.w || 1) / totalLen), Math.max(2, (cw.h || 10) * 0.35));
    return {
      str: rest,
      x: x + estBorderW,
      y: cw.y,
      w: Math.max(1, (cw.w || 1) - estBorderW),
      h: cw.h,
      conf: cw.conf
    };
  });
}

/**
 * Cơ chế B: Lọc bóng chữ xuyên giấy mặt sau khi đồng thời thỏa 3 điều kiện an toàn:
 * (1) chiều cao token >= 1.8× medH của các token bình thường cùng hàng (>= 3 token),
 * (2) chồng lấn >= 50% diện tích lên ít nhất 1 token chữ bình thường khác,
 * (3) độ tin cậy OCR thấp (< 0.78). Không xóa tiêu đề to hay 2 dòng sát nhau rõ nét.
 */
function filterVisionBleedThroughWords_Viewer_(correctedWords) {
  if (!Array.isArray(correctedWords) || correctedWords.length < 4) return correctedWords;
  return correctedWords.filter(function (cw) {
    if (!cw || !(cw.str || "").trim()) return false;
    const conf = typeof cw.conf === "number" ? cw.conf : 1;
    if (conf >= 0.78) return true;

    const cwCy = cw.y + cw.h / 2;
    const neighbors = correctedWords.filter(function (o) {
      if (!o || o === cw || !(o.str || "").trim()) return false;
      const oCy = o.y + o.h / 2;
      return Math.abs(oCy - cwCy) <= Math.max(12, Math.max(cw.h, o.h) * 0.65);
    });
    if (neighbors.length < 3) return true;

    const hs = neighbors
      .map(function (o) {
        return Math.max(1, o.h || 1);
      })
      .sort(function (a, b) {
        return a - b;
      });
    const medH = hs[Math.floor(hs.length / 2)];
    if (cw.h < medH * 1.8) return true;

    const overlapsNormalWord = neighbors.some(function (o) {
      return o.h <= medH * 1.35 && has2dOverlapRatio_Viewer_(cw, o, 0.5);
    });
    return !overlapsNormalWord;
  });
}

function filterVisionSingleCharWords_Viewer_(correctedWords) {
  const out = [];
  for (let idx = 0; idx < correctedWords.length; idx++) {
    const cw = correctedWords[idx];
    const s = (cw.str || "").trim();
    if (s.length !== 1 || !/^[A-Za-zÀ-ỹ]$/.test(s)) {
      out.push({ str: cw.str, x: cw.x, y: cw.y, w: cw.w, h: cw.h });
      continue;
    }

    let overlapped = false;
    for (let j = 0; j < correctedWords.length; j++) {
      const other = correctedWords[j];
      if (other === cw || (other.str || "").trim().length < 2) continue;
      if (has2dOverlapRatio_Viewer_(cw, other, 0.4)) {
        overlapped = true;
        break;
      }
    }
    if (overlapped) continue;

    const lineTokens = correctedWords
      .filter(function (o) {
        if (!o || !(o.str || "").trim()) return false;
        const cy1 = cw.y + cw.h / 2;
        const cy2 = o.y + o.h / 2;
        if (Math.abs(cy1 - cy2) > Math.max(12, Math.max(cw.h, o.h) * 0.85)) return false;
        return Math.abs(o.x - cw.x) <= Math.max(180, Math.max(cw.h, o.h) * 14);
      })
      .sort(function (a, b) {
        return a.x - b.x;
      });

    const cwPos = lineTokens.indexOf(cw);
    const band = getLineVerticalBand_Viewer_(lineTokens.length > 0 ? lineTokens : [cw]);
    const maxGap = Math.max(36, band.medH * 3.2);
    const neighbors =
      cwPos !== -1
        ? findNeighborWordsAroundIndex_Viewer_(lineTokens, cwPos, maxGap)
        : { prevWord: null, nextWord: null };
    const prevWord = neighbors.prevWord;
    const nextWord = neighbors.nextWord;

    const hasAccent = hasVietnameseAccentChar_Viewer_(s);
    const isProtected = isProtectedSingleCharContext_Viewer_(
      s,
      prevWord ? prevWord.str : "",
      nextWord ? nextWord.str : ""
    );

    if (!isProtected && !prevWord && nextWord && cwPos !== -1) {
      const rawNextTok = cwPos + 1 < lineTokens.length ? lineTokens[cwPos + 1].str : "";
      const gapToNext = nextWord.x - (cw.x + cw.w);
      if (isLeadingCircleBulletNoise_Viewer_(s, cw.w, cw.h, band.medH, gapToNext, nextWord.str, rawNextTok)) {
        continue;
      }
    }

    const conf = typeof cw.conf === "number" ? cw.conf : 1;
    if (!isProtected && !hasAccent) {
      if (conf < 0.38) continue;
      if (conf < 0.58) {
        if (lineTokens.length >= 2) {
          if (cw.h < band.medH * 0.52) continue;
          const vOverlap = Math.min(cw.y + cw.h, band.medBot) - Math.max(cw.y, band.medTop);
          if (vOverlap < Math.min(cw.h, band.medH) * 0.4) continue;
        } else {
          const hasSameRowWord = correctedWords.some(function (o) {
            if (!o || o === cw || (o.str || "").trim().length < 2) return false;
            const vOv = Math.min(cw.y + cw.h, o.y + o.h) - Math.max(cw.y, o.y);
            return vOv >= Math.min(cw.h, o.h) * 0.25;
          });
          if (!hasSameRowWord) continue;
        }
      }
    }

    out.push({ str: cw.str, x: cw.x, y: cw.y, w: cw.w, h: cw.h });
  }
  return out;
}

function filterOcrNoiseTokens_Viewer_(items) {
  if (!items || items.length < 2) return items;

  const band = getLineVerticalBand_Viewer_(items);

  return items.filter((cur, idx) => {
    const s = (cur.str || "").trim();
    if (s.length !== 1 || !/^[A-Za-zÀ-ỹ]$/.test(s)) return true;

    const curW = Math.max(1, cur.w || 1);
    const curH = Math.max(1, cur.h || 1);
    const { prevWord, nextWord } = findNeighborWordsAroundIndex_Viewer_(items, idx, 0);
    const hasAccent = hasVietnameseAccentChar_Viewer_(s);
    const isProtected = isProtectedSingleCharContext_Viewer_(
      s,
      prevWord ? prevWord.str : "",
      nextWord ? nextWord.str : ""
    );

    // 1. Chồng lấn 2D >= 35% với từ lân cận -> OCR đọc lặp nét/nhiễu đè chữ
    for (let j = Math.max(0, idx - 2); j <= Math.min(items.length - 1, idx + 2); j++) {
      if (j === idx) continue;
      const other = items[j];
      const minRatio = (other.str || "").trim().length >= 2 ? 0.35 : 0.45;
      if (has2dOverlapRatio_Viewer_(cur, other, minRatio)) return false;
    }

    // 2. Loại bullet tròn "o"/"O" ở đầu ô (trước chữ hoa/động từ BOQ)
    if (!isProtected && !prevWord && nextWord) {
      const rawNextStr = idx + 1 < items.length ? items[idx + 1].str : "";
      const gapToNext = nextWord.x - (cur.x + curW);
      if (isLeadingCircleBulletNoise_Viewer_(s, curW, curH, band.medH, gapToNext, nextWord.str, rawNextStr)) {
        return false;
      }
    }

    const vOverlap = Math.min(cur.y + curH, band.medBot) - Math.max(cur.y, band.medTop);

    // 3. Từ thuộc ngữ cảnh BOQ ("Ô Văng", "Khu O"...): chỉ loại nếu là đốm cực nhỏ hoặc lệch hẳn dòng
    if (isProtected) {
      if (curH < band.medH * 0.4 || vOverlap <= 0) return false;
      return true;
    }

    if (idx === 0 || idx === items.length - 1) {
      return curH >= band.medH * 0.48;
    }

    // 4. Từ 1 ký tự nằm giữa dòng không rõ ngữ cảnh: kiểm tra chiều cao & dải giao theo trục Y
    if (curH < band.medH * (hasAccent ? 0.45 : 0.55)) return false;
    if (vOverlap < Math.min(curH, band.medH) * (hasAccent ? 0.25 : 0.4)) return false;

    return true;
  });
}

function isDimensionOrNumericCell_Viewer_(rawText) {
  if (!rawText) return true;
  const trimmed = String(rawText).trim();
  if (!trimmed || isStandaloneNumberOrMoney_Viewer_(trimmed)) return true;
  const dimRe =
    /^(?:(?:[øφdwhlr]|phi)\s*)?-?\d+(?:[.,]\d+)?(?:\s*(?:mm|cm|dm|m|m2|m3|md|kg|tan|lit|%))?(?:\s*(?:[x×*\/\-–—±+]|(?:\+-))\s*(?:(?:[øφdwhlr]|phi)\s*)?-?\d+(?:[.,]\d+)?(?:\s*(?:mm|cm|dm|m|m2|m3|md|kg|tan|lit|%))?)*$/;
  const norm = removeDiacriticsLower_Viewer_(trimmed)
    .replace(/[()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm) return true;
  if (dimRe.test(norm)) return true;

  // Chặn chuỗi gồm toàn số/tiền/đơn vị đo tách rời (khi nhiều cột KL/ĐG/Thành tiền bị gộp trên 1 hàng)
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    let hasDigit = false;
    const allNumericOrMeasure = parts.every(function (part) {
      if (/\d/.test(part)) hasDigit = true;
      if (isStandaloneNumberOrMoney_Viewer_(part)) return true;
      const pNorm = removeDiacriticsLower_Viewer_(part)
        .replace(/[()[\]{}]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!pNorm) return true;
      if (
        /^(?:m|m2|m3|md|mm|cm|dm|km|kg|tan|lit|l|cai|chiec|bo|tam|vien|cuon|thung|bao|cap|doi|goi|set|pcs|ea|lot|unit|vnd|dong|%|m2\/lop|m2\/mat|m\/lop)$/.test(
          pNorm
        )
      ) {
        return true;
      }
      return dimRe.test(pNorm);
    });
    if (hasDigit && allNumericOrMeasure) return true;
  }
  return false;
}

function isUnitCell_Viewer_(rawText) {
  if (!rawText) return true;
  const norm = removeDiacriticsLower_Viewer_(rawText)
    .replace(/[.\s]+/g, " ")
    .trim();
  if (!norm || /^[-–—]+$/.test(norm)) return true;
  return /^(m|m2|m3|md|mm|cm|dm|km|kg|tan|lit|l|bo|cai|chiec|cay|tam|vien|cuon|thung|bao|cap|doi|he|ht|he thong|goi|tron goi|lan|phan|diem|cum|can|tang|o|lo|truc|vi tri|cong|ngay|thang|nam|ca|gio|set|pcs|ea|lot|item|unit|m2\/lop|m2\/mat|m\/lop)$/.test(
    norm
  );
}

function isExcludedColumnHeader_Viewer_(headerNorm) {
  if (!headerNorm) return false;
  const h = headerNorm
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!h) return false;
  // Bảo vệ tuyệt đối các cột mô tả văn bản kỹ thuật
  if (
    /(noi dung|hang muc|dien giai|ten cong tac|ten vat tu|thong so|chung loai|mo ta|xuat xu|nhan hieu|thuong hieu|nha san xuat|vi tri|khu vuc)/.test(
      h
    )
  ) {
    return false;
  }
  if (/^(stt|tt|so tt|ma|ma so|ma hieu|ma cv|code)$/.test(h)) return true;
  if (/\b(dvt|don vi|don vi tinh|unit)\b/.test(h)) return true;
  if (/(khoi luong|so luong|\bkl\b|\bsl\b|dien tich|the tich|trong luong|so bo|so cai|so tang|so can|he so)/.test(h))
    return true;
  if (
    /(don gia|thanh tien|gia tri|vat lieu|nhan cong|may thi cong|chi phi|tong cong|tong gia|\bdg\b|\bvl\b|\bnc\b|\bmtc\b|\bvat\b)/.test(
      h
    )
  )
    return true;
  if (
    /(kich thuoc|chieu rong|chieu cao|chieu day|chieu dai|duong kinh|\brong\b|\bcao\b|\bday\b|\bdai\b|\bkt\b)/.test(h)
  )
    return true;
  return false;
}

function isTableHeaderLine_Viewer_(lineCells) {
  if (!lineCells || lineCells.length < 3) return false;
  const joined = removeDiacriticsLower_Viewer_(lineCells.map((c) => c.text).join(" "));
  let hits = 0;
  if (/\bstt\b/.test(joined)) hits++;
  if (/(noi dung|hang muc|dien giai|ten vat tu|thong so|chung loai)/.test(joined)) hits++;
  if (/(dvt|don vi|khoi luong|so luong|don gia|thanh tien|kich thuoc)/.test(joined)) hits++;
  if (/(don gia|thanh tien)/.test(joined)) hits++;
  return hits >= 3 || (/\bstt\b/.test(joined) && /(noi dung|hang muc|dien giai|ten vat tu)/.test(joined));
}

function detectColumnsFromCells_Viewer_(rowCellLists, headerCells, pageW, prevPageCols) {
  const BIN_PX = 2;
  const numBins = Math.max(10, Math.ceil(pageW / BIN_PX) + 2);
  const bins = new Int32Array(numBins);
  let multiCellRows = 0;

  for (let r = 0; r < rowCellLists.length; r++) {
    const cells = rowCellLists[r];
    if (cells.length < 2) continue;
    multiCellRows++;
  }

  const maxCellW = multiCellRows > 3 ? pageW * 0.5 : pageW * 0.65;
  for (let r = 0; r < rowCellLists.length; r++) {
    const cells = rowCellLists[r];
    if (cells.length < 2) continue;
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      if (cell.xEnd - cell.x > maxCellW) continue;
      const bStart = Math.max(0, Math.floor(cell.x / BIN_PX));
      const bEnd = Math.min(numBins - 1, Math.floor(cell.xEnd / BIN_PX));
      for (let b = bStart; b <= bEnd; b++) bins[b]++;
    }
  }

  if (headerCells && headerCells.length >= 2) {
    for (let c = 0; c < headerCells.length; c++) {
      const cell = headerCells[c];
      if (cell.xEnd - cell.x > pageW * 0.45) continue;
      const bStart = Math.max(0, Math.floor(cell.x / BIN_PX));
      const bEnd = Math.min(numBins - 1, Math.floor(cell.xEnd / BIN_PX));
      for (let b = bStart; b <= bEnd; b++) bins[b] += 1;
    }
  }

  const extractMergedBands = (floor) => {
    const raw = [];
    let inBand = false;
    let bandStart = 0;
    for (let b = 0; b < numBins; b++) {
      if (bins[b] > floor) {
        if (!inBand) {
          inBand = true;
          bandStart = b;
        }
      } else if (inBand) {
        raw.push({ minX: bandStart * BIN_PX, maxX: b * BIN_PX });
        inBand = false;
      }
    }
    if (inBand) raw.push({ minX: bandStart * BIN_PX, maxX: numBins * BIN_PX });

    const merged = [];
    for (let i = 0; i < raw.length; i++) {
      if (merged.length > 0 && raw[i].minX - merged[merged.length - 1].maxX < 4) {
        merged[merged.length - 1].maxX = raw[i].maxX;
      } else {
        merged.push({ minX: raw[i].minX, maxX: raw[i].maxX });
      }
    }
    return merged;
  };

  const noiseFloor = multiCellRows >= 6 ? Math.max(2, Math.floor(multiCellRows * 0.14)) : multiCellRows >= 3 ? 1 : 0;
  let bands = extractMergedBands(noiseFloor);

  if (bands.length === 0 && noiseFloor > 0) {
    bands = extractMergedBands(0);
  }

  // Chẻ các band bị dính nhau dựa trên rãnh mật độ thấp nhất giữa các ô tiêu đề cột
  if (headerCells && headerCells.length >= 3 && bands.length > 0) {
    const mergedHeaders = [];
    for (const hc of headerCells.slice().sort((a, b) => a.x - b.x || a.xEnd - b.xEnd)) {
      const prev = mergedHeaders[mergedHeaders.length - 1];
      if (prev && hc.x <= prev.xEnd + 4) prev.xEnd = Math.max(prev.xEnd, hc.xEnd);
      else mergedHeaders.push({ x: hc.x, xEnd: hc.xEnd });
    }
    const sortedHeaders = mergedHeaders;
    const refinedBands = [];

    for (let bi = 0; bi < bands.length; bi++) {
      const band = bands[bi];
      const innerHeaders = sortedHeaders.filter((hc) => {
        const cx = (hc.x + hc.xEnd) / 2;
        return cx >= band.minX - 6 && cx <= band.maxX + 6;
      });

      if (innerHeaders.length < 2) {
        refinedBands.push(band);
        continue;
      }

      const splitBounds = [];
      for (let hi = 0; hi < innerHeaders.length - 1; hi++) {
        const hLeft = innerHeaders[hi];
        const hRight = innerHeaders[hi + 1];
        if (hRight.x - hLeft.xEnd < 6) continue;

        const searchStartB = Math.max(0, Math.floor((hLeft.xEnd - 2) / BIN_PX));
        const searchEndB = Math.min(numBins - 1, Math.ceil((hRight.x + 2) / BIN_PX));
        if (searchEndB <= searchStartB) continue;

        let minVal = Infinity;
        let sumMinIdx = 0;
        let countMin = 0;
        for (let b = searchStartB; b <= searchEndB; b++) {
          if (bins[b] < minVal) {
            minVal = bins[b];
            sumMinIdx = b;
            countMin = 1;
          } else if (bins[b] === minVal) {
            sumMinIdx += b;
            countMin++;
          }
        }
        const splitX = Math.round((sumMinIdx / Math.max(1, countMin)) * BIN_PX);
        if (splitX > band.minX + 4 && splitX < band.maxX - 4) {
          splitBounds.push(splitX);
        }
      }

      if (splitBounds.length === 0) {
        refinedBands.push(band);
      } else {
        let curMin = band.minX;
        for (let si = 0; si < splitBounds.length; si++) {
          const sx = splitBounds[si];
          if (sx > curMin + 2) {
            refinedBands.push({ minX: curMin, maxX: sx - 2 });
            curMin = sx + 2;
          }
        }
        if (band.maxX > curMin + 2) {
          refinedBands.push({ minX: curMin, maxX: band.maxX });
        }
      }
    }
    if (refinedBands.length > bands.length) {
      bands = refinedBands;
    }
  }

  if (bands.length === 0 || (bands.length === 1 && prevPageCols && prevPageCols.length >= 3 && !headerCells)) {
    if (prevPageCols && prevPageCols.length > 0) {
      return prevPageCols.map((c) => ({
        minX: c.minX,
        maxX: c.maxX,
        boundLeft: c.boundLeft,
        boundRight: c.boundRight,
        headerNorm: c.headerNorm,
        rows: []
      }));
    }
    if (bands.length === 0) {
      return [{ minX: 0, maxX: pageW, boundLeft: 0, boundRight: pageW, headerNorm: "", rows: [] }];
    }
  }

  const cols = bands.map((b, idx) => ({
    minX: b.minX,
    maxX: b.maxX,
    boundLeft: idx === 0 ? 0 : (bands[idx - 1].maxX + b.minX) / 2,
    boundRight: idx === bands.length - 1 ? pageW : (b.maxX + bands[idx + 1].minX) / 2,
    headerNorm: "",
    rows: []
  }));

  // Gắn tiêu đề cột từ dòng header của chính trang này
  if (headerCells && headerCells.length > 0) {
    for (let h = 0; h < headerCells.length; h++) {
      const hc = headerCells[h];
      const cx = (hc.x + hc.xEnd) / 2;
      let target = cols.find((col) => cx >= col.boundLeft && cx <= col.boundRight);
      if (!target) {
        let bestDist = Infinity;
        for (let ci = 0; ci < cols.length; ci++) {
          const d = Math.abs(cx - (cols[ci].minX + cols[ci].maxX) / 2);
          if (d < bestDist) {
            bestDist = d;
            target = cols[ci];
          }
        }
      }
      if (target) {
        const norm = removeDiacriticsLower_Viewer_(hc.text);
        target.headerNorm = target.headerNorm ? target.headerNorm + " " + norm : norm;
      }
    }
  } else if (prevPageCols && prevPageCols.length > 0) {
    // Kế thừa nhãn cột từ trang PL01 trước nếu trang này không lặp lại tiêu đề bảng
    for (let ci = 0; ci < cols.length; ci++) {
      const col = cols[ci];
      let bestPrev = null;
      let bestOv = 0;
      for (let pi = 0; pi < prevPageCols.length; pi++) {
        const pc = prevPageCols[pi];
        const ov = Math.min(col.maxX, pc.maxX) - Math.max(col.minX, pc.minX);
        if (ov > bestOv) {
          bestOv = ov;
          bestPrev = pc;
        }
      }
      if (bestPrev && bestOv >= Math.min(col.maxX - col.minX, bestPrev.maxX - bestPrev.minX) * 0.45) {
        col.headerNorm = bestPrev.headerNorm || "";
      }
    }
  }

  return cols;
}

function extractBlocksForColumn_Viewer_(col, pageW) {
  const preparedRows = col.rows;
  if (!preparedRows || preparedRows.length === 0) return [];

  const getRowEndX = (r) => {
    const last = r.items[r.items.length - 1];
    return last ? last.x + last.w : r.x;
  };

  const endXs = [];
  const sampleGaps = [];
  for (let i = 0; i < preparedRows.length; i++) {
    if (preparedRows[i].items.length >= 2) endXs.push(getRowEndX(preparedRows[i]));
    if (i > 0) {
      const g = preparedRows[i].baselineY - preparedRows[i - 1].baselineY;
      const refH = preparedRows[i - 1].avgH || 10;
      if (g > 0 && g <= refH * 2.2) sampleGaps.push(g);
    }
  }

  let colRightEdge = col.maxX || 0;
  if (endXs.length >= 3) {
    endXs.sort((a, b) => a - b);
    const p88 = endXs[Math.floor(endXs.length * 0.88)];
    if (p88 > col.minX + 35) colRightEdge = p88;
  }

  let pageBaseStep = 0;
  if (sampleGaps.length >= 3) {
    sampleGaps.sort((a, b) => a - b);
    pageBaseStep = sampleGaps[Math.floor(sampleGaps.length * 0.25)];
  }

  const itemBlocks = [];
  let curBlockItems = [];
  let curBlockLineCount = 0;
  let curBlockHasStt = false;
  let curBlockIsHeading = false;
  let prevRow = null;
  let prevRowBaselineY = -999;
  let prevRowAvgH = 10;

  for (let rIdx = 0; rIdx < preparedRows.length; rIdx++) {
    const rObj = preparedRows[rIdx];
    const yGap = rObj.baselineY - prevRowBaselineY;
    const refStep =
      pageBaseStep > 0 ? Math.max(prevRowAvgH * 1.05, Math.min(pageBaseStep, prevRowAvgH * 1.55)) : prevRowAvgH * 1.3;

    const isSameCellGap = yGap > 0 && yGap <= refStep * 1.35;
    const conflictsStt = curBlockHasStt && rObj.hasStt;
    const headingBoundary = curBlockIsHeading !== rObj.isHeading;

    let wordWrapBroken = false;
    if (prevRow && colRightEdge > 0 && rObj.items.length > 0 && prevRow.items.length > 0) {
      const prevEndX = getRowEndX(prevRow);
      const prevLastStr = (prevRow.items[prevRow.items.length - 1].str || "").trim();
      const firstWord = rObj.items[0];
      const firstWordStr = (firstWord.str || "").trim();
      const firstChar = firstWordStr.charAt(0);
      const isVvStart = /^v\s*\.\s*v\b/i.test(firstWordStr);
      const startsWithUpper =
        !isVvStart &&
        firstChar !== "" &&
        firstChar === firstChar.toUpperCase() &&
        firstChar !== firstChar.toLowerCase();
      const prevEndedJoiner = /[-–—,(/:+]$/.test(prevLastStr);
      const remainingSpace = colRightEdge - prevEndX;

      if (!prevEndedJoiner && startsWithUpper && remainingSpace > firstWord.w + Math.max(10, prevRowAvgH * 1.5)) {
        wordWrapBroken = true;
      }
    }

    const isContinuation =
      isSameCellGap &&
      !conflictsStt &&
      !headingBoundary &&
      !wordWrapBroken &&
      curBlockLineCount > 0 &&
      curBlockLineCount < 6;

    if (isContinuation) {
      curBlockItems.push(...rObj.items);
      curBlockLineCount++;
      if (rObj.hasStt) curBlockHasStt = true;
    } else {
      if (curBlockItems.length > 0) itemBlocks.push(curBlockItems);
      curBlockItems = [...rObj.items];
      curBlockLineCount = 1;
      curBlockHasStt = rObj.hasStt;
      curBlockIsHeading = rObj.isHeading;
    }

    prevRow = rObj;
    prevRowBaselineY = rObj.baselineY;
    prevRowAvgH = rObj.avgH;
  }
  if (curBlockItems.length > 0) itemBlocks.push(curBlockItems);

  return itemBlocks;
}

/**
 * Gom token thành từng dòng ngang theo trục trung tâm dọc (midY) từ trái sang phải.
 * Theo dõi độ trôi midY cục bộ để trang scan hơi nghiêng hoặc chữ in hoa/dấu cao không bị xé đôi dòng.
 */
function groupItemsIntoHorizontalLines_Viewer_(normItems) {
  if (!normItems || normItems.length === 0) return [];

  const sorted = normItems.slice().sort((a, b) => a.x - b.x || a.midY - b.midY);
  const lineGroups = [];

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const itemH = item.h || 10;
    const itemEnd = item.x + Math.max(1, item.w || 1);

    let bestLine = null;
    let bestScore = Infinity;

    for (let li = 0; li < lineGroups.length; li++) {
      const line = lineGroups[li];
      const dx = Math.max(0, item.x - line.lastXEnd);
      const refH = Math.max(6, Math.min(line.anchorH, itemH));
      const tol = Math.max(4.5, refH * 0.58) + Math.min(5, dx * 0.015);
      const diff = Math.abs(item.midY - line.lastMidY);
      if (diff > tol) continue;

      // Ưu tiên dòng nối tiếp theo chiều ngang; tránh gộp nhầm từ chồng lấn khi đã có dòng khác khớp hơn
      const overlapPenalty = item.x < line.lastXEnd - Math.max(2, (item.w || 1) * 0.45) ? 3 : 0;
      const score = diff + overlapPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestLine = line;
      }
    }

    if (bestLine) {
      bestLine.items.push(item);
      bestLine.lastXEnd = Math.max(bestLine.lastXEnd, itemEnd);
      if (bestLine.anchorH < 7 && itemH >= 7) {
        bestLine.anchorH = itemH;
        bestLine.lastMidY = item.midY;
      } else if (itemH >= bestLine.anchorH * 0.65) {
        bestLine.lastMidY = bestLine.lastMidY * 0.35 + item.midY * 0.65;
      }
    } else {
      lineGroups.push({
        items: [item],
        lastMidY: item.midY,
        anchorH: itemH,
        lastXEnd: itemEnd
      });
    }
  }

  lineGroups.sort((a, b) => {
    const midA = a.items.reduce((s, it) => s + it.midY, 0) / a.items.length;
    const midB = b.items.reduce((s, it) => s + it.midY, 0) / b.items.length;
    return midA - midB || a.items[0].x - b.items[0].x;
  });

  return lineGroups.map((g) => g.items);
}

function parsePl01UnitPrice_Viewer_(text) {
  const raw = String(text || "")
    .trim()
    .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "")
    .replace(/\s+[.;:]$/, "")
    .replace(/\s*([.,])\s*/g, "$1");
  let normalized;
  if (/^\d+(?:[.,]\d{1,2})?$/.test(raw)) normalized = raw.replace(",", ".");
  else if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw)) normalized = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw)) normalized = raw.replace(/,/g, "");
  else if (/^\d{1,3}(?:\s+\d{3})+(?:[.,]\d{1,2})?$/.test(raw)) normalized = raw.replace(/\s+/g, "").replace(",", ".");
  const price = Number(normalized);
  return Number.isFinite(price) && price > 0 && price <= Number.MAX_SAFE_INTEGER ? price : null;
}

function parsePl01PartialUnitPrice_Viewer_(text) {
  const raw = String(text || "")
    .trim()
    .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "")
    .replace(/[\s/\\|?!~°[\].,:;]+$/g, "")
    .replace(/\s*([.,])\s*/g, "$1");
  if (!/^\d{1,3}(?:[.,]\d{1,3})+$|^\d+(?:\s+\d{1,3})+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function cleanPl01PriceSearchText_Viewer_(text) {
  return String(text || "")
    .trim()
    .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "")
    .replace(/[\s/\\|?!~°[\].,:;]+$/g, "")
    .replace(/\s*([.,])\s*/g, "$1")
    .trim();
}

function parsePl01MixedPriceGroups_Viewer_(text) {
  const raw = String(text || "")
    .trim()
    .replace(/\s*([.,])\s*/g, "$1");
  if (!/^\d{1,3}(?:[.,]\d{3}){2,}$/.test(raw)) return null;
  return parsePl01UnitPrice_Viewer_(raw.replace(/[.,]/g, ""));
}

function detectPl01ColumnSeparator_Viewer_(texts) {
  let dotCount = 0;
  let commaCount = 0;
  for (const text of Array.isArray(texts) ? texts : []) {
    const raw = String(text || "")
      .trim()
      .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "")
      .replace(/^\(\s*|\s*\)$/g, "")
      .replace(/^[−–-]\s*/, "")
      .replace(/\s*([.,])\s*/g, "$1");
    if (/^\d{1,3}(?:\.\d{3})+$/.test(raw)) dotCount += 1;
    else if (/^\d{1,3}(?:,\d{3})+$/.test(raw)) commaCount += 1;
  }
  if (dotCount >= 2 && dotCount >= commaCount * 3) return ".";
  if (commaCount >= 2 && commaCount >= dotCount * 3) return ",";
  return "";
}

function parsePl01MoneyByColumnSeparator_Viewer_(text, columnSeparator) {
  const clean = String(text || "")
    .trim()
    .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "")
    .replace(/\s+[.;:]$/, "");
  const accounting = clean.match(/^\(\s*(.*?)\s*\)$/);
  const unsignedRaw = (accounting ? accounting[1] : clean).replace(/^[−–-]\s*/, "");
  const raw = unsignedRaw.replace(/\s*([.,])\s*/g, "$1");
  const sign = accounting || /^[−–-]/.test(clean) ? -1 : 1;
  // Tiền VNĐ là số nguyên: mọi nhóm đúng 3 chữ số trộn dấu (≥ 3 nhóm) đều là dấu phân nhóm nghìn.
  if (/^\d{1,3}(?:[.,]\d{3}){2,}$/.test(raw)) {
    const value = Number(raw.replace(/[.,]/g, ""));
    return Number.isSafeInteger(value) && value > 0
      ? { value: sign * value, recovered: raw.includes(".") && raw.includes(","), separator: columnSeparator || "" }
      : null;
  }
  // Khi cột đã xác lập dấu chuẩn (. hoặc ,), chuỗi đúng 2 nhóm 3 chữ số lệch dấu vẫn chỉ là lỗi OCR dấu nghìn.
  if ((columnSeparator === "." || columnSeparator === ",") && /^\d{1,3}[.,]\d{3}$/.test(raw)) {
    const foundSep = raw.includes(".") ? "." : ",";
    const value = Number(raw.replace(/[.,]/g, ""));
    if (Number.isSafeInteger(value) && value > 0) {
      return { value: sign * value, recovered: foundSep !== columnSeparator, separator: columnSeparator };
    }
  }
  const printed = parsePl01UnitPrice_Viewer_(raw);
  return printed !== null ? { value: sign * printed, recovered: false, separator: columnSeparator || "" } : null;
}

function formatPl01IntegerBySeparator_Viewer_(value, separator) {
  if (!Number.isSafeInteger(value) || (separator !== "." && separator !== ",")) return String(value);
  const abs = Math.abs(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return value < 0 ? `-${abs}` : abs;
}

function reconcilePl01VerticalTotals_Viewer_(entries, forcedSeparator = "") {
  const list = Array.isArray(entries) ? entries : [];
  const separator = forcedSeparator || detectPl01ColumnSeparator_Viewer_(list.map((entry) => entry?.text));
  const state = list.map((entry) => {
    const verifiedInput = Number.isFinite(entry?.verifiedTotal) ? entry.verifiedTotal : null;
    const parsed = parsePl01MoneyByColumnSeparator_Viewer_(entry?.text, separator);
    const amount = verifiedInput ?? parsed?.value ?? null;
    return {
      ...entry,
      amount,
      normalizedText:
        amount !== null && Number.isSafeInteger(amount) && separator
          ? formatPl01IntegerBySeparator_Viewer_(amount, separator)
          : String(entry?.text || ""),
      separatorRecovered: Boolean(verifiedInput === null && parsed?.recovered),
      verticalVerified: false,
      verticalMatchDirection: "",
      verticalChildCount: 0,
      isResolved: verifiedInput !== null
    };
  });

  // Kiểm tra tổng dọc cho các dòng tổng không có phép nhân KL × ĐG (chạy tối đa 3 lượt cho tổng lồng nhau).
  const checkSlice = (indices) => {
    if (indices.length < 1) return null;
    const values = indices.map((idx) => state[idx].amount);
    if (!values.every((value) => Number.isFinite(value))) return null;
    return values.reduce((sum, value) => sum + value, 0);
  };
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    for (let i = 0; i < state.length; i += 1) {
      const row = state[i];
      if (!row.isSummary || row.isResolved || row.verticalVerified || !Number.isFinite(row.amount)) continue;
      // 1) Tổng phía trên (các dòng con nằm liền bên dưới, dừng ở dòng tổng kế tiếp cùng/cao hơn).
      const below = [];
      let sumBelow = 0;
      for (let j = i + 1; j < state.length; j += 1) {
        const child = state[j];
        if (child.isSummary) {
          if (Number.isFinite(row.level) && Number.isFinite(child.level) && child.level <= row.level) break;
          if (!Number.isFinite(row.level) && below.length > 0) break;
          if (child.verticalVerified && Number.isFinite(child.amount)) {
            below.push(j);
            sumBelow += child.amount;
          }
          continue;
        }
        if (!Number.isFinite(child.amount)) break;
        below.push(j);
        sumBelow += child.amount;
      }
      if (below.length >= 2 && Math.abs(row.amount - sumBelow) < 1) {
        row.verticalVerified = true;
        row.verticalMatchDirection = "below";
        row.verticalChildCount = below.length;
        changed = true;
        continue;
      }
      if (below.length === 1 && Math.abs(row.amount - sumBelow) < 1 && state[below[0]].isResolved) {
        row.verticalVerified = true;
        row.verticalMatchDirection = "below";
        row.verticalChildCount = 1;
        changed = true;
        continue;
      }
      // 2) Tổng phía dưới (dòng tổng cộng cuối bảng, cộng các dòng con/tổng mục ngay bên trên).
      const aboveDetail = [];
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = state[j];
        if (prev.isSummary) break;
        if (!Number.isFinite(prev.amount)) break;
        aboveDetail.unshift(j);
      }
      const sumAboveDetail = aboveDetail.length >= 2 ? checkSlice(aboveDetail) : null;
      if (sumAboveDetail !== null && Math.abs(row.amount - sumAboveDetail) < 1) {
        row.verticalVerified = true;
        row.verticalMatchDirection = "above";
        row.verticalChildCount = aboveDetail.length;
        changed = true;
        continue;
      }
      // 3) Dòng tổng cộng toàn bảng cộng các dòng tổng cùng cấp đã kiểm chứng dọc phía trên.
      const aboveSummaries = [];
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = state[j];
        if (!prev.isSummary || !prev.verticalVerified || !Number.isFinite(prev.amount)) continue;
        if (Number.isFinite(row.level) && Number.isFinite(prev.level) && prev.level !== row.level + 1) continue;
        aboveSummaries.unshift(j);
      }
      const sumAboveSummaries = aboveSummaries.length >= 2 ? checkSlice(aboveSummaries) : null;
      if (sumAboveSummaries !== null && Math.abs(row.amount - sumAboveSummaries) < 1) {
        row.verticalVerified = true;
        row.verticalMatchDirection = "above";
        row.verticalChildCount = aboveSummaries.length;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { separator, rows: state };
}

function pl01PriceColumnType_Viewer_(text) {
  const header = removeDiacriticsLower_Viewer_(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (/^(?:d\s*[vy]\s*t|don vi(?: tinh)?|unit(?! price))\b/.test(header)) return "unit";
  if (/^(?:khoi (?:so )?luong|so luong|luong|qty|quantity|kl|sl)$/.test(header)) return "quantity";
  if (/^(?:thanh ti(?:e)?n|amount|tong tien)\b/.test(header)) return "total";
  const isUnitPrice = /^(?:don gia|d\s*g|unit price)\b/.test(header);
  const isTotalPrice = /^(?:tong (?:don gia|dg)|don gia (?:vnd )?(?:tong|cong)|total unit price)\b/.test(header);
  const isComponent =
    /^(?:vat tu|vat lieu|nhan cong|may thi cong|thiet bi|vtp|mtc|vl|nc)\b/.test(header) ||
    (isUnitPrice && /\b(?:vat tu|vat lieu|nhan cong|may thi cong|thiet bi|vtp|mtc|vl|nc)\b/.test(header));
  if (isComponent && !isTotalPrice) return "pricePart";
  if ((isTotalPrice || isUnitPrice) && !/\b(?:thanh tien|usd|eur|cny)\b/.test(header))
    return isTotalPrice ? "totalPrice" : "price";
  if (
    /(?:^|\s)(?:don gia|d\s*g|unit price)\b/.test(header) &&
    !/\b(?:khoi|so)\s+luong\b|\b(?:dvt|don vi|vat tu|vat lieu|nhan cong|may thi cong|thiet bi|vtp|mtc|vl|nc|thanh tien|usd|eur|cny|bao gom|khong bao gom|ghi chu|thoi gian|noi dung|hang muc)\b/.test(
      header
    )
  )
    return "price";
  if (/^(?:noi dung|hang muc|dien giai|ten|mo ta|cong tac|cong viec|description)\b/.test(header)) return "name";
  return "";
}

function pl01PositiveNumbers_Viewer_(text, field) {
  let raw = String(text || "")
    .trim()
    .replace(/\s+[.;:]$/, "")
    .replace(/\s*(?:VND|VNĐ|đồng|₫|đ)$/i, "");
  if (field === "total") {
    // Ghi chú trong ô thành tiền chỉ được bỏ khi đứng sau số và có chữ.
    const annotated = raw.match(/^(\d[\d.,]*(?:\s+\d{3})*)\s+(?:[-–—]\s*)?([\p{L}(].*)$/u);
    if (annotated && /\p{L}/u.test(annotated[2])) raw = annotated[1];
    raw = raw.replace(/\s+[|│–—-]+$/, "");
  } else if (field === "quantity") {
    // Cột khối lượng có thể bị dính vách ngăn "|" hoặc chữ chú thích từ cột kế bên.
    const clipped = raw.match(/^(\d[\d.,]*)\s+(?:[|│]\s*)?[\p{L}].*$/u) || raw.match(/^(\d[\d.,]*)\s*[|│]\s*[^\d].*$/u);
    if (clipped) raw = clipped[1];
  }
  const values = new Set();
  const monetary = parsePl01UnitPrice_Viewer_(raw);
  if (monetary !== null) values.add(monetary);
  if (/^\d+[.,]\d{1,5}$/.test(raw)) {
    const decimal = Number(raw.replace(",", "."));
    if (decimal > 0) values.add(decimal);
  }
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,5}$/.test(raw)) values.add(Number(raw.replace(/\./g, "").replace(",", ".")));
  if (/^\d{1,3}(?:,\d{3})+\.\d{1,5}$/.test(raw)) values.add(Number(raw.replace(/,/g, "")));
  if (/^\d{1,3}(?:[.,]\d{3}){2,}$/.test(raw)) {
    const digits = Number(raw.replace(/[.,]/g, ""));
    if (field === "quantity") values.add(digits / 1000);
    if (field === "total") values.add(digits);
  }
  return Array.from(values).filter((value) => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER);
}

const PL01_PRICE_UNIT_LABELS_VIEWER = {
  bo: "Bộ",
  bq: "Bộ",
  cai: "cái",
  cal: "cái",
  cay: "cây",
  chuyen: "chuyến",
  coc: "cọc",
  cot: "cột",
  doi: "đôi",
  goi: "gói",
  mong: "móng",
  nguoi: "người",
  panel: "panel",
  soi: "sợi",
  tam: "tấm",
  tan: "tấn",
  tang: "tầng",
  thang: "tháng",
  the: "thẻ",
  tron: "trọn gói",
  "tron goi": "trọn gói",
  "tong hop": "tổng hợp",
  "vi tri": "vị trí",
  "m2/lop": "m²/lớp",
  "m2/mat": "m²/mặt",
  "m/lop": "m/lớp"
};

function canonicalPl01PriceUnit_Viewer_(text) {
  const raw = String(text || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s*\.$/, "");
  const normalized = removeDiacriticsLower_Viewer_(raw).replace(/\s+/g, " ");
  const measured = normalized.match(/^(?:([1-9]\d*)\s*)?m[.\s^]*([23])$/);
  if (measured) return (measured[1] ? measured[1] + " " : "") + (measured[2] === "2" ? "m²" : "m³");
  const scaledLength = normalized.match(/^([1-9]\d*)\s*m$/);
  if (scaledLength) return `${scaledLength[1]} m`;
  if (/^[1i|]ỗ$/iu.test(raw)) return "lỗ";
  if (Object.prototype.hasOwnProperty.call(PL01_PRICE_UNIT_LABELS_VIEWER, normalized)) {
    return PL01_PRICE_UNIT_LABELS_VIEWER[normalized];
  }
  if (/^(?:hố|hộ)$/iu.test(raw)) return raw.toLowerCase();
  if (!/\p{L}/u.test(raw)) return "";
  return isUnitCell_Viewer_(normalized) || /^(?:thanh|tim|block|khung|xe)$/.test(normalized) ? raw.toLowerCase() : "";
}

function pl01UnitTokensAreAdjacent_Viewer_(left, right) {
  const height = Math.max(left.h, right.h);
  const leftY = left.midY ?? left.y;
  const rightY = right.midY ?? right.y;
  const gap = right.x - left.x - left.w;
  return (
    height > 0 &&
    gap >= -height * 0.25 &&
    gap <= height &&
    Number.isFinite(leftY) &&
    Number.isFinite(rightY) &&
    Math.abs(leftY - rightY) <= height * 0.6
  );
}

function normalizePl01PriceUnit_Viewer_(text, items = []) {
  const raw = String(text || "")
    .trim()
    .replace(/\s*\.$/, "");
  const withinCell = (value, tokens) => {
    const unit = canonicalPl01PriceUnit_Viewer_(value);
    const [factor, symbol] = tokens;
    if (
      /^[1-9]\d* m/.test(unit) &&
      symbol &&
      /^\d+$/.test(factor.str) &&
      !pl01UnitTokensAreAdjacent_Viewer_(factor, symbol)
    )
      return "";
    return unit;
  };
  if (items.length > 1) {
    const tokens = items.map((item) => ({ ...item, unit: canonicalPl01PriceUnit_Viewer_(item.str) }));
    const candidates = tokens.filter((item) => item.unit && item.w > 0).sort((a, b) => a.h - b.h);
    const [unit] = candidates;
    if (unit) {
      const clean = tokens.filter((item) => {
        if (item === unit) return true;
        const overlap = Math.min(item.x + item.w, unit.x + unit.w) - Math.max(item.x, unit.x);
        // Dấu mộc có thể tạo chữ đè lên đơn vị, kể cả khi chữ đó trùng tên một đơn vị khác.
        if (overlap >= unit.w * 0.6 && (!item.unit || item.unit === unit.unit || item.h >= unit.h * 1.8)) return false;
        // Chỉ tách chữ từ ô liền kề khi hai cụm cách nhau rõ ràng. Giữ hệ số đơn vị in cùng hàng.
        const gap = Math.max(item.x - (unit.x + unit.w), unit.x - (item.x + item.w));
        return item.unit || !/\p{L}/u.test(item.str) || gap < Math.max(item.h, unit.h) * 2;
      });
      const recovered = withinCell(clean.map((item) => item.str).join(" "), clean);
      if (recovered) return recovered;
      // Khi chữ từ cột liền kề bên trái hoặc phải lẫn vào ô ĐVT, giữ lại token ĐVT đứng riêng.
      if (candidates.length === 1 && unit === tokens[tokens.length - 1]) {
        const prefix = tokens.slice(0, -1);
        const prefixText = prefix.map((item) => item.str).join(" ");
        const prev = prefix[prefix.length - 1];
        const gapFromPrefix = unit.x - (prev.x + prev.w);
        if (!/\d/.test(prefixText) && (/[),.:;|]$/.test(prefixText) || gapFromPrefix >= unit.h * 0.4)) {
          return unit.unit;
        }
      }
      if (candidates.length === 1 && unit === tokens[0] && tokens.length >= 2) {
        const suffix = tokens.slice(1);
        const suffixText = suffix.map((item) => item.str).join(" ");
        const next = suffix[0];
        const gapToSuffix = next.x - (unit.x + unit.w);
        if (!/\d/.test(suffixText) && (/[(),.:;|]/.test(suffixText) || gapToSuffix >= unit.h * 0.4)) {
          return unit.unit;
        }
      }
    }
  }
  const canonical = withinCell(raw, items);
  if (canonical) return canonical;
  if (/^m[23]\d+$/i.test(raw.normalize("NFKC").replace(/[\s.^]/g, ""))) return "";
  return /^[\p{L}][\p{L}\d²³.^/\s-]{0,20}$/u.test(raw) ? raw : "";
}

function findPl01TotalPriceLayout_Viewer_(lines, headerIndex, pageW) {
  if (headerIndex < 0) return null;
  const tokens = [];
  for (let index = Math.max(0, headerIndex - 3); index <= Math.min(lines.length - 1, headerIndex + 2); index++) {
    const cells = lines[index];
    // Hai ô số trở lên là dấu hiệu dòng BOQ; một ô số lẻ có thể đến từ con dấu.
    if (cells.filter((cell) => /^\d[\d.,\s]*$/.test(cell.text.trim())).length >= 2) continue;
    for (const cell of cells) {
      for (const item of cell.items) {
        const words = removeDiacriticsLower_Viewer_(item.str).match(/[a-z]+/g) || [];
        words.forEach((word, part) =>
          tokens.push({ word, line: index, cell, x: item.x + (item.w * (part + 0.5)) / words.length })
        );
      }
    }
  }
  const locate = (words) => {
    const near = (last, next) =>
      (next.line === last.line &&
        next.x > last.x &&
        next.x - last.x <= pageW * (next.cell === last.cell ? 0.055 : 0.032)) ||
      (next.line > last.line && next.line - last.line <= 2 && Math.abs(next.x - last.x) <= pageW * 0.023);
    const follow = (found) => {
      if (found.length === words.length) return [found];
      return tokens
        .filter((token) => token.word === words[found.length] && near(found[found.length - 1], token))
        .flatMap((token) => follow([...found, token]));
    };
    return tokens
      .filter((token) => token.word === words[0])
      .flatMap((token) => follow([token]))
      .map((match) => ({
        line: match[0].line,
        x: match.reduce((sum, token) => sum + token.x, 0) / match.length
      }));
  };
  const find = (words) => locate(words).map(({ x }) => x);
  const prices = find(["tong", "don", "gia"]);
  if (!prices.length) prices.push(...find(["don", "gia", "tong"]));
  const unitAnchors = find(["don", "vi"]);
  const volumeAnchors = find(["khoi", "luong"]);
  const countAnchors = find(["so", "luong"]);
  const quantityAnchors = volumeAnchors.length ? volumeAnchors : countAnchors;
  const priceHeadings = locate(["don", "gia"]);
  const amountHeadings = locate(["thanh", "tien"]);
  const amountAnchors = amountHeadings.map(({ x }) => x);
  const totalAnchors = find(["tong", "tien"]);
  const workNameAnchors = lines
    .slice(Math.max(0, headerIndex - 3), headerIndex + 3)
    .flat()
    .filter((cell) => {
      const title = removeDiacriticsLower_Viewer_(cell.text)
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      return /^(?:noi dung cong viec|hang muc(?: noi dung cong viec| cong viec)?|ten (?:cong viec|hang muc|san pham)|cong tac)$/.test(
        title
      );
    })
    .map((cell) => (cell.x + cell.xEnd) / 2);
  const headers = [
    ["workName", "", workNameAnchors],
    ["unitAbbreviation", "", find(["dvt"])],
    ["unit", "don vi", unitAnchors],
    ["quantity", "khoi luong", volumeAnchors],
    ["quantity", "so luong", countAnchors],
    ["price", "don gia", priceHeadings.map(({ x }) => x)],
    ["total", "thanh tien", amountAnchors],
    ["total", "tong tien", totalAnchors]
  ];
  const componentHeadings = locate(["vat", "tu"]).concat(locate(["vat", "lieu"]), locate(["nhan", "cong"]));
  const componentAnchors = componentHeadings.map(({ x }) => x);
  const hasSplitPrice = quantityAnchors.some((quantity) =>
    componentAnchors.some(
      (x, index) =>
        x > quantity &&
        componentAnchors.slice(index + 1).some((other) => other > quantity && Math.abs(x - other) > pageW * 0.025)
    )
  );

  // Phân biệt cột Tổng cộng dưới Đơn giá với Thành tiền hoặc tổng cộng của cả nhóm công tác.
  if (!prices.length) {
    const sums = locate(["tong", "cong"]);
    const groupedPrices = sums.filter((sum) =>
      priceHeadings.some(
        (heading) =>
          heading.x < sum.x &&
          sum.line > heading.line &&
          sum.line - heading.line <= 3 &&
          amountHeadings.some((amount) => amount.x > sum.x && Math.abs(amount.line - sum.line) <= 2) &&
          componentHeadings.some(
            (part) =>
              part.line > heading.line &&
              Math.abs(part.line - sum.line) <= 1 &&
              part.x < sum.x &&
              quantityAnchors.some((quantity) => quantity < part.x)
          )
      )
    );
    if (groupedPrices.length === 1) {
      const [price] = groupedPrices;
      const groupedAmounts = sums.filter(
        (sum) =>
          Math.abs(sum.line - price.line) <= 1 &&
          amountHeadings.some(
            (heading) =>
              price.x < heading.x &&
              heading.x < sum.x &&
              sum.line > heading.line &&
              componentHeadings.some((part) => price.x < part.x && part.x < sum.x && part.line === sum.line)
          )
      );
      headers.push(["totalPrice", "tong don gia", [price.x]]);
      return {
        requiresTotal: true,
        price: price.x,
        groupedAmount: groupedAmounts.length === 1 ? groupedAmounts[0].x : undefined,
        headers
      };
    }
  }

  const [price] = prices;
  if (prices.length !== 1) {
    return { requiresTotal: prices.length > 0 || hasSplitPrice, headers };
  }
  const amounts = find(["tong", "thanh", "tien"]).filter((x) => x > price);
  const amountLabel = lines
    .slice(Math.max(0, headerIndex - 3), headerIndex + 2)
    .flat()
    .filter((cell) => /^tong thanh\b/.test(removeDiacriticsLower_Viewer_(cell.text)))
    .map((cell) => (cell.x + cell.xEnd) / 2)
    .filter((x) => x > price);
  const ordinaryTotals = amountAnchors.filter((x) => x > price);
  const totals = amounts.length
    ? amounts
    : ordinaryTotals.filter(
        (x) => !amountLabel.length || amountLabel.some((anchor) => Math.abs(anchor - x) < pageW * 0.03)
      );
  const units = unitAnchors.concat(find(["dvt"])).filter((x) => x < price);
  const quantities = volumeAnchors.filter((x) => x < price);
  if (!quantities.length) quantities.push(...countAnchors.filter((x) => x < price));
  if (totals.length !== 1 || units.length !== 1 || quantities.length !== 1 || units[0] >= quantities[0])
    return { requiresTotal: true, price, headers };
  return { requiresTotal: true, unit: units[0], quantity: quantities[0], price, total: totals[0], headers };
}

function findPl01GroupedPriceHeader_Viewer_(lines, pageW) {
  for (let index = 0; index < lines.length; index++) {
    const cells = lines[index];
    const work = cells.filter((cell) => pl01PriceColumnType_Viewer_(cell.text) === "name");
    if (work.length !== 1 || cells.some((cell) => parsePl01UnitPrice_Viewer_(cell.text) !== null)) continue;

    const layout = findPl01TotalPriceLayout_Viewer_(lines, index, pageW);
    if (!layout.requiresTotal || !(layout.price < layout.groupedAmount)) continue;
    const units = layout.headers
      .filter(([role]) => role === "unit" || role === "unitAbbreviation")
      .flatMap(([, , positions]) => positions);
    const volumes = layout.headers.find(([role, label]) => role === "quantity" && label === "khoi luong")[2];
    if (units.length !== 1 || volumes.length !== 1) continue;

    // Hai cột tổng phải thuộc riêng nhóm Đơn giá và Thành tiền trên cùng dải tiêu đề.
    if (work[0].xEnd < Math.min(units[0], volumes[0]) && Math.max(units[0], volumes[0]) < layout.price)
      return { index, layout };
  }
  return null;
}

function completePl01PriceHeaders_Viewer_(columns, layout) {
  for (const [type, label, anchors] of layout?.headers || []) {
    if (!label || anchors.length !== 1 || (type === "price" && layout.requiresTotal)) continue;
    if (columns.some((col) => pl01PriceColumnType_Viewer_(col.headerNorm) === type)) continue;
    const [x] = anchors;
    const column = columns.find((col) => x >= col.boundLeft && x < col.boundRight);
    if (!column) continue;
    const groupedPrice =
      type === "totalPrice" && (!column.headerNorm || pl01PriceColumnType_Viewer_(column.headerNorm) === "price");
    const blankQuantity =
      type === "quantity" &&
      !column.headerNorm &&
      columns.some((col) => pl01PriceColumnType_Viewer_(col.headerNorm) === "unit" && col.boundRight <= x) &&
      columns.some(
        (col) => ["price", "totalPrice"].includes(pl01PriceColumnType_Viewer_(col.headerNorm)) && col.boundLeft > x
      );
    if (groupedPrice || blankQuantity || label.split(" ").includes(column.headerNorm)) column.headerNorm = label;
  }

  if (layout?.groupedAmount === undefined) return;
  const amount = columns.find((col) => layout.groupedAmount >= col.boundLeft && layout.groupedAmount < col.boundRight);
  if (!amount) return;
  const amountType = pl01PriceColumnType_Viewer_(amount.headerNorm);
  if (amountType && amountType !== "total") return;
  for (const col of columns) {
    if (col !== amount && pl01PriceColumnType_Viewer_(col.headerNorm) === "total") col.headerNorm = "";
  }
  amount.headerNorm = "thanh tien";
}

function pl01WorkNameColumn_Viewer_(columns) {
  const names = columns.filter((col) => pl01PriceColumnType_Viewer_(col.headerNorm) === "name");
  if (names.length === 1) return names[0];
  const primary = names.filter((col) =>
    /^(?:noi dung|hang muc|dien giai|ten|cong tac|cong viec)\b/.test(col.headerNorm)
  );
  return primary.length === 1 ? primary[0] : null;
}

function completePl01PriceHeadersFromNearbyRows_Viewer_(original, layout) {
  if (!layout?.headers?.length || layout.requiresTotal) return null;
  const columns = original.map((column) => ({ ...column }));
  const columnAt = (x) => columns.find((column) => x >= column.boundLeft && x < column.boundRight);
  const headers = layout.headers.filter(([, , anchors]) => anchors.length === 1);
  const anchorFor = (type, label) =>
    headers.find(([kind, title]) => kind === type && (!label || title === label))?.[2][0];
  const priceX = anchorFor("price");
  if (!Number.isFinite(priceX)) return null;

  let changed = false;
  const workAnchors = layout.headers.find(([role]) => role === "workName")?.[2] || [];
  const namedColumns = [...new Set(workAnchors.map(columnAt).filter(Boolean))];
  if (!pl01WorkNameColumn_Viewer_(columns) && namedColumns.length === 1 && !namedColumns[0].headerNorm) {
    namedColumns[0].headerNorm = "noi dung cong viec";
    changed = true;
  }
  const names = columns.filter((column) => pl01PriceColumnType_Viewer_(column.headerNorm) === "name");
  const work = names.filter(
    (column) => !/\b(?:thong so ky thuat|dac tinh ky thuat|quy cach vat tu|chung loai vat tu)\b/.test(column.headerNorm)
  );
  if (names.length > 1 && work.length === 1) {
    // Một tiêu đề diễn giải thông số không phải là cột nội dung công việc.
    for (const column of names) {
      if (column !== work[0]) column.headerNorm = "thong so ky thuat";
    }
    changed = true;
  }
  const name = pl01WorkNameColumn_Viewer_(columns);
  if (!name || priceX <= name.minX) return null;

  const unitAnchors = layout.headers
    .filter(([role]) => role === "unit" || role === "unitAbbreviation")
    .flatMap(([, , anchors]) => anchors);
  const units = [...new Set(unitAnchors.map(columnAt).filter(Boolean))];
  const unitX = units.length === 1 ? (units[0].minX + units[0].maxX) / 2 : undefined;
  const quantityX = anchorFor("quantity", "khoi luong") ?? anchorFor("quantity", "so luong");
  const totalX = anchorFor("total", "thanh tien") ?? anchorFor("total", "tong tien");
  const canRead = {
    unit: (row) => isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(row.text, row.items)),
    quantity: (row) => pl01SignedNumbers_Viewer_(row.text, "quantity").length > 0,
    price: (row) => parsePl01UnitPrice_Viewer_(row.text) !== null,
    total: (row) => pl01TotalCellNumbers_Viewer_(row).length > 0
  };
  for (const [role, label, x] of [
    ["unit", "dvt", unitX],
    ["quantity", "khoi luong", quantityX < priceX ? quantityX : undefined],
    ["price", "don gia", priceX],
    ["total", "thanh tien", totalX > priceX ? totalX : undefined]
  ]) {
    if (!Number.isFinite(x) || columns.some((column) => pl01PriceColumnType_Viewer_(column.headerNorm) === role))
      continue;
    const column = columnAt(x);
    if (
      !column ||
      (column.headerNorm && !(role === "quantity" && /^(?:so |khoi )?luong(?: khoi)?$/.test(column.headerNorm)))
    )
      continue;
    // Chỉ dùng vị trí tiêu đề khi kiểu dữ liệu trong cột lặp lại trên nhiều hàng.
    if (column.rows.filter(canRead[role]).length >= 3) {
      column.headerNorm = label;
      changed = true;
    }
  }
  return changed ? columns : null;
}

function appendPl01PricesFromRecoveredHeaders_Viewer_(rows, columns, headerCells, lines, pageNum, pageW, layout) {
  const recovered = completePl01PriceHeadersFromNearbyRows_Viewer_(columns, layout);
  if (!recovered) return;
  setPl01WorkContentRight_Viewer_(recovered, headerCells, lines);
  const candidates = [];
  appendPl01PriceRows_Viewer_(candidates, recovered, pageNum, pageW, false);
  const pricedLines = new Set(
    candidates.filter((row) => row.verified && row.line === row.priceLine).map((row) => row.line)
  );
  const pricedAnchors = new Set(candidates.filter((row) => row.verified).map((row) => row.priceLine));
  const nameRows = pl01WorkNameColumn_Viewer_(recovered).rows;
  const nameByLine = new Map(nameRows.map((row, index) => [row.lineIndex, { row, previous: nameRows[index - 1] }]));
  const anchored = candidates.filter((row) => {
    if (
      (!row.verified && !row.priceMismatch) ||
      !row.workContent ||
      /^(?:bao gom|khong bao gom|ghi chu|tru|gom|trong do|chi tiet)\b/.test(
        removeDiacriticsLower_Viewer_(row.workContent)
      )
    )
      return false;
    const source = lines[row.line];
    if (!source || source.isGroupStt) return false;
    if (source.hasStt) {
      // STT có thể được căn giữa ô cao. Khi chữ bên trên còn liền mạch, giữ hàng đó để đối chiếu tên đầy đủ.
      const name = nameByLine.get(row.line);
      const previous = name?.previous;
      if (!previous || previous.hasStt || pricedAnchors.has(previous.lineIndex)) return true;
      const gap = name.row.baselineY - name.row.avgH / 2 - (previous.baselineY - previous.avgH / 2);
      const sameIndent = Math.abs(name.row.x - previous.x) <= Math.max(name.row.avgH, previous.avgH);
      return !sameIndent || gap <= 0 || gap > Math.max(name.row.avgH, previous.avgH) * 1.6;
    }
    // Nếu bảng không đánh số, cần các hàng giá liền kề để tránh lấy một dòng mô tả làm tên công việc.
    return (
      row.line === row.priceLine &&
      !lines[row.line - 1]?.hasStt &&
      !lines[row.line + 1]?.hasStt &&
      pricedLines.has(row.line - 1) &&
      pricedLines.has(row.line + 1)
    );
  });
  mergePl01VerifiedPriceRows_Viewer_(rows, anchored, true);
}

function setPl01WorkContentRight_Viewer_(columns, headers, lines) {
  const column = pl01WorkNameColumn_Viewer_(columns);
  if (!column || !headers?.length) return;
  const center = (cell) => (cell.x + cell.xEnd) / 2;
  const work = headers.find(
    (cell) =>
      center(cell) >= column.boundLeft &&
      center(cell) < column.boundRight &&
      pl01PriceColumnType_Viewer_(cell.text) === "name"
  );
  if (!work) return;
  const next = headers.find((cell) => cell.x >= work.xEnd);
  if (
    !next ||
    !/^(?:chung loai|thong so|quy cach|mo ta ky thuat|dac tinh ky thuat)\b/.test(
      removeDiacriticsLower_Viewer_(next.text)
    )
  )
    return;

  // Cột vật tư có thể bị gán nhầm vào dải cột công việc khi OCR đọc cả ô theo tọa độ đầu dòng.
  const starts = [];
  for (const { cells } of lines) {
    const left = cells.find((cell) => cell.x >= column.boundLeft && cell.x < center(work) && /\p{L}/u.test(cell.text));
    if (!left) continue;
    const right = cells.find(
      (cell) =>
        cell.x >= Math.max(work.xEnd, left.xEnd + left.avgH) &&
        cell.x < column.boundRight &&
        cell.xEnd >= center(next) &&
        /\p{L}/u.test(cell.text)
    );
    if (right) starts.push(right.x);
  }
  const drift = work.avgH * 0.8;
  const boundary = starts.sort((a, b) => a - b).find((x, index) => starts[index + 1] - x <= drift);
  if (boundary !== undefined) column.workContentRight = boundary;
}

function pl01WorkContent_Viewer_(tokens, column) {
  const right = column.workContentRight ?? column.boundRight;
  return tokens
    .filter((token) => {
      const center = token.x + token.w / 2;
      return center >= column.boundLeft && center < right;
    })
    .map((token) => token.str)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSupportedPl01PriceUnit_Viewer_(unit) {
  return Boolean(canonicalPl01PriceUnit_Viewer_(unit));
}

function getPl01RowsWithUnit_Viewer_(rows) {
  return rows.filter((row) => isSupportedPl01PriceUnit_Viewer_(row.unit));
}

function repairPl01PriceColumns_Viewer_(columns) {
  const typeOf = (column) => pl01PriceColumnType_Viewer_(column.headerNorm);
  const populatedRows = (column) => column.rows.filter((row) => /[\p{L}\d]/u.test(row.text)).length;
  const numberRows = (column) =>
    column.rows.filter((row) => pl01PositiveNumbers_Viewer_(row.text, "quantity").length > 0).length;
  const unitRows = (column) =>
    column.rows.filter((row) => {
      const unit = normalizePl01PriceUnit_Viewer_(row.text, row.items);
      return isSupportedPl01PriceUnit_Viewer_(unit);
    }).length;
  const repaired = columns.map((column) => ({ ...column }));
  const quantities = repaired.filter((column) => typeOf(column) === "quantity");
  const unitColumns = repaired.filter((column) => typeOf(column) === "unit");
  const [merged] = unitColumns;
  let changed = false;

  // Tiêu đề ĐVT và Khối lượng có thể bị OCR dính vào cột số liền bên phải.
  if (
    quantities.length === 0 &&
    unitColumns.length === 1 &&
    /\b(?:khoi|so) luong\b/.test(merged.headerNorm) &&
    numberRows(merged) >= 2 &&
    numberRows(merged) > unitRows(merged) * 2
  ) {
    merged.headerNorm = "khoi luong";
    changed = true;
  }

  if (quantities.length > 1) {
    // Cột số bộ đứng cạnh khối lượng quy đổi. Ưu tiên nhãn đầy đủ của khối lượng.
    const full = quantities.filter((column) => /^khoi (?:so )?luong$/.test(column.headerNorm));
    if (
      full.length === 1 &&
      quantities.every((column) => column === full[0] || /^(?:so )?luong$/.test(column.headerNorm))
    ) {
      for (const column of quantities) {
        if (column !== full[0]) column.headerNorm = "";
      }
      changed = true;
    }
  }

  // Khi mất cả hai tiêu đề, chỉ khôi phục cặp cột đứng sát trước đơn giá nếu kiểu dữ liệu rõ ràng.
  if (!repaired.some((column) => typeOf(column) === "quantity")) {
    const prices = repaired.filter((column) => ["price", "totalPrice"].includes(typeOf(column)));
    if (prices.length === 1) {
      const priceIndex = repaired.indexOf(prices[0]);
      const candidate = repaired[priceIndex - 1];
      const unit = repaired[priceIndex - 2];
      if (candidate && !candidate.headerNorm && unit && (!unit.headerNorm || typeOf(unit) === "unit")) {
        const quantities = numberRows(candidate);
        const units = unitRows(unit);
        if (
          quantities >= 3 &&
          quantities * 4 >= populatedRows(candidate) * 3 &&
          units >= 3 &&
          units * 4 >= populatedRows(unit) * 3
        ) {
          candidate.headerNorm = "khoi luong";
          changed = true;
        }
      }
    }
  }

  const quantityColumns = repaired.filter((column) => typeOf(column) === "quantity");
  if (!repaired.some((column) => typeOf(column) === "unit") && quantityColumns.length === 1) {
    const quantity = quantityColumns[0];
    const previous = repaired[repaired.indexOf(quantity) - 1];
    if (previous && !previous.headerNorm) {
      const units = unitRows(previous);
      const populated = populatedRows(previous);
      if (units >= 2 && units * 4 >= populated * 3) {
        previous.headerNorm = "dvt";
        changed = true;
      }
    }
  }
  return changed ? repaired : null;
}

function inferPl01PriceColumns_Viewer_(columns, requiresTotal, layout) {
  const typeOf = (column) => pl01PriceColumnType_Viewer_(column.headerNorm);
  if (["unit", "quantity", "total"].every((type) => columns.filter((column) => typeOf(column) === type).length === 1))
    return null;

  const totalPrices = columns.filter((column) => typeOf(column) === "totalPrice");
  const anchor = layout?.price;
  const prices = totalPrices.length
    ? totalPrices
    : requiresTotal
      ? columns.filter(
          (column) =>
            Number.isFinite(anchor) &&
            anchor >= column.boundLeft &&
            anchor < column.boundRight &&
            ["", "price"].includes(typeOf(column))
        )
      : columns.filter((column) => typeOf(column) === "price");
  const name = pl01WorkNameColumn_Viewer_(columns);
  if (prices.length !== 1 || !name) return null;

  const [price] = prices;
  const priceIndex = columns.indexOf(price);
  const preceding = columns
    .slice(columns.indexOf(name) + 1, priceIndex)
    .filter((column) => ["", "unit", "quantity"].includes(typeOf(column)));
  if (preceding.length < 2) return null;
  const following = columns.slice(priceIndex + 1).filter((column) => ["", "total"].includes(typeOf(column)));
  const pricesByLine = new Map(
    price.rows.flatMap((row) => {
      const amount = parsePl01UnitPrice_Viewer_(row.text);
      return amount === null ? [] : [[row.lineIndex, amount]];
    })
  );
  const candidates = [];
  for (const total of following) {
    const totalsByLine = new Map(total.rows.map((row) => [row.lineIndex, pl01TotalCellNumbers_Viewer_(row)]));
    for (const quantity of preceding) {
      const reconciled = new Set();
      for (const row of quantity.rows) {
        const amount = pricesByLine.get(row.lineIndex);
        const totals = totalsByLine.get(row.lineIndex);
        if (amount === undefined || !totals?.length) continue;
        const quantities = pl01SignedNumbers_Viewer_(row.text, "quantity");
        const matches = quantities.flatMap((value) => totals.filter((total) => Math.abs(value * amount - total) < 1));
        if (matches.length === 1) reconciled.add(row.lineIndex);
      }
      if (reconciled.size < 4) continue;

      // Chỉ nhận vị trí cột khi nhiều hàng có đủ ĐVT và phép nhân cùng khớp.
      for (const unit of preceding) {
        if (unit === quantity) continue;
        const count = unit.rows.filter(
          (row) =>
            reconciled.has(row.lineIndex) &&
            isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(row.text, row.items))
        ).length;
        if (count >= 3 && count * 2 >= reconciled.size) candidates.push({ unit, quantity, total, count });
      }
    }
  }
  candidates.sort((a, b) => b.count - a.count);
  const [best, alternative] = candidates;
  if (!best || (alternative && best.count - alternative.count < 2)) return null;

  const headers = new Map([
    [price, requiresTotal ? "tong don gia" : "don gia"],
    [best.unit, "dvt"],
    [best.quantity, "khoi luong"],
    [best.total, "thanh tien"]
  ]);
  return columns.map((column) => {
    if (headers.has(column)) return { ...column, headerNorm: headers.get(column) };
    return ["unit", "quantity", "total", "price", "totalPrice"].includes(typeOf(column))
      ? { ...column, headerNorm: "" }
      : column;
  });
}

function splitPl01MergedUnitQuantity_Viewer_(columns) {
  const typeOf = (column) => pl01PriceColumnType_Viewer_(column.headerNorm);
  const name = pl01WorkNameColumn_Viewer_(columns);
  const firstPrice = columns.findIndex((col) => ["price", "totalPrice", "pricePart"].includes(typeOf(col)));
  if (!name || firstPrice < 0) return null;

  const candidates = [];
  for (const column of columns.slice(columns.indexOf(name) + 1, firstPrice)) {
    if (!["", "unit", "quantity"].includes(typeOf(column))) continue;
    const proofs = [];
    for (const row of column.rows) {
      if (row.items.length < 2 || canonicalPl01PriceUnit_Viewer_(row.text)) continue;
      const readings = [];
      for (let index = 1; index < row.items.length; index++) {
        const leftToken = row.items[index - 1];
        const rightToken = row.items[index];
        const leftEdge = leftToken.x + leftToken.w;
        const rightEdge = rightToken.x;
        if (rightEdge - leftEdge < Math.max(3, Math.min(leftToken.h, rightToken.h) * 0.7)) continue;

        const left = row.items
          .slice(0, index)
          .map((token) => token.str)
          .join(" ");
        const right = row.items
          .slice(index)
          .map((token) => token.str)
          .join(" ");
        const leftUnit = canonicalPl01PriceUnit_Viewer_(left);
        const rightUnit = canonicalPl01PriceUnit_Viewer_(right);
        if (leftUnit && !rightUnit && pl01SignedNumbers_Viewer_(right, "quantity").length)
          readings.push({ leftEdge, rightEdge, unitOnLeft: true });
        if (rightUnit && !leftUnit && pl01SignedNumbers_Viewer_(left, "quantity").length)
          readings.push({ leftEdge, rightEdge, unitOnLeft: false });
      }
      if (readings.length === 1) proofs.push(readings[0]);
    }
    if (proofs.length < 3 || proofs.some((proof) => proof.unitOnLeft !== proofs[0].unitOnLeft)) continue;
    // Vạch chia phải nằm trong khoảng trống chung của các hàng có đủ ĐVT và khối lượng.
    const leftEdge = Math.max(...proofs.map((proof) => proof.leftEdge));
    const rightEdge = Math.min(...proofs.map((proof) => proof.rightEdge));
    if (rightEdge - leftEdge >= 2)
      candidates.push({ column, boundary: (leftEdge + rightEdge) / 2, unitOnLeft: proofs[0].unitOnLeft });
  }

  if (candidates.length !== 1) return null;
  const [{ column, boundary, unitOnLeft }] = candidates;
  const makeColumn = (isLeft, headerNorm) => ({
    ...column,
    headerNorm,
    boundLeft: isLeft ? column.boundLeft : boundary,
    boundRight: isLeft ? boundary : column.boundRight,
    minX: isLeft ? column.minX : boundary,
    maxX: isLeft ? boundary : column.maxX,
    rows: column.rows.flatMap((row) => {
      const items = row.items.filter((token) => token.x + token.w / 2 < boundary === isLeft);
      if (!items.length) return [];
      return [{ ...row, items, text: items.map((token) => token.str).join(" "), x: items[0].x }];
    })
  });
  const split = columns.slice();
  split.splice(
    columns.indexOf(column),
    1,
    makeColumn(true, unitOnLeft ? "dvt" : "khoi luong"),
    makeColumn(false, unitOnLeft ? "khoi luong" : "dvt")
  );
  return split;
}

function splitPl01QuantityAndPrice_Viewer_(columns, layout) {
  if (!layout || layout.requiresTotal) return null;
  const anchors = (type) => layout.headers.filter(([role]) => role === type).flatMap(([, , positions]) => positions);
  const quantities = anchors("quantity");
  const prices = anchors("price");
  if (quantities.length !== 1 || prices.length !== 1 || quantities[0] >= prices[0]) return null;

  const columnIndex = columns.findIndex((column) => quantities[0] >= column.boundLeft && prices[0] < column.boundRight);
  if (columnIndex < 0) return null;
  const column = columns[columnIndex];
  const type = pl01PriceColumnType_Viewer_(column.headerNorm);
  if (type && type !== "quantity" && type !== "price") return null;

  const divider = (quantities[0] + prices[0]) / 2;
  const quantityRows = [];
  const priceRows = [];
  let pairs = 0;
  for (const row of column.rows) {
    const left = row.items.filter((item) => item.x + item.w / 2 < divider);
    const right = row.items.filter((item) => item.x + item.w / 2 >= divider);
    const quantityText = left.map((item) => item.str).join(" ");
    const priceText = right.map((item) => item.str).join(" ");
    const hasQuantity = pl01PositiveNumbers_Viewer_(quantityText, "quantity").length > 0;
    const hasPrice = parsePl01UnitPrice_Viewer_(priceText) !== null;
    if (hasQuantity) quantityRows.push({ ...row, items: left, x: left[0].x, text: quantityText });
    if (hasPrice) priceRows.push({ ...row, items: right, x: right[0].x, text: priceText });
    if (hasQuantity && hasPrice) pairs++;
  }
  if (pairs < 2) return null;

  const split = columns.slice();
  split.splice(
    columnIndex,
    1,
    { ...column, headerNorm: "khoi luong", boundRight: divider, maxX: divider, rows: quantityRows },
    { ...column, headerNorm: "don gia", boundLeft: divider, minX: divider, rows: priceRows }
  );
  return repairPl01PriceColumns_Viewer_(split) || split;
}

function mergePl01VerifiedPriceRows_Viewer_(rows, candidates, preservePriceLines = false) {
  const keyOf = (row) => JSON.stringify([row.line, row.name]);
  const byLine = new Map();
  const verifiedPriceLines = new Set();
  const readingsByPriceLine = new Map();
  if (preservePriceLines) {
    for (const candidate of candidates) {
      const reading = JSON.stringify([candidate.amount, candidate.unit]);
      const previous = readingsByPriceLine.get(candidate.priceLine);
      readingsByPriceLine.set(candidate.priceLine, previous === undefined || previous === reading ? reading : null);
    }
  }
  for (const row of rows) {
    const key = keyOf(row);
    byLine.set(key, byLine.has(key) ? null : row);
    if (preservePriceLines && row.verified && Number.isInteger(row.priceLine)) verifiedPriceLines.add(row.priceLine);
  }
  for (const candidate of candidates) {
    if (!candidate.verified || !isSupportedPl01PriceUnit_Viewer_(candidate.unit)) continue;
    if (
      preservePriceLines &&
      (verifiedPriceLines.has(candidate.priceLine) || !readingsByPriceLine.get(candidate.priceLine))
    )
      continue;
    const key = keyOf(candidate);
    if (!byLine.has(key)) {
      rows.push(candidate);
      byLine.set(key, candidate);
    } else {
      const existing = byLine.get(key);
      if (!existing || existing.verified || existing.amount !== candidate.amount) continue;
      Object.assign(existing, { unit: candidate.unit, verified: true, priceLine: candidate.priceLine });
      delete existing.priceMismatch;
      delete existing.priceText;
      const anchor = PL01_PRICE_ANCHORS_VIEWER_.get(candidate);
      if (anchor) PL01_PRICE_ANCHORS_VIEWER_.set(existing, anchor);
    }
    if (preservePriceLines && Number.isInteger(candidate.priceLine)) verifiedPriceLines.add(candidate.priceLine);
  }
  for (const candidate of candidates) {
    if (!candidate.priceMismatch || candidate.verified || !isSupportedPl01PriceUnit_Viewer_(candidate.unit)) continue;
    if (
      preservePriceLines &&
      Number.isInteger(candidate.priceLine) &&
      (verifiedPriceLines.has(candidate.priceLine) ||
        rows.some((r) => r.priceLine === candidate.priceLine) ||
        !readingsByPriceLine.get(candidate.priceLine))
    )
      continue;
    const key = keyOf(candidate);
    if (!byLine.has(key)) {
      rows.push(candidate);
      byLine.set(key, candidate);
    }
  }
  // Bổ sung ĐVT hoặc vùng đối chiếu từ lượt sửa cột cho dòng chưa xác nhận nếu lượt đầu bị thiếu ĐVT.
  for (const candidate of candidates) {
    const existing = byLine.get(keyOf(candidate));
    if (!existing || existing.verified || existing.amount !== candidate.amount) continue;
    if (!existing.unit && isSupportedPl01PriceUnit_Viewer_(candidate.unit)) existing.unit = candidate.unit;
    if (!existing.reviewBox && candidate.reviewBox) existing.reviewBox = candidate.reviewBox;
  }
}

function recoverPl01PriceTokenRows_Viewer_(rows, columns, lines, pageWidth, requiresTotal, layout) {
  const priceRole = requiresTotal ? "totalPrice" : "price";
  const roles = ["unit", "quantity", priceRole, "total"];
  const anchors = roles.map((role) => {
    if (role === "totalPrice" && Number.isFinite(layout?.price)) return layout.price;
    if (role === "total" && Number.isFinite(layout?.groupedAmount ?? layout?.total))
      return layout.groupedAmount ?? layout.total;
    const explicit = (layout?.headers || []).filter(([type]) => type === role).flatMap(([, , values]) => values);
    if (explicit.length === 1) return explicit[0];
    const matches = columns.filter((column) => pl01PriceColumnType_Viewer_(column.headerNorm) === role);
    if (matches.length !== 1 || matches[0].boundRight - matches[0].boundLeft > pageWidth * 0.17) return null;
    return (matches[0].minX + matches[0].maxX) / 2;
  });
  const name = pl01WorkNameColumn_Viewer_(columns);
  if (
    !name ||
    anchors[0] <= name.minX ||
    anchors.some((x, index) => x === null || (index > 0 && x - anchors[index - 1] < pageWidth * 0.025))
  )
    return;

  // Đọc lại các token theo vị trí khi OCR gom chữ hoặc số của hai ô vào cùng một cụm.
  const bands = anchors.map((x, index) => [
    Math.max(x - pageWidth * 0.033, index ? (x + anchors[index - 1]) / 2 : name.minX),
    Math.min(x + pageWidth * 0.033, index < anchors.length - 1 ? (x + anchors[index + 1]) / 2 : pageWidth)
  ]);
  const midpoint = (item) => item.x + item.w / 2;
  const proofs = new Map();
  const printedPrices = new Set();
  for (let line = 0; line < lines.length; line++) {
    const tokens = lines[line].cells.flatMap((cell) => cell.items).sort((a, b) => a.x - b.x);
    const readCell = ([left, right], index) => {
      const items = tokens.filter((item) => midpoint(item) > left && midpoint(item) < right);
      if (
        !items.length ||
        items.some((item, i) => i > 0 && item.x - items[i - 1].x - items[i - 1].w > Math.max(3, item.h))
      )
        return [];
      const first = items[0];
      const leftToken = tokens[tokens.indexOf(first) - 1];
      const text = items.map((item) => item.str).join(" ");
      // Giữ nguyên hệ số in cùng ĐVT, kể cả khi một token nằm ngoài dải tọa độ.
      if (
        index === 0 &&
        leftToken &&
        pl01UnitTokensAreAdjacent_Viewer_(leftToken, first) &&
        /^\d+$/.test(leftToken.str) &&
        canonicalPl01PriceUnit_Viewer_(`${leftToken.str} ${text}`)
      )
        return [];
      const avgH = items.reduce((sum, item) => sum + item.h, 0) / items.length;
      const midYs = items.map((item) => item.midY).sort((a, b) => a - b);
      return [{ items, lineIndex: line, baselineY: midYs[Math.floor(items.length / 2)] + avgH / 2, avgH, text }];
    };
    const [unit, quantity, price, total] = bands.map(readCell);
    if (price.length && parsePl01UnitPrice_Viewer_(price[0].text) !== null) printedPrices.add(line);
    const proof = readPl01PriceCells_Viewer_({ unit, quantity, price, total }, 4);
    if (proof.verified) proofs.set(line, proof);
  }
  if (proofs.size < 4) return;

  const candidates = rows.flatMap((row) => {
    const proof = proofs.get(row.priceLine);
    if (
      row.verified ||
      !proof ||
      proof.amount !== row.amount ||
      row.priceLine !== row.line ||
      !row.workContent ||
      /^(?:bao gom|khong bao gom|ghi chu|tru|gom|trong do|chi tiet)\b/.test(
        removeDiacriticsLower_Viewer_(row.workContent)
      ) ||
      (isSupportedPl01PriceUnit_Viewer_(row.unit) && row.unit !== proof.unit)
    )
      return [];
    const source = lines[row.line];
    // Hàng không ghi STT phải nằm trong dãy hàng có giá liên tiếp để tránh lấy một dòng ghi chú làm công việc.
    if (source.isGroupStt || (!source.hasStt && (!printedPrices.has(row.line - 1) || !printedPrices.has(row.line + 1))))
      return [];
    return [{ ...row, unit: proof.unit, verified: true }];
  });
  mergePl01VerifiedPriceRows_Viewer_(rows, candidates, true);
}

function appendPl01TotalPriceRows_Viewer_(output, columns, pageNum, pageW, lines, layout) {
  const nameColumn = pl01WorkNameColumn_Viewer_(columns);
  if (!nameColumn) return;
  const physical = lines.flat();
  for (const block of extractBlocksForColumn_Viewer_(nameColumn, pageW)) {
    const top = Math.min(...block.map((token) => token.midY));
    const bottom = Math.max(...block.map((token) => token.midY));
    const tolerance = Math.max(6, Math.min(12, block[0].h * 1.45));
    const inBand = physical.filter((cell) => {
      const y = cell.baselineY - cell.avgH / 2;
      return y >= top - tolerance && y <= bottom + tolerance;
    });
    const byColumn = (x, predicate) =>
      inBand.filter((cell) => Math.abs((cell.x + cell.xEnd) / 2 - x) <= pageW * 0.033 && predicate(cell.text, cell));
    const units = byColumn(layout.unit, (text, cell) => {
      const normalized = normalizePl01PriceUnit_Viewer_(text, cell.items);
      return isSupportedPl01PriceUnit_Viewer_(normalized);
    });
    const quantities = byColumn(layout.quantity, (text) => pl01PositiveNumbers_Viewer_(text, "quantity").length);
    const prices = byColumn(layout.price, (text) => parsePl01UnitPrice_Viewer_(text) !== null);
    const totals = byColumn(layout.total, (text, cell) => pl01TotalCellNumbers_Viewer_(cell).length);
    if ([units, quantities, prices, totals].some((cells) => cells.length !== 1)) continue;
    const [unit, qty, price, total] = [units[0], quantities[0], prices[0], totals[0]];
    const numericY = [qty, price, total].map((cell) => cell.baselineY - cell.avgH / 2);
    if (Math.max(...numericY) - Math.min(...numericY) > Math.max(5, price.avgH * 0.6)) continue;
    const amount = parsePl01UnitPrice_Viewer_(price.text);
    const reconciled = pl01PositiveNumbers_Viewer_(qty.text, "quantity").flatMap((q) =>
      pl01TotalCellNumbers_Viewer_(total).filter((value) => Math.abs(q * amount - value) < 1)
    );
    const name = cleanPl01Punctuation_Viewer_(block.map((item) => item.str).join(" "));
    if (name && reconciled.length === 1)
      output.push({
        page: pageNum,
        name,
        workContent: pl01WorkContent_Viewer_(block, nameColumn),
        unit: normalizePl01PriceUnit_Viewer_(unit.text, unit.items),
        amount,
        verified: true
      });
  }
}

function readPl01PriceCells_Viewer_(
  cells,
  tolerance,
  allowPrintedRounding = false,
  recoverNumeric = false,
  columnSeparators = null
) {
  const only = (rows) => (rows.length === 1 ? rows[0] : null);
  const unitCell = only(cells.unit);
  const price = only(cells.price);
  const quantity = only(cells.quantity);
  const total = only(cells.total);
  const unit = unitCell ? normalizePl01PriceUnit_Viewer_(unitCell.text, unitCell.items) : "";
  const printedAmount = price ? parsePl01UnitPrice_Viewer_(price.text) : null;
  const priceSeparator = typeof columnSeparators === "string" ? columnSeparators : columnSeparators?.price || "";
  const totalSeparator = typeof columnSeparators === "string" ? columnSeparators : columnSeparators?.total || "";
  const sameLine =
    Number.isInteger(price?.lineIndex) &&
    [unitCell, quantity, total].every((cell) => cell?.lineIndex === price.lineIndex);
  // Đơn giá lẫn dấu hoặc lệch dấu chuẩn của cột vẫn giữ nguyên chữ số. Chỉ nhận khi phép nhân cùng hàng khớp.
  const parsedByColumn =
    printedAmount === null && (sameLine || recoverNumeric) && price?.text
      ? (parsePl01MoneyByColumnSeparator_Viewer_(price.text, priceSeparator)?.value ?? null)
      : null;
  const parsedMixed =
    printedAmount === null && (sameLine || recoverNumeric)
      ? (parsedByColumn ?? parsePl01MixedPriceGroups_Viewer_(price?.text))
      : null;
  const amount = printedAmount ?? parsedMixed;
  const singleTotalText = total ? removeDiacriticsLower_Viewer_(total.text) : "";
  const joinedTotalText = removeDiacriticsLower_Viewer_(cells.total.map((cell) => cell.text).join(" "));
  const noDigitsInQty = !cells.quantity.some((cell) => /\d/.test(cell.text));
  const noteIncluded =
    noDigitsInQty &&
    !cells.total.some((cell) => /\d/.test(cell.text)) &&
    Boolean(
      cells.note?.some((cell) =>
        /^(?:[-–—|\s]*)?(?:(?:da |khong )?bao gom|khong tinh|khong ap dung|thuoc (?:pvcv|ha tang|pham vi))\b/.test(
          removeDiacriticsLower_Viewer_(cell.text)
        )
      )
    );
  const included =
    /^(?:da )?bao gom\b|^[-–—\s]*khong bao gom[.\s]*$/.test(singleTotalText) ||
    (noDigitsInQty &&
      !/\d/.test(joinedTotalText) &&
      /^(?:[-–—|\s]*)(?:(?:da |khong )?bao gom|khong tinh|khong ap dung|thuoc (?:pvcv|ha tang|pham vi))\b/.test(
        joinedTotalText
      )) ||
    noteIncluded;
  let proof = null;
  let priceMismatch = false;
  let priceText = "";
  let displayAmount = printedAmount;
  if (isSupportedPl01PriceUnit_Viewer_(unit) && price && quantity && total && !included) {
    const positions = [price, quantity, total].map((cell) => cell.baselineY - cell.avgH / 2);
    const aligned = Math.max(...positions) - Math.min(...positions) <= Math.max(4, tolerance);
    const quantities = pl01SignedNumbers_Viewer_(quantity.text, "quantity");
    const totals = pl01TotalCellNumbers_Viewer_(total, recoverNumeric, totalSeparator);
    if (amount !== null) {
      if (aligned && sameLine && !totals.length && Number.isSafeInteger(printedAmount)) {
        proof = confirmPl01SeparatedTotalGroup_Viewer_(total, quantities, printedAmount, totalSeparator);
      }
      const matches = quantities.flatMap((qty) =>
        totals.filter((value) => Math.abs(qty * amount - value) < 1).map((value) => ({ quantity: qty, total: value }))
      );
      if (aligned && matches.length === 1) proof = matches[0];
      const intTotals = totals.filter(Number.isInteger);
      if (
        !proof &&
        matches.length === 0 &&
        allowPrintedRounding &&
        printedAmount !== null &&
        [unitCell, quantity, total].every((cell) => cell.lineIndex === price.lineIndex) &&
        isSupportedPl01PriceUnit_Viewer_(unit) &&
        Number.isInteger(amount) &&
        intTotals.length === 1
      ) {
        // Giữ giá in khi cùng hàng vật lý: đơn giá làm tròn từ Excel hoặc khối lượng in 3 chữ số thập phân làm tròn.
        const intTotal = intTotals[0];
        const isThreeDecimalQty = /^-?\d+(?:\.\d{3})*,\d{3}$|^-?\d+(?:,\d{3})*\.\d{3}$/.test(quantity.text.trim());
        const rounded = quantities.filter((qty) => {
          const delta = Math.abs(qty * amount - intTotal);
          if (
            Math.abs(qty) >= 1 &&
            delta <= Math.max(2, Math.abs(qty) * 0.5 + 1) &&
            Math.round(intTotal / qty) === amount
          )
            return true;
          return (
            isThreeDecimalQty &&
            Math.abs(qty) >= 0.01 &&
            amount >= 10000 &&
            Math.abs(intTotal / amount - qty) <= 0.000505 &&
            delta <= Math.max(2, Math.abs(amount) * 0.000505 + 1)
          );
        });
        if (rounded.length === 1) proof = { quantity: rounded[0], total: intTotal };
      }
    }
    // Đủ cả 3 số liệu (KL, ĐG, TT) thẳng hàng nhưng không khớp phép nhân (hoặc OCR mất nét/ký tự cuối ở ĐG) -> đánh dấu cảnh báo
    if (!proof && aligned && price && quantities.length > 0 && totals.length > 0) {
      const candidateAmount = printedAmount ?? amount ?? parsePl01PartialUnitPrice_Viewer_(price.text);
      if (Number.isFinite(candidateAmount) && candidateAmount > 0) {
        displayAmount = candidateAmount;
        priceMismatch = true;
        priceText = cleanPl01PriceSearchText_Viewer_(price.text);
      }
    }
  }
  return {
    unit,
    amount: proof ? amount : displayAmount,
    included,
    verified: Boolean(proof),
    ...(priceMismatch ? { priceMismatch: true, ...(priceText ? { priceText } : {}) } : {}),
    recoveredPriceSeparator: Boolean(proof && printedAmount === null && !recoverNumeric)
  };
}

function isPl01AdjacentNumberPair_Viewer_(items, first, second) {
  if (items.length !== 2) return false;
  const [left, right] = items;
  if (left.str !== first || right.str !== second) return false;
  const gap = right.x - left.x - left.w;
  const charWidth = Math.min(left.w / first.length, right.w / second.length);
  const height = Math.min(left.h, right.h);
  return gap >= 0 && gap <= 1.25 * charWidth && Math.abs(left.midY - right.midY) < 0.35 * height;
}

function confirmPl01SeparatedTotalGroup_Viewer_(cell, quantities, unitPrice, totalSeparator) {
  // Ghép một nhóm nghìn đủ ba chữ số chỉ khi tọa độ và phép nhân cùng hàng cùng xác nhận.
  const split = cell.text.trim().match(/^([1-9]\d{0,2}([.,])\d{3}(?:\2\d{3})*)\s+(\d{3})$/);
  if (!split) return null;
  const [, first, separator, second] = split;
  if (separator !== (totalSeparator || ".") || !isPl01AdjacentNumberPair_Viewer_(cell.items || [], first, second))
    return null;
  const total = parsePl01GridInteger_Viewer_(cell.text);
  if (total === null) return null;
  const matches = quantities.filter((quantity) => Math.abs(quantity * unitPrice - total) < 1);
  return matches.length === 1 ? { quantity: matches[0], total } : null;
}

function pl01TotalCellNumbers_Viewer_(cell, _recoverNumeric = false, totalSeparator = "") {
  const items = cell.items || [];
  // Hai mảnh của một nhóm nghìn chỉ được ghép khi cùng dòng và sát nhau trong ô.
  const split = cell.text.trim().match(/^([1-9]\d{0,2}([.,])\d{1,2})\s+(\d{1,2}(?:\2\d{3})+)$/);
  if (split) {
    const [, first, , second] = split;
    const joined = first + second;
    if (isPl01AdjacentNumberPair_Viewer_(items, first, second) && /^\d{1,3}([.,])\d{3}(?:\1\d{3})+$/.test(joined))
      return pl01SignedNumbers_Viewer_(joined, "total");
    return [];
  }
  // Chữ dấu mộc tách khỏi dòng tiền: chỉ dùng một token tiền nguyên vẹn để đối chiếu.
  if (items.length >= 2) {
    const moneyItems = items.filter(({ str }) => /^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(str));
    const amount = moneyItems[0];
    if (
      moneyItems.length === 1 &&
      items.every(
        (item) => item === amount || (/^(?:\p{Lu}\.?){1,6}$/u.test(item.str) && !/^(?:VND|VNĐ)$/i.test(item.str))
      )
    ) {
      // Ghi chú của cột bên phải có thể cùng dòng nhưng cách hẳn mép phải của số tiền.
      if (
        !(amount.h > 0) ||
        !items.every(
          (item) =>
            item === amount ||
            Math.abs(item.midY - amount.midY) > amount.h ||
            item.x - (amount.x + amount.w) >= Math.max(8, 1.2 * Math.max(amount.h, item.h))
        )
      )
        return [];
      const parsed = parsePl01MoneyByColumnSeparator_Viewer_(amount.str, totalSeparator);
      return Number.isSafeInteger(parsed?.value) ? [parsed.value] : [];
    }
  }
  const amounts = pl01SignedNumbers_Viewer_(cell.text, "total");
  if (totalSeparator === "." || totalSeparator === ",") {
    const byColumn = parsePl01MoneyByColumnSeparator_Viewer_(cell.text, totalSeparator);
    if (byColumn?.recovered && Number.isFinite(byColumn.value) && !amounts.includes(byColumn.value)) {
      amounts.push(byColumn.value);
    }
  }
  if (amounts.length) return amounts;
  // OCR có thể bỏ dấu giữa hai nhóm ba chữ số của thành tiền. Giữ nguyên mọi chữ số để đối chiếu phép nhân.
  const joinedGroups = cell.text.trim().match(/^([-−–]?)\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{6})$/u);
  if (joinedGroups) {
    const value = Number(joinedGroups[2].replace(/[.,]/g, ""));
    if (Number.isSafeInteger(value) && value > 0) return [joinedGroups[1] ? -value : value];
  }
  if ((cell.items?.length || 0) < 2) return amounts;
  // Ghi chú số người cạnh thành tiền có thể bị OCR ghép vào cùng ô.
  const annotated = cell.text.match(/^([-−–]?\s*\d{1,3}(?:[.,]\d{3})+)\s+(?:[|–-]\s*)?\d{1,3}\s+người\.?$/iu);
  if (annotated && cell.items[0].str.trim() === annotated[1].trim())
    return pl01SignedNumbers_Viewer_(annotated[1], "total");
  // Số ký hiệu hoặc dấu mộc đứng sau thành tiền (ví dụ mã 03121) có thể lọt vào cùng ô.
  const firstTotal = cell.items[0].str.trim();
  const secondItem = cell.items[1];
  const gapAfterFirst = secondItem.x - (cell.items[0].x + cell.items[0].w);
  if (
    /^[-−–]?\d{1,3}(?:[.,]\d{3})+$/.test(firstTotal) &&
    (gapAfterFirst >= Math.max(8, cell.avgH * 1.2) || /^0\d{2,}$/.test(secondItem.str.trim()))
  ) {
    const leading = pl01SignedNumbers_Viewer_(firstTotal, "total");
    if (leading.length) return leading;
  }
  // Nếu OCR gộp hai ô thành tiền có cùng giá trị, dùng giá trị chung để đối chiếu phép nhân.
  const copies = cell.items.map((item) => parsePl01UnitPrice_Viewer_(item.str));
  if (copies[0] !== null && copies.every((value) => value === copies[0])) return [copies[0]];
  // Khi ô thành tiền bị chữ từ cột ghi chú bao quanh một số tiền định dạng chuẩn duy nhất, chỉ tách số đó để đối chiếu.
  const proseWrapped = cell.text.match(/^[^\d]*?(\d{1,3}(?:[.,]\d{3})+)(?:[^\d].*)?$/);
  if (proseWrapped && !/\d/.test(cell.text.replace(proseWrapped[1], ""))) {
    const wrapped = pl01SignedNumbers_Viewer_(proseWrapped[1], "total");
    if (wrapped.length) return wrapped;
  }
  return [];
}

function pl01SignedNumbers_Viewer_(text, field) {
  const raw = String(text || "").trim();
  const deduction = raw.match(/^[-−–]\s*(\d.*)$|^\(\s*(\d[\d.,]*(?:\s+\d[\d.,]*)*)\s*\)$/u);
  const amounts = pl01PositiveNumbers_Viewer_(deduction?.[1] ?? deduction?.[2] ?? raw, field);
  // Phụ lục giảm trừ vẫn có đơn giá dương, còn khối lượng và thành tiền cùng âm.
  return deduction ? amounts.map((amount) => -amount) : amounts;
}

function confirmPl01ComponentQuantity_Viewer_(quantityText, components) {
  const quantities = pl01SignedNumbers_Viewer_(quantityText, "quantity");
  const readable = components.flatMap(({ label, price, total }) => {
    const rate = parsePl01UnitPrice_Viewer_(price.text);
    const amounts = pl01TotalCellNumbers_Viewer_(total);
    return rate > 0 && amounts.length === 1 && Number.isSafeInteger(amounts[0]) && amounts[0] !== 0
      ? [{ label, rate, amount: amounts[0] }]
      : [];
  });
  if (!readable.length) return null;
  const matches = quantities.filter((quantity) =>
    readable.every(({ rate, amount }) => {
      const extended = quantity * rate;
      return Math.sign(extended) === Math.sign(amount) && Math.round(Math.abs(extended)) === Math.abs(amount);
    })
  );
  return matches.length === 1 ? { quantity: matches[0], components: readable } : null;
}

function collectPl01ComponentQuantities_Viewer_(columns, headerLines, layout, page, output) {
  const columnAt = (x) => columns.findIndex((col) => x >= col.boundLeft && x < col.boundRight);
  const anchoredColumn = (type) => {
    const indices = [
      ...new Set(layout.headers.filter(([role]) => role === type).flatMap(([, , anchors]) => anchors.map(columnAt)))
    ];
    return indices.length === 1 ? indices[0] : -1;
  };
  const unitIndex = anchoredColumn("unit");
  const qtyIndex = anchoredColumn("quantity");
  const priceIndex = anchoredColumn("price");
  const totalIndex = anchoredColumn("total");
  if (unitIndex < 0 || !(unitIndex < qtyIndex && qtyIndex < priceIndex && priceIndex < totalIndex)) return;

  const componentLabel = (text) => {
    const label = removeDiacriticsLower_Viewer_(text)
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const name = label.match(/^(?:vat tu|vat lieu|nhan cong|may thi cong|thiet bi|vtp|mtc|vl|nc)(?:\s|$)/)?.[0].trim();
    if (!name) return "";
    const aliases = { "vat lieu": "vat tu", vl: "vat tu", nc: "nhan cong", mtc: "may thi cong" };
    return (aliases[name] || name) + label.slice(name.length);
  };
  const componentColumns = (start, end) => {
    const byLabel = new Map();
    columns.slice(start, end).forEach((column, offset) => {
      const index = start + offset;
      const label =
        componentLabel(column.headerNorm) ||
        headerLines
          .flatMap((line) => line)
          .filter((cell) => columnAt((cell.x + cell.xEnd) / 2) === index)
          .map((cell) => componentLabel(cell.text))
          .find(Boolean);
      if (label) byLabel.set(label, byLabel.has(label) ? null : column);
    });
    return byLabel;
  };
  const prices = componentColumns(priceIndex, totalIndex);
  const endOfAmounts = columns.findIndex(
    (column, index) => index > totalIndex && /^(?:tong cong|tong thanh tien|ghi chu)\b/.test(column.headerNorm)
  );
  const totals = componentColumns(totalIndex, endOfAmounts < 0 ? columns.length : endOfAmounts);
  const withinColumn = (row, column) =>
    row.items.length &&
    row.items.every((item) => item.x >= column.boundLeft - 1 && item.x + item.w <= column.boundRight + 1);
  const atLine = (col) => new Map(col.rows.filter((row) => withinColumn(row, col)).map((row) => [row.lineIndex, row]));
  const pairs = [...prices].flatMap(([label, price]) => {
    const total = totals.get(label);
    return price && total ? [{ label, price: atLine(price), total: atLine(total) }] : [];
  });
  if (!pairs.length) return;

  const unitRows = atLine(columns[unitIndex]);
  const verified = [];
  const middle = (cell) => cell.baselineY - cell.avgH / 2;
  for (const row of columns[qtyIndex].rows) {
    const unit = unitRows.get(row.lineIndex);
    if (
      !row.hasStt ||
      row.isGroupStt ||
      !withinColumn(row, columns[qtyIndex]) ||
      !unit ||
      !isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(unit.text, unit.items))
    )
      continue;
    const components = pairs.flatMap(({ label, price, total }) => {
      const rateCell = price.get(row.lineIndex);
      const amountCell = total.get(row.lineIndex);
      if (!rateCell || !amountCell) return [];
      const ys = [unit, row, rateCell, amountCell].map(middle);
      return Math.max(...ys) - Math.min(...ys) <= Math.max(4, row.avgH * 0.65)
        ? [{ label, price: rateCell, total: amountCell }]
        : [];
    });
    const proof = confirmPl01ComponentQuantity_Viewer_(row.text, components);
    if (proof) verified.push({ row, proof });
  }
  if (verified.length < 3) return;
  for (const { row, proof } of verified) {
    const raw = row.text.trim();
    const printed = /^[-−–]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(raw)
      ? Number(raw.replace(/[−–]/g, "-").replace(/\./g, "").replace(",", "."))
      : null;
    if (printed === proof.quantity) continue;
    const first = row.items[0];
    const last = row.items.at(-1);
    output.push({ page, raw, ...proof, x: first.x, y: middle(row), width: last.x + last.w - first.x });
  }
}

function pl01PriceRowBand_Viewer_(price, priceRows, middle, radius = 6) {
  const anchor = middle(price);
  let lower = anchor - radius;
  let upper = anchor + radius;
  // Dừng ở trung điểm với đơn giá hàng kế bên để tránh ghép chéo hai công tác.
  for (const other of priceRows) {
    if (other === price) continue;
    const distance = middle(other) - anchor;
    if (Math.abs(distance) >= radius * 2 || parsePl01UnitPrice_Viewer_(other.text) === null) continue;
    if (distance === 0) return null;
    if (distance < 0) lower = Math.max(lower, anchor + distance / 2);
    else upper = Math.min(upper, anchor + distance / 2);
  }
  return { top: lower, bottom: upper };
}

function recoverPl01MultilinePriceRows_Viewer_(output, columns, requiresTotal, pageNum, items, layout) {
  const work = pl01WorkNameColumn_Viewer_(columns);
  const columnOf = (role) => {
    const found = columns.filter((column) => pl01PriceColumnType_Viewer_(column.headerNorm) === role);
    return found.length === 1 ? found[0] : null;
  };
  const unit = columnOf("unit");
  const quantity = columnOf("quantity");
  const rateRole = requiresTotal ? "totalPrice" : "price";
  const rateByHeader = columnOf(rateRole);
  const totalByHeader = columnOf("total");
  const columnAtAnchor = (role) => {
    const anchors = (layout?.headers || []).filter(([type]) => type === role).flatMap(([, , values]) => values);
    if (anchors.length !== 1) return null;
    return columns.find(
      (column) =>
        anchors[0] >= column.boundLeft &&
        anchors[0] < column.boundRight &&
        !pl01PriceColumnType_Viewer_(column.headerNorm)
    );
  };
  const rate = rateByHeader || columnAtAnchor(rateRole);
  const total = totalByHeader || columnAtAnchor("total");
  if (
    !work ||
    !unit ||
    !quantity ||
    !rate ||
    !total ||
    !(quantity.boundRight <= rate.boundLeft && rate.boundRight <= total.boundLeft)
  )
    return;

  const middle = (row) => row.baselineY - row.avgH / 2;
  const normalize = (text) => removeDiacriticsLower_Viewer_(cleanPl01Punctuation_Viewer_(text));
  const dashes = items.filter((item) => /^[-\u2010-\u2015\u2212]$/.test(item.str));
  const hasLeadingDash = (row) => {
    const word = row.items[0];
    return dashes.some((dash) => {
      const gap = word.x - dash.x - dash.w;
      return gap >= -0.5 && gap <= word.h && Math.abs(dash.midY - word.midY) <= word.h / 2;
    });
  };
  const units = unit.rows.flatMap((row) => row.items);
  const quantities = new Map(quantity.rows.map((row) => [row.lineIndex, row]));
  const totals = new Map(total.rows.map((row) => [row.lineIndex, row]));
  for (const price of rate.rows) {
    const amount = parsePl01UnitPrice_Viewer_(price.text);
    const line = price.lineIndex;
    if (!(amount > 0)) continue;
    const matches = output.filter((row) => row.priceLine === line);
    if (matches.length > 1) continue;
    const [previous] = matches;
    const checkVerified = previous?.verified && previous.amount === amount && previous.unit;
    if (!checkVerified && (!quantities.has(line) || !totals.has(line))) continue;

    const band = pl01PriceRowBand_Viewer_(price, rate.rows, middle, 9);
    if (!band) continue;
    const inside = (value) => value > band.top && value < band.bottom;
    const textRows = work.rows.filter((row) => inside(middle(row)));
    if (textRows.length !== 2) continue;
    const [first, last] = textRows;
    if (
      first.isHeading ||
      first.isGroupStt ||
      last.isHeading ||
      last.isGroupStt ||
      hasLeadingDash(first) ||
      !/^\p{L}/u.test(first.text) ||
      first.items.length < 3 ||
      !(middle(first) < middle(price) && middle(last) >= middle(price))
    )
      continue;

    const workContent = pl01WorkContent_Viewer_(
      textRows.flatMap((row) => row.items),
      work
    );
    const name = cleanPl01Punctuation_Viewer_(workContent);
    if (!name || !/\p{L}/u.test(last.text)) continue;
    const oldName = previous ? normalize(previous.workContent || previous.name) : "";
    const complete = normalize(workContent);
    if (previous?.verified && oldName === complete) continue;
    if (previous && (!oldName || !(" " + complete + " ").includes(" " + oldName + " "))) continue;

    // Khi ĐVT hoặc khối lượng bị OCR đặt ở dòng chữ bên cạnh, chỉ đọc lại giá đã xác nhận
    // nếu tên từ hai dòng trong đúng cột công việc khớp với tên đã gắn với ô giá.
    const verifiedFragment =
      checkVerified &&
      previous.line === first.lineIndex &&
      last.lineIndex === line &&
      normalize(previous.name) === complete &&
      normalize(last.text) === oldName &&
      Math.abs(first.items[0].x - last.items[0].x) <= first.items[0].h;
    if ((!rateByHeader || !totalByHeader) && !verifiedFragment) continue;
    if ((!hasLeadingDash(last) || last.hasStt) && !verifiedFragment) continue;
    const canReadNearby = Boolean(verifiedFragment);
    const nearbyUnits = units.filter(
      (token) =>
        inside(token.midY) &&
        (Math.abs(token.midY - middle(first)) <= 4 || (canReadNearby && Math.abs(token.midY - middle(price)) <= 4))
    );
    const unitTokens = nearbyUnits.filter((token) => token.x >= unit.boundLeft && token.x + token.w <= unit.boundRight);
    if (
      !unitTokens.length ||
      nearbyUnits.some(
        (token) =>
          !unitTokens.includes(token) &&
          /^\d+$/.test(token.str) &&
          pl01UnitTokensAreAdjacent_Viewer_(token, unitTokens[0])
      )
    )
      continue;
    const unitText = unitTokens.map((token) => token.str).join(" ");
    const numericCells = (sameLine, column) =>
      canReadNearby
        ? column.rows.filter((row) => inside(middle(row)) && Math.abs(middle(row) - middle(price)) <= 4)
        : sameLine
          ? [sameLine]
          : [];
    const proof = readPl01PriceCells_Viewer_(
      {
        unit: [{ text: unitText, items: unitTokens }],
        price: [price],
        quantity: numericCells(quantities.get(line), quantity),
        total: numericCells(totals.get(line), total)
      },
      4
    );
    if (!proof.verified) continue;

    if (previous) {
      if (previous.amount !== amount || (previous.unit && previous.unit !== proof.unit)) continue;
      Object.assign(previous, { workContent, name, unit: proof.unit, verified: true });
      delete previous.priceMismatch;
      delete previous.priceText;
      delete previous.reviewBox;
    } else {
      const row = { page: pageNum, workContent, name, unit: proof.unit, amount, verified: true, line, priceLine: line };
      const firstToken = price.items[0];
      const lastToken = price.items.at(-1);
      PL01_PRICE_ANCHORS_VIEWER_.set(row, { x: (firstToken.x + lastToken.x + lastToken.w) / 2, y: middle(price) });
      output.push(row);
    }
  }
}

function readNearbyPl01PriceCells_Viewer_(price, fields, middle, recoverNumeric = false, columnSeparators = null) {
  if (fields.unit.length !== 1 || fields.quantity.length !== 1 || fields.total.length !== 1) return null;
  const totalSeparator = typeof columnSeparators === "string" ? columnSeparators : columnSeparators?.total || "";
  const band = pl01PriceRowBand_Viewer_(price, fields.price[0].col.rows, middle);
  if (!band) return null;
  const nearby = (field, isValid) =>
    fields[field][0].col.rows.filter((row) => {
      const y = middle(row);
      return y > band.top && y < band.bottom && isValid(row);
    });
  const result = readPl01PriceCells_Viewer_(
    {
      unit: nearby("unit", (row) =>
        isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(row.text, row.items))
      ),
      price: [price],
      quantity: nearby("quantity", (row) => pl01SignedNumbers_Viewer_(row.text, "quantity").length > 0),
      total: nearby("total", (row) => pl01TotalCellNumbers_Viewer_(row, recoverNumeric, totalSeparator).length > 0)
    },
    4,
    false,
    recoverNumeric,
    columnSeparators
  );
  return result.verified ? result : null;
}

function pl01PriceReviewBox_Viewer_(price, fields, middle) {
  const columns = Object.values(fields);
  if (!price || columns.some((entries) => entries.length !== 1)) return null;
  const band = pl01PriceRowBand_Viewer_(price, fields.price[0].col.rows, middle);
  if (!band || band.bottom - band.top < 5) return null;
  const boxes = Object.fromEntries(
    Object.entries(fields).map(([field, [{ col }]]) => [field, [col.boundLeft, col.boundRight]])
  );
  const sorted = Object.values(boxes).sort((a, b) => a[0] - b[0]);
  if (sorted.some(([left], index) => index > 0 && left < sorted[index - 1][1])) return null;
  if (boxes.quantity[1] > boxes.price[0] || boxes.price[1] > boxes.total[0]) return null;
  return { ...band, boxes };
}

function isPl01PriceModelCode_Viewer_(reference) {
  return /^[A-Z]{1,8}\d{1,6}(?:[.-]\d{1,6}){0,2}$/.test(reference);
}

function appendPl01AlignedPriceRows_Viewer_(output, nameColumn, fields, usedPrices, pageNum) {
  const [priceField] = fields.price;
  if (fields.unit.length !== 1 || fields.total.length !== 1 || !fields.quantity.length) return;

  const atLine = (field) => new Map(field.col.rows.map((row) => [row.lineIndex, row]));
  const units = atLine(fields.unit[0]);
  const totals = atLine(fields.total[0]);
  const labeledVolumes = fields.quantity.filter(({ col }) => /^khoi (?:so )?luong\b/.test(col.headerNorm));
  const quantities = (labeledVolumes.length ? labeledVolumes : fields.quantity).map(atLine);
  const nameByLine = new Map(nameColumn.rows.map((row) => [row.lineIndex, row]));
  const middle = (row) => row.baselineY - row.avgH / 2;
  const prices = atLine(priceField);
  const excludedLines = new Set(
    fields.total[0].col.rows
      .filter((row) => /^(?:(?:da |khong )?bao gom|khong tinh)\b/.test(removeDiacriticsLower_Viewer_(row.text)))
      .map((row) => row.lineIndex)
  );
  const boundaryRows = new Map();
  for (const [line, row] of prices) {
    if (parsePl01UnitPrice_Viewer_(row.text) !== null || /^[-–—]$/.test(row.text)) boundaryRows.set(line, row);
  }
  const priceAnchors = [...boundaryRows.values()];
  const nearPrice = (row) => priceAnchors.some((price) => Math.abs(middle(price) - middle(row)) <= 4.5);
  for (const [line, row] of totals) {
    if (!units.has(line) && !nearPrice(row) && pl01TotalCellNumbers_Viewer_(row).length) {
      boundaryRows.set(line, row);
    }
  }
  for (const [line, row] of units) {
    const unit = normalizePl01PriceUnit_Viewer_(row.text, row.items);
    if (!isSupportedPl01PriceUnit_Viewer_(unit)) continue;
    // Cũng chặn ở hàng có ĐVT đọc được nhưng ô giá trống hoặc bị OCR tách khỏi dòng số.
    if (!nearPrice(row)) boundaryRows.set(line, row);
  }
  const anchors = [...boundaryRows.values()].sort((a, b) => middle(a) - middle(b));
  for (let index = 0; index < anchors.length; index++) {
    const price = anchors[index];
    const line = price.lineIndex;
    if (price !== prices.get(line) || usedPrices.has(price)) continue;
    const nameRow = nameByLine.get(line);
    const unit = units.get(line);
    const total = totals.get(line);
    if (!nameRow || !unit || !total || excludedLines.has(line) || Math.abs(middle(unit) - middle(price)) > 4.5)
      continue;
    const unitText = normalizePl01PriceUnit_Viewer_(unit.text, unit.items);
    if (!isSupportedPl01PriceUnit_Viewer_(unitText)) continue;
    const totalDigits = /^\d{1,3}(?:\/\d{3}){2,}$/.test(total.text)
      ? { ...total, text: total.text.replace(/\//g, ".") }
      : total;
    // Chỉ khôi phục giá in khi đúng một cột khối lượng cùng hàng đối chiếu được với thành tiền.
    const proofs = quantities.flatMap((byLine) => {
      const quantity = byLine.get(line);
      if (!quantity) return [];
      const result = readPl01PriceCells_Viewer_(
        { unit: [unit], price: [price], quantity: [quantity], total: [totalDigits] },
        4,
        true
      );
      return result.verified ? [result] : [];
    });
    if (proofs.length !== 1) continue;

    // Lấy mô tả trong dải của cùng hàng giá, kể cả khi tên công tác xuống nhiều dòng.
    const y = middle(price);
    const before = anchors[index - 1];
    const after = anchors[index + 1];
    const reach = 34;
    const top = before ? Math.max(y - reach, (middle(before) + y) / 2) : y - reach;
    const bottom = after ? Math.min(y + reach, (middle(after) + y) / 2) : y + reach;
    const description = nameColumn.rows.filter((row) => {
      const position = middle(row);
      return (
        row === nameRow ||
        (position > top && position < bottom && !row.hasStt && !row.isHeading && !excludedLines.has(row.lineIndex))
      );
    });
    const name = cleanPl01Punctuation_Viewer_(description.map((row) => row.text).join(" "));
    const nameKey = removeDiacriticsLower_Viewer_(name);
    if (
      !/^\p{L}/u.test(name.replace(/^\d{1,3}\s+/, "")) ||
      /^(?:ncc|hang san xuat|xuat xu|tong cong|cong tien|thanh tien|thue gtgt|subtotal|grand total)\b/.test(nameKey)
    )
      continue;

    output.push({
      page: pageNum,
      name,
      workContent: pl01WorkContent_Viewer_(
        description.flatMap((row) => row.items),
        nameColumn
      ),
      unit: unitText,
      amount: proofs[0].amount,
      verified: true,
      line,
      priceLine: line
    });
  }
}

function appendPl01PriceRows_Viewer_(output, columns, pageNum, pageW, requiresTotal, totalPriceAnchor, aligned) {
  const typed = columns.map((col) => ({ col, type: pl01PriceColumnType_Viewer_(col.headerNorm) }));
  const units = typed.filter((entry) => entry.type === "unit");
  const totals = typed.filter((entry) => entry.type === "total");
  const quantity = typed.filter((entry) => entry.type === "quantity");
  const totalPrices = typed.filter((entry) => entry.type === "totalPrice");
  const ordinaryPrices = typed.filter((entry) => entry.type === "price");
  // Tên cột vật tư đứng trước khối lượng có thể là cột mô tả, không phải giá thành phần.
  const hasComponents = typed.some(
    ({ col, type }) =>
      type === "pricePart" &&
      (/^(?:don gia|d\s*g|unit price)\b/.test(col.headerNorm) ||
        (quantity.length === 1 && col.minX > quantity[0].col.minX && (!totals.length || col.minX < totals[0].col.minX)))
  );
  const anchoredTotal = Number.isFinite(totalPriceAnchor)
    ? typed.filter(
        ({ col, type }) =>
          (type === "" || type === "price") &&
          !/\b(?:usd|eur|cny)\b/.test(col.headerNorm) &&
          totalPriceAnchor >= col.boundLeft &&
          totalPriceAnchor < col.boundRight
      )
    : [];
  const prices = totalPrices.length ? totalPrices : requiresTotal || hasComponents ? anchoredTotal : ordinaryPrices;
  const nameColumn = pl01WorkNameColumn_Viewer_(columns);
  if (units.length > 1 || prices.length !== 1 || !nameColumn) return;
  const dimensionLabel = /^(?:chieu )?(?:rong|cao)$/;
  const dimensions = columns.filter(
    (column) =>
      dimensionLabel.test(column.headerNorm) ||
      ((!column.headerNorm || column.headerNorm === "kich thuoc") &&
        dimensionLabel.test(removeDiacriticsLower_Viewer_(column.rows[0]?.text || "")))
  );
  const sharedUnitHeader = /^(?:ky hieu|ma hieu) (?:dvt|don vi)$/;
  const referenceColumns = columns.filter(
    (column) => /^(?:ky hieu|ma hieu|hieu ky)$/.test(column.headerNorm) || sharedUnitHeader.test(column.headerNorm)
  );
  if (!referenceColumns.length && !units.length && dimensions.length >= 2) {
    const preceding = columns[columns.indexOf(dimensions[0]) - 1];
    // Có mẫu tách KÝ HIỆU thành hai dòng. Chỉ dùng nửa nhãn ngay trước cặp cột kích thước.
    if (preceding && /^(?:ky|hieu)$/.test(preceding.headerNorm)) referenceColumns.push(preceding);
  }
  const referenceRows = referenceColumns.length === 1 ? referenceColumns[0].rows : [];
  const references = new Map(referenceRows.map((row) => [row.lineIndex, row.text.trim().toUpperCase()]));
  const recoverNumeric = [...references.values()].some(isPl01PriceModelCode_Viewer_);
  const sharedUnitColumn = referenceColumns.length === 1 && sharedUnitHeader.test(referenceColumns[0].headerNorm);
  const embeddedUnits =
    !units.length && (dimensions.length >= 2 || sharedUnitColumn)
      ? referenceRows.flatMap((row) => {
          if (isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(row.text, row.items))) return [row];
          if (!sharedUnitColumn) return [];
          const tokens = row.items.filter((item) => !isPl01PriceModelCode_Viewer_(item.str.trim().toUpperCase()));
          const text = tokens.map((item) => item.str).join(" ");
          return isSupportedPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(text, tokens))
            ? [{ ...row, text, items: tokens }]
            : [];
        })
      : [];
  const useEmbeddedUnits = embeddedUnits.length >= 3;
  const notes =
    totals.length === 1
      ? columns.filter((col) => col.minX > totals[0].col.minX && /^(?:ghi chu|note|remark)/.test(col.headerNorm))
      : [];
  const fields = {
    unit: useEmbeddedUnits ? [{ col: { ...referenceColumns[0], rows: embeddedUnits } }] : units,
    price: prices,
    quantity,
    total: totals
  };
  const columnSeparators = {
    price:
      fields.price.length === 1
        ? detectPl01ColumnSeparator_Viewer_(fields.price[0].col.rows.map((row) => row.text))
        : "",
    total:
      fields.total.length === 1
        ? detectPl01ColumnSeparator_Viewer_(fields.total[0].col.rows.map((row) => row.text))
        : ""
  };
  const readCells = (baseCells, quantityAt, tolerance, allowPrintedRounding) => {
    const qtyMatches = fields.quantity.map((entry) => quantityAt(entry));
    if (fields.quantity.length <= 1) {
      return readPl01PriceCells_Viewer_(
        { ...baseCells, quantity: qtyMatches[0] || [] },
        tolerance,
        allowPrintedRounding,
        recoverNumeric,
        columnSeparators
      );
    }
    const candidates = qtyMatches.map((qty) =>
      readPl01PriceCells_Viewer_(
        { ...baseCells, quantity: qty },
        tolerance,
        allowPrintedRounding,
        recoverNumeric,
        columnSeparators
      )
    );
    const verified = candidates.filter((result) => result.verified);
    if (verified.length === 1) return verified[0];
    if (
      verified.length > 1 &&
      verified.every((result) => result.amount === verified[0].amount && result.unit === verified[0].unit)
    )
      return verified[0];
    return readPl01PriceCells_Viewer_(
      { ...baseCells, quantity: [] },
      tolerance,
      allowPrintedRounding,
      recoverNumeric,
      columnSeparators
    );
  };
  const middle = (row) => row.baselineY - row.avgH / 2;
  const nameLineByToken = new Map();
  for (const row of nameColumn.rows) {
    for (const token of row.items) nameLineByToken.set(token, row.lineIndex);
  }
  const ownerByLine = new Map();
  const blocks = extractBlocksForColumn_Viewer_(nameColumn, pageW).map((block) => {
    const top = Math.min(...block.map((item) => item.midY));
    const bottom = Math.max(...block.map((item) => item.midY));
    const tolerance = Math.max(2, Math.min(6, block[0].h * 0.42));
    const inBlock = (y) => y >= top - tolerance && y <= bottom + tolerance;
    const cells = {};
    for (const [field, entries] of Object.entries(fields)) {
      cells[field] = entries.length === 1 ? entries[0].col.rows.filter((row) => inBlock(middle(row))) : [];
    }
    if (notes.length === 1) cells.note = notes[0].rows.filter((row) => inBlock(middle(row)));
    const nameLines = new Set(block.map((item) => nameLineByToken.get(item)).filter(Number.isInteger));
    for (const line of nameLines) ownerByLine.set(line, block);
    return {
      block,
      cells,
      nameLines,
      priceInfo: readCells(cells, (entry) => entry.col.rows.filter((row) => inBlock(middle(row))), tolerance, false)
    };
  });
  const usedPrices = new Set(blocks.filter(({ priceInfo }) => priceInfo.verified).map(({ cells }) => cells.price[0]));
  const priceClaims = new Map();
  for (const { cells } of blocks) {
    for (const price of cells.price) priceClaims.set(price, (priceClaims.get(price) || 0) + 1);
  }
  const rowsByLine = {};
  for (const [field, entries] of Object.entries(fields)) {
    rowsByLine[field] = new Map(entries.length === 1 ? entries[0].col.rows.map((row) => [row.lineIndex, row]) : []);
  }
  const notesByLine = notes.length === 1 ? new Map(notes[0].rows.map((row) => [row.lineIndex, row])) : null;
  const quantityByLineMaps = new Map(
    fields.quantity.map((entry) => [entry, new Map(entry.col.rows.map((row) => [row.lineIndex, row]))])
  );
  const independentLines = new Set(
    [...rowsByLine.unit].flatMap(([line, unit]) => {
      if (!normalizePl01PriceUnit_Viewer_(unit.text, unit.items)) return [];
      const quantity = rowsByLine.quantity.get(line);
      return quantity && pl01PositiveNumbers_Viewer_(quantity.text, "quantity").length ? [line] : [];
    })
  );
  const rowsByNameLine = new Map(nameColumn.rows.map((row, index) => [row.lineIndex, index]));
  for (const { block, cells, nameLines, priceInfo } of blocks) {
    const name = cleanPl01Punctuation_Viewer_(block.map((item) => item.str).join(" "));
    const normName = removeDiacriticsLower_Viewer_(name);
    if (
      !name ||
      /^(?:tong cong|cong tien|t[o0]ng\s+gi[aá](?:\s*tr[iị])?|thanh tien|thue gtgt|subtotal|grand total)\b/.test(
        normName
      )
    )
      continue;
    let resolved = priceInfo;
    let resolvedPrice = cells.price[0];
    if (!priceInfo.verified && !priceInfo.included && cells.price.length <= 1) {
      // Ô số có thể nằm giữa ô mô tả nhiều dòng. Chỉ thử bộ ô thuộc cùng dòng OCR.
      const candidateLines = new Set(nameLines);
      const priceLine = cells.price[0]?.lineIndex;
      if (Number.isInteger(priceLine) && !ownerByLine.has(priceLine)) candidateLines.add(priceLine);
      const matches = [];
      const nearbyMatches = [];
      for (const line of candidateLines) {
        const price = rowsByLine.price.get(line);
        if (!price || usedPrices.has(price) || (cells.price[0] && price !== cells.price[0])) continue;
        const rowCells = {};
        for (const [field, rows] of Object.entries(rowsByLine)) {
          const cell = rows.get(line);
          rowCells[field] = cell ? [cell] : [];
        }
        if (notesByLine) {
          const noteCell = notesByLine.get(line);
          rowCells.note = noteCell ? [noteCell] : [];
        }
        const alignedToName =
          nameLines.has(line) ||
          (priceClaims.get(price) === 1 &&
            ["unit", "price", "quantity", "total"].every(
              (field) =>
                (field === "quantity" && fields.quantity.length > 1) ||
                (cells[field].length === 1 && cells[field][0] === rowCells[field][0])
            ));
        const candidate = readCells(
          rowCells,
          (entry) => {
            const cell = quantityByLineMaps.get(entry)?.get(line);
            return cell ? [cell] : [];
          },
          4,
          alignedToName
        );
        if (candidate.verified) matches.push({ price, candidate });
        else if (recoverNumeric && alignedToName && (priceClaims.get(price) || 0) <= 1) {
          const nearby = readNearbyPl01PriceCells_Viewer_(price, fields, middle, recoverNumeric, columnSeparators);
          if (nearby) nearbyMatches.push({ price, candidate: nearby });
        }
      }
      if (!matches.length) matches.push(...nearbyMatches);
      if (matches.length === 1) {
        resolved = matches[0].candidate;
        resolvedPrice = matches[0].price;
        usedPrices.add(resolvedPrice);
      } else if (
        matches.length === 0 &&
        priceInfo.amount !== null &&
        !usedPrices.has(cells.price[0]) &&
        (!ownerByLine.has(priceLine) || ownerByLine.get(priceLine) === block)
      ) {
        const nearby = readNearbyPl01PriceCells_Viewer_(
          cells.price[0],
          fields,
          middle,
          recoverNumeric,
          columnSeparators
        );
        if (nearby) {
          resolved = nearby;
          usedPrices.add(cells.price[0]);
        }
      }
    }

    if (
      resolved.amount !== null &&
      !resolved.included &&
      (resolved.verified ||
        resolved.unit ||
        !/^(?:m\.?\s*s\.?\s*d\.?\s*[nt](?=\b|\d)|cong ty(?:\s+(?:tnhh|co phan|cp))?|dai dien ben)\b/.test(normName))
    ) {
      const priceLine = resolvedPrice?.lineIndex;
      if (resolved.recoveredPriceSeparator) {
        // Chỉ đưa giá đọc lại vào bảng khi giữ được cả điểm bắt đầu của ô nội dung công việc.
        const indexes = [...nameLines].map((line) => rowsByNameLine.get(line));
        const first = Math.min(...indexes);
        const last = Math.max(...indexes);
        const title = nameColumn.rows[first];
        if (!title?.hasStt || title.isGroupStt || !nameLines.has(priceLine) || !/^\p{L}/u.test(title.text)) continue;
        const continues = (neighbor, end) => {
          if (!neighbor || neighbor.hasStt || neighbor.isHeading) return false;
          const printed = rowsByLine.price.get(neighbor.lineIndex)?.text;
          if (parsePl01UnitPrice_Viewer_(printed) !== null || parsePl01MixedPriceGroups_Viewer_(printed) !== null)
            return false;
          return Math.abs(middle(neighbor) - middle(end)) <= Math.max(neighbor.avgH, end.avgH) * 1.8;
        };
        if (continues(nameColumn.rows[first - 1], title) || continues(nameColumn.rows[last + 1], nameColumn.rows[last]))
          continue;
      }
      let firstLine = -Infinity;
      let lastLine = Infinity;
      // Dòng OCR có riêng ĐVT và khối lượng là ranh giới với ô nội dung liền kề.
      if (nameLines.has(priceLine)) {
        for (const line of nameLines) {
          if (!independentLines.has(line)) continue;
          if (line < priceLine) firstLine = Math.max(firstLine, line);
          if (line > priceLine) lastLine = Math.min(lastLine, line);
        }
      }
      const workTokens = block.filter((token) => {
        const line = nameLineByToken.get(token);
        return line > firstLine && line < lastLine;
      });
      const row = {
        page: pageNum,
        name,
        workContent: pl01WorkContent_Viewer_(workTokens, nameColumn),
        unit: resolved.unit,
        amount: resolved.amount,
        verified: resolved.verified,
        ...(resolved.priceMismatch
          ? { priceMismatch: true, ...(resolved.priceText ? { priceText: resolved.priceText } : {}) }
          : {}),
        ...(!resolved.verified && cells.price.length === 1 && priceClaims.get(resolvedPrice) === 1
          ? { reviewBox: pl01PriceReviewBox_Viewer_(resolvedPrice, fields, middle) }
          : {}),
        line: nameLines.values().next().value,
        priceLine
      };
      if (resolvedPrice?.items?.length) {
        const first = resolvedPrice.items[0];
        const last = resolvedPrice.items.at(-1);
        PL01_PRICE_ANCHORS_VIEWER_.set(row, { x: (first.x + last.x + last.w) / 2, y: middle(resolvedPrice) });
      }
      output.push(row);
    }
  }
  const amountFields = totals.length
    ? totals
    : typed.filter(({ col }) => /^(?:th )?thanh ti(?:e)?n\b/.test(col.headerNorm) && col.minX > prices[0].col.minX);
  if (aligned)
    appendPl01AlignedPriceRows_Viewer_(aligned, nameColumn, { ...fields, total: amountFields }, usedPrices, pageNum);
}

function extractCleanPl01PagesFromManifest_(manifest, priceRows = null, quantityProofs = null) {
  if (!manifest || !Array.isArray(manifest.pages) || manifest.pages.length === 0) return [];
  const total = manifest.numPages || manifest.pages.length;
  const apStart = Number(manifest.appendixStartPage);
  if (!apStart || apStart > total) return [];

  const INLINE_UNIT_NEXT_RE =
    /^(canh|lop|lot|phu|tang|phut|gio|ngay|thang|nam|bo|chiec|cai|mat|ben|loai|phan|dot|mm|cm|m|m2|m3|md|kg|tan|lit|ong|vien|tam|thanh|cay|soi|cuon|thung|bao|cap|doi|he|bac|buoc|nguoi)$/;
  const STT_CELL_RE = /^(?:\d{1,4}(?:\.\d{1,2}){0,2}|[IVX]{1,4}|[A-Z]\d{0,2}|[a-z])[.)]?$/i;

  const resultPages = [];
  let prevPageCols = null;
  let prevPageW = 0;
  let previousRequiresTotal = false;

  for (let pIdx = 0; pIdx < manifest.pages.length; pIdx++) {
    const p = manifest.pages[pIdx];
    const pNum = Number(p.pageNum) || pIdx + 1;
    if (pNum < apStart || !Array.isArray(p.textItems) || p.textItems.length === 0) continue;

    const pageW = Number(p.width) || 595;
    const pageH = Number(p.height) || 842;

    const normItems = [];
    for (let i = 0; i < p.textItems.length; i++) {
      const it = p.textItems[i];
      const str = Array.isArray(it) ? String(it[0] || "").trim() : String(it.str || "").trim();
      if (!str) continue;
      const x = Number(Array.isArray(it) ? it[1] : it.x) || 0;
      const y = Number(Array.isArray(it) ? it[2] : it.y) || 0;
      const w = Number(Array.isArray(it) ? it[3] : it.w) || 0;
      const h = Number(Array.isArray(it) ? it[4] : it.h) || 10;
      const topY = pageH - (y + h);
      const midY = topY + h / 2;
      normItems.push({ str, x, y, w, h, topY, midY });
    }

    if (normItems.length === 0) continue;

    // 1. Gom các từ nằm trên cùng 1 dòng ngang (theo midY + trượt theo độ nghiêng dòng)
    // Riêng bảng giá, loại khung OCR hẹp kéo dọc qua nhiều hàng do đọc nhầm đường kẻ.
    const items = priceRows
      ? normItems.filter((item) => !(item.h >= Math.max(26, item.w * 4) && /^[\d|–—-]{6,}$/.test(item.str)))
      : normItems;
    const lines = groupItemsIntoHorizontalLines_Viewer_(items);

    // 2. Tách từng dòng thành các cell theo vách ngăn cột (isCrossColumnBoundary_Viewer_)
    const parsedLineCells = [];
    for (let l = 0; l < lines.length; l++) {
      const row = lines[l];
      row.sort((a, b) => a.x - b.x);

      const rawCells = [];
      let curCell = null;
      for (let k = 0; k < row.length; k++) {
        const curIt = row[k];
        if (curIt.str === "|") {
          curCell = null;
          continue;
        }
        if (!curCell) {
          curCell = [curIt];
          rawCells.push(curCell);
        } else {
          const prevIt = curCell[curCell.length - 1];
          if (isCrossColumnBoundary_Viewer_(normItems, prevIt, curIt)) {
            curCell = [curIt];
            rawCells.push(curCell);
          } else {
            curCell.push(curIt);
          }
        }
      }

      const cellObjs = [];
      for (let c = 0; c < rawCells.length; c++) {
        let items = rawCells[c];
        // Tách bỏ dấu câu trang trí ở đầu ô (như gạch đầu dòng "-") trừ khi cả ô chỉ là dấu "-"
        while (items.length > 1 && /^[^a-zA-ZÀ-ỹ0-9]+$/.test(items[0].str.trim())) {
          items.shift();
        }
        items = filterOcrNoiseTokens_Viewer_(items);
        if (items.length === 0) continue;

        const text = items
          .map((t) => t.str)
          .join(" ")
          .trim();
        if (!text) continue;

        const avgH = items.reduce((sum, it) => sum + it.h, 0) / items.length;
        const baselines = items.map((it) => pageH - it.y).sort((a, b) => a - b);
        const baselineY = baselines[Math.floor(baselines.length / 2)];
        const x = items[0].x;
        const lastIt = items[items.length - 1];
        const xEnd = lastIt.x + lastIt.w;

        cellObjs.push({ items, x, xEnd, baselineY, avgH, text });
      }

      if (cellObjs.length > 0) parsedLineCells.push(cellObjs);
    }

    if (parsedLineCells.length === 0) continue;

    // 3. Phát hiện dòng tiêu đề bảng (lưu lại để nhận diện tên cột + cắt bỏ tiêu đề đầu trang)
    let headerCells = null;
    let headerLineIdx = -1;
    const headerScanLimit = Math.min(parsedLineCells.length, pNum === apStart ? 20 : 8);
    for (let l = 0; l < headerScanLimit; l++) {
      const types =
        priceRows || quantityProofs
          ? new Set(parsedLineCells[l].map((cell) => pl01PriceColumnType_Viewer_(cell.text)))
          : null;
      if (
        isTableHeaderLine_Viewer_(parsedLineCells[l]) ||
        (types?.has("name") && types.has("unit") && (types.has("price") || types.has("totalPrice")))
      ) {
        headerCells = parsedLineCells[l];
        headerLineIdx = l;
        break;
      }
    }
    let totalPriceLayout = null;
    if ((priceRows || quantityProofs) && headerLineIdx < 0) {
      const groupedHeader = findPl01GroupedPriceHeader_Viewer_(parsedLineCells, pageW);
      if (groupedHeader) {
        headerLineIdx = groupedHeader.index;
        headerCells = parsedLineCells[headerLineIdx];
        totalPriceLayout = groupedHeader.layout;
      }
    }
    if ((priceRows || quantityProofs) && !totalPriceLayout)
      totalPriceLayout = findPl01TotalPriceLayout_Viewer_(parsedLineCells, headerLineIdx, pageW);
    const inheritedTotal = !headerCells && prevPageCols && Math.abs(pageW - prevPageW) <= 25 && previousRequiresTotal;
    const rawHeaderSnapshot = priceRows && headerLineIdx !== -1 ? parsedLineCells.slice() : null;
    const componentHeaders =
      quantityProofs && headerLineIdx >= 0 && totalPriceLayout?.requiresTotal
        ? parsedLineCells.slice(headerLineIdx, headerLineIdx + 4)
        : null;

    if (pNum === apStart) {
      if (headerLineIdx !== -1) {
        parsedLineCells.splice(0, headerLineIdx + 1);
      } else {
        while (parsedLineCells.length > 0) {
          const firstRaw = removeDiacriticsLower_Viewer_(parsedLineCells[0].map((c) => c.text).join(" "));
          if (/^phu luc hop dong\b|^(?:cong trinh|hang muc|goi thau|chu dau tu|dia diem)\s*:/.test(firstRaw)) {
            parsedLineCells.shift();
          } else {
            break;
          }
        }
      }
    } else if (headerLineIdx !== -1) {
      // Các trang tiếp theo lặp lại hàng tiêu đề cột -> chỉ xóa đúng hàng tiêu đề đó
      parsedLineCells.splice(headerLineIdx, 1);
    }

    if (parsedLineCells.length === 0) continue;

    // 4. Bóc sạch hoàn toàn cột STT trước khi dựng Histogram cột (kể cả số STT đứng lẻ giữa 2 dòng)
    let hasSttHeader = false;
    let sttHeaderMaxX = 0;
    if (headerCells && headerCells.length > 1) {
      const h0Norm = removeDiacriticsLower_Viewer_(headerCells[0].text).replace(/[^a-z0-9]/g, "");
      if (headerCells[0].x < pageW * 0.16 && (h0Norm === "stt" || h0Norm === "tt")) {
        hasSttHeader = true;
        sttHeaderMaxX = Math.max(headerCells[0].xEnd, headerCells[1].x - 2);
        headerCells = headerCells.slice(1);
      }
    }

    const col1StartXs = [];
    for (let l = 0; l < parsedLineCells.length; l++) {
      const lc = parsedLineCells[l];
      if (lc.length >= 2) {
        const c0Compact = lc[0].text.replace(/\s+/g, "");
        if (lc[0].x < pageW * 0.16 && (STT_CELL_RE.test(c0Compact) || /^[.)]$/.test(c0Compact))) {
          col1StartXs.push(lc[1].x);
        }
      }
    }
    let sttColMaxX = hasSttHeader && sttHeaderMaxX > 0 ? Math.min(pageW * 0.16, sttHeaderMaxX) : pageW * 0.16;
    if (col1StartXs.length >= 2) {
      col1StartXs.sort((a, b) => a - b);
      sttColMaxX = Math.min(pageW * 0.16, col1StartXs[Math.floor(col1StartXs.length * 0.4)] - 2);
    }
    const hasConfirmedSttCol = hasSttHeader || col1StartXs.length >= 3;

    const strippedLines = [];
    for (let l = 0; l < parsedLineCells.length; l++) {
      const lc = parsedLineCells[l].slice();
      let lineHasStt = false;
      let lineIsGroupStt = false;

      // Bóc cell STT độc lập ở mép trái (kể cả khi dòng chỉ có duy nhất 1 số STT căn giữa dọc)
      while (lc.length > 0) {
        const c0 = lc[0];
        const c0Compact = c0.text.replace(/\s+/g, "");
        const inSttZone = c0.x < sttColMaxX && (c0.xEnd <= sttColMaxX + 8 || lc.length > 1);
        const isSttStd = STT_CELL_RE.test(c0Compact) || /^[.)]$/.test(c0Compact);
        const isOcrDistortedStt =
          !isSttStd &&
          hasConfirmedSttCol &&
          lc.length >= 2 &&
          c0.xEnd <= sttColMaxX &&
          c0Compact.length >= 1 &&
          c0Compact.length <= 5 &&
          removeDiacriticsLower_Viewer_(c0Compact) === c0Compact.toLowerCase() &&
          /^[A-Za-z0-9.()\/-]+$/.test(c0Compact);
        if ((inSttZone && isSttStd) || isOcrDistortedStt) {
          lineHasStt = true;
          if (
            /^(?:[IVX]{1,4}|[A-Z])[.)]?$/.test(c0Compact) ||
            (isOcrDistortedStt && /^[A-Z]{1,4}[.)]?$/.test(c0Compact))
          ) {
            lineIsGroupStt = true;
          }
          lc.shift();
        } else {
          break;
        }
      }

      if (lc.length === 0) continue;

      // Dự phòng trường hợp STT dính sát chữ đầu ô văn bản chưa tách thành cell riêng
      let firstItems = lc[0].items.slice();
      let sttStripped = 0;
      while (firstItems.length > 1 && sttStripped < 2) {
        const t0 = firstItems[0];
        const t1 = firstItems[1];
        const s0 = t0.str.trim();
        if (!STT_CELL_RE.test(s0) && !/^[.)]$/.test(s0)) break;
        const gap0 = t1.x - (t0.x + t0.w);
        const avgH0 = Math.max(6, (t0.h + t1.h) / 2);
        const t1Norm = removeDiacriticsLower_Viewer_(t1.str);
        const t1Trim = t1.str.trim();
        const t1First = t1Trim.charAt(0);
        const t1StartsUpper = t1First !== "" && t1First === t1First.toUpperCase() && t1First !== t1First.toLowerCase();
        if (/^\d{1,4}$/.test(s0) && gap0 <= avgH0 * 0.75 && INLINE_UNIT_NEXT_RE.test(t1Norm)) break;
        const isConfirmedInlineNumStt =
          hasConfirmedSttCol &&
          /^\d{1,4}$/.test(s0) &&
          t1StartsUpper &&
          !INLINE_UNIT_NEXT_RE.test(t1Norm) &&
          t0.x < pageW * 0.18 &&
          (t0.x <= sttColMaxX + 12 || gap0 > Math.max(4, avgH0 * 0.55));
        if (
          t0.x < sttColMaxX ||
          /[.)]$/.test(s0) ||
          (t0.x < pageW * 0.16 && gap0 > Math.max(6, avgH0 * 0.85)) ||
          isConfirmedInlineNumStt
        ) {
          if (/^(?:[IVX]{1,4}|[A-Z])[.)]?$/.test(s0)) lineIsGroupStt = true;
          firstItems.shift();
          sttStripped++;
          lineHasStt = true;
        } else {
          break;
        }
      }
      if (firstItems.length > 0 && sttStripped > 0) {
        lc[0] = Object.assign({}, lc[0], {
          items: firstItems,
          x: firstItems[0].x,
          xEnd: firstItems[firstItems.length - 1].x + firstItems[firstItems.length - 1].w,
          text: firstItems
            .map((t) => t.str)
            .join(" ")
            .trim()
        });
      }

      strippedLines.push({ cells: lc, hasStt: lineHasStt, isGroupStt: lineIsGroupStt });
    }

    if (strippedLines.length === 0) continue;

    // Dựng các cột vật lý của trang (Histogram vách ngăn) sau khi đã loại sạch STT
    const inheritPrev = prevPageCols && Math.abs(pageW - prevPageW) <= 25 ? prevPageCols : null;
    const cols = detectColumnsFromCells_Viewer_(
      strippedLines.map((sl) => sl.cells),
      headerCells,
      pageW,
      inheritPrev
    );
    const detectedColCount = cols.length;

    for (let l = 0; l < strippedLines.length; l++) {
      const { cells: lineCells, hasStt: lineHasStt, isGroupStt: lineIsGroupStt } = strippedLines[l];

      // Dự phòng nếu trang không tách được >= 3 cột: lọc bỏ từng cell là ĐVT/số liệu và giữ các cell chữ tách cột riêng
      if (detectedColCount <= 2 && lineCells.length >= 2) {
        const textCells = lineCells.filter((cell) => {
          const cellText = (cell.text || "").trim();
          if (!cellText) return false;
          if (isUnitCell_Viewer_(cellText) || isDimensionOrNumericCell_Viewer_(cellText)) return false;
          if (cell.x < pageW * 0.16 && STT_CELL_RE.test(cellText.replace(/\s+/g, ""))) return false;
          return true;
        });
        textCells.forEach((cell, tIdx) => {
          while (cols.length <= tIdx) {
            cols.push({
              minX: cell.x,
              maxX: cell.xEnd,
              boundLeft: cell.x,
              boundRight: cell.xEnd,
              headerNorm: "",
              rows: []
            });
          }
          const cellText = (cell.text || "").trim();
          const lettersOnly = cellText.replace(/[^A-Za-zÀ-ỹ]/g, "");
          const isAllCaps = lettersOnly.length >= 4 && lettersOnly === lettersOnly.toUpperCase();
          cols[tIdx].rows.push({
            items: [...cell.items],
            lineIndex: l,
            x: cell.x,
            baselineY: cell.baselineY,
            avgH: cell.avgH,
            hasStt: lineHasStt,
            isGroupStt: lineIsGroupStt,
            text: cellText,
            isHeading: lineIsGroupStt || isAllCaps
          });
        });
        continue;
      }

      const rowBucketByCol = new Map();

      for (let c = 0; c < lineCells.length; c++) {
        const cell = lineCells[c];
        const cellX = cell.x;
        const cellXEnd = cell.xEnd;

        let colIdx = cols.findIndex((col) => cellX >= col.boundLeft && cellX <= col.boundRight);
        if (colIdx === -1) {
          let bestOv = -1;
          for (let ci = 0; ci < cols.length; ci++) {
            const ov = Math.min(cellXEnd, cols[ci].boundRight) - Math.max(cellX, cols[ci].boundLeft);
            if (ov > bestOv) {
              bestOv = ov;
              colIdx = ci;
            }
          }
        }
        if (colIdx === -1) colIdx = 0;

        if (!rowBucketByCol.has(colIdx)) {
          rowBucketByCol.set(colIdx, {
            items: [...cell.items],
            lineIndex: l,
            x: cellX,
            baselineY: cell.baselineY,
            avgH: cell.avgH,
            hasStt: lineHasStt,
            isGroupStt: lineIsGroupStt
          });
        } else {
          const existing = rowBucketByCol.get(colIdx);
          existing.items.push(...cell.items);
          existing.hasStt = existing.hasStt || lineHasStt;
          existing.isGroupStt = existing.isGroupStt || lineIsGroupStt;
        }
      }

      rowBucketByCol.forEach((rObj, ci) => {
        rObj.items.sort((a, b) => a.x - b.x);
        const joined = rObj.items
          .map((t) => t.str)
          .join(" ")
          .trim();
        if (!joined) return;
        const lettersOnly = joined.replace(/[^A-Za-zÀ-ỹ]/g, "");
        const isAllCaps = lettersOnly.length >= 4 && lettersOnly === lettersOnly.toUpperCase();
        rObj.text = joined;
        rObj.isHeading = rObj.isGroupStt || isAllCaps;
        cols[ci].rows.push(rObj);
      });
    }

    // Ghép phần tiêu đề xuống dòng khi các từ nằm trong cùng một cột vật lý.
    completePl01PriceHeaders_Viewer_(cols, totalPriceLayout);
    if (componentHeaders)
      collectPl01ComponentQuantities_Viewer_(cols, componentHeaders, totalPriceLayout, pNum, quantityProofs);

    // Lưu cấu trúc cột để kế thừa cho trang PL01 tiếp theo (nếu không lặp tiêu đề)
    if (detectedColCount >= 2) {
      prevPageCols = cols.slice(0, detectedColCount).map((c) => ({
        minX: c.minX,
        maxX: c.maxX,
        boundLeft: c.boundLeft,
        boundRight: c.boundRight,
        headerNorm: c.headerNorm
      }));
      prevPageW = pageW;
    }

    if (priceRows) {
      setPl01WorkContentRight_Viewer_(cols, headerCells, strippedLines);
      const requiresTotal = Boolean(
        totalPriceLayout?.requiresTotal ||
        inheritedTotal ||
        cols.some((col) => pl01PriceColumnType_Viewer_(col.headerNorm) === "totalPrice")
      );
      previousRequiresTotal = requiresTotal;
      if (
        totalPriceLayout?.total !== undefined &&
        cols.filter((col) => pl01PriceColumnType_Viewer_(col.headerNorm) === "totalPrice").length <= 1
      ) {
        const before = priceRows.length;
        appendPl01TotalPriceRows_Viewer_(priceRows, cols, pNum, pageW, parsedLineCells, totalPriceLayout);
        if (priceRows.length > before) continue;
      }
      const pageRows = [];
      const alignedRows = [];
      appendPl01PriceRows_Viewer_(pageRows, cols, pNum, pageW, requiresTotal, totalPriceLayout?.price, alignedRows);
      const repaired =
        splitPl01QuantityAndPrice_Viewer_(cols, totalPriceLayout) || repairPl01PriceColumns_Viewer_(cols);
      if (repaired) {
        const repairedRows = [];
        appendPl01PriceRows_Viewer_(
          repairedRows,
          repaired,
          pNum,
          pageW,
          requiresTotal,
          totalPriceLayout?.price,
          alignedRows
        );
        mergePl01VerifiedPriceRows_Viewer_(pageRows, repairedRows);
      }
      mergePl01VerifiedPriceRows_Viewer_(pageRows, alignedRows, true);
      const activeCols = repaired || cols;
      if (!pageRows.length || pageRows.some((row) => !row.verified)) {
        const inferred = inferPl01PriceColumns_Viewer_(activeCols, requiresTotal, totalPriceLayout);
        if (inferred) {
          const recovered = [];
          appendPl01PriceRows_Viewer_(
            recovered,
            inferred,
            pNum,
            pageW,
            requiresTotal,
            totalPriceLayout?.price,
            alignedRows
          );
          mergePl01VerifiedPriceRows_Viewer_(pageRows, recovered, true);
          mergePl01VerifiedPriceRows_Viewer_(pageRows, alignedRows, true);
        }
        const splitUnitQuantity =
          (!pageRows.length || pageRows.some((row) => !row.verified)) &&
          splitPl01MergedUnitQuantity_Viewer_(activeCols);
        if (splitUnitQuantity) {
          const columns =
            inferPl01PriceColumns_Viewer_(splitUnitQuantity, requiresTotal, totalPriceLayout) || splitUnitQuantity;
          const recovered = [];
          appendPl01PriceRows_Viewer_(recovered, columns, pNum, pageW, requiresTotal, totalPriceLayout?.price);
          mergePl01VerifiedPriceRows_Viewer_(pageRows, recovered, true);
        }
      }
      if (!pageRows.length || pageRows.some((row) => !row.verified))
        recoverPl01PriceTokenRows_Viewer_(pageRows, activeCols, strippedLines, pageW, requiresTotal, totalPriceLayout);
      recoverPl01MultilinePriceRows_Viewer_(pageRows, activeCols, requiresTotal, pNum, normItems, totalPriceLayout);
      if (!requiresTotal)
        appendPl01PricesFromRecoveredHeaders_Viewer_(
          pageRows,
          activeCols,
          headerCells,
          strippedLines,
          pNum,
          pageW,
          totalPriceLayout
        );
      if (rawHeaderSnapshot && !pageRows.some((row) => row.verified)) {
        // Khi trang hoàn toàn chưa đọc được dòng giá nào do tiêu đề xuống dòng hoặc dính nhau, dựng lại cột từ cả dải tiêu đề.
        const fallbackLines = rawHeaderSnapshot.slice();
        const anchorCells = fallbackLines[headerLineIdx] || [];
        const bandAvgY = (cells) => cells.reduce((sum, cell) => sum + cell.baselineY, 0) / Math.max(1, cells.length);
        const bandAvgH = Math.max(
          6,
          anchorCells.reduce((sum, cell) => sum + (cell.avgH || 8), 0) / Math.max(1, anchorCells.length)
        );
        const baseY = bandAvgY(anchorCells);
        const headerBandLines = [headerLineIdx];
        const isDataOrTitleLine = (cells, dir) => {
          const joined = removeDiacriticsLower_Viewer_(cells.map((cell) => cell.text).join(" "));
          if (/^(?:phu luc|dinh kem|du an|cong trinh|dia diem|hang muc\s*:)/.test(joined)) return true;
          if (cells.some((cell) => cell.xEnd - cell.x > pageW * 0.38)) return true;
          if (cells.some((cell) => /^\d{1,3}(?:[.,]\d{3})+$/.test(cell.text.trim()))) return true;
          if (cells.filter((cell) => /^-?\d[\d.,]*$/.test(cell.text.trim())).length >= 2) return true;
          if (
            dir > 0 &&
            (/^\d{1,4}$/.test(cells[0]?.text.trim()) || /\b(?:vat tu|nhan cong|may thi cong)\b/.test(joined))
          )
            return true;
          return false;
        };
        for (let l = headerLineIdx - 1; l >= Math.max(0, headerLineIdx - 3); l--) {
          const cells = fallbackLines[l];
          if (!cells?.length || Math.abs(bandAvgY(cells) - baseY) > Math.max(20, bandAvgH * 2.5)) break;
          if (isDataOrTitleLine(cells, -1)) break;
          headerBandLines.unshift(l);
        }
        for (let l = headerLineIdx + 1; l <= Math.min(fallbackLines.length - 1, headerLineIdx + 2); l++) {
          const cells = fallbackLines[l];
          if (!cells?.length || Math.abs(bandAvgY(cells) - baseY) > Math.max(20, bandAvgH * 2.5)) break;
          if (isDataOrTitleLine(cells, 1)) break;
          headerBandLines.push(l);
        }
        const phraseDefs = [
          {
            role: "name",
            re: /^(?:hang muc(?: \/ noi dung)?|noi dung(?: cong viec)?|dien giai|ten(?: san pham| cong tac| vat tu)?)$/
          },
          { role: "unit", re: /^(?:d v t|dvt|don vi(?: tinh)?)$/ },
          { role: "quantity", re: /^(?:khoi (?:so )?luong|so luong)$/ },
          { role: "time", re: /^thoi gian$/ },
          { role: "price", re: /^(?:tong )?don gia$/ },
          { role: "total", re: /^thanh tien$/ },
          { role: "note", re: /^ghi chu$/ }
        ];
        let fbHeaders = headerBandLines
          .flatMap((lineIdx) => fallbackLines[lineIdx])
          .filter((cell) => cell.xEnd - cell.x <= pageW * 0.38)
          .flatMap((cell) => {
            if ((cell.items?.length || 0) < 2) return [cell];
            const normTokens = cell.items.map((it) =>
              removeDiacriticsLower_Viewer_(it.str)
                .replace(/[^a-z0-9/]+/g, " ")
                .trim()
            );
            const pieces = [];
            let cursor = 0;
            while (cursor < normTokens.length) {
              let matched = null;
              for (let end = normTokens.length; end > cursor; end--) {
                const sub = normTokens.slice(cursor, end).filter(Boolean).join(" ");
                const def = phraseDefs.find((d) => d.re.test(sub));
                if (def) {
                  matched = { end, role: def.role };
                  break;
                }
              }
              if (matched) {
                pieces.push({ start: cursor, end: matched.end, role: matched.role });
                cursor = matched.end;
              } else {
                cursor++;
              }
            }
            const roles = new Set(pieces.map((p) => p.role));
            if (pieces.length < 2 || roles.size < 2) return [cell];
            return pieces.map((piece) => {
              const slice = cell.items.slice(piece.start, piece.end);
              return {
                ...cell,
                items: slice,
                x: slice[0].x,
                xEnd: slice[slice.length - 1].x + slice[slice.length - 1].w,
                text: slice
                  .map((it) => it.str)
                  .join(" ")
                  .trim()
              };
            });
          });
        if (pNum === apStart) fallbackLines.splice(0, Math.max(...headerBandLines) + 1);
        else {
          for (let hi = headerBandLines.length - 1; hi >= 0; hi--) fallbackLines.splice(headerBandLines[hi], 1);
        }
        const fbNonStt = [];
        let fbSttMaxX = 0;
        let fbHasStt = false;
        for (const hCell of fbHeaders) {
          const hNorm = removeDiacriticsLower_Viewer_(hCell.text).replace(/[^a-z0-9]/g, "");
          if (hCell.x < pageW * 0.16 && (hNorm === "stt" || hNorm === "tt")) {
            fbHasStt = true;
            fbSttMaxX = Math.max(fbSttMaxX, hCell.xEnd);
          } else fbNonStt.push(hCell);
        }
        if (fbHasStt && fbNonStt.length > 0) {
          const minX = Math.min(...fbNonStt.map((c) => c.x));
          if (minX > fbSttMaxX) fbSttMaxX = Math.max(fbSttMaxX, minX - 2);
          fbHeaders = fbNonStt;
        }
        const fbStripped = fallbackLines
          .map((lcRaw) => {
            const lc = lcRaw.slice();
            let lineHasStt = false;
            let lineIsGroupStt = false;
            while (lc.length > 0) {
              const c0 = lc[0];
              const c0Compact = c0.text.replace(/\s+/g, "");
              if (c0.x < (fbSttMaxX || pageW * 0.16) && (STT_CELL_RE.test(c0Compact) || /^[.)]$/.test(c0Compact))) {
                lineHasStt = true;
                if (/^(?:[IVX]{1,4}|[A-Z])[.)]?$/.test(c0Compact)) lineIsGroupStt = true;
                lc.shift();
              } else break;
            }
            return lc.length ? { cells: lc, hasStt: lineHasStt, isGroupStt: lineIsGroupStt } : null;
          })
          .filter(Boolean);
        if (fbStripped.length > 0) {
          const fbCols = detectColumnsFromCells_Viewer_(
            fbStripped.map((sl) => sl.cells),
            fbHeaders,
            pageW,
            null
          );
          for (let l = 0; l < fbStripped.length; l++) {
            const { cells: lineCells, hasStt: lineHasStt, isGroupStt: lineIsGroupStt } = fbStripped[l];
            const rowBucketByCol = new Map();
            for (const cell of lineCells) {
              let colIdx = fbCols.findIndex((col) => cell.x >= col.boundLeft && cell.x <= col.boundRight);
              if (colIdx === -1) colIdx = 0;
              if (!rowBucketByCol.has(colIdx)) {
                rowBucketByCol.set(colIdx, {
                  items: [...cell.items],
                  lineIndex: l,
                  x: cell.x,
                  baselineY: cell.baselineY,
                  avgH: cell.avgH,
                  hasStt: lineHasStt,
                  isGroupStt: lineIsGroupStt
                });
              } else {
                const existing = rowBucketByCol.get(colIdx);
                existing.items.push(...cell.items);
                existing.hasStt = existing.hasStt || lineHasStt;
                existing.isGroupStt = existing.isGroupStt || lineIsGroupStt;
              }
            }
            rowBucketByCol.forEach((rObj, ci) => {
              rObj.items.sort((a, b) => a.x - b.x);
              const joined = rObj.items
                .map((t) => t.str)
                .join(" ")
                .trim();
              if (!joined) return;
              const lettersOnly = joined.replace(/[^A-Za-zÀ-ỹ]/g, "");
              rObj.text = joined;
              rObj.isHeading =
                rObj.isGroupStt || (lettersOnly.length >= 4 && lettersOnly === lettersOnly.toUpperCase());
              fbCols[ci].rows.push(rObj);
            });
          }
          completePl01PriceHeaders_Viewer_(fbCols, totalPriceLayout);
          setPl01WorkContentRight_Viewer_(fbCols, fbHeaders, fbStripped);
          const fbRows = [];
          const fbAligned = [];
          appendPl01PriceRows_Viewer_(fbRows, fbCols, pNum, pageW, requiresTotal, totalPriceLayout?.price, fbAligned);
          const fbRepaired =
            splitPl01QuantityAndPrice_Viewer_(fbCols, totalPriceLayout) || repairPl01PriceColumns_Viewer_(fbCols);
          if (fbRepaired) {
            const rep = [];
            appendPl01PriceRows_Viewer_(
              rep,
              fbRepaired,
              pNum,
              pageW,
              requiresTotal,
              totalPriceLayout?.price,
              fbAligned
            );
            mergePl01VerifiedPriceRows_Viewer_(fbRows, rep);
          }
          mergePl01VerifiedPriceRows_Viewer_(fbRows, fbAligned, true);
          const fbVerified = fbRows.filter((row) => row.verified || row.priceMismatch);
          if (fbVerified.length) {
            mergePl01VerifiedPriceRows_Viewer_(pageRows, fbVerified, true);
            const fbActive = fbRepaired || fbCols;
            if (fbActive.length >= 2) {
              prevPageCols = fbActive.map((c) => ({
                minX: c.minX,
                maxX: c.maxX,
                boundLeft: c.boundLeft,
                boundRight: c.boundRight,
                headerNorm: c.headerNorm
              }));
            }
          }
        }
      }
      for (const source of pageRows) {
        const { line, priceLine, ...row } = source;
        const anchor = PL01_PRICE_ANCHORS_VIEWER_.get(source);
        if (anchor) PL01_PRICE_ANCHORS_VIEWER_.set(row, anchor);
        priceRows.push(row);
      }
      continue;
    }

    // 5. Phân loại từng cột: Giữ cột văn bản, loại STT / ĐVT / Khối lượng / Đơn giá / Thành tiền / Kích thước / Cột thuần số
    const cleanBlocks = [];

    for (let ci = 0; ci < cols.length; ci++) {
      const col = cols[ci];
      if (!col.rows || col.rows.length === 0) continue;

      if (isExcludedColumnHeader_Viewer_(col.headerNorm)) continue;

      let sttCnt = 0,
        unitCnt = 0,
        numDimCnt = 0,
        totalMeaningful = 0;
      for (let r = 0; r < col.rows.length; r++) {
        const txt = (col.rows[r].text || "").trim();
        if (!txt) continue;
        totalMeaningful++;
        const compact = txt.replace(/\s+/g, "");
        if (STT_CELL_RE.test(compact)) sttCnt++;
        if (isUnitCell_Viewer_(txt)) unitCnt++;
        if (isDimensionOrNumericCell_Viewer_(txt)) numDimCnt++;
      }

      if (totalMeaningful === 0) continue;
      const sttRatio = sttCnt / totalMeaningful;
      const unitRatio = unitCnt / totalMeaningful;
      const numDimRatio = numDimCnt / totalMeaningful;

      if (col.minX < pageW * 0.16 && sttRatio >= 0.65) continue;
      if (unitRatio >= 0.65) continue;
      if (numDimRatio >= 0.7) continue;
      if ((unitCnt + numDimCnt) / totalMeaningful >= 0.85 && col.rows.every((r) => (r.text || "").length <= 22))
        continue;

      // 6. Gom block độc lập cho từng cột văn bản được giữ lại
      const colBlocks = extractBlocksForColumn_Viewer_(col, pageW);
      for (let bIdx = 0; bIdx < colBlocks.length; bIdx++) {
        const blockStr = cleanPl01Punctuation_Viewer_(colBlocks[bIdx].map((t) => t.str).join(" "));
        if (!blockStr || blockStr.length < 2 || /^[^a-zA-ZÀ-ỹ0-9]+$/.test(blockStr)) continue;
        if (isDimensionOrNumericCell_Viewer_(blockStr) || isUnitCell_Viewer_(blockStr)) continue;

        const normBlock = removeDiacriticsLower_Viewer_(blockStr);
        const isTableHeader =
          normBlock.includes("stt") &&
          (normBlock.includes("noi dung") ||
            normBlock.includes("hang muc") ||
            normBlock.includes("dien giai") ||
            normBlock.includes("ten vat tu")) &&
          (normBlock.includes("don gia") ||
            normBlock.includes("thanh tien") ||
            normBlock.includes("khoi luong") ||
            normBlock.includes("dvt"));
        const isAdminBoilerplate =
          /^cong hoa xa hoi chu nghia viet nam\b/.test(normBlock) ||
          /^doc lap tu do hanh phuc\b/.test(normBlock) ||
          /^trang \d+( \d+)?$/.test(normBlock) ||
          (/^(dai dien ben a|dai dien ben b|ben a|ben b|tong giam doc|pho tong giam doc|giam doc)\b/.test(normBlock) &&
            normBlock.length <= 45) ||
          (/^(ky ten|ky va ghi ro ho ten|dong dau)\b/.test(normBlock) && normBlock.length <= 35);

        if (isTableHeader || isAdminBoilerplate) continue;
        cleanBlocks.push(blockStr);
      }
    }

    if (cleanBlocks.length > 0) {
      resultPages.push([pNum, cleanBlocks]);
    }
  }

  return resultPages;
}

function extractYearFromContract_Viewer_(maHD, rawDate, fileId) {
  if (maHD) {
    const m1 = String(maHD).match(/\/(20\d{2})\//);
    if (m1) return m1[1];
  }
  if (rawDate) {
    const m2 = String(rawDate).match(/\b(20\d{2})\b/);
    if (m2) return m2[1];
  }
  if (fileId) {
    try {
      return String(DriveApp.getFileById(fileId).getDateCreated().getFullYear());
    } catch (e) {}
  }
  return String(new Date().getFullYear());
}

function resolveContractMetaForFileId_(fileId) {
  const res = Sheets.Spreadsheets.Values.get(SHEET_ID, "SO HDTCXD BCONS - NTP!B3:P", {
    valueRenderOption: "FORMATTED_VALUE"
  });
  const rows = res.values || [];
  const target = String(fileId).trim();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const scanStr = String(r[14] || "");
    if (!scanStr || !scanStr.includes(target + "|")) continue;
    const maHD = String(r[3] || "").trim();
    if (!maHD) continue;
    const rawDate = String(r[0] || "").trim();
    return {
      maHD: maHD,
      year: extractYearFromContract_Viewer_(maHD, rawDate, target)
    };
  }
  return {
    maHD: "",
    year: extractYearFromContract_Viewer_("", "", target)
  };
}

function loadPl01IndexObj_(year) {
  const rootFolder = DriveApp.getFolderById(getIndexRootFolderId_Viewer_());
  const fileName = getIndexFileName_Viewer_(year);
  const existing = findFileByName_Viewer_(rootFolder, fileName);

  if (!existing) {
    return {
      file: null,
      indexObj: { year: String(year), updatedAt: Date.now(), version: 1, files: {} }
    };
  }

  try {
    const raw = existing.getBlob().getDataAsString("UTF-8");
    const jsonStr = decompressGzipString_Viewer_(raw);
    const parsed = JSON.parse(jsonStr);
    if (!parsed.files || typeof parsed.files !== "object") parsed.files = {};
    parsed.year = String(year);
    return { file: existing, indexObj: parsed };
  } catch (e) {
    console.warn("Lỗi đọc Index_PL01_" + year + ", khởi tạo mới:", e.message);
    return {
      file: existing,
      indexObj: { year: String(year), updatedAt: Date.now(), version: 1, files: {} }
    };
  }
}

function savePl01IndexObj_(year, indexObj, existingFile) {
  const rootFolder = DriveApp.getFolderById(getIndexRootFolderId_Viewer_());
  const fileName = getIndexFileName_Viewer_(year);
  indexObj.year = String(year);
  indexObj.updatedAt = Date.now();
  indexObj.version = 1;

  const compressed = compressGzipString_Viewer_(JSON.stringify(indexObj));
  const target = existingFile || findFileByName_Viewer_(rootFolder, fileName);

  if (target) {
    target.setContent(compressed);
    return target;
  }
  return rootFolder.createFile(fileName, compressed, MimeType.PLAIN_TEXT);
}

function buildPl01IndexEntry_Viewer_(maHD, manifest, jsonId, sourceUpdatedAt) {
  const pages = extractCleanPl01PagesFromManifest_(manifest);
  const entry = {
    maHD: maHD,
    apStart: Number(manifest.appendixStartPage) || (pages.length > 0 ? pages[0][0] : 0),
    pages: pages
  };
  if (jsonId) entry.jsonId = jsonId;
  if (sourceUpdatedAt) entry.sourceUpdatedAt = sourceUpdatedAt;
  return entry;
}

function updatePl01IndexInternal_(fileId, manifestOrJsonString, optMeta, optJsonId, sourceUpdatedAt) {
  if (!fileId) return false;
  const meta = optMeta || resolveContractMetaForFileId_(fileId);
  if (!meta.maHD) return false;

  const manifest =
    typeof manifestOrJsonString === "string"
      ? JSON.parse(decompressGzipString_Viewer_(manifestOrJsonString))
      : manifestOrJsonString;

  const loaded = loadPl01IndexObj_(meta.year);
  const indexObj = loaded.indexObj;
  const previousRevision = Number(indexObj.updatedAt) || 0;
  const jsonId = String(optJsonId || (optMeta && optMeta.jsonId) || "").trim();
  const entry = buildPl01IndexEntry_Viewer_(meta.maHD, manifest, jsonId, sourceUpdatedAt);

  if (entry.pages.length > 0 || jsonId) {
    indexObj.files[fileId] = entry;
  } else {
    delete indexObj.files[fileId];
  }

  savePl01IndexObj_(meta.year, indexObj, loaded.file);
  return {
    year: meta.year,
    revision: indexObj.updatedAt,
    previousRevision,
    manifest,
    apStart: entry.apStart,
    sourceUpdatedAt: Number(entry.sourceUpdatedAt) || 0
  };
}

function getPl01IndexReadFolderId_Viewer_() {
  return DEV_READ_MAIN_PL01 ? PL01_INDEX_FOLDER_ID_VIEWER : getIndexRootFolderId_Viewer_();
}

function fetchPl01MainDrive_Viewer_(resource, params) {
  const query = Object.keys(params)
    .map((key) => key + "=" + encodeURIComponent(params[key]))
    .join("&");
  const response = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/" + resource + "?" + query, {
    headers: { Authorization: "Bearer " + getServiceAccountReadOnlyToken_() },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200)
    throw new Error("Không đọc được PL01 MAIN (HTTP " + response.getResponseCode() + ").");
  return response.getContentText("UTF-8");
}

function listPl01MainIndexFiles_Viewer_(year) {
  let query = "'" + PL01_INDEX_FOLDER_ID_VIEWER + "' in parents and trashed = false";
  if (year) query += " and name = '" + getIndexFileName_Viewer_(year) + "'";
  const results = [];
  let pageToken = "";
  do {
    const data = JSON.parse(
      fetchPl01MainDrive_Viewer_("files", {
        q: query,
        fields: "nextPageToken,files(id,name,modifiedTime,size)",
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        ...(pageToken ? { pageToken } : {})
      })
    );
    for (const file of data.files || []) {
      const match = file.name.match(/^Index_PL01_(\d{4})\.json$/);
      if (match)
        results.push({
          year: match[1],
          fileId: file.id,
          updatedAt: Date.parse(file.modifiedTime),
          size: Number(file.size) || 0
        });
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return results.sort((a, b) => Number(b.year) - Number(a.year) || b.updatedAt - a.updatedAt);
}

function getPl01IndexMeta(useWriteFolder = false) {
  try {
    return listPl01IndexMeta_Viewer_(useWriteFolder);
  } catch (err) {
    if (!useWriteFolder && DEV_READ_MAIN_PL01) return listPl01MainIndexFiles_Viewer_();
    throw err;
  }
}

function listPl01IndexMeta_Viewer_(useWriteFolder) {
  const rootFolder = DriveApp.getFolderById(
    useWriteFolder ? getIndexRootFolderId_Viewer_() : getPl01IndexReadFolderId_Viewer_()
  );
  const files = rootFolder.getFiles();
  const list = [];

  while (files.hasNext()) {
    const f = files.next();
    if (f.isTrashed()) continue;
    const m = f.getName().match(/^Index_PL01_(\d{4})\.json$/);
    if (!m) continue;
    list.push({
      year: m[1],
      fileId: f.getId(),
      updatedAt: f.getLastUpdated().getTime(),
      size: f.getSize()
    });
  }

  list.sort((a, b) => Number(b.year) - Number(a.year));
  return list;
}

function reconcileDevPl01Sources_Viewer_(rawData) {
  const index = JSON.parse(decompressGzipString_Viewer_(rawData));
  let changed = false;
  for (const [fileId, entry] of Object.entries(index.files || {})) {
    if (!entry || !entry.jsonId) continue;
    try {
      const source = DriveApp.getFileById(entry.jsonId);
      if (source.isTrashed()) continue;
      const sourceUpdatedAt = source.getLastUpdated().getTime();
      if (sourceUpdatedAt === entry.sourceUpdatedAt) continue;
      assertDevDriveItem_Backend_(source);

      const manifest = JSON.parse(decompressGzipString_Viewer_(source.getBlob().getDataAsString("UTF-8")));
      if (!Array.isArray(manifest?.pages) || (manifest.fileId && manifest.fileId !== fileId)) continue;
      if (source.getLastUpdated().getTime() !== sourceUpdatedAt) continue;
      index.files[fileId] = buildPl01IndexEntry_Viewer_(entry.maHD, manifest, entry.jsonId, sourceUpdatedAt);
      changed = true;
    } catch (err) {
      console.warn("Bỏ qua đối chiếu chỉ mục PL01 cho một hồ sơ DEV: " + err.message);
    }
  }
  // Trả chỉ mục theo nguồn hiện tại cho Sync, kể cả khi JSON được thay trực tiếp trên Drive TEST.
  return changed ? compressGzipString_Viewer_(JSON.stringify(index)) : rawData;
}

function getPl01IndexByYear(year) {
  const y = String(year || "").trim();
  if (!/^\d{4}$/.test(y)) throw new Error("Năm Index không hợp lệ.");

  const found = readPl01IndexSource_Viewer_(y);
  if (!found) return { year: y, found: false, updatedAt: 0, data: null };
  return {
    ...found,
    year: y,
    found: true,
    data: IS_DEV_BACKEND && !DEV_READ_MAIN_PL01 ? reconcileDevPl01Sources_Viewer_(found.data) : found.data
  };
}

function readPl01IndexSource_Viewer_(year) {
  try {
    const rootFolder = DriveApp.getFolderById(getPl01IndexReadFolderId_Viewer_());
    const file = findFileByName_Viewer_(rootFolder, getIndexFileName_Viewer_(year));
    return file
      ? {
          fileId: file.getId(),
          updatedAt: file.getLastUpdated().getTime(),
          data: file.getBlob().getDataAsString("UTF-8")
        }
      : null;
  } catch (err) {
    if (!DEV_READ_MAIN_PL01) throw err;
    const [file] = listPl01MainIndexFiles_Viewer_(year);
    return file
      ? {
          ...file,
          data: fetchPl01MainDrive_Viewer_("files/" + encodeURIComponent(file.fileId), {
            alt: "media",
            supportsAllDrives: true
          })
        }
      : null;
  }
}

function fetchPl01MainManifests_Viewer_(jsonIds) {
  const manifests = new Map();
  if (!jsonIds.length) return manifests;
  try {
    const headers = { Authorization: "Bearer " + getServiceAccountReadOnlyToken_() };
    const responses = UrlFetchApp.fetchAll(
      jsonIds.map((id) => ({
        url:
          "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media&supportsAllDrives=true",
        headers,
        muteHttpExceptions: true
      }))
    );
    responses.forEach((response, index) => {
      if (response.getResponseCode() === 200) manifests.set(jsonIds[index], response.getContentText("UTF-8"));
    });
  } catch (err) {
    // Tệp chưa đọc được theo lô sẽ dùng đường đọc từng tệp.
  }
  return manifests;
}

function readPl01PriceManifest_Viewer_(fileId, jsonId) {
  let text = "";
  if (jsonId) {
    try {
      const source = DriveApp.getFileById(jsonId);
      if (!source.isTrashed()) text = source.getBlob().getDataAsString("UTF-8");
    } catch (err) {
      if (DEV_READ_MAIN_PL01) {
        text = fetchPl01MainDrive_Viewer_("files/" + encodeURIComponent(jsonId), {
          alt: "media",
          supportsAllDrives: true
        });
      }
    }
  }
  if (text) return text;
  const name = DriveApp.getFileById(fileId).getName();
  const source = findDriveCacheFile_Viewer_(getFolderForFile_Viewer_(fileId), name);
  return source && !source.isTrashed() ? source.getBlob().getDataAsString("UTF-8") : "";
}

function parsePl01GridInteger_Viewer_(text) {
  const clean = text.trim();
  const accounting = clean.match(/^\(\s*(.*?)\s*\)$/);
  const digits = (accounting ? accounting[1] : clean).replace(/^[−–-]\s*/, "").replace(/\s*([.,])\s*/g, "$1");
  // Chỉ bỏ dấu phân nhóm nếu giữ nguyên toàn bộ chữ số của giá trị in trong ô.
  if (!/^\d{1,3}(?:[.,\s]\d{3}){2,}$/.test(digits.replace(/\s+/g, " "))) return null;
  const value = Number(digits.replace(/[.,\s]/g, ""));
  return Number.isSafeInteger(value) && value > 0 ? (accounting || /^[−–-]/.test(clean) ? -value : value) : null;
}

function detectPl01VerifiedQuantityPrecision_Viewer_(rows) {
  const precisions = new Map();
  for (const { text, value } of rows) {
    const raw = String(text || "")
      .trim()
      .replace(/^[−–-]\s*/, "");
    const match = /^(\d[\d.,]*)[.,](\d{1,5})$/.exec(raw);
    if (!match) continue;
    const places = match[2].length;
    const digits = Number(raw.replace(/[.,]/g, ""));
    if (digits / 10 ** places !== Math.abs(value)) continue;
    precisions.set(places, (precisions.get(places) || 0) + 1);
  }
  const [entry] = precisions;
  return precisions.size === 1 && entry[1] >= 3 ? entry[0] : 0;
}

function readPl01GridRecoveryPrice_Viewer_(cell) {
  let text = cell.text.trim();
  const edges = cell.bounds;
  if (Array.isArray(edges) && edges.length === 2 && Array.isArray(cell.items)) {
    const [left, right] = edges;
    const marks = cell.items.filter(
      ({ str, x, w }) => /^[|│]$/.test(str) && Math.min(Math.abs(x + w / 2 - left), Math.abs(x + w / 2 - right)) <= 2
    );
    if (marks.length === 1)
      text = cell.items
        .filter((item) => item !== marks[0])
        .map(({ str }) => str)
        .join(" ");
  }
  // Chỉ tạo ứng viên nguyên VND bằng cách gom lại dấu phân nhóm, giữ nguyên dãy chữ số.
  const regrouped = /^\d{1,3}(?:[.,\s]+\d{1,3}){2,}$/.test(text) ? Number(text.replace(/[.,\s]/g, "")) : null;
  const value = parsePl01UnitPrice_Viewer_(text) ?? parsePl01GridInteger_Viewer_(text) ?? regrouped;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function recoverPl01GridRowNumbers_Viewer_(quantityText, priceCells, totalValues, quantityPrecision = 0) {
  if (!priceCells.length || totalValues.length !== 1 || !Number.isSafeInteger(totalValues[0])) return null;
  const [total] = totalValues;
  const amounts = priceCells.map(({ text }) =>
    /^\s*[-–—]?\s*$/.test(text) && priceCells.length > 1
      ? 0
      : (parsePl01UnitPrice_Viewer_(text) ?? parsePl01GridInteger_Viewer_(text))
  );
  const quantities = pl01SignedNumbers_Viewer_(quantityText, "quantity");
  const tiesOut = (quantity, prices) => {
    if (!prices.every(Number.isSafeInteger)) return false;
    const amount = prices.reduce((sum, price) => sum + price, 0);
    const computed = quantity * amount;
    return amount > 0 && Math.sign(computed) === Math.sign(total) && Math.round(Math.abs(computed)) === Math.abs(total);
  };
  if (quantities.some((quantity) => tiesOut(quantity, amounts))) return null;
  const candidates = [];
  for (const [index, cell] of priceCells.entries()) {
    if (amounts[index] !== null) continue;
    const recovered = readPl01GridRecoveryPrice_Viewer_(cell);
    if (recovered === null) continue;
    const prices = amounts.slice();
    prices[index] = recovered;
    for (const quantity of quantities) {
      if (tiesOut(quantity, prices)) candidates.push({ quantity, prices, total, priceIndex: index });
    }
  }
  // Chỉ đặt lại dấu thập phân bị mất khi các hàng đã xác nhận cùng cột cho đúng một độ chính xác.
  if (
    Number.isInteger(quantityPrecision) &&
    quantityPrecision >= 1 &&
    quantityPrecision <= 5 &&
    /^[-−–]?\d+$/.test(quantityText.trim()) &&
    quantities.length === 1
  ) {
    const quantity = quantities[0] / 10 ** quantityPrecision;
    if (tiesOut(quantity, amounts)) candidates.push({ quantity, prices: amounts, total, priceIndex: null });
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function readPl01PhysicalGrid_Viewer_(items, grid, pageW, pageH) {
  const { columns, rows, originX, originY, columnDrift, rowDrift } = grid || {};
  const valid = (edges, max, min, maxCount) =>
    Array.isArray(edges) &&
    edges.length >= min &&
    edges.length <= maxCount &&
    edges.every((pos, i) => Number.isFinite(pos) && pos >= 0 && pos <= max && (!i || pos - edges[i - 1] >= 4));
  if (
    !valid(columns, pageW, 6, 25) ||
    !valid(rows, pageH, 4, 106) ||
    ![originX, originY, columnDrift, rowDrift].every(Number.isFinite) ||
    originX < 0 ||
    originX > pageW ||
    originY < 0 ||
    originY > pageH ||
    Math.abs(rowDrift) > 0.025 ||
    Math.abs(columnDrift) > 0.025
  )
    return null;
  const blocks = rows.slice(1).map(() => columns.slice(1).map(() => []));
  const crossingWords = rows.slice(1).map(() => []);
  for (const item of items) {
    if (/^[|│]+$/.test(item.str)) continue;
    const x = item.x - columnDrift * (item.midY - originY);
    const y = item.midY - rowDrift * (item.x + item.w / 2 - originX);
    const row = rows.findIndex((edge, i) => i > 0 && y >= rows[i - 1] && y < edge) - 1;
    const col = columns.findIndex((edge, i) => i > 0 && x >= columns[i - 1] - 0.7 && x + item.w <= edge + 0.7) - 1;
    if (row >= 0 && col >= 0) blocks[row][col].push({ ...item, x, midY: y });
    if (row >= 0 && col < 0 && /\p{L}{2}/u.test(item.str)) crossingWords[row].push([x, x + item.w]);
  }
  const contents = blocks.map((row) =>
    row.map((tokens) => {
      const ordered = groupItemsIntoHorizontalLines_Viewer_(tokens).flatMap((line) => line.sort((a, b) => a.x - b.x));
      return { text: ordered.map((item) => item.str).join(" "), items: ordered };
    })
  );
  const normalize = (text) =>
    removeDiacriticsLower_Viewer_(text)
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const headerFixes = typeof PL01_TABLE_HEADER_FIXES_VIEWER === "undefined" ? {} : PL01_TABLE_HEADER_FIXES_VIEWER;
  const normalizeHeader = (text) => {
    const label = normalize(text);
    return Object.prototype.hasOwnProperty.call(headerFixes, label) ? normalize(headerFixes[label]) : label;
  };
  function rolesOf(header) {
    const find = (re) => header.flatMap((text, index) => (re.test(text) ? [index] : []));
    const names = find(
      /^(?:hang muc(?: noi dung cong viec| cong viec)?|noi dung cong viec|ten (?:san pham|cong viec|hang muc)|dien giai)$/
    );
    const units = find(/^(?:d ?[vy] ?t|don vi(?: tinh)?|unit)$/);
    const sharedUnit = !units.length;
    if (sharedUnit) units.push(...find(/^ky hieu$/));
    const volume = find(/^khoi (?:so )?luong$/);
    const quantity = volume.length ? volume : find(/^so luong(?: bo| cai)?$/);
    const totalPrices = find(/^(?:tong(?: cong)? don gia|don gia tong(?: cong)?)(?: vnd)?$/);
    const prices = totalPrices.length ? totalPrices : find(/^don gia(?: vnd)?$/);
    const totalAmounts = find(/^(?:tong(?: cong)? thanh tien|thanh tien tong(?: cong)?)(?: vnd)?$/);
    const totals = totalAmounts.length ? totalAmounts : find(/^(?:thanh tien|tong cong)(?: vnd)?$/);
    const ordinal = find(/^(?:stt|tt|s t t)$/);
    if ([ordinal, names, units, quantity, prices, totals].some((values) => values.length !== 1)) return null;
    const [work] = names,
      [unit] = units,
      [qty] = quantity,
      [price] = prices,
      [total] = totals,
      [stt] = ordinal;
    if (!(stt < work && work < qty && qty < price && price < total)) return null;
    // ĐVT có tiêu đề riêng được xác định theo cột in; cột Ký hiệu chỉ dùng trong bố cục đã biết.
    if (sharedUnit && !(work < unit && unit < price)) return null;
    if (!totalPrices.length && find(/^(?:vat tu|nhan cong|nc|vtp|mtc)\b/).some((col) => col > qty && col < total))
      return null;
    return { stt, work, unit, qty, price, total, sharedUnit };
  }
  const proposals = [];
  for (let head = 0; head < contents.length; head++) {
    let header = contents[head].map((cell) => cell.text);
    for (let end = head; end <= Math.min(head + 2, contents.length - 1) && rows[end + 1] - rows[head] <= 65; end++) {
      if (end > head) header = header.map((text, col) => [text, contents[end][col].text].filter(Boolean).join(" "));
      const roles = rolesOf(header.map(normalizeHeader));
      if (!roles) continue;
      const workLeft = columns[roles.work],
        workRight = columns[roles.work + 1];
      const verified = [];
      const pendingNumeric = [];
      for (let i = end + 1; i < contents.length; i++) {
        const line = contents[i],
          ordinal = line[roles.stt].text.trim(),
          work = line[roles.work].text.trim().replace(/^[*–—\s-]+/u, "");
        if (!/^\d{1,4}(?:\.\d{1,3}){0,2}[.)]?$/.test(ordinal) || !/\p{L}{2}/u.test(work)) continue;
        if (grid.lowContrast && !/^\p{Lu}/u.test(work)) continue;
        if (
          grid.lowContrast &&
          crossingWords[i].some(
            ([left, right]) =>
              (left < workLeft - 2 || right > workRight + 2) &&
              Math.min(right, workRight) - Math.max(left, workLeft) > Math.min(6, (right - left) * 0.4)
          )
        )
          continue;
        const priceCell = line[roles.price],
          unitCell = line[roles.unit],
          qtyCell = line[roles.qty],
          totalCell = line[roles.total];
        // Cột Ký hiệu chỉ dùng khi có chữ chỉ đơn vị đứng riêng, tránh đọc mã thiết bị thành ĐVT.
        if (roles.sharedUnit && !/^(?:bo|cai|thanh|goi|md|met|m[23])$/.test(normalize(unitCell.text))) continue;
        const unit = canonicalPl01PriceUnit_Viewer_(normalizePl01PriceUnit_Viewer_(unitCell.text, unitCell.items));
        const amount = parsePl01UnitPrice_Viewer_(priceCell.text) ?? parsePl01GridInteger_Viewer_(priceCell.text);
        if (!unit) continue;
        const lastQtyToken = qtyCell.items.at(-1);
        // Bỏ dấu ngoặc vuông đơn lẻ mà OCR đọc từ vách ô, sau đó vẫn yêu cầu phép đối chiếu cùng hàng khớp.
        const quantityText =
          lastQtyToken?.str === "]" && !qtyCell.text.includes("[")
            ? qtyCell.items
                .slice(0, -1)
                .map((token) => token.str)
                .join(" ")
            : qtyCell.text;
        const quantities = pl01SignedNumbers_Viewer_(quantityText, "quantity");
        const totals = pl01TotalCellNumbers_Viewer_(totalCell);
        if (!totals.length) {
          const amountFromGroups = parsePl01GridInteger_Viewer_(totalCell.text);
          if (amountFromGroups !== null) totals.push(amountFromGroups);
        }
        const proof =
          amount > 0
            ? quantities.flatMap((q) => totals.filter((t) => Math.abs(q * amount - t) < 1).map((t) => [q, t]))
            : [];
        const row = {
          ordinal,
          workContent: work,
          name: cleanPl01Punctuation_Viewer_(work),
          unit,
          printed: { work, unit: unitCell.text, price: priceCell.text, quantity: qtyCell.text, total: totalCell.text },
          top: rows[i],
          bottom: rows[i + 1]
        };
        if (proof.length === 1) verified.push({ ...row, amount, verified: true, proof: proof[0] });
        if (!proof.length) pendingNumeric.push({ row, quantityText, priceCell, totals });
      }
      const minRows = grid.lowContrast && !roles.sharedUnit ? 2 : 3;
      if (new Set(verified.map((r) => r.ordinal)).size >= minRows && new Set(verified.map((r) => r.amount)).size >= 2) {
        const { sharedUnit, ...roleColumns } = roles;
        const bounds = Object.fromEntries(
          Object.entries(roleColumns).map(([role, col]) => [role, columns.slice(col, col + 2)])
        );
        const quantityPrecision = detectPl01VerifiedQuantityPrecision_Viewer_(
          verified.map(({ printed, proof }) => ({ text: printed.quantity, value: proof[0] }))
        );
        const recovered = pendingNumeric.flatMap(({ row, quantityText, priceCell, totals }) => {
          const result = recoverPl01GridRowNumbers_Viewer_(quantityText, [priceCell], totals, quantityPrecision);
          return result
            ? [{ ...row, amount: result.prices[0], verified: true, proof: [result.quantity, result.total] }]
            : [];
        });
        proposals.push({ verified, recovered, bounds, headerBottom: rows[end + 1] });
      }
    }
  }
  proposals.sort((a, b) => b.verified.length - a.verified.length);
  return proposals[0] || null;
}

function appendPl01GridPrices_Viewer_(rows, manifest, start, reviewedGrids) {
  const normalize = (text) =>
    removeDiacriticsLower_Viewer_(text)
      .replace(/[^\p{L}\d<>≤≥=]+/gu, " ")
      .trim();
  const duplicates = new Set();
  for (const page of manifest.pages || []) {
    if (page.pageNum < start || page.rotation) continue;
    const grids = reviewedGrids ? reviewedGrids[page.pageNum] : page.priceGrids;
    if (!Array.isArray(grids) || !grids.length || !Array.isArray(page.textItems)) continue;
    const width = Number(page.width),
      height = Number(page.height);
    if (!(width > 0 && height > 0)) continue;
    const tokens = page.textItems.flatMap((item) => {
      if (!item) return [];
      const [value, x, y, w, h] = Array.isArray(item) ? item : [item.str, item.x, item.y, item.w, item.h];
      const str = String(value || "").trim();
      return str && [x, y, w, h].every(Number.isFinite) && w >= 0 && h > 0
        ? [{ str, x, w, h, midY: height - y - h / 2 }]
        : [];
    });
    const options = grids
      .slice(0, 8)
      .flatMap((grid) => {
        const parsed = readPl01PhysicalGrid_Viewer_(tokens, grid, width, height);
        return parsed ? [{ ...parsed, grid, lowContrast: grid.lowContrast === true }] : [];
      })
      .sort((a, b) => Number(a.lowContrast) - Number(b.lowContrast) || b.verified.length - a.verified.length);
    const [chosen, ...others] = options;
    if (!chosen) continue;

    const existing = rows.filter((row) => row.page === page.pageNum && row.verified);
    const key = (row) => JSON.stringify([normalize(row.workContent), row.unit, row.amount]);
    const isOnPrintedPrice = (anchor, candidate) => {
      const grid = chosen.grid;
      const x = anchor.x - grid.columnDrift * (anchor.y - grid.originY);
      const y = anchor.y - grid.rowDrift * (anchor.x - grid.originX);
      return x > chosen.bounds.price[0] && x < chosen.bounds.price[1] && y > candidate.top && y < candidate.bottom;
    };
    const isAmbiguous = (row, identity, includeRecovered = false) =>
      others.some(
        (option) =>
          option.lowContrast === chosen.lowContrast &&
          (includeRecovered ? [...option.verified, ...option.recovered] : option.verified).some(
            (other) =>
              Math.min(other.bottom, row.bottom) - Math.max(other.top, row.top) >
                Math.min(other.bottom - other.top, row.bottom - row.top) * 0.5 && key(other) !== identity
          )
      );
    // Với giá lặp, nối dòng theo vị trí ô giá OCR. Tên cũ vẫn phải nằm trọn trong ô công việc.
    for (const row of existing) {
      const previous = normalize(row.workContent || row.name);
      if (previous.length < 12 || previous.split(" ").length < 3) continue;
      const sameRate = (candidate) => candidate.unit === row.unit && candidate.amount === row.amount;
      const candidatesAtRate = chosen.verified.filter(sameRate);
      const anchor = PL01_PRICE_ANCHORS_VIEWER_.get(row);
      const candidates =
        candidatesAtRate.length === 1 && existing.filter(sameRate).length === 1
          ? candidatesAtRate
          : anchor
            ? candidatesAtRate.filter((candidate) => isOnPrintedPrice(anchor, candidate))
            : [];
      if (candidates.length !== 1) continue;
      const [candidate] = candidates;
      const whole = normalize(candidate.workContent);
      if (whole !== previous && ` ${whole} `.includes(` ${previous} `) && !isAmbiguous(candidate, key(candidate)))
        row.workContent = candidate.workContent;
    }

    const pending = rows.filter(
      (row) => row.page === page.pageNum && !row.verified && (row.reviewBox || PL01_PRICE_ANCHORS_VIEWER_.has(row))
    );
    const priceX = chosen.bounds.price.reduce((sum, coordinate) => sum + coordinate, 0) / 2;
    for (const row of pending) {
      const box = row.reviewBox;
      const [left, right] = box?.boxes?.price || [];
      const anchor =
        PL01_PRICE_ANCHORS_VIEWER_.get(row) ??
        (left <= priceX && priceX <= right ? { x: priceX, y: (box.top + box.bottom) / 2 } : null);
      if (!anchor) continue;
      const previous = normalize(row.workContent || row.name);
      if (previous.length < 12 || previous.split(" ").length < 3) continue;
      const candidates = chosen.verified.filter(
        (candidate) =>
          isOnPrintedPrice(anchor, candidate) &&
          candidate.amount === row.amount &&
          (!row.unit || canonicalPl01PriceUnit_Viewer_(row.unit) === candidate.unit) &&
          ` ${normalize(candidate.workContent)} `.includes(` ${previous} `)
      );
      const [candidate] = candidates;
      if (candidates.length !== 1 || isAmbiguous(candidate, key(candidate))) continue;
      const existingAtRate = existing.filter((item) => item.amount === candidate.amount);
      const sameWork = existingAtRate.filter((item) => {
        const source = PL01_PRICE_ANCHORS_VIEWER_.get(item);
        return (
          item.unit === candidate.unit &&
          (!source || isOnPrintedPrice(source, candidate)) &&
          (key(item) === key(candidate) || normalize(item.workContent || item.name) === previous)
        );
      });
      if (sameWork.length === 1 && chosen.verified.filter((item) => key(item) === key(candidate)).length === 1) {
        duplicates.add(row);
      } else if (
        existingAtRate.every((item) => {
          const source = PL01_PRICE_ANCHORS_VIEWER_.get(item);
          return source && !isOnPrintedPrice(source, candidate);
        })
      ) {
        const { name, workContent, unit, amount } = candidate;
        Object.assign(row, { name, workContent, unit, amount, verified: true });
        delete row.priceMismatch;
        delete row.priceText;
        delete row.reviewBox;
        existing.push(row);
      }
    }

    // Chừa các giá hoặc tên đã có để đối chiếu riêng khi chưa nối được với một hàng mới.
    const prices = new Set(existing.map((row) => row.amount));
    const names = new Set(existing.map((row) => normalize(row.workContent || row.name)));
    const added = new Set();
    const acceptedNames = new Set(names);
    const recovered = new Set(chosen.recovered);
    for (const row of [...chosen.verified, ...chosen.recovered]) {
      const normalizedName = normalize(row.workContent);
      const recoveredRow = recovered.has(row);
      if (prices.has(row.amount) || names.has(normalizedName)) continue;
      const identity = key(row);
      if (added.has(identity) || isAmbiguous(row, identity, recoveredRow)) continue;
      if (
        recoveredRow &&
        (acceptedNames.has(normalizedName) ||
          existing.some((item) => {
            const anchor = PL01_PRICE_ANCHORS_VIEWER_.get(item);
            return anchor && isOnPrintedPrice(anchor, row);
          }))
      )
        continue;
      added.add(identity);
      acceptedNames.add(normalizedName);
      const { name, workContent, unit, amount } = row;
      rows.push({ page: page.pageNum, name, workContent, unit, amount, verified: true });
    }
  }
  for (let i = rows.length - 1; duplicates.size && i >= 0; i--) {
    if (duplicates.has(rows[i])) rows.splice(i, 1);
  }
}

function extractPl01PriceRows_Viewer_(manifest, fileId, apStart, quantityProofs = null) {
  if (!Array.isArray(manifest?.pages) || (manifest.fileId && manifest.fileId !== fileId)) return null;
  const rows = [];
  const start = Number(manifest.appendixStartPage) || Number(apStart);
  extractCleanPl01PagesFromManifest_({ ...manifest, appendixStartPage: start }, rows, quantityProofs);
  if (start > 0) appendPl01GridPrices_Viewer_(rows, manifest, start);
  return rows;
}

function getPl01PriceIndexFileName_Viewer_(year, readsMain) {
  // DEV lưu chỉ mục lấy từ MAIN riêng với chỉ mục của nguồn TEST.
  return `Index_PL01_Price_${year}${readsMain ? "_MAIN_TEST" : ""}_v${PL01_PRICE_RULE_VERSION_VIEWER}.json`;
}

function readPl01ReviewedArea_Viewer_(printed) {
  if (canonicalPl01PriceUnit_Viewer_(printed?.unit) !== "m²") return null;
  const dimensions = [printed.width, printed.height, printed.count].map((text) => {
    const raw = String(text || "").trim();
    return /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,5})?$/.test(raw)
      ? Number(raw.replace(/\./g, "").replace(",", "."))
      : 0;
  });
  if (!dimensions.every((value) => Number.isFinite(value) && value > 0) || !Number.isSafeInteger(dimensions[2]))
    return null;
  const area = dimensions.reduce((product, value) => product * value, 1);
  const price = parsePl01UnitPrice_Viewer_(printed.price);
  const totals = pl01TotalCellNumbers_Viewer_({ text: String(printed.total || "") });
  return price > 0 && totals.length === 1 && Math.abs(area * price - totals[0]) < 0.501 ? area : null;
}

function applyPl01PriceOcrReview_Viewer_(rows, entry, review, getManifestHash, manifest) {
  const excludedPrices = [];
  if (!Array.isArray(review?.rows) || review.jsonId !== entry.jsonId || review.manifestHash !== getManifestHash())
    return excludedPrices;

  const rowKey = (row) => JSON.stringify([row.page, row.name, row.amount]);
  const byRow = new Map();
  for (const row of rows) {
    const key = rowKey(row);
    if (!byRow.has(key)) byRow.set(key, []);
    byRow.get(key).push(row);
  }
  for (const item of review.rows) {
    if (!item?.source) continue;
    const candidates = byRow.get(rowKey(item.source)) || [];
    // Giữ các ký hiệu như <, > trong ô gốc để phân biệt dòng có cùng tên OCR và cùng giá.
    const matches = candidates.filter((row) => {
      if (typeof item.source.workContent === "string" && row.workContent !== item.source.workContent) return false;
      const anchor = item.source.priceBox;
      if (anchor === undefined) return true;
      // Cùng nội dung và giá có thể xuất hiện nhiều lần trên một trang BOQ.
      const box = row.reviewBox;
      return (
        Array.isArray(anchor) &&
        anchor.length === 4 &&
        box?.boxes?.price?.length === 2 &&
        [box.top, box.bottom, ...box.boxes.price].every((coordinate, index) => coordinate === anchor[index])
      );
    });
    const row = matches.length === 1 ? matches[0] : null;
    const unit = canonicalPl01PriceUnit_Viewer_(item.unit);
    if (!row || !unit || !Number.isFinite(item.amount) || item.amount <= 0 || item.amount > Number.MAX_SAFE_INTEGER)
      continue;
    if (row.verified && (row.amount !== item.amount || canonicalPl01PriceUnit_Viewer_(row.unit) !== unit)) continue;
    Object.assign(row, { amount: item.amount, unit, verified: true });
    delete row.priceMismatch;
    delete row.priceText;
    if (typeof item.name === "string" && item.name.trim()) row.name = item.name.trim();
  }

  // Các mảnh OCR trỏ đến cùng ô đơn giá đã đối chiếu trên PDF là một hàng công việc.
  for (const item of Array.isArray(review.printedRows) ? review.printedRows : []) {
    const printed = item?.printed;
    const source = item?.source;
    const anchor = source?.anchor;
    if (!Number.isFinite(anchor?.x) || !Number.isFinite(anchor?.y)) continue;
    const fragments = rows.filter((row) => {
      const point = PL01_PRICE_ANCHORS_VIEWER_.get(row);
      return row.page === source.page && row.amount === source.amount && point?.x === anchor.x && point?.y === anchor.y;
    });
    const candidates = fragments.filter((row) => row.name === source.name && row.workContent === source.workContent);
    if (candidates.length !== 1) continue;
    const [candidate] = candidates;
    const verified = fragments.filter((row) => row.verified);
    const exclude = (reason, workContent, unit) => {
      excludedPrices.push({ page: source.page, workContent, unit, amount: source.amount, anchor, reason });
      for (const fragment of fragments) rows.splice(rows.indexOf(fragment), 1);
    };
    // Các chữ số trên dấu mộc sau bảng giá có thể bị OCR nhận nhầm thành tiền.
    const stamp = item.stamp;
    if (
      !verified.length &&
      !candidate.unit &&
      Number.isFinite(stamp?.pricedTableBottom) &&
      stamp.pricedTableBottom > 0 &&
      anchor.y > stamp.pricedTableBottom &&
      /^\d{10}(?:\d{3})?$/.test(stamp.registration) &&
      stamp.registration.includes(String(source.amount))
    ) {
      exclude("stampOutsidePriceTable", candidate.workContent, "");
      continue;
    }
    if (!printed) continue;
    const workContent = String(printed.work || "").trim();
    const unit = canonicalPl01PriceUnit_Viewer_(printed.unit);
    const amount = parsePl01UnitPrice_Viewer_(printed.price);
    if (!/^\p{L}/u.test(workContent) || !unit || amount === null || amount !== source.amount) continue;
    const delta = Math.abs(item.quantity * amount - item.total);
    // Khối lượng in ba chữ số thập phân và thành tiền in đến đồng có thể đã làm tròn.
    const matchingTotal =
      Number.isFinite(item.quantity) &&
      Number.isFinite(item.total) &&
      pl01SignedNumbers_Viewer_(printed.quantity, "quantity").includes(item.quantity) &&
      pl01TotalCellNumbers_Viewer_({ text: String(printed.total || "") }).includes(item.total) &&
      (delta < 1 || (/,\d{3}$/.test(printed.quantity) && delta <= amount * 0.0005 + 0.5));
    // Chỉ loại khi đã nhìn rõ ô khối lượng trên PDF. Khác với ô bị che hoặc OCR chưa đọc được.
    const noQuantity =
      /^(?:tong )?don gia$/.test(removeDiacriticsLower_Viewer_(printed.priceHeader || "").trim()) &&
      typeof printed.quantity === "string" &&
      /^(?:[-–—]|0+(?:[,.]0+)?)?$/.test(printed.quantity.trim());
    const outsideScope = [printed.total, printed.note].some((text) =>
      /^(?:khong bao gom|khong ap dung|khong tinh)\b|\bthuoc (?:pvcv|pham vi) cua\b/.test(
        removeDiacriticsLower_Viewer_(text || "").trim()
      )
    );
    if (outsideScope || noQuantity) {
      if (verified.length || canonicalPl01PriceUnit_Viewer_(candidate.unit) !== unit) continue;
      exclude(outsideScope ? "outsideScope" : "noQuantity", workContent, unit);
      continue;
    }
    // Với bảng m², kiểm tra rộng × cao × số lượng trên ba hàng mẫu của cùng bảng trước khi dùng kích thước đối chiếu giá.
    const areaProof = Array.isArray(item.areaProof) ? item.areaProof : [];
    const validAreaProof = areaProof.filter((sample) => {
      const area = readPl01ReviewedArea_Viewer_(sample);
      const quantities = pl01PositiveNumbers_Viewer_(sample?.quantity, "quantity");
      return area !== null && typeof sample.ordinal === "string" && quantities.some((q) => Math.abs(q - area) < 0.0005);
    });
    const matchingDimensions =
      new Set(validAreaProof.map((sample) => sample.ordinal)).size >= 3 &&
      pl01PositiveNumbers_Viewer_(printed.quantity, "quantity").length > 0 &&
      readPl01ReviewedArea_Viewer_(printed) !== null;
    if (
      (!matchingTotal && !matchingDimensions) ||
      verified.some((row) => canonicalPl01PriceUnit_Viewer_(row.unit) !== unit)
    )
      continue;
    const row = verified[0] || candidate;
    Object.assign(row, { name: cleanPl01Punctuation_Viewer_(workContent), workContent, unit, verified: true });
    delete row.priceMismatch;
    delete row.priceText;
    delete row.reviewBox;
    for (const fragment of fragments) {
      if (fragment !== row) rows.splice(rows.indexOf(fragment), 1);
    }
  }

  // Hàng chưa có trong kết quả đọc có thể được bổ sung bằng chứng từ đủ ô của cùng hàng trên PDF.
  const initialRows = rows.slice();
  const workKey = (text) => removeDiacriticsLower_Viewer_(text).replace(/\s+/g, " ").trim();
  const checkedRows = [];
  for (const item of Array.isArray(review.tableRows) ? review.tableRows : []) {
    const printed = item?.printed;
    const location = item?.location;
    if (
      !printed ||
      !location ||
      !Number.isSafeInteger(item.page) ||
      item.page < 1 ||
      !Number.isSafeInteger(location.pdfPage) ||
      location.pdfPage < 1 ||
      !/^(?:\d{1,4}(?:\.\d{1,3}){0,2}|[A-Z])[.)]?$/.test(location.ordinal) ||
      !Number.isFinite(location.top) ||
      !Number.isFinite(location.bottom) ||
      location.top < 0 ||
      location.bottom <= location.top
    )
      continue;
    const workContent = String(printed.work || "").trim();
    const unit = canonicalPl01PriceUnit_Viewer_(printed.unit);
    const amount = parsePl01UnitPrice_Viewer_(printed.price);
    if (
      !/^\p{L}/u.test(workContent) ||
      !unit ||
      amount === null ||
      !pl01SignedNumbers_Viewer_(printed.quantity, "quantity").includes(item.quantity) ||
      !pl01TotalCellNumbers_Viewer_({ text: String(printed.total || "") }).includes(item.total) ||
      Math.abs(item.quantity * amount - item.total) >= 1
    )
      continue;
    checkedRows.push({ page: item.page, location, workContent, key: workKey(workContent), unit, amount });
  }
  for (const { page, location, workContent, key, unit, amount } of checkedRows) {
    const sameName = initialRows.filter((row) => row.page === page && workKey(row.workContent || row.name) === key);
    const samePrice = sameName.filter((row) => row.amount === amount);
    if (samePrice.length) {
      const [existing] = samePrice;
      const existingUnit = canonicalPl01PriceUnit_Viewer_(existing.unit);
      if (sameName.length === 1 && !existing.verified && (!existingUnit || existingUnit === unit))
        Object.assign(existing, { unit, verified: true });
      delete existing.priceMismatch;
      delete existing.priceText;
      continue;
    }
    // Cùng tên có thể mang nhiều giá. Chỉ thêm giá khác khi các giá đã đọc cùng tên có bằng chứng ở hàng tách riêng.
    if (
      sameName.some(
        (existing) =>
          !checkedRows.some(
            (proof) =>
              proof.page === page &&
              proof.key === key &&
              proof.amount === existing.amount &&
              proof.unit === canonicalPl01PriceUnit_Viewer_(existing.unit) &&
              proof.location.pdfPage === location.pdfPage &&
              (proof.location.bottom <= location.top || proof.location.top >= location.bottom)
          )
      )
    )
      continue;
    const alreadyAdded = rows
      .slice(initialRows.length)
      .some(
        (row) =>
          row.page === page &&
          workKey(row.workContent || row.name) === key &&
          row.amount === amount &&
          canonicalPl01PriceUnit_Viewer_(row.unit) === unit
      );
    if (alreadyAdded) continue;
    rows.push({ page, name: cleanPl01Punctuation_Viewer_(workContent), workContent, unit, amount, verified: true });
  }
  if (manifest && review.priceGrids)
    appendPl01GridPrices_Viewer_(
      rows,
      manifest,
      Number(manifest.appendixStartPage) || Number(entry.apStart),
      review.priceGrids
    );
  return excludedPrices;
}

function readMainPl01PriceOcrReview_Viewer_() {
  try {
    const folder = DriveApp.getFolderById(getIndexRootFolderId_Viewer_());
    const file = findFileByName_Viewer_(folder, PL01_MAIN_PRICE_OCR_REVIEW_FILE_VIEWER);
    if (!file) return null;
    const data = JSON.parse(decompressGzipString_Viewer_(file.getBlob().getDataAsString("UTF-8")));
    return data?.version === 1 && data.files ? data.files : null;
  } catch (err) {
    console.warn("Không đọc được dữ liệu đối chiếu OCR giá PL01:", err.message);
    return null;
  }
}

function readPl01PriceIndexFile_Viewer_(file) {
  if (!file) return null;
  const data = file.getBlob().getDataAsString("UTF-8");
  try {
    const index = JSON.parse(decompressGzipString_Viewer_(data));
    if (index?.version === 1 && index.parserVersion === PL01_PRICE_RULE_VERSION_VIEWER && index.files)
      return { data, index };
  } catch (err) {
    // Chỉ mục dẫn xuất có thể được dựng lại từ JSON OCR.
  }
  return null;
}

function getPl01PriceIndex_Viewer_(request) {
  const year = String(request?.year || "").trim();
  const revision = Number(request?.revision);
  if (!/^\d{4}$/.test(year) || !Number.isSafeInteger(revision) || revision <= 0)
    throw new Error("Phiên bản chỉ mục đơn giá PL01 không hợp lệ.");

  const folder = DriveApp.getFolderById(getIndexRootFolderId_Viewer_());
  const file = findFileByName_Viewer_(folder, getPl01PriceIndexFileName_Viewer_(year, DEV_READ_MAIN_PL01));
  const loaded = readPl01PriceIndexFile_Viewer_(file);
  return loaded?.index.revision === revision ? { found: true, data: loaded.data } : { found: false };
}

function savePl01PriceIndexes_Viewer_(updates, readsMain) {
  if (!updates.size) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const folder = DriveApp.getFolderById(getIndexRootFolderId_Viewer_());
    assertDevDriveItem_Backend_(folder);
    for (const [year, update] of updates) {
      const name = getPl01PriceIndexFileName_Viewer_(year, readsMain);
      const file = findFileByName_Viewer_(folder, name);
      const index = readPl01PriceIndexFile_Viewer_(file)?.index;
      if (index && index.revision > update.revision) continue;

      const canReuse = index && (index.revision === update.revision || index.revision === update.previousRevision);
      const files = canReuse ? { ...index.files } : {};
      const additions = Object.entries(update.files).filter(
        ([id]) => index?.revision !== update.revision || !(id in files)
      );
      if (!additions.length) continue;
      for (const [id, rows] of additions) files[id] = rows;
      const data = compressGzipString_Viewer_(
        JSON.stringify({
          version: 1,
          parserVersion: PL01_PRICE_RULE_VERSION_VIEWER,
          year,
          revision: update.revision,
          files
        })
      );
      if (file) file.setContent(data);
      else folder.createFile(name, data, MimeType.PLAIN_TEXT);
    }
  } catch (err) {
    console.warn("Bỏ qua lưu chỉ mục đơn giá PL01:", err.message);
  } finally {
    lock.releaseLock();
  }
}

function getPl01PriceRows_Viewer_(requests) {
  if (!Array.isArray(requests) || !requests.length || requests.length > 5)
    throw new Error("Danh sách tệp tra giá PL01 không hợp lệ.");

  const indexes = new Map();
  const files = requests.map((request) => {
    const year = String(request?.year || "");
    const fileId = String(request?.fileId || "");
    if (!/^\d{4}$/.test(year) || !/^[\w-]{10,}$/.test(fileId)) return { fileId };

    try {
      if (!indexes.has(year)) {
        indexes.set(year, null);
        const index = readPl01IndexSource_Viewer_(year);
        if (index) {
          const parsed = JSON.parse(decompressGzipString_Viewer_(index.data));
          indexes.set(year, {
            fileId: index.fileId,
            updatedAt: index.updatedAt,
            revision: Number(parsed.updatedAt) || 0,
            files: parsed.files || {}
          });
        }
      }
      const index = indexes.get(year);
      const entry = index && Object.prototype.hasOwnProperty.call(index.files, fileId) && index.files[fileId];
      const cacheKey = entry?.jsonId
        ? `PL01_PRICE_DETAIL_V${PL01_PRICE_RULE_VERSION_VIEWER}:${index.fileId}:${index.updatedAt}:${fileId}:${entry.jsonId}`
        : "";
      return { fileId, year, entry, cacheKey, revision: index?.revision || 0 };
    } catch (err) {
      return { fileId };
    }
  });

  const keys = [...new Set(files.map(({ cacheKey }) => cacheKey).filter(Boolean))];
  let cached = {};
  const cache = CacheService.getScriptCache();
  if (keys.length) {
    try {
      cached = cache.getAll(keys);
    } catch (err) {
      // Cache có thể tạm thời không khả dụng.
    }
  }
  const pendingJsonIds = DEV_READ_MAIN_PL01
    ? [
        ...new Set(
          files.filter(({ entry, cacheKey }) => entry?.jsonId && !cached[cacheKey]).map(({ entry }) => entry.jsonId)
        )
      ]
    : [];
  const manifests = fetchPl01MainManifests_Viewer_(pendingJsonIds);
  const cacheUpdates = {};
  const indexUpdates = new Map();
  let reviewedFiles;
  const results = files.map(({ fileId, year, entry, cacheKey, revision }) => {
    if (!entry) return { fileId, status: "unavailable" };
    const sourceUpdatedAt = Number(entry.sourceUpdatedAt) || 0;
    const success = ({ rows, quantityProofs }) => {
      if (revision) {
        if (!indexUpdates.has(year)) indexUpdates.set(year, { revision, files: {} });
        indexUpdates.get(year).files[fileId] = { sourceUpdatedAt, rows, quantityProofs };
      }
      return { fileId, status: "ok", rows, quantityProofs, revision, sourceUpdatedAt };
    };
    if (cached[cacheKey]) {
      try {
        const detail = JSON.parse(decompressGzipString_Viewer_(cached[cacheKey]));
        if (Array.isArray(detail?.rows) && Array.isArray(detail.quantityProofs)) return success(detail);
      } catch (err) {
        // Đọc lại tệp khi cache không còn hợp lệ.
      }
    }
    try {
      const text = manifests.get(entry.jsonId) || readPl01PriceManifest_Viewer_(fileId, entry.jsonId);
      if (!text) return { fileId, status: "unavailable" };
      const manifest = JSON.parse(decompressGzipString_Viewer_(text));
      const quantityProofs = [];
      const rows = extractPl01PriceRows_Viewer_(manifest, fileId, entry.apStart, quantityProofs);
      if (!rows) return { fileId, status: "unavailable" };
      if (DEV_READ_MAIN_PL01) {
        if (reviewedFiles === undefined) reviewedFiles = readMainPl01PriceOcrReview_Viewer_();
        applyPl01PriceOcrReview_Viewer_(
          rows,
          entry,
          reviewedFiles?.[fileId],
          () =>
            Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text.trim(), Utilities.Charset.UTF_8)
              .map((byte) => (byte & 255).toString(16).padStart(2, "0"))
              .join(""),
          manifest
        );
      }
      const detail = { rows: getPl01RowsWithUnit_Viewer_(rows), quantityProofs };
      if (cacheKey) {
        try {
          const packed = compressGzipString_Viewer_(JSON.stringify(detail));
          if (packed.length < 95000) cacheUpdates[cacheKey] = packed;
        } catch (err) {
          // Vẫn trả kết quả khi cache không ghi được.
        }
      }
      return success(detail);
    } catch (err) {
      return { fileId, status: "unavailable" };
    }
  });
  if (Object.keys(cacheUpdates).length) {
    try {
      cache.putAll(cacheUpdates, 180);
    } catch (err) {
      // Kết quả đã sẵn sàng ngay cả khi cache không ghi được.
    }
  }
  savePl01PriceIndexes_Viewer_(indexUpdates, DEV_READ_MAIN_PL01);
  return results;
}

function backfillPl01IndexFromDrive(options) {
  const startMs = Date.now();
  const opts = options || {};
  const forceRebuild = Boolean(opts.forceRebuild);
  const targetYear = opts.targetYear ? String(opts.targetYear).trim() : "";

  const res = Sheets.Spreadsheets.Values.get(SHEET_ID, "SO HDTCXD BCONS - NTP!B3:P", {
    valueRenderOption: "FORMATTED_VALUE"
  });
  const rows = res.values || [];
  const byYear = {};

  const zeroValPlSet = new Set();
  try {
    if (isSupabaseCalcEnabled_()) {
      const valRes = Sheets.Spreadsheets.Values.get(SHEET_ID, "SO HDTCXD BCONS - NTP!B4:M", {
        valueRenderOption: "UNFORMATTED_VALUE"
      });
      const valRows = valRes.values || [];
      for (let v = 0; v < valRows.length; v++) {
        const vr = valRows[v];
        const plMa = String(vr[3] || "").trim();
        if (!plMa || !/^PL\d+/i.test(plMa)) continue;
        const rawC = vr[9] !== undefined && vr[9] !== null ? String(vr[9]).trim() : "";
        const rawD = vr[11] !== undefined && vr[11] !== null ? String(vr[11]).trim() : "";
        const eff = rawC !== "" ? rawC : rawD;
        const cleanNum = eff.replace(/[.,\s₫đvnd]/gi, "");
        const numVal = /^-?\d+$/.test(cleanNum) ? parseInt(cleanNum, 10) : 0;
        if (numVal === 0) zeroValPlSet.add(plMa.toUpperCase());
      }
    } else {
      const valRes = Sheets.Spreadsheets.Values.get(SHEET_ID, "X!A4:D", {
        valueRenderOption: "UNFORMATTED_VALUE"
      });
      const valRows = valRes.values || [];
      for (let v = 0; v < valRows.length; v++) {
        const vr = valRows[v];
        const plMa = String(vr[0] || "").trim();
        if (!plMa || !/^PL\d+/i.test(plMa)) continue;
        const rawC = vr[2] !== undefined && vr[2] !== null ? String(vr[2]).trim() : "";
        const rawD = vr[3] !== undefined && vr[3] !== null ? String(vr[3]).trim() : "";
        const eff = rawC !== "" ? rawC : rawD;
        const cleanNum = eff.replace(/[.,\s₫đvnd]/gi, "");
        const numVal = /^-?\d+$/.test(cleanNum) ? parseInt(cleanNum, 10) : 0;
        if (numVal === 0) zeroValPlSet.add(plMa.toUpperCase());
      }
    }
  } catch (valErr) {
    console.warn("Bỏ qua lỗi đọc giá trị PL từ sheet X / Sổ gốc:", valErr.message);
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rawDate = String(r[0] || "").trim();
    const maHD = String(r[3] || "").trim();
    const scanRaw = String(r[14] || "").trim();

    if (!maHD || !scanRaw || !scanRaw.includes("|")) continue;
    if (/^PL\d+/i.test(maHD) && zeroValPlSet.has(maHD.toUpperCase())) continue;

    const entries = scanRaw.split(";;").filter(Boolean);
    let mainEntry = null;
    for (let j = 0; j < entries.length; j++) {
      const parts = entries[j].split("|");
      const fId = (parts[0] || "").trim();
      const fName = (parts[1] || "").trim();
      const digitizedFlag = (parts[2] || "").trim();
      if (!fId || digitizedFlag !== "1" || isPdgFile_Viewer_(fName)) continue;
      mainEntry = { fileId: fId, fileName: fName };
      break;
    }
    if (!mainEntry) continue;

    const year = extractYearFromContract_Viewer_(maHD, rawDate, mainEntry.fileId);
    if (targetYear && year !== targetYear) continue;

    if (!byYear[year]) byYear[year] = [];
    byYear[year].push({ fileId: mainEntry.fileId, fileName: mainEntry.fileName, maHD: maHD });
  }

  let processed = 0,
    skipped = 0,
    failed = 0,
    timedOut = false;
  const yearsUpdated = [];

  const years = Object.keys(byYear).sort((a, b) => Number(b) - Number(a));
  for (let yIdx = 0; yIdx < years.length; yIdx++) {
    if (timedOut) break;
    const y = years[yIdx];
    const items = byYear[y];

    const loaded = loadPl01IndexObj_(y);
    const workingFiles = forceRebuild ? {} : Object.assign({}, loaded.indexObj.files);
    const touchedIds = {};
    let changed = forceRebuild;

    for (let k = 0; k < items.length; k++) {
      if (Date.now() - startMs > 270000) {
        timedOut = true;
        break;
      }

      const item = items[k];
      const existingEntry = !forceRebuild ? workingFiles[item.fileId] : null;
      if (existingEntry && existingEntry.jsonId) {
        skipped++;
        continue;
      }

      try {
        const folder = getFolderForFile_Viewer_(item.fileId);
        const jsonName = getJsonCacheName_Viewer_(item.fileName);
        const cleanBase = item.fileName
          .normalize("NFC")
          .replace(/\.pdf$/i, "")
          .trim();

        let jsonFile =
          findFileByName_Viewer_(folder, jsonName) || findFileByName_Viewer_(folder, jsonName.normalize("NFD"));
        if (!jsonFile && cleanBase) {
          jsonFile =
            findFileByName_Viewer_(folder, cleanBase + ".json") ||
            findFileByName_Viewer_(folder, (cleanBase + ".json").normalize("NFD"));
        }

        if (!jsonFile) {
          failed++;
          continue;
        }

        if (existingEntry) {
          const patchedEntry = Object.assign({}, existingEntry, { jsonId: jsonFile.getId() });
          workingFiles[item.fileId] = patchedEntry;
          touchedIds[item.fileId] = patchedEntry;
          changed = true;
          processed++;
          continue;
        }

        const rawContent = jsonFile.getBlob().getDataAsString("UTF-8");
        const manifest = JSON.parse(decompressGzipString_Viewer_(rawContent));
        const pages = extractCleanPl01PagesFromManifest_(manifest);

        const entryObj = {
          maHD: item.maHD,
          apStart: Number(manifest.appendixStartPage) || (pages.length > 0 ? pages[0][0] : 0),
          pages: pages,
          jsonId: jsonFile.getId()
        };
        workingFiles[item.fileId] = entryObj;
        touchedIds[item.fileId] = entryObj;
        changed = true;
        processed++;
      } catch (itemErr) {
        failed++;
        console.warn(`[Backfill] Lỗi file ${item.fileName} (${item.fileId}): ${itemErr.message}`);
      }
    }

    if (changed) {
      const lock = LockService.getScriptLock();
      try {
        lock.waitLock(20000);
        const latest = loadPl01IndexObj_(y);
        const finalFiles = forceRebuild ? workingFiles : Object.assign({}, latest.indexObj.files, touchedIds);
        latest.indexObj.files = finalFiles;
        savePl01IndexObj_(y, latest.indexObj, latest.file);
        yearsUpdated.push(y);
      } finally {
        lock.releaseLock();
      }
    }
  }

  const summary = { processed, skipped, failed, timedOut, yearsUpdated };
  console.log("[Backfill PL01 Index] Summary:", JSON.stringify(summary));
  return summary;
}

function rebuildAllPl01IndexesFromDrive() {
  return backfillPl01IndexFromDrive({ forceRebuild: true });
}

function deleteDigitizedJsonForFile_Viewer_(fileId, optFileName) {
  if (!fileId) return;
  try {
    CacheService.getScriptCache().remove("LOCK_OPT_" + fileId);
  } catch (e) {}

  try {
    const file = DriveApp.getFileById(fileId);
    assertDevDriveItem_Backend_(file);
    const resolvedName = (optFileName || file.getName() || "").normalize("NFC");
    const cleanBase = resolvedName.replace(/\.pdf$/i, "").trim();
    if (!cleanBase) return;

    const jsonMain = getJsonCacheName_Viewer_(resolvedName);
    const candidateNames = Array.from(
      new Set([jsonMain, jsonMain.normalize("NFD"), cleanBase + ".json", (cleanBase + ".json").normalize("NFD")])
    );

    const parents = file.getParents();
    while (parents.hasNext()) {
      const folder = parents.next();
      assertDevDriveItem_Backend_(folder);
      candidateNames.forEach((name) => {
        const files = folder.getFilesByName(name);
        while (files.hasNext()) {
          const jf = files.next();
          if (jf.isTrashed()) continue;
          try {
            if (Drive.Files && typeof Drive.Files.delete === "function") {
              Drive.Files.delete(jf.getId(), { supportsAllDrives: true });
            } else {
              jf.setTrashed(true);
            }
          } catch (remErr) {
            try {
              jf.setTrashed(true);
            } catch (trashErr) {}
          }
        }
      });
    }
  } catch (e) {
    console.warn("Bỏ qua lỗi xóa file JSON số hóa:", e.message);
  }
}

function removeFileFromPl01Index_Viewer_(fileId, maHD, rawDate) {
  if (!fileId) return false;
  const targetId = String(fileId).trim();
  let removed = false;

  try {
    if (maHD || rawDate) {
      const year = extractYearFromContract_Viewer_(maHD || "", rawDate || "", targetId);
      const loaded = loadPl01IndexObj_(year);
      if (loaded.file && loaded.indexObj && loaded.indexObj.files && loaded.indexObj.files[targetId]) {
        delete loaded.indexObj.files[targetId];
        savePl01IndexObj_(year, loaded.indexObj, loaded.file);
        return true;
      }
    }

    const metaList = getPl01IndexMeta(true);
    for (let i = 0; i < metaList.length; i++) {
      const y = metaList[i].year;
      const loaded = loadPl01IndexObj_(y);
      if (loaded.file && loaded.indexObj && loaded.indexObj.files && loaded.indexObj.files[targetId]) {
        delete loaded.indexObj.files[targetId];
        savePl01IndexObj_(y, loaded.indexObj, loaded.file);
        removed = true;
      }
    }
  } catch (e) {
    console.warn("Bỏ qua lỗi xóa file khỏi Index_PL01:", e.message);
  }
  return removed;
}
