// =========================================================================
// BCONS DOCUMENT VIEWER - MODULE 3/4: DRIVE FETCH, CLOUD VISION & PDF REPAIR
// =========================================================================

(() => {
    const BV = window.__BconsViewer;
    const S = BV.state;
    const U = BV.utils;
    const ST = BV.storage;
    const SR = BV.search;
    const googleScriptRun = BV.googleScriptRun;
    const MAX_DIGITIZE_BYTES = 20 * 1024 * 1024;

    // =========================================================================
    // DRIVE AUTH TOKEN & DOWNLOAD STREAMS
    // =========================================================================
    const DRIVE_TOKEN_STORAGE_KEY = "bcons_drive_ro_token_v2";
    const DRIVE_TOKEN_CLIENT_TTL_MS = 15 * 60 * 1000;
    const DRIVE_TOKEN_REFRESH_AHEAD_MS = 4 * 60 * 1000;
    const knownFileSizeMap = new Map();
    const driveDirectDeniedIds = new Set();
    let pendingDriveTokenPromise = null;
    let bgTokenRefreshPromise = null;

    function refreshDriveTokenInBackground() {
        if (bgTokenRefreshPromise || pendingDriveTokenPromise) {
            return bgTokenRefreshPromise || pendingDriveTokenPromise;
        }
        bgTokenRefreshPromise = new Promise(function (resolve) {
            googleScriptRun
                .withSuccessHandler(function (token) {
                    const exp = Date.now() + DRIVE_TOKEN_CLIENT_TTL_MS;
                    S.cachedDriveToken = token;
                    S.driveTokenExpiresAt = exp;
                    try {
                        sessionStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, JSON.stringify({ token: token, exp: exp }));
                    } catch (e) {}
                    bgTokenRefreshPromise = null;
                    resolve(token);
                })
                .withFailureHandler(function () {
                    bgTokenRefreshPromise = null;
                    resolve(null);
                })
                .getDriveAccessToken();
        });
        return bgTokenRefreshPromise;
    }

    function getDriveTokenAsync() {
        const now = Date.now();
        if (S.cachedDriveToken && now < S.driveTokenExpiresAt - 30000) {
            if (S.driveTokenExpiresAt - now < DRIVE_TOKEN_REFRESH_AHEAD_MS) {
                refreshDriveTokenInBackground();
            }
            return Promise.resolve(S.cachedDriveToken);
        }
        try {
            const raw = sessionStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.token && parsed.exp && now < parsed.exp - 30000) {
                    S.cachedDriveToken = parsed.token;
                    S.driveTokenExpiresAt = parsed.exp;
                    if (parsed.exp - now < DRIVE_TOKEN_REFRESH_AHEAD_MS) {
                        refreshDriveTokenInBackground();
                    }
                    return Promise.resolve(parsed.token);
                }
            }
        } catch (e) {}
        if (pendingDriveTokenPromise) {
            return pendingDriveTokenPromise;
        }
        pendingDriveTokenPromise = new Promise(function (resolve, reject) {
            googleScriptRun
                .withSuccessHandler(function (token) {
                    const exp = Date.now() + DRIVE_TOKEN_CLIENT_TTL_MS;
                    S.cachedDriveToken = token;
                    S.driveTokenExpiresAt = exp;
                    try {
                        sessionStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, JSON.stringify({ token: token, exp: exp }));
                    } catch (e) {}
                    pendingDriveTokenPromise = null;
                    resolve(token);
                })
                .withFailureHandler(function (err) {
                    pendingDriveTokenPromise = null;
                    reject(err);
                })
                .getDriveAccessToken();
        });
        return pendingDriveTokenPromise;
    }

    function invalidateDriveToken() {
        S.cachedDriveToken = null;
        S.driveTokenExpiresAt = 0;
        pendingDriveTokenPromise = null;
        bgTokenRefreshPromise = null;
        try {
            sessionStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
        } catch (e) {}
    }

    async function fetchDriveMedia(fileId, token, onProgress) {
        const slashes = String.fromCharCode(47, 47);
        const mediaUrl =
            "https:" + slashes + "www.googleapis.com/drive/v3/files/" + fileId + "?alt=media&supportsAllDrives=true";
        const res = await fetch(mediaUrl, {
            method: "GET",
            cache: "no-cache",
            headers: { Authorization: "Bearer " + token },
            signal: S.activeFetchAbortController ? S.activeFetchAbortController.signal : undefined
        });

        if (!res.ok || !res.body || typeof onProgress !== "function") {
            return res;
        }

        const totalHeader = res.headers.get("Content-Length");
        const totalBytes =
            (totalHeader ? parseInt(totalHeader, 10) : 0) ||
            S.currentManifest?.pdfByteLength ||
            (S.currentFileSizeMB > 0 ? Math.round(S.currentFileSizeMB * 1048576) : 0);

        const reader = res.body.getReader();
        const chunks = [];
        let loadedBytes = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loadedBytes += value.byteLength;
            onProgress(loadedBytes, totalBytes);
        }

        const merged = new Uint8Array(loadedBytes);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            merged.set(chunks[i], offset);
            offset += chunks[i].byteLength;
        }

        return new Response(merged.buffer, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers
        });
    }

    async function fetchPdfByByteRanges(fileId, onProgress) {
        const token = await getDriveTokenAsync();
        const signal = S.activeFetchAbortController ? S.activeFetchAbortController.signal : undefined;
        const slashes = String.fromCharCode(47, 47);
        const metaUrl =
            "https:" + slashes + "www.googleapis.com/drive/v3/files/" + fileId + "?fields=size&supportsAllDrives=true";

        const meta = await fetch(metaUrl, {
            headers: { Authorization: "Bearer " + token },
            signal: signal
        });
        if (!meta.ok) throw new Error("META HTTP " + meta.status);
        const info = await meta.json();
        const size = Number(info.size || 0);
        if (!size) throw new Error("Không rõ kích thước PDF");

        const SLICE = 2 * 1024 * 1024;
        const chunks = [];
        for (let start = 0; start < size; start += SLICE) {
            if (signal && signal.aborted) throw new Error("ABORTED_BY_USER");
            const end = Math.min(size, start + SLICE) - 1;
            const res = await fetch(
                "https:" +
                    slashes +
                    "www.googleapis.com/drive/v3/files/" +
                    fileId +
                    "?alt=media&supportsAllDrives=true",
                {
                    headers: {
                        Authorization: "Bearer " + token,
                        Range: "bytes=" + start + "-" + end
                    },
                    signal: signal
                }
            );
            if (!(res.status === 206 || res.status === 200)) throw new Error("HTTP " + res.status);
            const buf = await res.arrayBuffer();
            if (res.status === 200 && buf.byteLength > end - start + 1) {
                if (typeof onProgress === "function") onProgress(size, size);
                return buf;
            }
            chunks.push(new Uint8Array(buf));
            if (typeof onProgress === "function") onProgress(end + 1, size);
        }

        const out = new Uint8Array(size);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            out.set(chunks[i], offset);
            offset += chunks[i].length;
        }
        return out.buffer;
    }

    async function fetchPdfDirectOrFallback(fileId, onProgress) {
        try {
            const localBuf = await ST.getLocalPdfBinary(fileId);
            if (localBuf) {
                if (typeof onProgress === "function") onProgress(1, 1);
                return localBuf;
            }
        } catch (e) {}

        if (driveDirectDeniedIds.has(fileId)) {
            const fallbackBuf = await fetchPdfBase64Adaptive(fileId, onProgress);
            ST.saveLocalPdfBinary(fileId, fallbackBuf).catch(() => {});
            return fallbackBuf;
        }

        try {
            let token = await getDriveTokenAsync();
            let res = await fetchDriveMedia(fileId, token, onProgress);
            if (res.status === 401 || res.status === 403) {
                invalidateDriveToken();
                token = await getDriveTokenAsync();
                res = await fetchDriveMedia(fileId, token, onProgress);
            }
            if (!res.ok) {
                const err = new Error("HTTP " + res.status);
                if (res.status === 404) driveDirectDeniedIds.add(fileId);
                if (res.status === 403 || res.status === 404) err.skipRange = true;
                throw err;
            }
            const buf = await res.arrayBuffer();
            ST.saveLocalPdfBinary(fileId, buf).catch(() => {});
            return buf;
        } catch (err) {
            if (err.name === "AbortError" || err.message === "ABORTED_BY_USER") {
                throw new Error("ABORTED_BY_USER");
            }
            if (!err.skipRange) {
                console.warn("CDN lỗi, tải theo dải byte:", err);
                try {
                    const ranged = await fetchPdfByByteRanges(fileId, onProgress);
                    ST.saveLocalPdfBinary(fileId, ranged).catch(() => {});
                    return ranged;
                } catch (rangeErr) {
                    if (rangeErr.name === "AbortError" || rangeErr.message === "ABORTED_BY_USER") {
                        throw new Error("ABORTED_BY_USER");
                    }
                    console.warn("Chuyển làn dự phòng Apps Script:", rangeErr);
                }
            }
            const fallbackBuf = await fetchPdfBase64Adaptive(fileId, onProgress);
            ST.saveLocalPdfBinary(fileId, fallbackBuf).catch(() => {});
            return fallbackBuf;
        }
    }

    function fetchPdfBase64Adaptive(fileId, onProgress) {
        const effectiveMB =
            S.currentFileSizeMB || (S.currentManifest?.pdfByteLength ? S.currentManifest.pdfByteLength / 1048576 : 0);
        if (effectiveMB > 0 && effectiveMB <= S.LARGE_FILE_THRESHOLD_MB) {
            return new Promise(function (resolve, reject) {
                googleScriptRun
                    .withSuccessHandler(function (b64) {
                        if (typeof onProgress === "function") onProgress(1, 1);
                        const raw = atob(b64);
                        const bytes = new Uint8Array(raw.length);
                        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                        resolve(bytes.buffer);
                    })
                    .withFailureHandler(reject)
                    .getPdfBase64Fast(fileId);
            });
        }
        return new Promise(function (resolve, reject) {
            let fullB64 = "";
            function loadChunk(idx) {
                googleScriptRun
                    .withSuccessHandler(function (res) {
                        fullB64 += res.chunk;
                        if (typeof onProgress === "function") onProgress(idx + 1, res.totalChunks);
                        if (idx + 1 < res.totalChunks) {
                            loadChunk(idx + 1);
                        } else {
                            const raw = atob(fullB64);
                            const bytes = new Uint8Array(raw.length);
                            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                            resolve(bytes.buffer);
                        }
                    })
                    .withFailureHandler(reject)
                    .getPdfBase64Chunk(fileId, idx);
            }
            loadChunk(0);
        });
    }

    // =========================================================================
    // DRIVE MANIFEST CACHE & RETRY
    // =========================================================================
    const JSON_ID_STORAGE_KEY = "bcons_viewer_json_ids_v1";
    const MAX_STORED_JSON_IDS = 500;
    let jsonIdMemoryCache = null;

    function loadJsonIdMap() {
        if (jsonIdMemoryCache) return jsonIdMemoryCache;
        try {
            const raw = localStorage.getItem(JSON_ID_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            jsonIdMemoryCache = parsed && typeof parsed === "object" ? parsed : {};
        } catch (e) {
            jsonIdMemoryCache = {};
        }
        return jsonIdMemoryCache;
    }

    function persistJsonIdMap(map) {
        try {
            const keys = Object.keys(map);
            if (keys.length > MAX_STORED_JSON_IDS) {
                const trimCount = keys.length - MAX_STORED_JSON_IDS;
                for (let i = 0; i < trimCount; i++) {
                    delete map[keys[i]];
                }
            }
            localStorage.setItem(JSON_ID_STORAGE_KEY, JSON.stringify(map));
        } catch (e) {}
    }

    function getKnownJsonId(fileId) {
        if (!fileId || String(fileId).indexOf("local_") === 0) return "";
        const map = loadJsonIdMap();
        return map[fileId] ? String(map[fileId]).trim() : "";
    }

    function rememberKnownJsonId(fileId, jsonId) {
        if (!fileId || !jsonId || String(fileId).indexOf("local_") === 0) return;
        const cleanJsonId = String(jsonId).trim();
        if (!cleanJsonId) return;
        const map = loadJsonIdMap();
        if (map[fileId] !== cleanJsonId) {
            map[fileId] = cleanJsonId;
            persistJsonIdMap(map);
        }
    }

    function clearKnownJsonId(fileId) {
        if (!fileId) return;
        const map = loadJsonIdMap();
        if (map[fileId]) {
            delete map[fileId];
            persistJsonIdMap(map);
        }
    }

    function escapeDriveQueryStr(s) {
        return String(s || "")
            .replace(/\\/g, "\\\\")
            .replace(/'/g, "\\'");
    }

    async function fetchDriveJsonWithRetry(url) {
        const signal = S.activeFetchAbortController ? S.activeFetchAbortController.signal : undefined;
        let token = await getDriveTokenAsync();
        let res = await fetch(url, {
            method: "GET",
            cache: "no-cache",
            headers: { Authorization: "Bearer " + token },
            signal: signal
        });
        if (res.status === 401 || res.status === 403) {
            invalidateDriveToken();
            token = await getDriveTokenAsync();
            res = await fetch(url, {
                method: "GET",
                cache: "no-cache",
                headers: { Authorization: "Bearer " + token },
                signal: signal
            });
        }
        if (!res.ok) {
            const err = new Error("HTTP " + res.status);
            err.status = res.status;
            throw err;
        }
        return await res.json();
    }

    async function fetchDriveMetaDirect(fileId) {
        const slashes = String.fromCharCode(47, 47);
        const metaUrl =
            "https:" +
            slashes +
            "www.googleapis.com/drive/v3/files/" +
            encodeURIComponent(fileId) +
            "?fields=name,parents,size&supportsAllDrives=true";
        try {
            const info = await fetchDriveJsonWithRetry(metaUrl);
            const size = Number(info && info.size ? info.size : 0) || 0;
            if (size > 0) knownFileSizeMap.set(fileId, size);
            const parentId = Array.isArray(info && info.parents) && info.parents.length > 0 ? info.parents[0] : "";
            return { parentId, size, name: info?.name || "" };
        } catch (err) {
            if (err && err.status === 404) {
                driveDirectDeniedIds.add(fileId);
            }
            throw err;
        }
    }

    async function findJsonCacheIdDirect(fileId, fileName) {
        if (!fileId || String(fileId).indexOf("local_") === 0 || driveDirectDeniedIds.has(fileId)) return "";
        const { parentId, name } = await fetchDriveMetaDirect(fileId);
        if (!parentId) return "";

        const cleanBase = String(name || fileName || "")
            .normalize("NFC")
            .replace(/\.pdf$/i, "")
            .trim();
        const targetJsonNFC = "[Số hóa] " + (cleanBase || "TaiLieu") + ".json";
        const candidates = [targetJsonNFC, targetJsonNFC.normalize("NFD")];
        if (cleanBase) {
            candidates.push(cleanBase + ".json");
            candidates.push((cleanBase + ".json").normalize("NFD"));
        }
        const uniqueNames = Array.from(new Set(candidates));
        const nameClauses = uniqueNames
            .map(function (n) {
                return "name = '" + escapeDriveQueryStr(n) + "'";
            })
            .join(" or ");
        const q = "trashed = false and '" + escapeDriveQueryStr(parentId) + "' in parents and (" + nameClauses + ")";

        const slashes = String.fromCharCode(47, 47);
        const listUrl =
            "https:" +
            slashes +
            "www.googleapis.com/drive/v3/files?q=" +
            encodeURIComponent(q) +
            "&fields=files(id,name,parents)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=10";
        const data = await fetchDriveJsonWithRetry(listUrl);
        const files = Array.isArray(data?.files) ? data.files.filter((file) => file.parents?.includes(parentId)) : [];

        const preferred = files.find(function (f) {
            return f && f.name && String(f.name).normalize("NFC").indexOf("[Số hóa]") === 0;
        });
        const chosen = preferred || files[0];
        return chosen && chosen.id ? String(chosen.id) : "";
    }

    async function fetchDriveTextDirect(driveFileId) {
        const slashes = String.fromCharCode(47, 47);
        const mediaUrl =
            "https:" +
            slashes +
            "www.googleapis.com/drive/v3/files/" +
            encodeURIComponent(driveFileId) +
            "?alt=media&supportsAllDrives=true";
        const signal = S.activeFetchAbortController ? S.activeFetchAbortController.signal : undefined;

        let token = await getDriveTokenAsync();
        let res = await fetch(mediaUrl, {
            method: "GET",
            cache: "no-cache",
            headers: { Authorization: "Bearer " + token },
            signal: signal
        });
        if (res.status === 401 || res.status === 403) {
            invalidateDriveToken();
            token = await getDriveTokenAsync();
            res = await fetch(mediaUrl, {
                method: "GET",
                cache: "no-cache",
                headers: { Authorization: "Bearer " + token },
                signal: signal
            });
        }
        if (!res.ok) {
            throw new Error("HTTP " + res.status);
        }
        return await res.text();
    }

    async function readDigitizedManifest(data, fileId, allowMissingId = false) {
        const manifest = await ST.decompressManifest(data);
        if (!Array.isArray(manifest?.pages) || !manifest.pages.length) return null;
        if (manifest.fileId === fileId) return manifest;
        // Các bản số hóa cũ không có ID chỉ được dùng sau khi tìm theo thư mục của PDF.
        return allowMissingId && !manifest.fileId ? { ...manifest, fileId } : null;
    }

    async function fetchDriveCacheAdaptive(fileId, fileName) {
        const knownJsonId = getKnownJsonId(fileId);
        if (knownJsonId) {
            try {
                const manifest = await readDigitizedManifest(await fetchDriveTextDirect(knownJsonId), fileId);
                if (manifest) {
                    return { found: true, manifest };
                }
                clearKnownJsonId(fileId);
            } catch (directErr) {
                if (directErr && directErr.name === "AbortError") {
                    throw directErr;
                }
                clearKnownJsonId(fileId);
            }
        }

        // Nhánh 2: Tìm & tải trực tiếp [Số hóa] *.json qua Drive API v3 (bỏ qua GAS + LockService)
        if (fileId && String(fileId).indexOf("local_") !== 0) {
            try {
                const foundJsonId = await findJsonCacheIdDirect(fileId, fileName);
                if (foundJsonId) {
                    const manifest = await readDigitizedManifest(await fetchDriveTextDirect(foundJsonId), fileId, true);
                    if (manifest) {
                        rememberKnownJsonId(fileId, foundJsonId);
                        return { found: true, manifest };
                    }
                }
            } catch (searchErr) {
                if (searchErr && searchErr.name === "AbortError") {
                    throw searchErr;
                }
            }
        }

        const res = await fetchDriveCacheFromFolder(fileId, fileName);
        if (!res?.found) return res || { found: false, isOptimizing: false };
        const manifest = await readDigitizedManifest(res.data, fileId, true);
        if (!manifest) throw new Error("Dữ liệu số hóa không khớp PDF đang mở.");
        if (res.jsonId) rememberKnownJsonId(fileId, res.jsonId);
        return { found: true, manifest };
    }

    function fetchDriveCacheFromFolder(fileId, fileName) {
        return new Promise(function (resolve, reject) {
            googleScriptRun.withSuccessHandler(resolve).withFailureHandler(reject).getDriveCacheFast(fileId, fileName);
        });
    }

    async function syncDigitizedCache() {
        const { currentFileId, currentFileName, currentSessionEpoch } = S;
        await ST.clearLocalDocumentCache();
        if (currentSessionEpoch !== S.currentSessionEpoch) return true;
        if (
            !currentFileId ||
            String(currentFileId).startsWith("local_") ||
            !S.isDocumentReady ||
            !shouldDigitizeDoc(currentFileName, currentFileId)
        ) {
            return true;
        }

        const res = await fetchDriveCacheFromFolder(currentFileId, currentFileName);
        if (currentSessionEpoch !== S.currentSessionEpoch) return true;
        if (!res?.found || !res.data) return false;

        const manifest = await readDigitizedManifest(res.data, currentFileId, true);
        if (currentSessionEpoch !== S.currentSessionEpoch) return true;
        if (!manifest) return false;

        const persisted = await ST.saveLocalManifest(currentFileId, manifest);
        if (currentSessionEpoch !== S.currentSessionEpoch) return persisted;

        const searchInput = document.getElementById("ai-search-input");
        const query = (S.activePl01Context?.rawQuery || searchInput?.value || "").trim();
        await loadFile(currentFileId, currentFileName, manifest.pdfByteLength / (1024 * 1024), null, manifest);
        if (S.currentFileId !== currentFileId || S.currentSessionEpoch !== currentSessionEpoch + 1) return persisted;
        if (!S.isDocumentReady || !S.currentPdfDoc) return false;
        if (query && searchInput) {
            searchInput.value = query;
            await SR.executeSearch({ overrideQuery: query, silentNotFound: true });
        }
        return persisted;
    }

    function saveDriveCacheAdaptive(fileId, fileName, jsonString) {
        return new Promise(function (resolve, reject) {
            googleScriptRun
                .withSuccessHandler(function (res) {
                    if (res && res.jsonId) {
                        rememberKnownJsonId(fileId, res.jsonId);
                    }
                    resolve(res);
                })
                .withFailureHandler(function (err) {
                    console.error("Lỗi lưu cache lên Drive:", err);
                    reject(err instanceof Error ? err : new Error(String(err || "Lỗi lưu cache Drive")));
                })
                .saveDriveCacheFast(fileId, fileName, jsonString);
        });
    }

    function showViewerLoadError(fileId, fileName, msg) {
        U.hideLoading();
        const vp = document.getElementById("viewport-container");
        if (!vp) return;
        vp.style.visibility = "visible";
        vp.innerHTML = `
      <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; width: 100%; text-align: center; padding: 30px; box-sizing: border-box;">
        <i class="bi bi-wifi-off" style="font-size: 50px; color: #ff4d4d; margin-bottom: 15px; opacity: 0.85;"></i>
        <h4 style="color: #ff4d4d; font-size: 14px; font-weight: bold; margin: 0 0 8px 0; text-transform: uppercase;">KHÔNG THỂ TẢI BẢN SỐ HÓA TỪ DRIVE</h4>
        <p style="color: #95A1AF; font-size: 12px; line-height: 1.6; max-width: 420px; margin: 0 0 18px 0;">
          Kết nối tới máy chủ Drive bị gián đoạn. Hệ thống giữ nguyên dữ liệu cũ và không tự động số hóa lại.<br>
          <span style="color: #FFBA08; font-family: monospace; font-size: 11px;">(${msg || "Network / GAS error"})</span>
        </p>
        <button type="button" class="prv-btn" onclick="window.BconsViewer.loadFile('${fileId}', '${(fileName || "").replace(/'/g, "\\'")}')" style="padding: 6px 16px; font-size: 12px;">
          <i class="bi bi-arrow-clockwise" style="margin-right: 6px;"></i> THỬ LẠI
        </button>
      </div>
    `;
    }

    function streamPdfWithProgress(fileId, epoch, endPct = 90) {
        let streamStartPct = null;
        return fetchPdfDirectOrFallback(fileId, (loaded, total) => {
            if (epoch !== S.currentSessionEpoch) return;
            U.stopSoftProgress();
            if (streamStartPct === null) {
                streamStartPct = S.currentLoaderPct;
            }
            const ratio =
                total > 0 ? Math.min(1, loaded / total) : Math.min(0.92, 1 - Math.exp(-loaded / (8 * 1024 * 1024)));
            const pct = streamStartPct + ratio * (endPct - streamStartPct);
            if (pct > S.currentLoaderPct) {
                U.updateLoaderProgress(pct);
            }
        });
    }

    function checkDriveCacheWithRetry(
        fileId,
        fileName,
        retryCount,
        busyCount,
        netErrorCount,
        prefetchedPdfPromise = null
    ) {
        const myEpoch = S.currentSessionEpoch;
        busyCount = busyCount || 0;
        netErrorCount = netErrorCount || 0;

        let pdfPrefetchPromise = prefetchedPdfPromise;
        if (!pdfPrefetchPromise) {
            pdfPrefetchPromise = streamPdfWithProgress(fileId, myEpoch, 90);
            pdfPrefetchPromise.catch(() => {});
        }

        fetchDriveCacheAdaptive(fileId, fileName)
            .then(async function (res) {
                if (myEpoch !== S.currentSessionEpoch) return;

                if (res && res.found) {
                    S.currentManifest = res.manifest;
                    if (S.currentLoaderPct < 55) U.updateLoaderProgress(55);

                    if (typeof window.markScanFileDigitized_PL === "function") {
                        window.markScanFileDigitized_PL(fileId);
                    }

                    ST.putSessionCache(fileId, S.currentManifest);
                    ST.saveLocalManifest(fileId, S.currentManifest);

                    try {
                        await ensurePdfPreloaded(fileId, 95, false, pdfPrefetchPromise);
                        await BV.ui.renderSlicedDocument();
                        if (BV.ui.applyPl01SearchContextIfAny) {
                            await BV.ui.applyPl01SearchContextIfAny();
                        }
                    } catch (e) {
                        if (e.message !== "ABORTED" && e.message !== "REPAIR_OLD_MANIFEST") U.hideLoading();
                    }
                    return;
                }

                if (res && res.busy) {
                    if (busyCount < 8) {
                        setTimeout(function () {
                            if (myEpoch === S.currentSessionEpoch) {
                                checkDriveCacheWithRetry(
                                    fileId,
                                    fileName,
                                    retryCount,
                                    busyCount + 1,
                                    netErrorCount,
                                    pdfPrefetchPromise
                                );
                            }
                        }, 1500);
                        return;
                    }
                    showViewerLoadError(fileId, fileName, "Máy chủ Drive đang bận, vui lòng thử lại");
                    return;
                }

                if (res && res.isOptimizing) {
                    if (retryCount <= 60) {
                        setTimeout(function () {
                            if (myEpoch === S.currentSessionEpoch) {
                                checkDriveCacheWithRetry(fileId, fileName, retryCount + 1, 0, netErrorCount, null);
                            }
                        }, 10000);
                        return;
                    }
                }

                // File chưa số hóa: dùng trực tiếp luồng tải PDF đã chạy song song để OCR/mở trực tiếp
                try {
                    const prefetchedBuf = await pdfPrefetchPromise;
                    if (myEpoch !== S.currentSessionEpoch) return;
                    if (prefetchedBuf && prefetchedBuf.byteLength > MAX_DIGITIZE_BYTES) {
                        S.currentFileSizeMB = prefetchedBuf.byteLength / 1048576;
                        await loadPdfDirectWithoutOcr(fileId, null, prefetchedBuf);
                        return;
                    }
                    processAndOptimizeFileJIT(fileId, null, prefetchedBuf);
                } catch (_) {
                    if (myEpoch === S.currentSessionEpoch) {
                        processAndOptimizeFileJIT(fileId, null, pdfPrefetchPromise);
                    }
                }
            })
            .catch(function (err) {
                if (myEpoch !== S.currentSessionEpoch) return;
                if (netErrorCount < 2) {
                    setTimeout(function () {
                        if (myEpoch === S.currentSessionEpoch) {
                            checkDriveCacheWithRetry(
                                fileId,
                                fileName,
                                retryCount,
                                busyCount,
                                netErrorCount + 1,
                                pdfPrefetchPromise
                            );
                        }
                    }, 1500);
                } else {
                    showViewerLoadError(fileId, fileName, err && err.message ? err.message : "Lỗi kết nối Drive");
                }
            });
    }

    // =========================================================================
    // CLOUD VISION OCR, LỌC TRANG TRẮNG & GHI ĐÈ FILE GỐC TRÊN DRIVE
    // =========================================================================
    function callVisionApiBatchAsync(imagesBase64Array) {
        return new Promise(function (resolve, reject) {
            googleScriptRun
                .withSuccessHandler(resolve)
                .withFailureHandler(reject)
                .callCloudVisionApiBatch(imagesBase64Array);
        });
    }

    function scannedPageInkPercent(srcCanvas) {
        const w = srcCanvas.width;
        const h = srcCanvas.height;
        if (w === 0 || h === 0) return 0;

        const sw = 120;
        const sh = 160;
        const sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = sw;
        sampleCanvas.height = sh;
        const sCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
        sCtx.drawImage(srcCanvas, 0, 0, sw, sh);

        const imgData = sCtx.getImageData(0, 0, sw, sh);
        const d = imgData.data;

        const marginX = Math.round(sw * 0.05);
        const marginY = Math.round(sh * 0.05);

        let darkPixels = 0;
        let totalExamined = 0;

        for (let y = marginY; y < sh - marginY; y++) {
            for (let x = marginX; x < sw - marginX; x++) {
                const idx = (y * sw + x) * 4;
                const gray = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
                if (gray < 180) darkPixels++;
                totalExamined++;
            }
        }

        return (darkPixels / Math.max(1, totalExamined)) * 100;
    }

    function isScannedPageBlank(srcCanvas) {
        return scannedPageInkPercent(srcCanvas) < 0.12;
    }

    async function ensurePdfLibLoaded() {
        if (window.PDFLib) return window.PDFLib;
        await new Promise(function (resolve, reject) {
            const script = document.createElement("script");
            script.src = "https://unpkg.com/pdf-lib/dist/pdf-lib.min.js";
            script.onload = resolve;
            script.onerror = () => reject(new Error("Không thể tải thư viện xử lý PDF (pdf-lib)."));
            document.head.appendChild(script);
        });
        return window.PDFLib;
    }

    function arrayBufferToBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        const CHUNK = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += CHUNK) {
            parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
        }
        return btoa(parts.join(""));
    }

    async function verifyDriveFileSizeMatches(fileId, expectedBytes) {
        try {
            const token = await getDriveTokenAsync();
            const slashes = String.fromCharCode(47, 47);
            const metaUrl =
                "https:" +
                slashes +
                "www.googleapis.com/drive/v3/files/" +
                encodeURIComponent(fileId) +
                "?fields=size&supportsAllDrives=true";
            const res = await fetch(metaUrl, { headers: { Authorization: "Bearer " + token } });
            if (!res.ok) return false;
            const meta = await res.json();
            return Number(meta.size || 0) === expectedBytes;
        } catch (e) {
            return false;
        }
    }

    async function overwriteOriginalPdfOnDrive(fileId, cleanBuffer) {
        if (!fileId || String(fileId).startsWith("local_") || !cleanBuffer) return false;
        if (typeof callBackend !== "function") return false;

        const totalSize = cleanBuffer.byteLength;

        // LUỒNG CHÍNH: Xin Resumable PATCH Session URL -> Đẩy thẳng nhị phân lên Drive CDN
        try {
            const session = await callBackend("getPdfOverwriteSession_Backend", [
                fileId,
                totalSize,
                window.location.origin || ""
            ]);

            if (session && session.success && session.uploadUrl) {
                const chunkSize = 5 * 1024 * 1024;
                const totalChunks = Math.ceil(totalSize / chunkSize);
                let hitCorsBypass = false;

                for (let i = 0; i < totalChunks; i++) {
                    const start = i * chunkSize;
                    const end = Math.min(start + chunkSize, totalSize);
                    const chunk = cleanBuffer.slice(start, end);

                    try {
                        const resp = await fetch(session.uploadUrl, {
                            method: "PUT",
                            headers: {
                                "Content-Type": "application/pdf",
                                "Content-Range": `bytes ${start}-${end - 1}/${totalSize}`
                            },
                            body: chunk
                        });

                        if (resp.status !== 308 && resp.status !== 200 && resp.status !== 201) {
                            throw new Error("Drive phản hồi HTTP " + resp.status);
                        }
                    } catch (fetchErr) {
                        const isLastChunk = i === totalChunks - 1;
                        const isCorsBlock =
                            fetchErr.name === "TypeError" ||
                            (fetchErr.message && fetchErr.message.includes("Failed to fetch"));
                        if (isLastChunk && isCorsBlock) {
                            hitCorsBypass = true;
                            break;
                        }
                        throw fetchErr;
                    }
                }

                // Nếu bị trình duyệt chặn đọc phản hồi cuối do CORS -> kiểm chứng dung lượng thật trên Drive
                if (hitCorsBypass) {
                    await new Promise((r) => setTimeout(r, 350));
                    const verified = await verifyDriveFileSizeMatches(fileId, totalSize);
                    if (!verified) {
                        throw new Error("Xác thực dung lượng sau ghi đè không khớp (Drive chưa nhận file mới).");
                    }
                }
                return true;
            }
        } catch (resumableErr) {
            console.warn("Resumable PATCH lỗi, thử dự phòng cho file nhỏ:", resumableErr);
        }

        // DỰ PHÒNG (chỉ cho file <= 3MB)
        if (totalSize <= 3 * 1024 * 1024) {
            const b64 = arrayBufferToBase64(cleanBuffer);
            const res = await callBackend("overwritePdfFile_Backend", [fileId, b64]);
            return Boolean(res && res.success);
        }

        return false;
    }

    async function syncManifestIfStaleFromLocal(fileId, pdf, pdfByteLength, epoch) {
        if (!S.currentManifest || !pdf) return;
        const m = S.currentManifest;
        const sizeMismatch = Boolean(m.pdfByteLength && pdfByteLength && m.pdfByteLength !== pdfByteLength);
        const pageMismatch = Boolean(m.numPages && pdf.numPages !== m.numPages);

        if (!sizeMismatch && !pageMismatch) return;

        try {
            const res = await fetchDriveCacheAdaptive(fileId, S.currentFileName);
            if (epoch !== S.currentSessionEpoch) return;
            if (res?.found) {
                const freshManifest = res.manifest;
                S.currentManifest = freshManifest;
                ST.putSessionCache(fileId, freshManifest);
                ST.saveLocalManifest(fileId, freshManifest);
                console.log(
                    "%c🔄 [SYNC] Đã đồng bộ lại Manifest mới nhất từ Drive (khắc phục lệch IndexedDB giữa các máy).",
                    "color: #00e5ff;"
                );
            }
        } catch (syncErr) {
            console.warn("Không thể đồng bộ lại Manifest mới từ Drive:", syncErr);
        }
    }

    async function alignPreviewPagesAfterBlankRemoval(manifest, pdf, epoch) {
        if (
            !manifest?.mapsOriginalPdf ||
            manifest.sourcePageCount !== pdf.numPages ||
            !Array.isArray(manifest.pages) ||
            manifest.pages.length >= pdf.numPages ||
            !manifest.pages.every((page, index) => (page.pdfPageNum || page.pageNum) === index + 1)
        )
            return null;

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        const inspected = [];
        for (let physicalPage = 1; physicalPage <= pdf.numPages; physicalPage++) {
            if (epoch !== S.currentSessionEpoch) return null;
            const page = await pdf.getPage(physicalPage);
            try {
                const native = page.getViewport({ scale: 1 });
                const preview = page.getViewport({ scale: 360 / Math.max(native.width, native.height) });
                canvas.width = Math.ceil(preview.width);
                canvas.height = Math.ceil(preview.height);
                await page.render({ canvasContext: context, viewport: preview }).promise;
                inspected.push({
                    physicalPage,
                    width: native.width,
                    height: native.height,
                    ink: scannedPageInkPercent(canvas)
                });
            } finally {
                page.cleanup();
            }
        }
        const omittedCount = inspected.length - manifest.pages.length;
        const [lastOmitted, firstKept] = inspected
            .slice()
            .sort((a, b) => a.ink - b.ink)
            .slice(omittedCount - 1, omittedCount + 1);
        if (!lastOmitted || !firstKept || lastOmitted.ink >= 0.12) return null;
        // Khi nhiều trang ít mực, chỉ ánh xạ nếu có khoảng cách rõ giữa nhóm bỏ và nhóm giữ.
        if (firstKept.ink < 0.12 && firstKept.ink - lastOmitted.ink < 0.035) return null;
        const keep = inspected.filter((page) => page.ink >= firstKept.ink);
        if (keep.length !== manifest.pages.length) return null;
        const aligned = [];
        for (const [index, page] of keep.entries()) {
            const entry = manifest.pages[index];
            const rotated = entry.rotation === 90 || entry.rotation === 270;
            const width = rotated ? page.height : page.width;
            const height = rotated ? page.width : page.height;
            if (Math.abs(width - entry.width) > 2 || Math.abs(height - entry.height) > 2) return null;
            aligned.push({ ...entry, pdfPageNum: page.physicalPage });
        }
        return { ...manifest, pages: aligned };
    }

    function ensurePdfPreloaded(fileId, endPct = 95, isFromLocalCache = false, prefetchedPdfPromise = null) {
        if (S.currentPdfDoc) {
            U.stopSoftProgress();
            if (S.transitionWaitPromise) {
                return S.transitionWaitPromise.then(function () {
                    if (fileId !== S.currentFileId) throw new Error("ABORTED");
                    U.updateLoaderProgress(98);
                    return S.currentPdfDoc;
                });
            }
            U.updateLoaderProgress(98);
            return Promise.resolve(S.currentPdfDoc);
        }

        const epoch = S.currentSessionEpoch;
        if (S.activePdfPreloadPromise && S.activePdfPreloadPromise.epoch === epoch) {
            return S.activePdfPreloadPromise;
        }

        const preloadPromise = (async function () {
            let pdfData = null;
            if (prefetchedPdfPromise) {
                pdfData = await prefetchedPdfPromise;
                if (epoch !== S.currentSessionEpoch) throw new Error("ABORTED");
                if (
                    pdfData &&
                    S.currentManifest &&
                    S.currentManifest.pdfByteLength &&
                    pdfData.byteLength !== S.currentManifest.pdfByteLength
                ) {
                    await Promise.all([ST.deleteLocalPdfBinary(fileId), ST.clearFilePageBitmaps(fileId)]);
                    pdfData = null;
                }
            }

            if (!pdfData) {
                let localBuf = await ST.getLocalPdfBinary(fileId);
                if (
                    localBuf &&
                    S.currentManifest &&
                    S.currentManifest.pdfByteLength &&
                    localBuf.byteLength !== S.currentManifest.pdfByteLength
                ) {
                    await Promise.all([ST.deleteLocalPdfBinary(fileId), ST.clearFilePageBitmaps(fileId)]);
                    localBuf = null;
                }
                pdfData = localBuf;
            }

            if (!pdfData) {
                const ov = document.getElementById("loading-overlay");
                if (!ov || ov.style.display !== "flex") {
                    U.showLoading("LOADING DOCUMENT", 5);
                }
                U.startSoftProgress(Math.max(5, S.currentLoaderPct), 75, 0.015);
                pdfData = await streamPdfWithProgress(fileId, epoch, endPct);
            }

            U.stopSoftProgress();
            if (epoch !== S.currentSessionEpoch) throw new Error("ABORTED");

            U.updateLoaderProgress(96);
            const pdfByteLength = pdfData.byteLength;
            const pdfParsePromise = pdfjsLib.getDocument({ data: pdfData }).promise;
            pdfData = null;
            pdfParsePromise.catch(() => {});
            if (S.transitionWaitPromise) {
                await S.transitionWaitPromise;
            }
            const pdf = await pdfParsePromise;
            if (epoch !== S.currentSessionEpoch) {
                try {
                    pdf.destroy();
                } catch (e) {}
                throw new Error("ABORTED");
            }

            if (isFromLocalCache && shouldDigitizeDoc(S.currentFileName, fileId)) {
                await syncManifestIfStaleFromLocal(fileId, pdf, pdfByteLength, epoch);
                if (epoch !== S.currentSessionEpoch) {
                    try {
                        pdf.destroy();
                    } catch (e) {}
                    throw new Error("ABORTED");
                }
            }

            if (S.currentManifest?.pdfByteLength && S.currentManifest.pdfByteLength !== pdfByteLength) {
                const aligned = await alignPreviewPagesAfterBlankRemoval(S.currentManifest, pdf, epoch).catch(
                    () => null
                );
                if (epoch !== S.currentSessionEpoch) {
                    try {
                        pdf.destroy();
                    } catch (e) {}
                    throw new Error("ABORTED");
                }
                if (aligned) S.currentManifest = aligned;
            }

            S.currentPdfDoc = pdf;
            return pdf;
        })();

        preloadPromise.epoch = epoch;
        S.activePdfPreloadPromise = preloadPromise;
        preloadPromise.finally(function () {
            if (S.activePdfPreloadPromise === preloadPromise) {
                S.activePdfPreloadPromise = null;
            }
        });
        return preloadPromise;
    }

    async function renderScanPage(page, ctx, canvas) {
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2.85, 3200 / Math.max(1, baseViewport.width, baseViewport.height));
        const viewport = page.getViewport({ scale });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport, intent: "print" }).promise;
        return viewport;
    }

    function collectPriceGrids(canvas, pageData, forPreview = false) {
        const scale = Math.min(1, 1360 / Math.max(canvas.width, canvas.height));
        const sample = document.createElement("canvas");
        sample.width = Math.max(1, Math.round(canvas.width * scale));
        sample.height = Math.max(1, Math.round(canvas.height * scale));
        const context = sample.getContext("2d", { alpha: false, willReadFrequently: true });
        if (!context) return [];
        context.drawImage(canvas, 0, 0, sample.width, sample.height);
        const { data } = context.getImageData(0, 0, sample.width, sample.height);
        const luminance = new Uint8Array(sample.width * sample.height);
        for (let i = 0; i < luminance.length; i++) {
            const pixel = i * 4;
            luminance[i] = (data[pixel] * 77 + data[pixel + 1] * 150 + data[pixel + 2] * 29) >> 8;
        }
        const dimensions = [sample.width, sample.height, pageData.width, pageData.height];
        if (forPreview) {
            return BV.findPl01PriceGrids(luminance, ...dimensions)
                .slice(0, 1)
                .map((grid) => {
                    const cellRows = BV.findPl01PreviewCellRows?.(luminance, ...dimensions, grid);
                    const mergedRows = BV.findPl01PreviewMergedRows?.(luminance, ...dimensions, grid);
                    return { ...grid, cellRows, ...(mergedRows ? { mergedRows } : {}) };
                });
        }
        return [
            ...BV.findPl01PriceGrids(luminance, ...dimensions),
            ...BV.findPl01PriceGrids(luminance, ...dimensions, true)
        ];
    }

    const previewGridCache = new WeakMap();
    function getPreviewSearchGrids(pageData) {
        const pdf = S.currentPdfDoc;
        if (!pdf || !BV.findPl01PriceGrids || pageData.rotation) return Promise.resolve([]);
        let pages = previewGridCache.get(pdf);
        if (!pages) {
            pages = new WeakMap();
            previewGridCache.set(pdf, pages);
        }
        if (pages.has(pageData)) return pages.get(pageData);
        const work = (async () => {
            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
            if (!context) return [];
            const page = await pdf.getPage(pageData.pdfPageNum || pageData.pageNum);
            const native = page.getViewport({ scale: 1 });
            if (Math.abs(native.width - pageData.width) > 2 || Math.abs(native.height - pageData.height) > 2) return [];
            const viewport = page.getViewport({ scale: 1360 / Math.max(native.width, native.height) });
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            try {
                await page.render({ canvasContext: context, viewport }).promise;
                return collectPriceGrids(canvas, pageData, true);
            } finally {
                canvas.width = 0;
                canvas.height = 0;
            }
        })().catch(() => []);
        pages.set(pageData, work);
        return work;
    }

    async function ocrPagesWithVision(
        pdf,
        candidateNums,
        ctx,
        canvas,
        skippedBlankPages,
        maxBudgetRemaining,
        detectPriceGrid = false
    ) {
        const pageBatch = [];

        for (let i = 0; i < candidateNums.length; i++) {
            if (pageBatch.length >= maxBudgetRemaining) break;
            const pNum = candidateNums[i];
            const page = await pdf.getPage(pNum);
            const viewport = await renderScanPage(page, ctx, canvas);
            const pageScale = viewport.scale;
            page.cleanup();

            if (isScannedPageBlank(canvas)) {
                skippedBlankPages.add(pNum);
                continue;
            }

            const aiJpegImg = canvas.toDataURL("image/jpeg", 0.92);
            const pageData = {
                pageNum: pNum,
                pdfPageNum: pNum,
                width: U.round1(viewport.width / pageScale),
                height: U.round1(viewport.height / pageScale),
                textItems: []
            };
            if (detectPriceGrid && BV.findPl01PriceGrids) {
                try {
                    const priceGrids = collectPriceGrids(canvas, pageData);
                    if (priceGrids.length) pageData.priceGrids = priceGrids;
                } catch (error) {
                    console.warn("Không đọc được lưới giá trong trang PDF:", error.message);
                }
            }
            pageBatch.push({ pNum: pNum, pageData: pageData, jpeg: aiJpegImg, scale: pageScale });
        }

        if (pageBatch.length === 0) return [];

        const visionResults = await callVisionApiBatchAsync(pageBatch.map((item) => item.jpeg));
        if (
            !Array.isArray(visionResults) ||
            visionResults.length !== pageBatch.length ||
            visionResults.some((p) => !p)
        ) {
            throw new Error("Cloud Vision trả về thiếu kết quả số hóa.");
        }
        for (let i = 0; i < pageBatch.length; i++) {
            const item = pageBatch[i];
            const visionRes = visionResults[i];

            const rot = visionRes.rotation || 0;
            item.pageData.rotation = rot;
            if (rot !== 0) delete item.pageData.priceGrids;
            if (rot === 90 || rot === 270) {
                const origW = item.pageData.width;
                item.pageData.width = item.pageData.height;
                item.pageData.height = origW;
            }
            if (visionRes.words && visionRes.words.length > 0) {
                const sc = item.scale;
                item.pageData.textItems = visionRes.words.map(function (w) {
                    return [
                        w.str.trim(),
                        U.round1(w.x / sc),
                        U.round1(item.pageData.height - (w.y + w.h) / sc),
                        U.round1(w.w / sc),
                        U.round1(w.h / sc)
                    ];
                });
            } else {
                console.warn(`[AI OCR] Trang ${item.pNum} trả về 0 từ (words=[]).`);
            }
        }
        return pageBatch;
    }

    function throwIfAborted(signal) {
        if (signal && signal.aborted) {
            const err = new Error("Upload cancelled");
            err.name = "AbortError";
            throw err;
        }
    }

    async function scanAppendixWithVision(pdf, ctx, canvas, skippedBlankPages, onProgress = null, signal = null) {
        const VISION_PAGE_BUDGET = 30;
        let visionApiPages = 0;
        let appendixStartPage = -1;
        const appendixPages = [];

        for (let pTop = pdf.numPages; pTop >= 1; pTop -= 2) {
            throwIfAborted(signal);
            if (visionApiPages >= VISION_PAGE_BUDGET) break;

            const candidateNums = [pTop];
            if (pTop - 1 >= 1) candidateNums.push(pTop - 1);

            const scanPct =
                20 + Math.round(((pdf.numPages - pTop + 1) / Math.min(pdf.numPages, VISION_PAGE_BUDGET)) * 22);
            if (typeof onProgress === "function") {
                onProgress(Math.min(42, scanPct));
            } else {
                U.updateProcessProgress(Math.min(42, scanPct), "Đang số hóa tài liệu...");
            }

            const pairData = await ocrPagesWithVision(
                pdf,
                candidateNums,
                ctx,
                canvas,
                skippedBlankPages,
                VISION_PAGE_BUDGET - visionApiPages,
                true
            );
            throwIfAborted(signal);
            visionApiPages += pairData.length;

            let foundBreak = false;
            for (let i = 0; i < pairData.length; i++) {
                const item = pairData[i];
                appendixPages.push(item.pageData);
                const aiRawText = item.pageData.textItems.map((it) => it[0] || "").join(" ");
                const aiClean = SR.cleanNaturalToken(aiRawText);

                if (aiClean.includes("phuluchopdongso01") || aiClean.includes("phuluchopdongso1")) {
                    appendixStartPage = item.pNum;
                    foundBreak = true;
                    break;
                }
            }
            if (foundBreak) break;
        }

        if (appendixStartPage === -1) {
            appendixStartPage = pdf.numPages + 1;
        }

        return { appendixStartPage, appendixPages };
    }

    function normalizeVietnameseSpaces(str) {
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

    function isPlValueTableHeaderPage(rawText) {
        const norm = normalizeVietnameseSpaces(rawText);
        if (!norm) return false;
        const hasStt = /\bstt\b|so\s*thu\s*tu/.test(norm);
        const hasDesc = /noi\s*dung|hang\s*muc|cong\s*tac|dien\s*giai|ten\s*cong\s*viec/.test(norm);
        const hasUnit = /\b(dvt|don\s*vi(\s*tinh)?)\b/.test(norm);
        const hasQty = /khoi\s*luong|so\s*luong|\bkl\b/.test(norm);
        const hasPrice = /don\s*gia/.test(norm);
        const hasAmount = /thanh\s*tien|tong\s*tien|gia\s*tri\s*(truoc|sau)\s*vat/.test(norm);

        const matchedGroups = [hasStt, hasDesc, hasUnit, hasQty, hasPrice, hasAmount].filter(Boolean).length;
        return matchedGroups >= 3 || (hasPrice && hasAmount && matchedGroups >= 2);
    }

    async function scanPlAppendixWithVision(pdf, ctx, canvas, skippedBlankPages, onProgress = null, signal = null) {
        if (pdf.numPages < 2) {
            return { appendixStartPage: pdf.numPages + 1, appendixPages: [] };
        }

        const VISION_PAGE_BUDGET = 20;
        let visionApiPages = 0;
        let appendixStartPage = -1;
        let foundTable = false;
        const appendixPages = [];
        const totalScanPages = Math.min(pdf.numPages - 1, VISION_PAGE_BUDGET);

        for (let pStart = 2; pStart <= pdf.numPages; pStart += 2) {
            throwIfAborted(signal);
            if (visionApiPages >= VISION_PAGE_BUDGET) break;

            const candidateNums = [pStart];
            if (pStart + 1 <= pdf.numPages) candidateNums.push(pStart + 1);

            const scanPct = 20 + Math.round(((pStart - 1) / Math.max(1, totalScanPages)) * 22);
            if (typeof onProgress === "function") {
                onProgress(Math.min(42, scanPct));
            } else {
                U.updateProcessProgress(Math.min(42, scanPct), "Đang số hóa phụ lục...");
            }

            const pairData = await ocrPagesWithVision(
                pdf,
                candidateNums,
                ctx,
                canvas,
                skippedBlankPages,
                VISION_PAGE_BUDGET - visionApiPages,
                true
            );
            throwIfAborted(signal);
            visionApiPages += pairData.length;

            for (let i = 0; i < pairData.length; i++) {
                const item = pairData[i];
                if (!foundTable) {
                    const rawText = item.pageData.textItems.map((it) => it[0] || "").join(" ");
                    const isHeader = isPlValueTableHeaderPage(rawText);
                    const moneyHits = (rawText.match(/\b\d{1,3}(?:[.,]\d{3}){2,}\b/g) || []).length;
                    const isShortPlTableFallback =
                        pdf.numPages <= 3 && item.pageData.textItems.length >= 15 && moneyHits >= 2;
                    console.log(
                        `[PLHD OCR] Trang ${item.pNum}: ${item.pageData.textItems.length} từ | headerMatch=${isHeader} | moneyHits=${moneyHits}`
                    );
                    if (isHeader || isShortPlTableFallback) {
                        foundTable = true;
                        appendixStartPage = item.pNum;
                    } else {
                        item.pageData.textItems = [];
                    }
                }
                appendixPages.push(item.pageData);
            }
        }

        if (appendixStartPage === -1) {
            appendixStartPage = pdf.numPages + 1;
        }

        return { appendixStartPage, appendixPages };
    }

    async function collectContractBodyPages(
        pdf,
        ctx,
        canvas,
        skippedBlankPages,
        { appendixStartPage, appendixPages, isPlDoc, onPage, signal }
    ) {
        const bodyPages = [];
        const preScanned = new Map(appendixPages.map((p) => [p.pageNum, p]));
        const pendingOcrPages = [];
        const bodyBatchSize = 8;
        const useBodyVision = !isPlDoc && typeof IS_LOCAL_DEV !== "undefined" && IS_LOCAL_DEV;

        async function flushBodyOcr() {
            if (pendingOcrPages.length === 0) return;
            throwIfAborted(signal);
            const batch = await ocrPagesWithVision(pdf, pendingOcrPages, ctx, canvas, skippedBlankPages, bodyBatchSize);
            throwIfAborted(signal);
            pendingOcrPages.length = 0;
            bodyPages.push(...batch.map((item) => item.pageData));
        }

        // DEV dùng Vision cho thân hợp đồng từ trang 4. MAIN chỉ lấy lớp chữ có sẵn của phần thân.
        for (let pageNum = 1; pageNum < appendixStartPage; pageNum++) {
            throwIfAborted(signal);
            const shouldOcrBody = useBodyVision && pageNum > 3;
            const scanned = preScanned.get(pageNum);
            if (scanned && (useBodyVision || isPlDoc)) {
                if (useBodyVision && !shouldOcrBody) scanned.textItems = [];
                continue;
            }
            if (skippedBlankPages.has(pageNum)) continue;

            if (shouldOcrBody) {
                pendingOcrPages.push(pageNum);
                if (pendingOcrPages.length === bodyBatchSize) await flushBodyOcr();
            } else {
                const page = await pdf.getPage(pageNum);
                try {
                    const textItems = [];
                    if (!useBodyVision) {
                        const content = await page.getTextContent().catch(() => null);
                        for (const item of content?.items || []) {
                            const text = (item.str || "").trim();
                            if (!text) continue;
                            textItems.push([
                                text,
                                U.round1(item.transform[4]),
                                U.round1(item.transform[5]),
                                U.round1(item.width),
                                U.round1(item.height)
                            ]);
                        }
                    }
                    if (!scanned && textItems.length === 0) {
                        const thumb = page.getViewport({ scale: 0.22 });
                        canvas.width = thumb.width;
                        canvas.height = thumb.height;
                        await page.render({ canvasContext: ctx, viewport: thumb, intent: "display" }).promise;
                        if (isScannedPageBlank(canvas)) {
                            skippedBlankPages.add(pageNum);
                            continue;
                        }
                    }
                    const viewport = page.getViewport({ scale: 1 });
                    const data = {
                        pageNum,
                        pdfPageNum: pageNum,
                        width: U.round1(viewport.width),
                        height: U.round1(viewport.height),
                        rotation: 0,
                        textItems
                    };
                    // Các trang đã quét khi dò nhưng nằm trước PL01 dùng dữ liệu gốc trên MAIN.
                    if (scanned) Object.assign(scanned, data);
                    else bodyPages.push(data);
                } finally {
                    page.cleanup();
                }
            }
            onPage(pageNum);
        }
        await flushBodyOcr();
        return bodyPages;
    }

    // =========================================================================
    // PIPELINE SỐ HÓA JIT & LÀM SẠCH FILE GỐC
    // =========================================================================
    function processAndOptimizeFileJIT(fileId, localFileObj = null, preloadedBuffer = null) {
        SR.setSearchBoxEnabled(false);
        const isLocalUpload = localFileObj !== null;
        const uploadFileName = S.currentFileName;
        const myEpoch = S.currentSessionEpoch;
        const keepAliveKey = "viewer_digitize_" + myEpoch;
        U.startBackgroundKeepAlive(keepAliveKey);
        U.setAntiExitGuard(true);

        const timeStartTotal = performance.now();
        let timeStageLap = timeStartTotal;

        const getLapTime = () => {
            const now = performance.now();
            const duration = ((now - timeStageLap) / 1000).toFixed(2);
            timeStageLap = now;
            return duration + "s";
        };

        const getTotalTime = () => ((performance.now() - timeStartTotal) / 1000).toFixed(2) + "s";

        console.log(`%c======================================================`, "color: #FFBA08; font-weight: bold;");
        console.log(`%c🚀 BẮT ĐẦU SỐ HÓA: "${uploadFileName}"`, "color: #FFBA08; font-size: 13px; font-weight: bold;");
        console.log(`%c======================================================`, "color: #FFBA08; font-weight: bold;");

        const loadingTitleEl = document.getElementById("loading-text");
        if (loadingTitleEl) loadingTitleEl.textContent = "DIGITIZING DOCUMENT";

        U.updateProcessProgress(Math.max(5, Math.round(S.currentLoaderPct)), "Đang chuẩn bị tài liệu...");

        const dlStartPct = Math.max(5, Math.round(S.currentLoaderPct));
        const dataSourcePromise = isLocalUpload
            ? localFileObj.arrayBuffer()
            : preloadedBuffer
              ? Promise.resolve(preloadedBuffer)
              : fetchPdfDirectOrFallback(fileId, (loaded, total) => {
                    if (myEpoch !== S.currentSessionEpoch || !total) return;
                    const dlPct = dlStartPct + Math.round((loaded / total) * Math.max(1, 20 - dlStartPct));
                    U.updateProcessProgress(Math.min(20, dlPct), "Đang chuẩn bị tài liệu...");
                });

        dataSourcePromise
            .then(async function (rawPdfData) {
                if (rawPdfData && rawPdfData.byteLength > MAX_DIGITIZE_BYTES) {
                    S.currentFileSizeMB = rawPdfData.byteLength / 1048576;
                    U.stopBackgroundKeepAlive(keepAliveKey);
                    U.setAntiExitGuard(false);
                    await loadPdfDirectWithoutOcr(fileId, localFileObj, rawPdfData);
                    return;
                }
                let canvas = null;
                let ctx = null;
                try {
                    const preservedPdfData = rawPdfData.slice(0);
                    const pdf = await pdfjsLib.getDocument({ data: rawPdfData }).promise;
                    const sourcePageCount = pdf.numPages;

                    console.log(
                        `%c[1/4] KHỞI TẠO XONG: Nạp thành công file nhị phân (${sourcePageCount} trang, ${(preservedPdfData.byteLength / 1048576).toFixed(2)} MB) ⏱ Thời gian: ${getLapTime()}`,
                        "color: #00e5ff; font-weight: bold;"
                    );

                    const manifest = { fileId: fileId, numPages: sourcePageCount, pages: [] };
                    canvas = document.createElement("canvas");
                    ctx = canvas.getContext("2d", { willReadFrequently: true });
                    const skippedBlankPages = new Set();

                    // GIAI ĐOẠN 2: Quét phụ lục bằng Vision API
                    U.updateProcessProgress(20, "Đang số hóa tài liệu...");
                    const isPlDoc = isPlAppendixDoc(uploadFileName, fileId);
                    const { appendixStartPage, appendixPages } = isPlDoc
                        ? await scanPlAppendixWithVision(pdf, ctx, canvas, skippedBlankPages)
                        : await scanAppendixWithVision(pdf, ctx, canvas, skippedBlankPages);
                    manifest.pages.push(...appendixPages);
                    manifest.appendixStartPage = appendixStartPage;
                    manifest.sourcePageCount = sourcePageCount;

                    const rotatedCount = appendixPages.filter((p) => p.rotation && p.rotation !== 0).length;
                    console.log(
                        `%c[2/4] AI XONG: Tìm thấy Phụ lục từ Trang ${appendixStartPage} (Đã xoay: ${rotatedCount} trang, Bỏ trắng: ${skippedBlankPages.size} trang) ⏱ Thời gian: ${getLapTime()}`,
                        "color: #69f0ae; font-weight: bold;"
                    );

                    // GIAI ĐOẠN 3: Xử lý phần thân theo môi trường và lọc trang trắng.
                    U.updateProcessProgress(45, "Đang xử lý tài liệu...");
                    const bodyPages = await collectContractBodyPages(pdf, ctx, canvas, skippedBlankPages, {
                        appendixStartPage,
                        appendixPages,
                        isPlDoc,
                        onPage: (pageNum) => {
                            if (pageNum % 5 === 0) {
                                const pct = 45 + Math.round((pageNum / Math.max(1, appendixStartPage - 1)) * 35);
                                U.updateProcessProgress(pct, "Đang xử lý tài liệu...");
                            }
                        }
                    });

                    manifest.pages.push(...bodyPages);
                    manifest.pages.sort((a, b) => a.pageNum - b.pageNum);

                    console.log(
                        `%c[3/4] XỬ LÝ THÂN HĐ XONG: (${bodyPages.length} trang) ⏱ Thời gian: ${getLapTime()}`,
                        "color: #ffd740; font-weight: bold;"
                    );

                    // GIAI ĐOẠN 4: Sửa trực tiếp trang trắng & góc xoay vào file PDF gốc trên Drive
                    const rotationMap = new Map();
                    manifest.pages.forEach((p) => {
                        if (p.rotation && p.rotation !== 0) rotationMap.set(p.pageNum, p.rotation);
                    });

                    const needsPhysicalFix = !isLocalUpload && (skippedBlankPages.size > 0 || rotationMap.size > 0);
                    let activePdf = pdf;
                    let activePdfBuffer = preservedPdfData;
                    let fixedOriginalOnDrive = false;

                    if (needsPhysicalFix) {
                        try {
                            U.updateProcessProgress(82, "Đang tối ưu tài liệu...");
                            const PDFLib = await ensurePdfLibLoaded();
                            const editDoc = await PDFLib.PDFDocument.load(preservedPdfData.slice(0), {
                                ignoreEncryption: true
                            });

                            rotationMap.forEach((extraRot, origPageNum) => {
                                const idx = origPageNum - 1;
                                if (idx >= 0 && idx < editDoc.getPageCount()) {
                                    const p = editDoc.getPage(idx);
                                    const curRot = p.getRotation().angle || 0;
                                    p.setRotation(PDFLib.degrees((curRot + extraRot) % 360));
                                }
                            });

                            const blankDesc = Array.from(skippedBlankPages).sort((a, b) => b - a);
                            blankDesc.forEach((origPageNum) => {
                                const idx = origPageNum - 1;
                                if (idx >= 0 && idx < editDoc.getPageCount() && editDoc.getPageCount() > 1) {
                                    editDoc.removePage(idx);
                                }
                            });

                            const cleanBytes = await editDoc.save();
                            const cleanBuffer = cleanBytes.buffer.slice(
                                cleanBytes.byteOffset,
                                cleanBytes.byteOffset + cleanBytes.byteLength
                            );

                            U.updateProcessProgress(86, "Đang lưu dữ liệu...");
                            fixedOriginalOnDrive = await overwriteOriginalPdfOnDrive(fileId, cleanBuffer);

                            if (fixedOriginalOnDrive) {
                                activePdfBuffer = cleanBuffer;
                                await ST.clearFilePageBitmaps(fileId);
                                await ST.saveLocalPdfBinary(fileId, cleanBuffer);
                                const newPdf = await pdfjsLib.getDocument({ data: cleanBuffer.slice(0) }).promise;
                                try {
                                    activePdf.destroy();
                                } catch (e) {}
                                activePdf = newPdf;
                            }
                        } catch (repairErr) {
                            console.warn("Không thể ghi đè file PDF sạch, dùng chế độ ánh xạ ảo dự phòng:", repairErr);
                            fixedOriginalOnDrive = false;
                        }
                    }

                    const cleanPages = [];
                    let cleanAppendixPage = -1;
                    const foundIdx = manifest.pages.findIndex((p) => p.pageNum >= appendixStartPage);
                    if (foundIdx !== -1) cleanAppendixPage = foundIdx + 1;

                    manifest.pages.forEach((p, idx) => {
                        cleanPages.push({
                            pageNum: idx + 1,
                            pdfPageNum: fixedOriginalOnDrive ? idx + 1 : p.pageNum,
                            width: p.width,
                            height: p.height,
                            rotation: fixedOriginalOnDrive ? 0 : p.rotation || 0,
                            textItems: p.textItems,
                            priceGrids: p.priceGrids
                        });
                    });

                    manifest.pages = cleanPages;
                    manifest.numPages = cleanPages.length;
                    manifest.appendixStartPage = cleanAppendixPage !== -1 ? cleanAppendixPage : cleanPages.length + 1;
                    manifest.mapsOriginalPdf = true;
                    manifest.pdfByteLength = activePdfBuffer.byteLength;
                    manifest.originalPdfCleanChecked = true;

                    if (needsPhysicalFix && !fixedOriginalOnDrive) {
                        manifest.pdfRepairFailed = true;
                    } else {
                        delete manifest.pdfRepairFailed;
                    }

                    U.updateProcessProgress(90, "Đang lưu dữ liệu...");
                    let finalDriveFileId = fileId;
                    let finalSizeStr = (activePdfBuffer.byteLength / (1024 * 1024)).toFixed(2) + " MB";

                    const compressedPayload = await ST.compressManifest(manifest);
                    await saveDriveCacheAdaptive(finalDriveFileId, uploadFileName, compressedPayload);

                    ST.putSessionCache(finalDriveFileId, manifest);
                    await ST.saveLocalManifest(finalDriveFileId, manifest);

                    U.updateProcessProgress(96, "Đang hoàn tất...");
                    if (cleanPages.length >= 1) {
                        const firstPdfPageNum = cleanPages[0].pdfPageNum || 1;
                        const page1 = await activePdf.getPage(firstPdfPageNum);
                        const rawDpr = window.devicePixelRatio || 1;
                        const sharpFactor = Math.max(rawDpr, 2.0);
                        const effectiveScale = Math.min(S.cachedRenderScale * sharpFactor, 2.0);
                        const effectiveRot1 = (page1.rotate + (cleanPages[0].rotation || 0)) % 360;
                        const vp = page1.getViewport({ scale: effectiveScale, rotation: effectiveRot1 });

                        const bCanvas = document.createElement("canvas");
                        bCanvas.width = Math.floor(vp.width);
                        bCanvas.height = Math.floor(vp.height);
                        const bCtx = bCanvas.getContext("2d");
                        bCtx.fillStyle = "#ffffff";
                        bCtx.fillRect(0, 0, bCanvas.width, bCanvas.height);
                        await page1.render({ canvasContext: bCtx, viewport: vp, intent: "display" }).promise;
                        page1.cleanup();
                        await ST.savePageBitmap(finalDriveFileId, firstPdfPageNum, S.cachedRenderScale, bCanvas);
                        bCanvas.width = 0;
                        bCanvas.height = 0;
                    }

                    // Bug fix: kiểm tra epoch trước khi gán currentPdfDoc để tránh race condition khi user switch file
                    if (myEpoch !== S.currentSessionEpoch) {
                        try {
                            activePdf.destroy();
                        } catch (e) {}
                        throw new Error("ABORTED");
                    }
                    if (S.currentPdfDoc && S.currentPdfDoc !== activePdf) {
                        try {
                            S.currentPdfDoc.destroy();
                        } catch (e) {}
                    }
                    S.currentPdfDoc = activePdf;

                    console.log(
                        `%c[4/4] LƯU DRIVE & CACHE 100% XONG: Dung lượng ${finalSizeStr} ⏱ Thời gian: ${getLapTime()}`,
                        "color: #e040fb; font-weight: bold;"
                    );

                    U.updateProcessProgress(100, "Số hóa hoàn tất", true);

                    if (typeof window.markScanFileDigitized_PL === "function") {
                        window.markScanFileDigitized_PL(finalDriveFileId);
                    }

                    if (
                        !isLocalUpload &&
                        !isPdgFile(uploadFileName) &&
                        BV.pl01Index &&
                        typeof BV.pl01Index.sync === "function"
                    ) {
                        setTimeout(() => BV.pl01Index.sync(true), 300);
                    }

                    if (myEpoch === S.currentSessionEpoch) {
                        S.currentManifest = manifest;
                        await BV.ui.renderSlicedDocument();
                        if (BV.ui.applyPl01SearchContextIfAny) {
                            await BV.ui.applyPl01SearchContextIfAny();
                        }
                    }

                    const listBlank = Array.from(skippedBlankPages).sort((a, b) => a - b);
                    const listRotated = appendixPages
                        .filter((p) => p.rotation && p.rotation !== 0)
                        .map((p) => `Trang ${p.pageNum} (xoay ${p.rotation}°)`);

                    console.log(
                        `%c======================================================`,
                        "color: #00e676; font-weight: bold;"
                    );
                    console.log(
                        `%c✔ TOÀN BỘ TIẾN TRÌNH HOÀN THÀNH XUẤT SẮC TRONG: ${getTotalTime()}`,
                        "color: #00e676; font-size: 14px; font-weight: bold;"
                    );
                    console.log(
                        `%c======================================================`,
                        "color: #00e676; font-weight: bold;"
                    );
                    console.table({
                        "Tên tài liệu": uploadFileName,
                        "Tổng thời gian": getTotalTime(),
                        "Tổng số trang gốc": sourcePageCount + " trang",
                        "Tổng số trang sạch (sau xử lý)": cleanPages.length + " trang",
                        "Các trang trắng đã loại bỏ": listBlank.length > 0 ? listBlank.join(", ") : "Không có",
                        "Các trang phụ lục đã xoay ngang": listRotated.length > 0 ? listRotated.join(", ") : "Không có",
                        "Đã sửa trực tiếp file gốc Drive": fixedOriginalOnDrive
                            ? "Có"
                            : "Không (không cần hoặc không đủ quyền)",
                        "Dung lượng bản PDF sạch": finalSizeStr,
                        "Drive File ID": finalDriveFileId
                    });
                } catch (err) {
                    U.setAntiExitGuard(false);
                    U.hideLoading();
                    U.updateProcessProgress(0, "Số hóa thất bại", false, true);
                    console.error(
                        `%c❌ LỖI TRONG TIẾN TRÌNH: ${err.message}`,
                        "color: #ff1744; font-size: 13px; font-weight: bold;",
                        err
                    );
                } finally {
                    U.stopBackgroundKeepAlive(keepAliveKey);
                    if (canvas) {
                        canvas.width = 0;
                        canvas.height = 0;
                    }
                }
            })
            .catch(function (err) {
                U.stopBackgroundKeepAlive(keepAliveKey);
                U.setAntiExitGuard(false);
                U.hideLoading();
                console.error(`%c❌ LỖI TẢI NHỊ PHÂN: ${err.message}`, "color: #ff1744; font-weight: bold;", err);

                const vp = document.getElementById("viewport-container");
                if (vp) {
                    vp.style.visibility = "visible";
                    vp.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; width: 100%; text-align: center; padding: 30px; box-sizing: border-box;">
              <i class="bi bi-file-earmark-x" style="font-size: 55px; color: #ff4d4d; margin-bottom: 15px; opacity: 0.85;"></i>
              <h4 style="color: #ff4d4d; font-size: 15px; font-weight: bold; margin: 0 0 10px 0; text-transform: uppercase;">KHÔNG THỂ MỞ TỆP TIN</h4>
              <p style="color: #95A1AF; font-size: 12px; line-height: 1.6; max-width: 450px; margin: 0 0 20px 0;">
                Tệp có thể đã bị xóa trên Google Drive hoặc tài khoản không có quyền truy cập.<br>
                <span style="color: #FFBA08; font-family: monospace; font-size: 11px;">(${err.message || "Lỗi tải tệp"})</span>
              </p>
              <button type="button" class="prv-btn" onclick="window.BconsViewer.loadFile('${fileId}', '${(uploadFileName || "").replace(/'/g, "\\'")}')" style="padding: 6px 16px; font-size: 12px;">
                <i class="bi bi-arrow-clockwise" style="margin-right: 6px;"></i> THỬ LẠI
              </button>
            </div>
          `;
                }
                if (typeof showToast_PL === "function") {
                    showToast_PL("⚠️ Không thể tải file: " + err.message, "error");
                } else {
                    alert("Lỗi tải PDF: " + err.message);
                }
            });
    }

    function isPdgFile(fileName) {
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

    function isPlFile(fileName) {
        if (!fileName) return false;
        const clean = String(fileName).toLowerCase();
        return /(^|[^a-z0-9])pl(\d+)?([^a-z0-9]|$)|phu\s*luc|phụ\s*lục/i.test(clean);
    }

    function parseItemNumericValue(item) {
        if (!item) return 0;
        if (typeof item.numericValue === "number" && !isNaN(item.numericValue)) return item.numericValue;
        const parts = String(item.display || "").split(/\s*\|\s*/);
        const rawLast = (parts[parts.length - 1] || item.valueK || item.c || "").toString();
        const lastPart = rawLast
            .trim()
            .replace(/[.,]/g, "")
            .replace(/đ/gi, "")
            .replace(/vnd/gi, "")
            .replace(/\s+/g, "");
        return /^-?\d+$/.test(lastPart) ? parseInt(lastPart, 10) : 0;
    }

    function findPlSystemItem(fileId = "", maHD = "") {
        const rows =
            typeof SYSTEM_DATA !== "undefined" && SYSTEM_DATA && SYSTEM_DATA.pl && Array.isArray(SYSTEM_DATA.pl.field0)
                ? SYSTEM_DATA.pl.field0
                : [];
        if (rows.length === 0) return null;

        const targetMa = String(maHD || "")
            .trim()
            .toUpperCase();
        if (targetMa) {
            const byMa = rows.find((it) => {
                const code = String(it.maHD || (it.display || "").split(" | ")[0] || "")
                    .trim()
                    .toUpperCase();
                return code === targetMa;
            });
            if (byMa) return byMa;
        }

        const targetId = String(fileId || "").trim();
        if (targetId) {
            return rows.find((it) => String(it.scanId || "").includes(targetId + "|")) || null;
        }
        return null;
    }

    function isPlAppendixDoc(fileName, fileId = "", maHD = "") {
        if (isPdgFile(fileName)) return false;
        const targetMa = String(maHD || "").trim();
        if (/^PL\d+/i.test(targetMa)) return true;
        const item = findPlSystemItem(fileId, targetMa);
        if (item) {
            const itemMa = String(item.maHD || (item.display || "").split(" | ")[0] || "").trim();
            return /^PL\d+/i.test(itemMa);
        }
        return isPlFile(fileName);
    }

    function shouldDigitizeDoc(fileName, fileId = "", maHD = "") {
        if (!fileName || !/\.pdf$/i.test(fileName)) return false;
        if (isPdgFile(fileName)) return false;
        if (fileId && S.currentFileId === fileId) {
            const curBytes =
                S.currentManifest?.pdfByteLength || (S.currentFileSizeMB > 0 ? S.currentFileSizeMB * 1048576 : 0);
            if (curBytes > MAX_DIGITIZE_BYTES) return false;
        }
        if (isPlAppendixDoc(fileName, fileId, maHD)) {
            const item = findPlSystemItem(fileId, maHD);
            return Boolean(item && parseItemNumericValue(item) !== 0);
        }
        return true;
    }

    async function loadPdfDirectWithoutOcr(fileId, localFileObj = null, preloadedBuffer = null) {
        const myEpoch = S.currentSessionEpoch;
        try {
            const ramCached = ST.getSessionCache(fileId);
            if (ramCached) {
                S.currentManifest = ramCached;
                if (S.transitionWaitPromise) await S.transitionWaitPromise;
                if (myEpoch !== S.currentSessionEpoch) return;
                await BV.ui.renderSlicedDocument();
                U.hideLoading();
                return;
            }
            const localCached = await ST.getLocalManifest(fileId);
            if (localCached) {
                ST.putSessionCache(fileId, localCached);
                S.currentManifest = localCached;
                if (S.transitionWaitPromise) await S.transitionWaitPromise;
                if (myEpoch !== S.currentSessionEpoch) return;
                await BV.ui.renderSlicedDocument();
                U.hideLoading();
                return;
            }

            U.startSoftProgress(0, 25, 0.035);
            let streamStartPct = null;
            const rawPdfData = preloadedBuffer
                ? preloadedBuffer
                : localFileObj
                  ? await localFileObj.arrayBuffer()
                  : await fetchPdfDirectOrFallback(fileId, (loaded, total) => {
                        if (myEpoch !== S.currentSessionEpoch) return;
                        U.stopSoftProgress();
                        if (streamStartPct === null) streamStartPct = S.currentLoaderPct;
                        const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
                        const pct = streamStartPct + ratio * (95 - streamStartPct);
                        if (pct > S.currentLoaderPct) U.updateLoaderProgress(pct);
                    });
            U.stopSoftProgress();
            U.updateLoaderProgress(96);

            if (S.transitionWaitPromise) await S.transitionWaitPromise;
            if (myEpoch !== S.currentSessionEpoch) return;

            S.currentFileSizeMB = rawPdfData.byteLength / 1048576;
            const preservedPdfData = rawPdfData.slice(0);
            const pdf = await pdfjsLib.getDocument({ data: rawPdfData }).promise;
            S.currentPdfDoc = pdf;

            const manifest = {
                fileId: fileId,
                numPages: pdf.numPages,
                appendixStartPage: pdf.numPages + 1,
                pdfByteLength: preservedPdfData.byteLength,
                pages: []
            };

            for (let pNum = 1; pNum <= pdf.numPages; pNum++) {
                const page = await pdf.getPage(pNum);
                const vp = page.getViewport({ scale: 1.0 });

                let textItems = [];
                try {
                    const tc = await page.getTextContent();
                    if (tc && tc.items) {
                        textItems = tc.items
                            .map((it) => [
                                (it.str || "").trim(),
                                U.round1(it.transform[4]),
                                U.round1(it.transform[5]),
                                U.round1(it.width),
                                U.round1(it.height)
                            ])
                            .filter((it) => it[0].length > 0);
                    }
                } catch (tcErr) {}

                manifest.pages.push({
                    pageNum: pNum,
                    pdfPageNum: pNum,
                    width: U.round1(vp.width),
                    height: U.round1(vp.height),
                    rotation: 0,
                    textItems: textItems
                });
                page.cleanup();
            }

            if (myEpoch !== S.currentSessionEpoch) return;

            ST.putSessionCache(fileId, manifest);
            ST.saveLocalManifest(fileId, manifest);
            ST.saveLocalPdfBinary(fileId, preservedPdfData);

            S.currentManifest = manifest;
            await BV.ui.renderSlicedDocument();
            U.hideLoading();

            console.log(
                `%c⚡ [DIRECT VIEW] Đã mở trực tiếp (không số hóa): "${S.currentFileName}" (${pdf.numPages} trang)`,
                "color: #00BCD4; font-weight: bold;"
            );
        } catch (err) {
            U.hideLoading();
            console.error("Lỗi mở trực tiếp PDF:", err);
            if (myEpoch === S.currentSessionEpoch) {
                const vp = document.getElementById("viewport-container");
                if (vp) {
                    vp.style.visibility = "visible";
                    vp.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; width: 100%; text-align: center; padding: 30px; box-sizing: border-box;">
              <i class="bi bi-file-earmark-x" style="font-size: 55px; color: #ff4d4d; margin-bottom: 15px;"></i>
              <h4 style="color: #ff4d4d; font-size: 15px; font-weight: bold; margin: 0 0 10px 0;">KHÔNG THỂ MỞ TỆP TIN</h4>
              <p style="color: #95A1AF; font-size: 12px; margin: 0 0 20px 0;">${err.message || "Lỗi tải tệp"}</p>
            </div>
          `;
                }
            }
        }
    }

    async function loadFile(fileId, fileName, sizeMB, pl01Context = null, freshManifest = null) {
        if (!freshManifest && S.currentFileId === fileId && S.currentManifest?.fileId === fileId && S.isDocumentReady) {
            S.pendingPl01Context = pl01Context || null;
            if (BV.ui.applyPl01SearchContextIfAny) await BV.ui.applyPl01SearchContextIfAny();
            return;
        }

        SR.setSearchBoxEnabled(false);

        BV.ui.setupSearchFaviconNote();
        BV.ui.setupHandToolPanning();
        BV.ui.setupCtrlWheelZoom();
        BV.ui.setupTouchPinchZoom();
        BV.ui.setupSmartClipboardCopy();

        S.activePdfPreloadPromise = null;
        S.currentSessionEpoch++;
        const myEpoch = S.currentSessionEpoch;

        if (S.activeFetchAbortController) {
            S.activeFetchAbortController.abort();
            S.activeFetchAbortController = null;
        }
        S.activeFetchAbortController = new AbortController();

        if (S.currentPdfDoc) {
            S.currentPdfDoc.destroy();
            S.currentPdfDoc = null;
        }

        S.currentManifest = null;
        S.currentFileId = fileId;
        S.currentFileName = fileName || "Document.pdf";
        S.currentFileSizeMB = sizeMB !== undefined ? sizeMB : 0;
        S.currentScale = 1.0;
        S.pendingPl01Context = pl01Context || null;
        S.activePl01Context = null;

        BV.ui.resetPl01VariantsUI?.(true);

        const fnEl = document.getElementById("preview-file-name") || document.getElementById("prv-file-name");
        if (fnEl) fnEl.textContent = S.currentFileName;

        SR.clearSearchState();
        const searchInp = document.getElementById("ai-search-input");
        if (searchInp) searchInp.value = S.pendingPl01Context?.rawQuery || "";
        const inp = document.getElementById("jump-page-input");
        if (inp) inp.value = "1";

        const vp = document.getElementById("viewport-container");
        if (vp) {
            vp.querySelectorAll("canvas").forEach((c) => {
                c.width = 0;
                c.height = 0;
                delete c.dataset.renderedScale;
            });
            vp.style.visibility = "hidden";
            vp.innerHTML = "";
        }
        const pageInd = document.getElementById("page-indicator");
        if (pageInd) pageInd.style.display = "none";

        const isDirectDoc = !shouldDigitizeDoc(S.currentFileName, fileId);

        let cachedManifest = freshManifest || ST.getSessionCache(fileId);
        if (cachedManifest?.fileId !== fileId) {
            const localManifest = await ST.getLocalManifest(fileId);
            if (myEpoch !== S.currentSessionEpoch) return;
            cachedManifest = localManifest?.fileId === fileId ? localManifest : null;
            if (cachedManifest) ST.putSessionCache(fileId, cachedManifest);
        }

        if (
            !isDirectDoc &&
            cachedManifest &&
            !cachedManifest.originalPdfCleanChecked &&
            !cachedManifest.mapsOriginalPdf &&
            isPlAppendixDoc(S.currentFileName, fileId)
        ) {
            cachedManifest = null;
            delete S.SESSION_MANIFEST_CACHE[fileId];
            await ST.deleteLocalManifest(fileId).catch(() => {});
            if (myEpoch !== S.currentSessionEpoch) return;
        }

        if (freshManifest) {
            ST.putSessionCache(fileId, freshManifest);
            await Promise.all([ST.deleteLocalPdfBinary(fileId), ST.clearFilePageBitmaps(fileId)]);
            if (myEpoch !== S.currentSessionEpoch) return;
        } else if (
            typeof IS_LOCAL_DEV !== "undefined" &&
            IS_LOCAL_DEV &&
            !isDirectDoc &&
            cachedManifest?.pdfByteLength
        ) {
            // Kiểm tra bản trên Drive TEST trước khi dùng PDF và ảnh trang trong cache.
            let driveSize = 0;
            try {
                driveSize = (await fetchDriveMetaDirect(fileId)).size;
            } catch (error) {
                if (error.name === "AbortError" || myEpoch !== S.currentSessionEpoch) return;
                const remote = await fetchDriveCacheAdaptive(fileId, S.currentFileName).catch(() => null);
                driveSize = remote?.manifest?.pdfByteLength;
            }
            if (myEpoch !== S.currentSessionEpoch) return;
            if (driveSize && driveSize !== cachedManifest.pdfByteLength) {
                cachedManifest = null;
                delete S.SESSION_MANIFEST_CACHE[fileId];
                await Promise.all([
                    ST.deleteLocalManifest(fileId),
                    ST.deleteLocalPdfBinary(fileId),
                    ST.clearFilePageBitmaps(fileId)
                ]);
                if (myEpoch !== S.currentSessionEpoch) return;
            }
        }

        if (cachedManifest) {
            S.currentManifest = cachedManifest;
            if (!isDirectDoc && typeof window.markScanFileDigitized_PL === "function") {
                window.markScanFileDigitized_PL(fileId);
            }

            const firstPdfPage =
                cachedManifest.pages && cachedManifest.pages[0] ? cachedManifest.pages[0].pdfPageNum || 1 : 1;
            const [hasBin, firstPageBmp] = await Promise.all([
                ST.getLocalPdfBinary(fileId).catch(() => null),
                ST.getPageBitmap(fileId, firstPdfPage, 1.0).catch(() => null)
            ]);
            if (myEpoch !== S.currentSessionEpoch) return;

            const currentBin =
                hasBin && (!cachedManifest.pdfByteLength || hasBin.byteLength === cachedManifest.pdfByteLength);
            const binPromise = currentBin ? Promise.resolve(hasBin) : null;

            try {
                if (firstPageBmp && currentBin) {
                    if (S.isPanelTransitioning) {
                        U.showLoading("LOADING DOCUMENT", 85);
                    }
                    // Nạp PDF ngầm ở nền trong lúc hiển thị tức thì trang 1 từ Bitmap Cache
                    ensurePdfPreloaded(fileId, 95, true, binPromise).catch(() => {});
                    if (S.transitionWaitPromise) {
                        await S.transitionWaitPromise;
                        if (myEpoch !== S.currentSessionEpoch) return;
                    }
                    await BV.ui.renderSlicedDocument();
                    if (BV.ui.applyPl01SearchContextIfAny) {
                        await BV.ui.applyPl01SearchContextIfAny();
                    }
                } else {
                    if (firstPageBmp) await ST.clearFilePageBitmaps(fileId);
                    if (myEpoch !== S.currentSessionEpoch) return;
                    if (!currentBin || S.isPanelTransitioning) {
                        U.showLoading("LOADING DOCUMENT", currentBin ? 80 : 5);
                    }
                    await ensurePdfPreloaded(fileId, 95, true, binPromise);
                    await BV.ui.renderSlicedDocument();
                    if (BV.ui.applyPl01SearchContextIfAny) {
                        await BV.ui.applyPl01SearchContextIfAny();
                    }
                }
            } catch (e) {
                if (e.message !== "ABORTED" && e.message !== "REPAIR_OLD_MANIFEST") {
                    U.hideLoading();
                    if (vp) {
                        vp.style.visibility = "visible";
                        vp.innerHTML = `
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; width: 100%; text-align: center; padding: 30px; box-sizing: border-box;">
                <i class="bi bi-file-earmark-x" style="font-size: 55px; color: #ff4d4d; margin-bottom: 15px;"></i>
                <h4 style="color: #ff4d4d; font-size: 15px; font-weight: bold; margin: 0 0 10px 0;">KHÔNG THỂ MỞ TỆP TIN</h4>
                <p style="color: #95A1AF; font-size: 12px; margin: 0;">${e.message || "Lỗi tải tệp"}</p>
              </div>
            `;
                    }
                }
            }
            return;
        }

        U.showLoading("LOADING DOCUMENT", 0);

        if (isDirectDoc) {
            await loadPdfDirectWithoutOcr(fileId);
            return;
        }

        U.startSoftProgress(0, 12, 0.035);
        checkDriveCacheWithRetry(fileId, S.currentFileName, 1);
    }

    async function prepareDigitizedUploadPdf(
        fileObj,
        onProgress,
        preloadedBuffer = null,
        targetMaHD = "",
        signal = null
    ) {
        const report = (pct, label) => {
            if (typeof onProgress === "function") onProgress(pct, label);
        };

        throwIfAborted(signal);
        const timeStart = performance.now();
        report(5, "READING PDF...");

        const rawPdfData = preloadedBuffer ? preloadedBuffer.slice(0) : await fileObj.arrayBuffer();
        throwIfAborted(signal);
        const preservedPdfData = rawPdfData.slice(0);

        let pdf = null;
        let canvas = null;
        try {
            pdf = await pdfjsLib.getDocument({ data: rawPdfData }).promise;
            throwIfAborted(signal);
            const sourcePageCount = pdf.numPages;

            const manifest = { fileId: "", numPages: sourcePageCount, pages: [] };
            canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            const skippedBlankPages = new Set();

            // 1. Quét Phụ lục bằng Cloud Vision
            report(15, "DIGITIZING FILE SCAN...");
            const isPlDoc = isPlAppendixDoc(fileObj && fileObj.name, "", targetMaHD);
            const onScanPct = (scanPct) => {
                const mapped = 15 + Math.round(((scanPct - 20) / 22) * 35);
                report(Math.max(15, Math.min(50, mapped)), "DIGITIZING FILE SCAN...");
            };
            const { appendixStartPage, appendixPages } = isPlDoc
                ? await scanPlAppendixWithVision(pdf, ctx, canvas, skippedBlankPages, onScanPct, signal)
                : await scanAppendixWithVision(pdf, ctx, canvas, skippedBlankPages, onScanPct, signal);

            throwIfAborted(signal);
            manifest.pages.push(...appendixPages);
            manifest.appendixStartPage = appendixStartPage;
            manifest.sourcePageCount = sourcePageCount;

            // 2. Xử lý phần thân theo môi trường và lọc trang trắng.
            report(52, "SCANNING CONTRACT PAGES...");
            const bodyPages = await collectContractBodyPages(pdf, ctx, canvas, skippedBlankPages, {
                appendixStartPage,
                appendixPages,
                isPlDoc,
                signal,
                onPage: (pageNum) => {
                    if (pageNum % 4 === 0) {
                        const pct = 52 + Math.round((pageNum / Math.max(1, appendixStartPage - 1)) * 18);
                        report(Math.min(70, pct), "SCANNING CONTRACT PAGES...");
                    }
                }
            });

            manifest.pages.push(...bodyPages);
            manifest.pages.sort((a, b) => a.pageNum - b.pageNum);

            // 3. Làm sạch trang trắng & xoay thẳng ngay trên bộ nhớ trước khi upload 1 lần duy nhất
            const rotationMap = new Map();
            manifest.pages.forEach((p) => {
                if (p.rotation && p.rotation !== 0) rotationMap.set(p.pageNum, p.rotation);
            });

            const needsPhysicalFix = skippedBlankPages.size > 0 || rotationMap.size > 0;
            let finalPdfBuffer = preservedPdfData;
            let fixedPhysical = false;

            if (needsPhysicalFix) {
                throwIfAborted(signal);
                try {
                    report(72, "OPTIMIZING PDF...");
                    const PDFLib = await ensurePdfLibLoaded();
                    const editDoc = await PDFLib.PDFDocument.load(preservedPdfData.slice(0), {
                        ignoreEncryption: true
                    });

                    rotationMap.forEach((extraRot, origPageNum) => {
                        const idx = origPageNum - 1;
                        if (idx >= 0 && idx < editDoc.getPageCount()) {
                            const p = editDoc.getPage(idx);
                            const curRot = p.getRotation().angle || 0;
                            p.setRotation(PDFLib.degrees((curRot + extraRot) % 360));
                        }
                    });

                    const blankDesc = Array.from(skippedBlankPages).sort((a, b) => b - a);
                    blankDesc.forEach((origPageNum) => {
                        const idx = origPageNum - 1;
                        if (idx >= 0 && idx < editDoc.getPageCount() && editDoc.getPageCount() > 1) {
                            editDoc.removePage(idx);
                        }
                    });

                    const cleanBytes = await editDoc.save();
                    finalPdfBuffer = cleanBytes.buffer.slice(
                        cleanBytes.byteOffset,
                        cleanBytes.byteOffset + cleanBytes.byteLength
                    );
                    fixedPhysical = true;
                } catch (optErr) {
                    console.warn("[Upload Digitize] Không thể sửa PDF cục bộ, dùng ánh xạ ảo:", optErr);
                    fixedPhysical = false;
                }
            }

            const cleanPages = [];
            let cleanAppendixPage = -1;
            const foundIdx = manifest.pages.findIndex((p) => p.pageNum >= appendixStartPage);
            if (foundIdx !== -1) cleanAppendixPage = foundIdx + 1;

            manifest.pages.forEach((p, idx) => {
                cleanPages.push({
                    pageNum: idx + 1,
                    pdfPageNum: fixedPhysical ? idx + 1 : p.pageNum,
                    width: p.width,
                    height: p.height,
                    rotation: fixedPhysical ? 0 : p.rotation || 0,
                    textItems: p.textItems,
                    priceGrids: p.priceGrids
                });
            });

            manifest.pages = cleanPages;
            manifest.numPages = cleanPages.length;
            manifest.appendixStartPage = cleanAppendixPage !== -1 ? cleanAppendixPage : cleanPages.length + 1;
            manifest.mapsOriginalPdf = true;
            manifest.pdfByteLength = finalPdfBuffer.byteLength;
            manifest.originalPdfCleanChecked = true;

            report(78, "PREPARING UPLOAD...");
            const base64Data = arrayBufferToBase64(finalPdfBuffer);
            const dur = ((performance.now() - timeStart) / 1000).toFixed(2);
            console.log(
                `%c⚡ [UPLOAD DIGITIZE] Đã số hóa xong "${fileObj.name}" (${sourcePageCount} -> ${cleanPages.length} trang) trong ${dur}s`,
                "color: #00e676; font-weight: bold;"
            );

            return { pdfBuffer: finalPdfBuffer, manifest, base64Data };
        } finally {
            if (canvas) {
                canvas.width = 0;
                canvas.height = 0;
            }
            if (pdf) {
                try {
                    pdf.destroy();
                } catch (e) {}
            }
        }
    }

    async function commitDigitizedUploadCache(fileId, fileName, manifest, pdfBuffer) {
        if (!fileId || !manifest) return false;
        manifest.fileId = fileId;

        const compressedPayload = await ST.compressManifest(manifest);
        await saveDriveCacheAdaptive(fileId, fileName, compressedPayload);

        ST.putSessionCache(fileId, manifest);
        await ST.saveLocalManifest(fileId, manifest);
        if (pdfBuffer) {
            await ST.saveLocalPdfBinary(fileId, pdfBuffer);
        }

        if (typeof window.markScanFileDigitized_PL === "function") {
            window.markScanFileDigitized_PL(fileId);
        }

        if (BV.pl01Index && typeof BV.pl01Index.sync === "function") {
            setTimeout(() => BV.pl01Index.sync(true), 300);
        }
        return true;
    }

    BV.pipeline = {
        getPreviewSearchGrids,
        getDriveTokenAsync,
        invalidateDriveToken,
        clearKnownJsonId,
        fetchPdfDirectOrFallback,
        processAndOptimizeFileJIT,
        prepareDigitizedUploadPdf,
        commitDigitizedUploadCache,
        ensurePdfPreloaded,
        isPdgFile,
        shouldDigitizeDoc,
        syncDigitizedCache,
        loadFile
    };
})();
