// =========================================================================
// BCONS DOCUMENT VIEWER - MODULE 1/4: STATE, STORAGE, GZIP & PROGRESS UI
// =========================================================================

(() => {
    if (typeof pdfjsLib !== "undefined" && pdfjsLib.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }

    const BV = (window.__BconsViewer = window.__BconsViewer || {});

    // =========================================================================
    // CẤU HÌNH & CẦU NỐI BACKEND BCONS-VIEWER (CLOUD VISION AI)
    // =========================================================================
    const GAS_WEB_APP_URL =
        "https://script.google.com/macros/s/AKfycbwlhByeOZIdDs4dIpioMo4e-2On3ad317kjoFMobpPiNUjtYi3o8Aa_jCXuoUWRucVJ/exec";

    function createGasBridge(onSuccess, onFailure) {
        return new Proxy(
            {},
            {
                get: function (_, prop) {
                    if (prop === "withSuccessHandler") {
                        return function (fn) {
                            return createGasBridge(fn, onFailure);
                        };
                    }
                    if (prop === "withFailureHandler") {
                        return function (fn) {
                            return createGasBridge(onSuccess, fn);
                        };
                    }
                    return function (...args) {
                        const payload = args.length === 1 ? args[0] : args;
                        callBackend(prop, payload)
                            .then((data) => {
                                if (onSuccess) onSuccess(data);
                            })
                            .catch((err) => {
                                if (onFailure) onFailure(err);
                            });
                    };
                }
            }
        );
    }

    const googleScriptRun =
        typeof window.google !== "undefined" && window.google.script && window.google.script.run
            ? window.google.script.run
            : createGasBridge(null, null);

    // =========================================================================
    // HẰNG SỐ & STATE DÙNG CHUNG CHO TOÀN BỘ VIEWER
    // =========================================================================
    const DB_NAME = IS_LOCAL_DEV ? "Bcons_Prv_Cache_DB_DEV" : "Bcons_Prv_Cache_DB";
    const PAGE_STORE = "page_bitmaps";
    const PDF_STORE = "pdf_binaries";
    const STORE_NAME = "manifests_v13_vision";
    const PL01_INDEX_STORE = "pl01_indexes";
    const MAX_LOCAL_FILES = 15;
    const MAX_RAM_FILES = 10;

    const S = (BV.state = {
        LARGE_FILE_THRESHOLD_MB: 6.0,
        currentManifest: null,
        currentFileId: null,
        currentScale: 1.0,
        baseFitScale: 1.0,
        isDragging: false,
        startX: 0,
        startY: 0,
        scrollLeftStart: 0,
        scrollTopStart: 0,

        searchResults: [],
        currentMatchIndex: -1,
        pageObserver: null,
        lastSearchedQuery: "",
        currentFileSizeMB: 0,

        dbPromise: null,
        cachedRenderScale: 1,
        SESSION_LRU_KEYS: [],
        SESSION_MANIFEST_CACHE: {},

        currentSessionEpoch: 0,
        activeFetchAbortController: null,
        currentFileName: "",
        cachedDriveToken: null,
        driveTokenExpiresAt: 0,
        currentTargetFolderId: "1qK7-AXau_htyfxhmllXLCp2w0dkb6d40",

        currentPdfDoc: null,
        pdfLoadPromise: null,

        isZooming: false,
        scrollLock: false,
        zoomDebounceTimer: null,
        sharpenToken: 0,
        jumpToken: 0,
        activeRenderTasks: new Map(),

        bgAudioCtx: null,
        bgSourceNode: null,
        softProgressTimer: null,
        currentLoaderPct: 0,
        AUTO_REPAIR_ATTEMPTED: new Set(),
        transitionWaitPromise: Promise.resolve(),
        isPanelTransitioning: false,
        isDocumentReady: false
    });

    BV.googleScriptRun = googleScriptRun;

    // =========================================================================
    // TIỆN ÍCH CƠ BẢN & RAM LRU CACHE
    // =========================================================================
    function isConstrainedMobile() {
        if (typeof window === "undefined") return false;
        const coarse = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
        const narrow = (window.innerWidth || 0) > 0 && window.innerWidth <= 960;
        return coarse || narrow;
    }

    function scalesEqual(a, b) {
        return Math.abs(Number(a) - Number(b)) < 0.004;
    }

    function round1(num) {
        return Math.round(num * 10) / 10;
    }

    function putSessionCache(fileId, manifest) {
        if (!fileId || !manifest) return;
        const idx = S.SESSION_LRU_KEYS.indexOf(fileId);
        if (idx !== -1) S.SESSION_LRU_KEYS.splice(idx, 1);
        S.SESSION_LRU_KEYS.unshift(fileId);
        S.SESSION_MANIFEST_CACHE[fileId] = manifest;

        const maxRamFiles = isConstrainedMobile() ? 2 : MAX_RAM_FILES;
        while (S.SESSION_LRU_KEYS.length > maxRamFiles) {
            const evictedId = S.SESSION_LRU_KEYS.pop();
            if (evictedId && evictedId !== S.currentFileId) {
                delete S.SESSION_MANIFEST_CACHE[evictedId];
                console.log(
                    `%c🧹 [LRU CACHE] Giải phóng RAM file: ${evictedId} (Đã có IndexedDB sao lưu)`,
                    "color: #78909c;"
                );
            }
        }
    }

    function getSessionCache(fileId) {
        if (!S.SESSION_MANIFEST_CACHE[fileId]) return null;
        const idx = S.SESSION_LRU_KEYS.indexOf(fileId);
        if (idx !== -1) {
            S.SESSION_LRU_KEYS.splice(idx, 1);
            S.SESSION_LRU_KEYS.unshift(fileId);
        }
        return S.SESSION_MANIFEST_CACHE[fileId];
    }

    // =========================================================================
    // INDEXEDDB STORAGE (MANIFEST + PDF BINARY + PAGE BITMAPS)
    // =========================================================================
    function openDB() {
        if (S.dbPromise) return S.dbPromise;
        S.dbPromise = new Promise(function (resolve, reject) {
            const req = indexedDB.open(DB_NAME, 14);
            req.onupgradeneeded = function (e) {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: "fileId" });
                }
                if (!db.objectStoreNames.contains(PDF_STORE)) {
                    db.createObjectStore(PDF_STORE);
                }
                if (!db.objectStoreNames.contains(PAGE_STORE)) {
                    db.createObjectStore(PAGE_STORE);
                }
                if (!db.objectStoreNames.contains(PL01_INDEX_STORE)) {
                    db.createObjectStore(PL01_INDEX_STORE, { keyPath: "year" });
                }
            };
            req.onsuccess = function () {
                resolve(req.result);
            };
            req.onerror = function () {
                S.dbPromise = null;
                reject(req.error);
            };
            req.onblocked = function () {
                console.warn("IndexedDB blocked: Vui lòng đóng các tab khác đang mở ứng dụng.");
            };
        });
        return S.dbPromise;
    }

    function bitmapKey(fileId, pdfPage, scale, fitScale) {
        const f = Math.round(Number(fitScale || S.baseFitScale || 1) * 100);
        return fileId + "|" + pdfPage + "|" + Math.round(Number(scale) * 100) + "|" + f;
    }

    function idbGet(storeName, key) {
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(storeName, "readonly");
                    const req = tx.objectStore(storeName).get(key);
                    req.onsuccess = function () {
                        resolve(req.result == null ? null : req.result);
                    };
                    req.onerror = function () {
                        resolve(null);
                    };
                });
            })
            .catch(function () {
                return null;
            });
    }

    function getLocalPdfBinary(fileId) {
        if (!fileId) return Promise.resolve(null);
        return idbGet(PDF_STORE, fileId);
    }

    function saveLocalPdfBinary(fileId, buffer) {
        if (!fileId || String(fileId).indexOf("local_") === 0 || !buffer) return Promise.resolve(false);
        if (buffer.byteLength === 0) return Promise.resolve(false);

        let copyBuf;
        try {
            copyBuf = buffer.slice(0);
        } catch (e) {
            return Promise.resolve(false);
        }

        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PDF_STORE, "readwrite");
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                    tx.objectStore(PDF_STORE).put(copyBuf, fileId);
                });
            })
            .then(function (ok) {
                rememberLocalFile(fileId);
                return ok;
            })
            .catch(function () {
                return false;
            });
    }

    function deleteLocalPdfBinary(fileId) {
        if (!fileId) return Promise.resolve(false);
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PDF_STORE, "readwrite");
                    tx.objectStore(PDF_STORE).delete(fileId);
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    function getLocalManifest(fileId) {
        return idbGet(STORE_NAME, fileId).then(function (row) {
            return row && row.manifest ? row.manifest : null;
        });
    }

    function saveLocalManifest(fileId, manifest) {
        if (!fileId) return Promise.resolve(false);
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(STORE_NAME, "readwrite");
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                    tx.objectStore(STORE_NAME).put({ fileId: fileId, manifest: manifest });
                });
            })
            .catch(function () {
                return false;
            });
    }

    function deleteLocalManifest(fileId) {
        if (!fileId) return Promise.resolve(false);
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(STORE_NAME, "readwrite");
                    tx.objectStore(STORE_NAME).delete(fileId);
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    async function clearLocalDocumentCache() {
        const db = await openDB();
        await new Promise(function (resolve, reject) {
            const stores = [STORE_NAME, PDF_STORE, PAGE_STORE];
            const tx = db.transaction(stores, "readwrite");
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
            stores.forEach((store) => tx.objectStore(store).clear());
        });
        S.SESSION_MANIFEST_CACHE = {};
        S.SESSION_LRU_KEYS.length = 0;
    }

    function getPageBitmap(fileId, pdfPage, scale) {
        if (!fileId || String(fileId).indexOf("local_") === 0) return Promise.resolve(null);
        if (!scalesEqual(scale, S.cachedRenderScale)) return Promise.resolve(null);
        return idbGet(PAGE_STORE, bitmapKey(fileId, pdfPage, scale));
    }

    function savePageBitmap(fileId, pdfPage, scale, canvas) {
        if (!fileId || String(fileId).indexOf("local_") === 0 || !canvas) return Promise.resolve(false);
        if (!scalesEqual(scale, S.cachedRenderScale)) return Promise.resolve(false);
        return new Promise(function (resolve) {
            canvas.toBlob(
                function (blob) {
                    if (!blob) {
                        resolve(false);
                        return;
                    }
                    openDB()
                        .then(function (db) {
                            const tx = db.transaction(PAGE_STORE, "readwrite");
                            tx.oncomplete = function () {
                                resolve(true);
                            };
                            tx.onerror = function () {
                                resolve(false);
                            };
                            tx.objectStore(PAGE_STORE).put(blob, bitmapKey(fileId, pdfPage, scale));
                        })
                        .catch(function () {
                            resolve(false);
                        });
                },
                "image/jpeg",
                0.88
            );
        });
    }

    function clearFilePageBitmaps(fileId) {
        if (!fileId) return Promise.resolve(false);
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PAGE_STORE, "readwrite");
                    const cursorReq = tx.objectStore(PAGE_STORE).openCursor();
                    cursorReq.onsuccess = function () {
                        const cursor = cursorReq.result;
                        if (!cursor) return;
                        if (String(cursor.key).indexOf(fileId + "|") === 0) cursor.delete();
                        cursor.continue();
                    };
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    function rememberLocalFile(fileId) {
        if (!fileId || String(fileId).indexOf("local_") === 0) return Promise.resolve(false);
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction([PAGE_STORE, PDF_STORE], "readwrite");
                    const pages = tx.objectStore(PAGE_STORE);
                    const pdfs = tx.objectStore(PDF_STORE);
                    const getLru = pages.get("__lru__");
                    getLru.onsuccess = function () {
                        let list = Array.isArray(getLru.result)
                            ? getLru.result.filter(function (id) {
                                  return id !== fileId;
                              })
                            : [];
                        list.unshift(fileId);
                        const removed = list.slice(MAX_LOCAL_FILES);
                        list = list.slice(0, MAX_LOCAL_FILES);
                        pages.put(list, "__lru__");
                        removed.forEach(function (id) {
                            pdfs.delete(id);
                        });
                        if (!removed.length) return;
                        const cursorReq = pages.openCursor();
                        cursorReq.onsuccess = function () {
                            const cursor = cursorReq.result;
                            if (!cursor) return;
                            const key = String(cursor.key);
                            for (let i = 0; i < removed.length; i++) {
                                if (key.indexOf(removed[i] + "|") === 0) {
                                    cursor.delete();
                                    break;
                                }
                            }
                            cursor.continue();
                        };
                    };
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    // =========================================================================
    // NÉN & GIẢI NÉN GZIP CHO MANIFEST
    // =========================================================================
    async function compressManifest(manifest) {
        try {
            const jsonStr = JSON.stringify(manifest);
            const stream = new Blob([jsonStr]).stream().pipeThrough(new CompressionStream("gzip"));
            const buffer = await new Response(stream).arrayBuffer();
            const bytes = new Uint8Array(buffer);

            const CHUNK_SZ = 0x8000;
            const chunks = [];
            for (let i = 0; i < bytes.length; i += CHUNK_SZ) {
                chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK_SZ)));
            }
            return "GZ:" + btoa(chunks.join(""));
        } catch (e) {
            console.warn("Lỗi nén Gzip, fallback sang JSON thô:", e);
            return JSON.stringify(manifest);
        }
    }

    async function decompressManifest(dataString) {
        if (!dataString || typeof dataString !== "string") return dataString;
        const trimmed = dataString.trim();

        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            return JSON.parse(trimmed);
        }

        try {
            const rawB64 = trimmed.startsWith("GZ:") ? trimmed.slice(3) : trimmed;
            const binaryStr = atob(rawB64);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);

            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
            const jsonText = await new Response(stream).text();
            return JSON.parse(jsonText);
        } catch (e) {
            console.error("Lỗi giải nén Gzip:", e);
            return JSON.parse(dataString);
        }
    }

    // =========================================================================
    // KEEP-ALIVE AUDIO & LOADING / PROGRESS UI
    // =========================================================================
    function startBackgroundKeepAlive(key = "viewer_digitize") {
        if (typeof acquireKeepAlive === "function") acquireKeepAlive(key);
    }

    function stopBackgroundKeepAlive(key = "viewer_digitize") {
        if (typeof releaseKeepAlive === "function") releaseKeepAlive(key);
    }

    let loaderTargetPct = 0;
    let loaderDisplayPct = 0;
    let loaderRafId = null;
    let loaderHideTimer = null;

    function cancelLoaderAnim() {
        if (loaderRafId !== null) {
            cancelAnimationFrame(loaderRafId);
            loaderRafId = null;
        }
    }

    function renderLoaderFillWidth(pct) {
        const fill = document.getElementById("viewer-progress-fill");
        if (fill) fill.style.width = pct.toFixed(2) + "%";
    }

    function tickLoaderRaf() {
        const diff = loaderTargetPct - loaderDisplayPct;
        if (Math.abs(diff) <= 0.12) {
            loaderDisplayPct = loaderTargetPct;
            renderLoaderFillWidth(loaderDisplayPct);
            loaderRafId = null;
            return;
        }
        loaderDisplayPct += diff * 0.18;
        renderLoaderFillWidth(loaderDisplayPct);
        loaderRafId = requestAnimationFrame(tickLoaderRaf);
    }

    function updateLoaderProgress(percent, forceImmediate = false) {
        const p = Math.max(0, Math.min(100, Number(percent) || 0));
        if (forceImmediate) {
            cancelLoaderAnim();
            loaderTargetPct = p;
            loaderDisplayPct = p;
            S.currentLoaderPct = p;
            renderLoaderFillWidth(p);
            return;
        }
        loaderTargetPct = Math.max(loaderTargetPct, p);
        S.currentLoaderPct = loaderTargetPct;
        if (loaderRafId === null && Math.abs(loaderTargetPct - loaderDisplayPct) > 0.05) {
            loaderRafId = requestAnimationFrame(tickLoaderRaf);
        }
    }

    function stopSoftProgress() {
        if (S.softProgressTimer) {
            clearInterval(S.softProgressTimer);
            S.softProgressTimer = null;
        }
    }

    function startSoftProgress(fromPct, capPct = 35, factor = 0.035) {
        stopSoftProgress();
        let cur = Math.max(loaderTargetPct, fromPct);
        updateLoaderProgress(cur);
        S.softProgressTimer = setInterval(() => {
            cur += (capPct - cur) * factor;
            updateLoaderProgress(cur);
            if (capPct - cur < 0.08) stopSoftProgress();
        }, 70);
    }

    function showLoading(msg, initialPercent = 0) {
        stopSoftProgress();
        if (loaderHideTimer) {
            clearTimeout(loaderHideTimer);
            loaderHideTimer = null;
        }
        const txt = document.getElementById("loading-text");
        const sub = document.getElementById("loading-subtext");
        const ov = document.getElementById("loading-overlay");
        if (txt) txt.textContent = msg;
        if (sub) sub.textContent = "";
        if (initialPercent !== null) updateLoaderProgress(initialPercent, true);
        if (ov) {
            ov.style.pointerEvents = "";
            ov.style.opacity = "1";
            ov.style.display = "flex";
        }
    }

    function hideLoading() {
        stopSoftProgress();
        if (loaderHideTimer) {
            clearTimeout(loaderHideTimer);
            loaderHideTimer = null;
        }
        const sub = document.getElementById("loading-subtext");
        const ov = document.getElementById("loading-overlay");
        if (sub) sub.textContent = "";
        stopBackgroundKeepAlive();
        if (!ov || ov.style.display === "none") {
            cancelLoaderAnim();
            return;
        }
        if (loaderTargetPct > 0) {
            updateLoaderProgress(100, true);
        }
        ov.style.pointerEvents = "none";
        ov.style.opacity = "0";
        loaderHideTimer = setTimeout(() => {
            loaderHideTimer = null;
            cancelLoaderAnim();
            ov.style.display = "none";
            ov.style.opacity = "1";
            ov.style.pointerEvents = "";
        }, 180);
    }

    function setAntiExitGuard(enable) {
        if (enable) {
            window.onbeforeunload = function (e) {
                e.preventDefault();
                return (e.returnValue = "Hệ thống đang số hóa tài liệu. Bạn có chắc muốn rời đi?");
            };
        } else {
            window.onbeforeunload = null;
        }
    }

    function updateProcessProgress(percent, stageText, isSuccess = false, isError = false) {
        stopSoftProgress();
        const ov = document.getElementById("loading-overlay");
        const txt = document.getElementById("loading-text");
        const sub = document.getElementById("loading-subtext");

        if (isError) {
            setAntiExitGuard(false);
            hideLoading();
            if (typeof showToast_PL === "function") {
                showToast_PL("⚠️ " + (stageText || "Số hóa thất bại"), "error");
            }
            return;
        }

        const p = Math.max(0, Math.min(100, Math.round(percent)));

        if (ov && ov.style.display !== "flex") {
            S.currentLoaderPct = 0;
            if (txt && !txt.textContent) txt.textContent = "LOADING DOCUMENT";
            ov.style.display = "flex";
        }

        const syncedPct = isSuccess ? 100 : Math.max(Math.round(S.currentLoaderPct), p);
        updateLoaderProgress(syncedPct);
        if (sub) {
            sub.textContent = isSuccess ? `(${stageText})` : `(${stageText} ${syncedPct}%)`;
        }

        if (isSuccess) {
            setAntiExitGuard(false);
            if (typeof showToast_PL === "function") {
                showToast_PL("✔ Số hóa tài liệu hoàn tất!", "success");
            }
        }
    }

    // =========================================================================
    // PL01 YEARLY SHARDED INDEX CACHE, DICTIONARY & WEIGHTED SEARCH ENGINE
    // =========================================================================
    const PL01_DICT_STORAGE_KEY = "bcons_pl01_dictionary_v2";
    const PL01_DEFAULT_SCORING = {
        weights: { structures: 40, materials: 30, locations: 30, actions: 20, specs: 20 },
        multi_structure_primary_ratio: 0.6,
        tiers: { exact: 100, high: 65, medium: 50 }
    };

    const PL01_DICT_STATE = {
        ready: false,
        version: 0,
        lastUpdated: "",
        loadPromise: null,
        scoring: {
            weights: { ...PL01_DEFAULT_SCORING.weights },
            multi_structure_primary_ratio: PL01_DEFAULT_SCORING.multi_structure_primary_ratio,
            tiers: { ...PL01_DEFAULT_SCORING.tiers }
        },
        synByLenAcc: new Map(),
        synByLenUnacc: new Map(),
        synMultiByLenAcc: new Map(),
        synMultiByLenUnacc: new Map(),
        maxSynLen: 1,
        protectedMultiWordsAcc: new Set(),
        ocrWordFixes: new Map(),
        ocrGuardPhrases: new Set(),
        ocrMaxGuardLen: 2,
        ocrContextFixes: [],
        ocrPricePhraseFixes: [],
        ocrPriceContextFixes: [],
        displayPhrases: new Map(),
        displayWords: new Set(),
        displayAliases: new Map(),
        maxDisplayPhraseLen: 1,
        dictByLenAcc: new Map(),
        dictByLenUnacc: new Map(),
        maxDictLen: 1
    };

    const PL01_INDEX_STATE = {
        ready: false,
        syncing: false,
        syncPromise: null,
        lastMetaCheckAt: 0,
        years: {},
        byMaHD: new Map(),
        byFileId: new Map()
    };

    function stripPl01Accents(str) {
        if (!str) return "";
        return String(str)
            .normalize("NFC")
            .replace(/[àáạảãâầấậẩẫăằắặẳẵÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴ]/g, "a")
            .replace(/[èéẹẻẽêềếệểễÈÉẸẺẼÊỀẾỆỂỄ]/g, "e")
            .replace(/[ìíịỉĩÌÍỊỈĨ]/g, "i")
            .replace(/[òóọỏõôồốộổỗơờớợởỡÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠ]/g, "o")
            .replace(/[ùúụủũưừứựửữÙÚỤỦŨƯỪỨỰỬỮ]/g, "u")
            .replace(/[ỳýỵỷỹỲÝỴỶỸ]/g, "y")
            .replace(/[đĐ]/g, "d")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase();
    }

    function hasVietnameseDiacritics(str) {
        if (!str) return false;
        return String(str).normalize("NFC").toLowerCase() !== stripPl01Accents(str);
    }

    function normalizePl01SearchStr(str) {
        if (!str) return "";
        return stripPl01Accents(str)
            .replace(/[\u00B5\u03BC]/g, "u")
            .replace(/(\d)[.,](?=\d)/g, "$1")
            .replace(/[^a-z0-9]+/g, " ")
            .trim();
    }

    function normalizePl01AccentedStr(str) {
        if (!str) return "";
        return String(str)
            .normalize("NFC")
            .toLowerCase()
            .replace(/[\u00B5\u03BC]/g, "u")
            .replace(/(\d)[.,](?=\d)/g, "$1\uE001")
            .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF\uE001]+/g, " ")
            .replace(/\uE001/g, ".")
            .replace(/\s+/g, " ")
            .trim();
    }

    function tokenizeRawLineWithOffsets(rawLine) {
        const tokens = [];
        const re = /(?:[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]|(?<=\d)[.,](?=\d))+/g;
        let m;
        while ((m = re.exec(rawLine)) !== null) {
            const normAcc = normalizePl01AccentedStr(m[0]);
            const normUnacc = normalizePl01SearchStr(m[0]);
            if (!normUnacc) continue;
            tokens.push({
                normAcc: normAcc || normUnacc,
                norm: normUnacc,
                normUnacc: normUnacc,
                start: m.index,
                end: m.index + m[0].length
            });
        }
        return tokens;
    }

    function applyPl01SynonymsToTokenObjs(tokenObjs) {
        if (!tokenObjs || tokenObjs.length === 0) return [];
        const maxLen = PL01_DICT_STATE.maxSynLen || 1;
        const out = [];
        let synAbbrSeq = 0;

        // Đánh dấu mọi vị trí thuộc cụm đa từ được bảo vệ (vd: "sản xuất", "lanh tô") để tránh từ đơn đồng nghĩa/vá OCR thay nhầm
        const protectedTokenIndices = new Set();
        if (PL01_DICT_STATE.protectedMultiWordsAcc.size > 0 && tokenObjs.length >= 2) {
            for (let pi = 0; pi < tokenObjs.length; pi++) {
                for (let pLen = Math.min(4, tokenObjs.length - pi); pLen >= 2; pLen--) {
                    const phraseAcc = tokenObjs
                        .slice(pi, pi + pLen)
                        .map((t) => t.normAcc)
                        .join(" ");
                    if (PL01_DICT_STATE.protectedMultiWordsAcc.has(phraseAcc)) {
                        for (let pk = pi; pk < pi + pLen; pk++) {
                            protectedTokenIndices.add(pk);
                        }
                        break;
                    }
                }
            }
        }

        let i = 0;
        while (i < tokenObjs.length) {
            const skipOneWordSyn = protectedTokenIndices.has(i);
            let matchedSynList = null;
            let matchedLen = 0;
            const tryMax = Math.min(maxLen, tokenObjs.length - i);

            for (let len = tryMax; len >= 1; len--) {
                if (len === 1 && skipOneWordSyn) continue;
                const slice = tokenObjs.slice(i, i + len);
                const keyAcc = slice.map((t) => t.normAcc).join(" ");
                const mapMultiAcc = PL01_DICT_STATE.synMultiByLenAcc.get(len);
                if (mapMultiAcc && mapMultiAcc.has(keyAcc)) {
                    matchedSynList = mapMultiAcc.get(keyAcc);
                    matchedLen = len;
                    break;
                }
                const mapAcc = PL01_DICT_STATE.synByLenAcc.get(len);
                if (mapAcc && mapAcc.has(keyAcc)) {
                    matchedSynList = [mapAcc.get(keyAcc)];
                    matchedLen = len;
                    break;
                }
                const sliceHasAcc = slice.some((t) => hasVietnameseDiacritics(t.normAcc));
                if (!sliceHasAcc) {
                    const keyUnacc = slice.map((t) => t.normUnacc).join(" ");
                    const mapMultiUnacc = PL01_DICT_STATE.synMultiByLenUnacc.get(len);
                    if (mapMultiUnacc && mapMultiUnacc.has(keyUnacc)) {
                        matchedSynList = mapMultiUnacc.get(keyUnacc);
                        matchedLen = len;
                        break;
                    }
                    const mapUnacc = PL01_DICT_STATE.synByLenUnacc.get(len);
                    if (mapUnacc && mapUnacc.has(keyUnacc)) {
                        matchedSynList = [mapUnacc.get(keyUnacc)];
                        matchedLen = len;
                        break;
                    }
                }
            }

            if (matchedSynList && matchedSynList.length > 0) {
                const origStart = tokenObjs[i].start;
                const origEnd = tokenObjs[i + matchedLen - 1].end;
                const origIndices = [];
                for (let k = i; k < i + matchedLen; k++) origIndices.push(k);
                for (let vIdx = 0; vIdx < matchedSynList.length; vIdx++) {
                    const matchedSyn = matchedSynList[vIdx];
                    const isExpandedAbbr = matchedLen === 1 && matchedSyn.length >= 2;
                    const abbrGroupId = isExpandedAbbr ? ++synAbbrSeq : 0;
                    const abbrGroupLen = isExpandedAbbr ? matchedSyn.length : 0;
                    for (let r = 0; r < matchedSyn.length; r++) {
                        out.push({
                            normAcc: matchedSyn[r].normAcc,
                            normUnacc: matchedSyn[r].normUnacc,
                            hasAcc: hasVietnameseDiacritics(matchedSyn[r].normAcc),
                            origIndices: origIndices,
                            start: origStart,
                            end: origEnd,
                            abbrGroupId: abbrGroupId,
                            abbrGroupLen: abbrGroupLen
                        });
                    }
                }
                i += matchedLen;
            } else {
                const t = tokenObjs[i];
                out.push({
                    normAcc: t.normAcc,
                    normUnacc: t.normUnacc,
                    hasAcc: hasVietnameseDiacritics(t.normAcc),
                    origIndices: [i],
                    start: t.start,
                    end: t.end
                });
                i += 1;
            }
        }
        return out;
    }

    function compilePl01OcrRegexRules(rawRules) {
        if (!Array.isArray(rawRules)) return [];
        const compiled = [];
        for (const item of rawRules) {
            if (!item || typeof item.pattern !== "string" || !item.pattern) continue;
            const flags = typeof item.flags === "string" && item.flags ? item.flags : "giu";
            const hasWords = Array.isArray(item.words) && item.words.length > 0;
            const hasReplace = typeof item.replace === "string" && item.replace.length > 0;
            if (!hasWords && !hasReplace) continue;
            try {
                compiled.push({
                    pattern: new RegExp(item.pattern, flags),
                    replace: hasReplace ? item.replace : "",
                    words: hasWords ? item.words.map((w) => String(w || "")) : null
                });
            } catch (_err) {
                // Bỏ qua rule regex sai cú pháp trong Dictionary.json để tránh lỗi khởi tạo từ điển
            }
        }
        return compiled;
    }

    function applyPl01OcrRegexRules(text, rules) {
        if (!text || !Array.isArray(rules) || rules.length === 0) return text;
        let result = text;
        for (const rule of rules) {
            result = result.replace(rule.pattern, (match, ...args) => {
                // Hai phần tử cuối của callback là (offset, wholeString), phần còn lại là các capture group
                const captures = args.slice(0, -2);
                if (rule.words) {
                    let out = "";
                    for (let i = 0; i < captures.length; i++) {
                        const part = captures[i] ?? "";
                        if (i % 2 === 0) {
                            const target = rule.words[i / 2];
                            out += target ? applyCaseFromOriginalWord(part, target) : part;
                        } else {
                            out += part;
                        }
                    }
                    return out || match;
                }
                if (captures.length >= 2) {
                    return (captures[0] ?? "") + applyCaseFromOriginalWord(captures[1] ?? "", rule.replace);
                }
                if (captures.length === 1) {
                    return applyCaseFromOriginalWord(captures[0] ?? "", rule.replace);
                }
                return applyCaseFromOriginalWord(match, rule.replace);
            });
        }
        return result;
    }

    function compilePl01OcrDisplayConfig(rawConfig) {
        const cfg = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
        const ocrWordFixes = new Map();
        if (cfg.word_fixes && typeof cfg.word_fixes === "object") {
            Object.entries(cfg.word_fixes).forEach(([rawFrom, rawTo]) => {
                if (typeof rawTo !== "string") return;
                const fromAcc = normalizePl01AccentedStr(rawFrom);
                const toAcc = normalizePl01AccentedStr(rawTo);
                if (fromAcc && toAcc) ocrWordFixes.set(fromAcc, toAcc);
            });
        }

        const normalizeSet = (rawArr) => {
            const set = new Set();
            if (!Array.isArray(rawArr)) return set;
            rawArr.forEach((item) => {
                const norm = normalizePl01AccentedStr(item);
                if (norm) set.add(norm);
            });
            return set;
        };

        const ocrGuardPhrases = normalizeSet(cfg.guard_phrases);
        const protectedMultiWords = normalizeSet(cfg.protected_multi_words);
        const confusedPrefixes = normalizeSet(cfg.confused_prefixes);
        const accentOnlySynonyms = normalizeSet(cfg.accent_only_synonyms);

        Object.assign(PL01_DICT_STATE, {
            ocrWordFixes,
            ocrGuardPhrases,
            ocrContextFixes: compilePl01OcrRegexRules(cfg.context_fixes),
            ocrPricePhraseFixes: compilePl01OcrRegexRules(cfg.price_phrase_fixes),
            ocrPriceContextFixes: compilePl01OcrRegexRules(cfg.price_context_fixes)
        });

        return { protectedMultiWords, confusedPrefixes, accentOnlySynonyms };
    }

    function applyCaseFromOriginalWord(origWord, replacementLower) {
        if (!origWord || !replacementLower) return origWord || "";
        if (origWord === origWord.toUpperCase() && origWord !== origWord.toLowerCase()) {
            return replacementLower.toUpperCase();
        }
        if (origWord[0] === origWord[0].toUpperCase() && origWord[0] !== origWord[0].toLowerCase()) {
            return replacementLower[0].toUpperCase() + replacementLower.slice(1);
        }
        return replacementLower;
    }

    function compilePl01DisplayDictionary(phrases, synonyms, guardPhrases) {
        const displayPhrases = new Map();
        const displayWords = new Set();
        let maxDisplayPhraseLen = 1;
        for (const phrase of [...phrases, ...(guardPhrases || [])]) {
            const accented = normalizePl01AccentedStr(phrase);
            const plain = stripPl01Accents(accented);
            if (!/^[a-z]+(?: [a-z]+)*$/.test(plain)) continue;
            const words = accented.split(" ");
            if (words.length === 1) {
                displayWords.add(accented);
            } else {
                const previous = displayPhrases.get(plain);
                displayPhrases.set(plain, previous !== undefined && previous !== accented ? null : accented);
                maxDisplayPhraseLen = Math.max(maxDisplayPhraseLen, words.length);
            }
        }

        const displayAliases = new Map();
        for (const [source, target] of Object.entries(synonyms)) {
            if (typeof target !== "string" || !/^[a-z]+$/.test(source)) continue;
            const accented = normalizePl01AccentedStr(target);
            if (source !== accented && stripPl01Accents(accented) === source && displayWords.has(accented)) {
                displayAliases.set(source, accented);
            }
        }
        Object.assign(PL01_DICT_STATE, { displayPhrases, displayWords, displayAliases, maxDisplayPhraseLen });
    }

    function restorePl01DisplayAccents(parts, wordPartIdx, wordAcc, protectedPositions) {
        const { displayPhrases, displayWords, displayAliases, maxDisplayPhraseLen } = PL01_DICT_STATE;
        const plainWords = wordAcc.map(stripPl01Accents);
        const joinedToNext = wordPartIdx.map((idx, i) => i + 1 < wordPartIdx.length && /^\s+$/.test(parts[idx + 1]));
        const knownPhrasePositions = new Set();

        for (let start = 0; start < wordAcc.length; start++) {
            let maxLen = 1;
            while (
                maxLen < maxDisplayPhraseLen &&
                start + maxLen < wordAcc.length &&
                joinedToNext[start + maxLen - 1]
            ) {
                maxLen++;
            }
            for (let len = maxLen; len >= 2; len--) {
                const plain = plainWords.slice(start, start + len).join(" ");
                if (!displayPhrases.has(plain)) continue;
                const canonical = displayPhrases.get(plain)?.split(" ");
                for (let j = 0; j < len; j++) {
                    const i = start + j;
                    const idx = wordPartIdx[i];
                    const fixed = canonical?.[j];
                    if (
                        fixed &&
                        fixed !== wordAcc[i] &&
                        fixed.length === parts[idx].length &&
                        !protectedPositions.has(i)
                    ) {
                        // Giữ cách viết hoa của mã và tên sản phẩm có chữ hoa xen kẽ.
                        const word = parts[idx];
                        if (word === word.toUpperCase() || word.slice(1) === word.slice(1).toLowerCase()) {
                            parts[idx] = applyCaseFromOriginalWord(word, fixed);
                        }
                    }
                    protectedPositions.add(i);
                    if (canonical) knownPhrasePositions.add(i);
                }
                start += len - 1;
                break;
            }
        }

        for (let i = wordAcc.length - 2; i >= 0; i--) {
            const fixed = displayAliases.get(wordAcc[i]);
            const idx = wordPartIdx[i];
            const word = parts[idx];
            if (
                fixed &&
                !protectedPositions.has(i) &&
                word !== word.toUpperCase() &&
                word.slice(1) === word.slice(1).toLowerCase() &&
                joinedToNext[i] &&
                (knownPhrasePositions.has(i + 1) ||
                    displayWords.has(normalizePl01AccentedStr(parts[wordPartIdx[i + 1]])))
            ) {
                parts[idx] = applyCaseFromOriginalWord(word, fixed);
                protectedPositions.add(i);
            }
        }
    }

    function fixPl01OcrDisplayText(rawStr) {
        if (!rawStr) return "";
        const str = String(rawStr);
        const parts = str.split(/([A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]+)/);
        const wordPartIdx = [];
        const wordAcc = [];
        for (let i = 0; i < parts.length; i++) {
            if (parts[i] && /^[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]+$/.test(parts[i])) {
                wordPartIdx.push(i);
                wordAcc.push(normalizePl01AccentedStr(parts[i]));
            }
        }
        if (wordPartIdx.length === 0) return str;

        const protectedWordPositions = new Set();
        const guardSet = PL01_DICT_STATE.ocrGuardPhrases;
        const protectedSet = PL01_DICT_STATE.protectedMultiWordsAcc;
        const maxGuardCheckLen = Math.max(2, PL01_DICT_STATE.ocrMaxGuardLen || 2);
        for (let wi = 0; wi < wordAcc.length; wi++) {
            const maxLen = Math.min(maxGuardCheckLen, wordAcc.length - wi);
            for (let len = maxLen; len >= 2; len--) {
                const phrase = wordAcc.slice(wi, wi + len).join(" ");
                if ((guardSet && guardSet.has(phrase)) || (protectedSet && protectedSet.has(phrase))) {
                    for (let k = wi; k < wi + len; k++) protectedWordPositions.add(k);
                    break;
                }
            }
        }

        restorePl01DisplayAccents(parts, wordPartIdx, wordAcc, protectedWordPositions);
        const wordFixes = PL01_DICT_STATE.ocrWordFixes;
        if (wordFixes && wordFixes.size > 0) {
            for (let wi = 0; wi < wordPartIdx.length; wi++) {
                if (protectedWordPositions.has(wi)) continue;
                const fixed = wordFixes.get(wordAcc[wi]);
                if (fixed) {
                    const pIdx = wordPartIdx[wi];
                    parts[pIdx] = applyCaseFromOriginalWord(parts[pIdx], fixed);
                }
            }
        }
        return applyPl01OcrRegexRules(parts.join(""), PL01_DICT_STATE.ocrContextFixes);
    }

    function formatPl01PriceName(rawName) {
        const fixedDisplay = fixPl01OcrDisplayText(rawName);
        const afterPhrases = applyPl01OcrRegexRules(fixedDisplay, PL01_DICT_STATE.ocrPricePhraseFixes);
        return applyPl01OcrRegexRules(afterPhrases, PL01_DICT_STATE.ocrPriceContextFixes);
    }

    function normalizePl01PriceGroupingName(name) {
        return name.replace(/^\p{Lu}{2,}(?=\s)/u, (abbreviation) => {
            const words = PL01_DICT_STATE.synByLenAcc.get(1)?.get(normalizePl01AccentedStr(abbreviation));
            return words?.length > 1 ? words.map((word) => word.normAcc).join(" ") : abbreviation;
        });
    }

    function findPl01PriceLocationLabel(text) {
        const words = text.split(" ");
        for (let length = Math.min(words.length, PL01_DICT_STATE.maxDictLen); length > 0; length--) {
            const label = words.slice(-length).join(" ");
            if (PL01_DICT_STATE.dictByLenUnacc.get(length)?.get(label)?.category === "locations") return label;
        }
        return "";
    }

    function formatPl01DropdownText(group) {
        const context = fixPl01OcrDisplayText(group.bestContextLine);
        if (group.matchedRanges?.length && context.length === group.bestContextLine.length) {
            const start = group.matchedRanges[0][0];
            const end = group.matchedRanges[group.matchedRanges.length - 1][1];
            if (group.bestContextLine.slice(start, end) === group.keyText) {
                return { title: context.slice(start, end), context };
            }
        }
        return { title: fixPl01OcrDisplayText(group.keyText), context };
    }

    function normalizeTextThroughSynonyms(rawText) {
        const toks = tokenizeRawLineWithOffsets(String(rawText || ""));
        return applyPl01SynonymsToTokenObjs(toks);
    }

    function compilePl01Dictionary(dictJson) {
        if (!dictJson || typeof dictJson !== "object") return false;

        const sc = dictJson.scoring_config || {};
        const w = sc.weights || {};
        const t = sc.tiers || {};
        PL01_DICT_STATE.scoring = {
            weights: {
                structures: Number(w.structures) > 0 ? Number(w.structures) : PL01_DEFAULT_SCORING.weights.structures,
                materials: Number(w.materials) > 0 ? Number(w.materials) : PL01_DEFAULT_SCORING.weights.materials,
                locations: Number(w.locations) > 0 ? Number(w.locations) : PL01_DEFAULT_SCORING.weights.locations,
                actions: Number(w.actions) > 0 ? Number(w.actions) : PL01_DEFAULT_SCORING.weights.actions,
                specs: Number(w.specs) > 0 ? Number(w.specs) : PL01_DEFAULT_SCORING.weights.specs
            },
            multi_structure_primary_ratio:
                Number(sc.multi_structure_primary_ratio) > 0 && Number(sc.multi_structure_primary_ratio) < 1
                    ? Number(sc.multi_structure_primary_ratio)
                    : PL01_DEFAULT_SCORING.multi_structure_primary_ratio,
            tiers: {
                exact: Number(t.exact) > 0 ? Number(t.exact) : PL01_DEFAULT_SCORING.tiers.exact,
                high: Number(t.high) > 0 ? Number(t.high) : PL01_DEFAULT_SCORING.tiers.high,
                medium: Number(t.medium) > 0 ? Number(t.medium) : PL01_DEFAULT_SCORING.tiers.medium
            }
        };

        const ocrConfig = compilePl01OcrDisplayConfig(dictJson.ocr_display);
        const synByLenAcc = new Map();
        const synByLenUnacc = new Map();
        const synMultiByLenAcc = new Map();
        const synMultiByLenUnacc = new Map();
        const ocrAccentOnlySingle = ocrConfig.accentOnlySynonyms;
        let maxSynLen = 1;
        const rawSyns = dictJson.manual_synonyms || {};
        const parseSynTargetWords = (rawTarget) => {
            const valAcc = normalizePl01AccentedStr(rawTarget);
            if (!valAcc) return [];
            return valAcc
                .split(" ")
                .filter(Boolean)
                .map((wAcc) => ({
                    normAcc: wAcc,
                    normUnacc: normalizePl01SearchStr(wAcc)
                }))
                .filter((x) => x.normUnacc);
        };

        Object.keys(rawSyns).forEach((rawKey) => {
            const normKeyAcc = normalizePl01AccentedStr(rawKey);
            const normKeyUnacc = normalizePl01SearchStr(rawKey);
            if (!normKeyAcc) return;
            const keyWordsAcc = normKeyAcc.split(" ").filter(Boolean);
            const keyWordsUnacc = normKeyUnacc.split(" ").filter(Boolean);
            if (keyWordsAcc.length === 0) return;

            const rawVal = rawSyns[rawKey];
            const rawList = Array.isArray(rawVal) ? rawVal : [rawVal];
            const seenTargetAcc = new Set();
            const altWordLists = [];
            rawList.forEach((item) => {
                const words = parseSynTargetWords(item);
                if (words.length === 0) return;
                const sig = words.map((x) => x.normAcc).join(" ");
                if (!seenTargetAcc.has(sig)) {
                    seenTargetAcc.add(sig);
                    altWordLists.push(words);
                }
            });
            if (altWordLists.length === 0) return;

            const kLen = keyWordsAcc.length;
            if (kLen > maxSynLen) maxSynLen = kLen;
            const keyJoinAcc = keyWordsAcc.join(" ");
            const canIndexUnacc = keyWordsUnacc.length === kLen && !ocrAccentOnlySingle.has(normKeyAcc);
            const keyJoinUnacc = keyWordsUnacc.join(" ");

            if (altWordLists.length === 1) {
                if (!synByLenAcc.has(kLen)) synByLenAcc.set(kLen, new Map());
                synByLenAcc.get(kLen).set(keyJoinAcc, altWordLists[0]);
                if (canIndexUnacc) {
                    if (!synByLenUnacc.has(kLen)) synByLenUnacc.set(kLen, new Map());
                    if (!synByLenUnacc.get(kLen).has(keyJoinUnacc)) {
                        synByLenUnacc.get(kLen).set(keyJoinUnacc, altWordLists[0]);
                    }
                }
            } else {
                if (!synMultiByLenAcc.has(kLen)) synMultiByLenAcc.set(kLen, new Map());
                synMultiByLenAcc.get(kLen).set(keyJoinAcc, altWordLists);
                if (canIndexUnacc) {
                    if (!synMultiByLenUnacc.has(kLen)) synMultiByLenUnacc.set(kLen, new Map());
                    if (!synMultiByLenUnacc.get(kLen).has(keyJoinUnacc)) {
                        synMultiByLenUnacc.get(kLen).set(keyJoinUnacc, altWordLists);
                    }
                }
            }
        });

        PL01_DICT_STATE.synByLenAcc = synByLenAcc;
        PL01_DICT_STATE.synByLenUnacc = synByLenUnacc;
        PL01_DICT_STATE.synMultiByLenAcc = synMultiByLenAcc;
        PL01_DICT_STATE.synMultiByLenUnacc = synMultiByLenUnacc;
        PL01_DICT_STATE.maxSynLen = maxSynLen;

        // Thu thập các cụm đa từ dễ bị từ đơn vá lỗi OCR / đồng nghĩa làm hỏng dựa theo cấu hình ocr_display trong Dictionary.json
        const protectedMulti = new Set(ocrConfig.protectedMultiWords);
        const ae = dictJson.auto_extracted || {};
        const allRawLists = [
            ...(Array.isArray(ae.structures) ? ae.structures : []),
            ...(Array.isArray(ae.materials) ? ae.materials : []),
            ...(Array.isArray(ae.locations) ? ae.locations : []),
            ...(Array.isArray(ae.actions) ? ae.actions : [])
        ];
        const displayPhrases = Array.isArray(dictJson.display_phrases) ? dictJson.display_phrases : [];
        compilePl01DisplayDictionary([...allRawLists, ...displayPhrases], rawSyns, PL01_DICT_STATE.ocrGuardPhrases);
        const ocrConfusedPrefixes = ocrConfig.confusedPrefixes;
        allRawLists.forEach((phrase) => {
            const norm = normalizePl01AccentedStr(phrase);
            if (!norm) return;
            const parts = norm.split(" ").filter(Boolean);
            if (parts.length >= 2 && ocrConfusedPrefixes.has(parts[0])) {
                protectedMulti.add(parts.join(" "));
            }
        });
        let maxGuardLen = 2;
        for (const phrase of [...PL01_DICT_STATE.ocrGuardPhrases, ...protectedMulti]) {
            const len = phrase.split(" ").filter(Boolean).length;
            if (len > maxGuardLen) maxGuardLen = len;
        }
        PL01_DICT_STATE.ocrMaxGuardLen = maxGuardLen;
        PL01_DICT_STATE.protectedMultiWordsAcc = protectedMulti;

        const dictByLenAcc = new Map();
        const dictByLenUnacc = new Map();
        let maxDictLen = 1;
        const categoryOrder = ["structures", "materials", "locations", "actions"];
        categoryOrder.forEach((cat) => {
            const list = Array.isArray(ae[cat]) ? ae[cat] : [];
            list.forEach((rawPhrase) => {
                const synToks = normalizeTextThroughSynonyms(rawPhrase);
                if (synToks.length === 0) return;
                const len = synToks.length;
                if (len > maxDictLen) maxDictLen = len;
                const accPhrase = synToks.map((t) => t.normAcc).join(" ");
                const unaccPhrase = synToks.map((t) => t.normUnacc).join(" ");
                const entry = {
                    category: cat,
                    raw: String(rawPhrase).trim(),
                    accPhrase: accPhrase,
                    unaccPhrase: unaccPhrase,
                    words: synToks.map((t) => ({ acc: t.normAcc, unacc: t.normUnacc }))
                };

                if (!dictByLenAcc.has(len)) dictByLenAcc.set(len, new Map());
                if (!dictByLenAcc.get(len).has(accPhrase)) {
                    dictByLenAcc.get(len).set(accPhrase, entry);
                }

                if (!dictByLenUnacc.has(len)) dictByLenUnacc.set(len, new Map());
                if (!dictByLenUnacc.get(len).has(unaccPhrase)) {
                    dictByLenUnacc.get(len).set(unaccPhrase, entry);
                }
            });
        });

        // Đăng ký các cụm đa từ do từ viết tắt bung ra (vd: ctb -> cầu thang bộ, vk -> ván khuôn / vách kính) để luôn giữ nguyên cụm trong DP
        Object.keys(rawSyns).forEach((rawKey) => {
            const rawVal = rawSyns[rawKey];
            const rawList = Array.isArray(rawVal) ? rawVal : [rawVal];
            rawList.forEach((rawItem) => {
                const valAcc = normalizePl01AccentedStr(rawItem);
                if (!valAcc) return;
                const valToks = tokenizeRawLineWithOffsets(valAcc);
                if (valToks.length < 2) return;
                const len = valToks.length;
                const accPhrase = valToks.map((t) => t.normAcc).join(" ");
                if (dictByLenAcc.has(len) && dictByLenAcc.get(len).has(accPhrase)) return;

                let inheritedCat = "specs";
                outerSub: for (let subLen = len - 1; subLen >= 1; subLen--) {
                    const subMap = dictByLenAcc.get(subLen);
                    if (!subMap) continue;
                    for (let si = 0; si <= len - subLen; si++) {
                        const subAcc = valToks
                            .slice(si, si + subLen)
                            .map((t) => t.normAcc)
                            .join(" ");
                        if (subMap.has(subAcc)) {
                            inheritedCat = subMap.get(subAcc).category;
                            break outerSub;
                        }
                    }
                }

                if (len > maxDictLen) maxDictLen = len;
                const unaccPhrase = valToks.map((t) => t.normUnacc).join(" ");
                const entry = {
                    category: inheritedCat,
                    raw: valAcc,
                    accPhrase: accPhrase,
                    unaccPhrase: unaccPhrase,
                    words: valToks.map((t) => ({ acc: t.normAcc, unacc: t.normUnacc }))
                };
                if (!dictByLenAcc.has(len)) dictByLenAcc.set(len, new Map());
                dictByLenAcc.get(len).set(accPhrase, entry);
                if (!dictByLenUnacc.has(len)) dictByLenUnacc.set(len, new Map());
                if (!dictByLenUnacc.get(len).has(unaccPhrase)) {
                    dictByLenUnacc.get(len).set(unaccPhrase, entry);
                }
            });
        });

        PL01_DICT_STATE.dictByLenAcc = dictByLenAcc;
        PL01_DICT_STATE.dictByLenUnacc = dictByLenUnacc;
        PL01_DICT_STATE.maxDictLen = maxDictLen;
        PL01_DICT_STATE.lastUpdated = String(dictJson.last_updated || "");
        PL01_DICT_STATE.version += 1;
        PL01_DICT_STATE.ready = true;
        return true;
    }

    function hydratePl01DictionaryFromCache() {
        try {
            const raw = localStorage.getItem(PL01_DICT_STORAGE_KEY);
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            return compilePl01Dictionary(parsed);
        } catch (_) {
            return false;
        }
    }

    async function loadPl01Dictionary(forceRefresh = false) {
        if (PL01_DICT_STATE.loadPromise && !forceRefresh) {
            return PL01_DICT_STATE.loadPromise;
        }
        const run = (async () => {
            if (!PL01_DICT_STATE.ready) {
                hydratePl01DictionaryFromCache();
            }
            try {
                const res = await fetch("./Dictionary.json", { cache: "no-cache" });
                if (!res.ok) return PL01_DICT_STATE.ready;
                const dictJson = await res.json();
                const serialized = JSON.stringify(dictJson);
                let cachedSerialized = "";
                try {
                    cachedSerialized = localStorage.getItem(PL01_DICT_STORAGE_KEY) || "";
                } catch (_) {}
                if (forceRefresh || !PL01_DICT_STATE.ready || serialized !== cachedSerialized) {
                    compilePl01Dictionary(dictJson);
                    try {
                        localStorage.setItem(PL01_DICT_STORAGE_KEY, serialized);
                    } catch (_) {}
                    if (
                        typeof activeTabId !== "undefined" &&
                        activeTabId === "tab-plhd" &&
                        typeof executeFilter_PL === "function"
                    ) {
                        const inp0 = document.getElementById("field0-pl");
                        if (inp0 && inp0.value.includes("#")) {
                            executeFilter_PL(false, false, true, true);
                        }
                    }
                }
                return true;
            } catch (err) {
                console.warn("Không thể tải Dictionary.json mới, dùng bản cache localStorage:", err);
                return PL01_DICT_STATE.ready;
            } finally {
                PL01_DICT_STATE.loadPromise = null;
            }
        })();
        PL01_DICT_STATE.loadPromise = run;
        return run;
    }

    hydratePl01DictionaryFromCache();
    loadPl01Dictionary(false);

    function getAllLocalPl01Indexes() {
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PL01_INDEX_STORE, "readonly");
                    const req = tx.objectStore(PL01_INDEX_STORE).getAll();
                    req.onsuccess = function () {
                        resolve(Array.isArray(req.result) ? req.result : []);
                    };
                    req.onerror = function () {
                        resolve([]);
                    };
                });
            })
            .catch(function () {
                return [];
            });
    }

    function saveLocalPl01Index(year, updatedAt, indexObj, fileId) {
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PL01_INDEX_STORE, "readwrite");
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                    tx.objectStore(PL01_INDEX_STORE).put({
                        year: String(year),
                        fileId: fileId || "",
                        updatedAt: Number(updatedAt) || Date.now(),
                        indexObj: indexObj
                    });
                });
            })
            .catch(function () {
                return false;
            });
    }

    function clearLocalPl01Indexes() {
        PL01_INDEX_STATE.years = {};
        PL01_INDEX_STATE.byMaHD.clear();
        PL01_INDEX_STATE.byFileId.clear();
        PL01_INDEX_STATE.ready = false;
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PL01_INDEX_STORE, "readwrite");
                    tx.objectStore(PL01_INDEX_STORE).clear();
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    function deleteLocalPl01IndexYear(year) {
        return openDB()
            .then(function (db) {
                return new Promise(function (resolve) {
                    const tx = db.transaction(PL01_INDEX_STORE, "readwrite");
                    tx.objectStore(PL01_INDEX_STORE).delete(String(year));
                    tx.oncomplete = function () {
                        resolve(true);
                    };
                    tx.onerror = function () {
                        resolve(false);
                    };
                });
            })
            .catch(function () {
                return false;
            });
    }

    function rebuildPl01MemoryMaps() {
        PL01_INDEX_STATE.byMaHD.clear();
        PL01_INDEX_STATE.byFileId.clear();

        const years = Object.keys(PL01_INDEX_STATE.years).sort((a, b) => Number(b) - Number(a));
        years.forEach((y) => {
            const idxObj = PL01_INDEX_STATE.years[y];
            if (!idxObj || !idxObj.files) return;

            Object.keys(idxObj.files).forEach((fileId) => {
                const entry = idxObj.files[fileId];
                if (!entry || !entry.maHD || !Array.isArray(entry.pages)) return;

                const compiledPages = entry.pages.map((pTuple) => {
                    const pageNum = Number(pTuple[0]) || 1;
                    const rawLines = Array.isArray(pTuple[1]) ? pTuple[1] : [];
                    const compiledLines = [];
                    let pagePadNorm = " ";

                    for (let i = 0; i < rawLines.length; i++) {
                        const raw = String(rawLines[i] || "").trim();
                        if (!raw) continue;
                        const norm = normalizePl01SearchStr(raw);
                        if (!norm) continue;
                        const padNorm = " " + norm + " ";
                        compiledLines.push({ raw, norm, padNorm });
                        pagePadNorm += norm + " ";
                    }
                    return { pageNum, lines: compiledLines, pagePadNorm };
                });

                const record = {
                    fileId: fileId,
                    maHD: String(entry.maHD).trim(),
                    year: y,
                    apStart: Number(entry.apStart) || compiledPages[0]?.pageNum || 1,
                    jsonId: entry.jsonId ? String(entry.jsonId).trim() : "",
                    pages: compiledPages
                };

                PL01_INDEX_STATE.byFileId.set(fileId, record);
                PL01_INDEX_STATE.byMaHD.set(record.maHD.toUpperCase(), record);
            });
        });

        PL01_INDEX_STATE.ready = true;
        schedulePl01Prewarm();
    }

    let pl01PrewarmEpoch = 0;

    function schedulePl01Prewarm() {
        const myEpoch = ++pl01PrewarmEpoch;
        if (!PL01_DICT_STATE.ready) hydratePl01DictionaryFromCache();
        // Trên điện thoại, compile theo nhu cầu khi user gõ # thay vì prewarm toàn bộ index vào RAM
        if (isConstrainedMobile()) return;

        const records = Array.from(PL01_INDEX_STATE.byFileId.values());
        if (records.length === 0) return;

        let rIdx = 0;
        let pIdx = 0;

        const scheduleNext = (fn) => {
            if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(fn, { timeout: 120 });
            } else {
                setTimeout(() => fn(null), 16);
            }
        };

        const runSlice = (deadline) => {
            if (myEpoch !== pl01PrewarmEpoch || !PL01_INDEX_STATE.ready) return;
            const start = performance.now();
            const budgetMs =
                deadline && typeof deadline.timeRemaining === "function"
                    ? Math.max(4, Math.min(10, deadline.timeRemaining() - 1))
                    : 6;

            while (rIdx < records.length) {
                const pages = records[rIdx].pages;
                while (pIdx < pages.length) {
                    getCompiledBoqPage(pages[pIdx]);
                    pIdx++;
                    if (performance.now() - start >= budgetMs) {
                        scheduleNext(runSlice);
                        return;
                    }
                }
                rIdx++;
                pIdx = 0;
            }
        };

        scheduleNext(runSlice);
    }

    async function syncPl01Indexes(forceRefresh = false) {
        if (PL01_INDEX_STATE.syncPromise && !forceRefresh) {
            return PL01_INDEX_STATE.syncPromise;
        }

        const runSync = (async () => {
            PL01_INDEX_STATE.syncing = true;
            try {
                const localRows = await getAllLocalPl01Indexes();
                const localByYear = new Map();
                localRows.forEach((row) => {
                    if (row && row.year && row.indexObj) {
                        localByYear.set(String(row.year), row);
                        if (!IS_LOCAL_DEV) PL01_INDEX_STATE.years[String(row.year)] = row.indexObj;
                    }
                });
                if (!IS_LOCAL_DEV && localRows.length > 0) rebuildPl01MemoryMaps();

                const metaList = await callBackend("getPl01IndexMeta");
                if (!Array.isArray(metaList)) return false;
                PL01_INDEX_STATE.lastMetaCheckAt = Date.now();

                let anyUpdated = false;
                const remoteYears = new Set(metaList.map((m) => String(m.year)));
                const localYearKeys = Object.keys(PL01_INDEX_STATE.years);
                for (let i = 0; i < localYearKeys.length; i++) {
                    const ly = localYearKeys[i];
                    if (!remoteYears.has(ly)) {
                        delete PL01_INDEX_STATE.years[ly];
                        await deleteLocalPl01IndexYear(ly);
                        anyUpdated = true;
                    }
                }

                for (let i = 0; i < metaList.length; i++) {
                    const meta = metaList[i];
                    const y = String(meta.year);
                    const cached = localByYear.get(y);

                    const isStale =
                        forceRefresh ||
                        !cached ||
                        Number(meta.updatedAt) !== Number(cached.updatedAt) ||
                        (IS_LOCAL_DEV && cached.fileId !== meta.fileId);

                    if (!isStale) {
                        if (PL01_INDEX_STATE.years[y] !== cached.indexObj) {
                            PL01_INDEX_STATE.years[y] = cached.indexObj;
                            anyUpdated = true;
                        }
                        continue;
                    }

                    if (IS_LOCAL_DEV && cached?.fileId !== meta.fileId && PL01_INDEX_STATE.years[y]) {
                        delete PL01_INDEX_STATE.years[y];
                        anyUpdated = true;
                    }

                    const shardRes = await callBackend("getPl01IndexByYear", y);
                    if (shardRes && shardRes.found && shardRes.data) {
                        const parsedObj = await decompressManifest(shardRes.data);
                        if (parsedObj && parsedObj.files) {
                            PL01_INDEX_STATE.years[y] = parsedObj;
                            await saveLocalPl01Index(y, shardRes.updatedAt || meta.updatedAt, parsedObj, meta.fileId);
                            anyUpdated = true;
                        }
                    }
                }

                if (anyUpdated || !PL01_INDEX_STATE.ready) {
                    rebuildPl01MemoryMaps();
                }
                if (
                    anyUpdated &&
                    typeof activeTabId !== "undefined" &&
                    activeTabId === "tab-plhd" &&
                    typeof executeFilter_PL === "function"
                ) {
                    const inp0 = document.getElementById("field0-pl");
                    if (inp0 && inp0.value.includes("#")) {
                        executeFilter_PL(false, false, true, true);
                    }
                }
                return true;
            } catch (err) {
                console.warn("Lỗi đồng bộ Index_PL01:", err);
                return false;
            } finally {
                PL01_INDEX_STATE.syncing = false;
                PL01_INDEX_STATE.syncPromise = null;
            }
        })();

        PL01_INDEX_STATE.syncPromise = runSync;
        return runSync;
    }

    function buildCompiledLineView(origTokens, tokens) {
        // Khóa phân biệt dấu đối với cụm đa từ được bảo vệ và từ viết tắt bung rộng để tránh "sản" khớp "sàn", "bê" khớp "bể"
        for (let k = 0; k < tokens.length; k++) {
            if (tokens[k].abbrGroupId > 0) tokens[k].lockedAcc = true;
        }
        if (PL01_DICT_STATE.protectedMultiWordsAcc.size > 0 && tokens.length >= 2) {
            for (let i = 0; i < tokens.length; i++) {
                const maxP = Math.min(4, tokens.length - i);
                for (let pLen = maxP; pLen >= 2; pLen--) {
                    const accP = tokens
                        .slice(i, i + pLen)
                        .map((t) => t.normAcc)
                        .join(" ");
                    if (PL01_DICT_STATE.protectedMultiWordsAcc.has(accP)) {
                        for (let k = i; k < i + pLen; k++) {
                            tokens[k].lockedAcc = true;
                        }
                        break;
                    }
                }
            }
        }

        const accSet = new Set();
        const unaccSet = new Set();
        let accPad = " ";
        let unaccPad = " ";

        for (let i = 0; i < tokens.length; i++) {
            const st = tokens[i];
            accSet.add(st.normAcc);
            unaccSet.add(st.normUnacc);
            accPad += st.normAcc + " ";
            unaccPad += st.normUnacc + " ";
        }

        return {
            origTokens: origTokens,
            synTokens: tokens,
            accSet: accSet,
            unaccSet: unaccSet,
            accPad: accPad,
            unaccPad: unaccPad
        };
    }

    function getCompiledBoqLine(block) {
        const curVer = PL01_DICT_STATE.version;
        if (block._compiledDictVer === curVer && block._compiledBoq) {
            return block._compiledBoq;
        }
        const origTokens = tokenizeRawLineWithOffsets(block.raw);
        const synTokens = applyPl01SynonymsToTokenObjs(origTokens);
        const compiled = buildCompiledLineView(origTokens, synTokens);

        let sameAsOrig = synTokens.length === origTokens.length;
        if (sameAsOrig) {
            for (let i = 0; i < origTokens.length; i++) {
                if (synTokens[i].normAcc !== origTokens[i].normAcc) {
                    sameAsOrig = false;
                    break;
                }
            }
        }
        if (!sameAsOrig) {
            const rawTokenObjs = origTokens.map((t, idx) => ({
                normAcc: t.normAcc,
                normUnacc: t.normUnacc,
                hasAcc: hasVietnameseDiacritics(t.normAcc),
                origIndices: [idx],
                start: t.start,
                end: t.end
            }));
            compiled.rawView = buildCompiledLineView(origTokens, rawTokenObjs);
        } else {
            compiled.rawView = null;
        }

        block._compiledDictVer = curVer;
        block._compiledBoq = compiled;
        return compiled;
    }

    function getCompiledBoqPage(page) {
        const curVer = PL01_DICT_STATE.version;
        if (page._compiledDictVer === curVer && page._compiledPagePads) {
            return page._compiledPagePads;
        }
        let synPad = " ";
        let rawPad = " ";
        for (let i = 0; i < page.lines.length; i++) {
            const cl = getCompiledBoqLine(page.lines[i]);
            if (cl.unaccPad.length > 2) {
                synPad += cl.unaccPad.slice(1);
            }
            const rawView = cl.rawView || cl;
            if (rawView.unaccPad.length > 2) {
                rawPad += rawView.unaccPad.slice(1);
            }
        }
        const pads = { synUnaccPad: synPad, rawUnaccPad: rawPad };
        page._compiledDictVer = curVer;
        page._compiledPagePads = pads;
        return pads;
    }

    function parsePl01Query(rawQuery, useSynonyms = true) {
        const raw = String(rawQuery || "").trim();
        const toTokens = (txt) => {
            if (useSynonyms) return normalizeTextThroughSynonyms(txt);
            return tokenizeRawLineWithOffsets(String(txt || "")).map((t) => ({
                normAcc: t.normAcc,
                normUnacc: t.normUnacc,
                hasAcc: hasVietnameseDiacritics(t.normAcc)
            }));
        };

        const quotedPhrases = [];
        const quoteRe = /"([^"]+)"/g;
        let qm;
        while ((qm = quoteRe.exec(raw)) !== null) {
            const qSyn = toTokens(qm[1]);
            if (qSyn.length > 0) {
                quotedPhrases.push({
                    words: qSyn.map((t) => ({ acc: t.normAcc, unacc: t.normUnacc })),
                    unaccPadNeedle: " " + qSyn.map((t) => t.normUnacc).join(" ") + " "
                });
            }
        }

        const plainQuery = raw.replace(/"/g, " ").trim();
        const cleanTokens = toTokens(plainQuery);

        const structures = [];
        const materials = [];
        const locations = [];
        const actions = [];
        const specs = [];
        const seenStruct = new Set();
        const seenMat = new Set();
        const seenLoc = new Set();
        const seenAct = new Set();
        const seenSpec = new Set();

        const maxDictLen = PL01_DICT_STATE.maxDictLen || 1;
        const nC = cleanTokens.length;
        const lastCleanIdx = nC - 1;

        // Quy hoạch động phân tách cụm từ: tối đa hóa số từ thuộc từ điển -> ưu tiên cụm dài (len^2) -> ưu tiên khớp có dấu
        const dp = new Array(nC + 1).fill(null);
        dp[nC] = { covered: 0, lenSq: 0, accCount: 0, prioScore: 0, steps: [] };

        const catPrio = { structures: 4, materials: 3, locations: 2, actions: 1 };
        const isBetterDP = (a, b) => {
            if (!b) return true;
            if (a.covered !== b.covered) return a.covered > b.covered;
            if (a.lenSq !== b.lenSq) return a.lenSq > b.lenSq;
            if (a.accCount !== b.accCount) return a.accCount > b.accCount;
            return a.prioScore > b.prioScore;
        };

        for (let i = nC - 1; i >= 0; i--) {
            // Lựa chọn mặc định: token i rơi vào specs
            const nextDefault = dp[i + 1];
            let best = {
                covered: nextDefault.covered,
                lenSq: nextDefault.lenSq,
                accCount: nextDefault.accCount,
                prioScore: nextDefault.prioScore,
                steps: [{ type: "spec", start: i, len: 1 }, ...nextDefault.steps]
            };

            const tryMax = Math.min(maxDictLen, nC - i);
            for (let len = tryMax; len >= 1; len--) {
                const slice = cleanTokens.slice(i, i + len);
                const keyAcc = slice.map((t) => t.normAcc).join(" ");
                const mapAcc = PL01_DICT_STATE.dictByLenAcc.get(len);
                let matchedEntry = null;
                let matchedAcc = false;

                if (mapAcc && mapAcc.has(keyAcc)) {
                    matchedEntry = mapAcc.get(keyAcc);
                    matchedAcc = true;
                } else if (!slice.some((t) => t.hasAcc)) {
                    const keyUnacc = slice.map((t) => t.normUnacc).join(" ");
                    const mapUnacc = PL01_DICT_STATE.dictByLenUnacc.get(len);
                    if (mapUnacc && mapUnacc.has(keyUnacc)) {
                        matchedEntry = mapUnacc.get(keyUnacc);
                    }
                }

                if (matchedEntry) {
                    const next = dp[i + len];
                    const cand = {
                        covered: next.covered + len,
                        lenSq: next.lenSq + len * len,
                        accCount: next.accCount + (matchedAcc ? len : 0),
                        prioScore: next.prioScore + (catPrio[matchedEntry.category] || 0),
                        steps: [{ type: "dict", entry: matchedEntry, start: i, len: len }, ...next.steps]
                    };
                    if (isBetterDP(cand, best)) {
                        best = cand;
                    }
                }
            }
            dp[i] = best;
        }

        const chosenSteps = dp[0] ? dp[0].steps : [];
        for (let si2 = 0; si2 < chosenSteps.length; si2++) {
            const st = chosenSteps[si2];
            const lastSpanTok = cleanTokens[st.start + st.len - 1];
            const isTrailing = st.start + st.len - 1 === lastCleanIdx && !(lastSpanTok && lastSpanTok.abbrGroupId > 0);

            if (st.type === "dict") {
                const matchedEntry = st.entry;
                const item = {
                    raw: matchedEntry.raw,
                    key: matchedEntry.accPhrase,
                    words: matchedEntry.words,
                    isTrailing: isTrailing
                };
                if (matchedEntry.category === "structures") {
                    if (!seenStruct.has(item.key)) {
                        seenStruct.add(item.key);
                        structures.push(item);
                    }
                } else if (matchedEntry.category === "materials") {
                    if (!seenMat.has(item.key)) {
                        seenMat.add(item.key);
                        materials.push(item);
                    }
                } else if (matchedEntry.category === "locations") {
                    if (!seenLoc.has(item.key)) {
                        seenLoc.add(item.key);
                        locations.push(item);
                    }
                } else if (matchedEntry.category === "actions") {
                    if (!seenAct.has(item.key)) {
                        seenAct.add(item.key);
                        actions.push(item);
                    }
                } else if (!seenSpec.has(item.key)) {
                    seenSpec.add(item.key);
                    specs.push(item);
                }
            } else {
                const tok = cleanTokens[st.start];
                if (!seenSpec.has(tok.normUnacc)) {
                    seenSpec.add(tok.normUnacc);
                    specs.push({
                        raw: tok.normAcc,
                        key: tok.normUnacc,
                        words: [{ acc: tok.normAcc, unacc: tok.normUnacc }],
                        isTrailing: isTrailing
                    });
                }
            }
        }

        return {
            quotedPhrases,
            cleanTokens,
            buckets: { structures, materials, locations, actions, specs }
        };
    }

    function matchWordsInCompiledLine(words, cLine, allowTrailingPrefix, minPrefixLen = 1) {
        if (!words || words.length === 0) return null;
        const posLists = [];
        let accExactCount = 0;
        let usedPrefix = false;

        for (let wi = 0; wi < words.length; wi++) {
            const w = words[wi];
            const isLastW = wi === words.length - 1;
            const allowPrefix = allowTrailingPrefix && isLastW && w.unacc.length >= minPrefixLen;
            const positions = [];

            if (!allowPrefix && !cLine.unaccSet.has(w.unacc)) {
                return null;
            }

            for (let ti = 0; ti < cLine.synTokens.length; ti++) {
                const bt = cLine.synTokens[ti];
                if (bt.abbrGroupId > 0 && (words.length < 2 || words.length * 2 < bt.abbrGroupLen)) continue;
                const blockUnaccOnProtected = bt.lockedAcc && hasVietnameseDiacritics(w.acc);
                const abbrGroupId = bt.abbrGroupId || 0;
                const abbrGroupLen = bt.abbrGroupLen || 0;
                if (bt.normAcc === w.acc) {
                    positions.push({ ti, exactAcc: true, isPrefix: false, abbrGroupId, abbrGroupLen });
                } else if (!blockUnaccOnProtected && bt.normUnacc === w.unacc) {
                    positions.push({ ti, exactAcc: false, isPrefix: false, abbrGroupId, abbrGroupLen });
                } else if (allowPrefix && !blockUnaccOnProtected && bt.normUnacc.startsWith(w.unacc)) {
                    positions.push({ ti, exactAcc: false, isPrefix: true, abbrGroupId, abbrGroupLen });
                }
            }

            if (positions.length === 0) return null;
            posLists.push(positions);
        }

        // Từ viết tắt bung thành nhiều từ (vd: btct -> bê tông cốt thép) chỉ khớp khi khớp ít nhất 2 từ và >= 50% cụm
        const abbrHitsByGroup = new Map();
        for (let wi = 0; wi < posLists.length; wi++) {
            const list = posLists[wi];
            for (let pi = 0; pi < list.length; pi++) {
                const p = list[pi];
                if (p.abbrGroupId > 0) {
                    let hitSet = abbrHitsByGroup.get(p.abbrGroupId);
                    if (!hitSet) {
                        hitSet = new Set();
                        abbrHitsByGroup.set(p.abbrGroupId, hitSet);
                    }
                    hitSet.add(p.ti);
                }
            }
        }
        if (abbrHitsByGroup.size > 0) {
            for (let wi = 0; wi < posLists.length; wi++) {
                const filtered = posLists[wi].filter((p) => {
                    if (!p.abbrGroupId) return true;
                    const hitSet = abbrHitsByGroup.get(p.abbrGroupId);
                    return Boolean(hitSet && hitSet.size >= 2 && hitSet.size * 2 >= p.abbrGroupLen);
                });
                if (filtered.length === 0) return null;
                posLists[wi] = filtered;
            }
        }

        const isFullAbbrPos = (p) => {
            if (!p.abbrGroupId) return true;
            const hitSet = abbrHitsByGroup.get(p.abbrGroupId);
            return Boolean(hitSet && hitSet.size >= p.abbrGroupLen);
        };

        // Kiểm tra khớp liền mạch đúng thứ tự (ưu tiên khớp đầy đủ trước rồi mới tới viết tắt khớp một phần)
        let isContiguous = false;
        let chosen = null;
        if (words.length >= 2) {
            let fallbackSeq = null;
            for (let p0Idx = 0; p0Idx < posLists[0].length; p0Idx++) {
                const startPos = posLists[0][p0Idx];
                const seq = [startPos];
                let seqOk = true;
                for (let wi = 1; wi < words.length; wi++) {
                    const expectedTi = startPos.ti + wi;
                    const found = posLists[wi].find((p) => p.ti === expectedTi);
                    if (!found) {
                        seqOk = false;
                        break;
                    }
                    seq.push(found);
                }
                if (seqOk) {
                    if (seq.every(isFullAbbrPos)) {
                        isContiguous = true;
                        chosen = seq;
                        break;
                    }
                    if (!fallbackSeq) fallbackSeq = seq;
                }
            }
            if (!chosen && fallbackSeq) {
                isContiguous = true;
                chosen = fallbackSeq;
            }
        }

        if (!chosen) {
            chosen = posLists.map((list) => {
                return (
                    list.find((p) => isFullAbbrPos(p) && p.exactAcc) ||
                    list.find((p) => isFullAbbrPos(p) && !p.isPrefix) ||
                    list.find(isFullAbbrPos) ||
                    list.find((p) => p.exactAcc) ||
                    list.find((p) => !p.isPrefix) ||
                    list[0]
                );
            });
        }

        const matchedOrigIdxSet = new Set();
        const matchedUnaccSet = new Set();
        for (let i = 0; i < chosen.length; i++) {
            const pick = chosen[i];
            if (pick.exactAcc) accExactCount++;
            if (pick.isPrefix) usedPrefix = true;
            const synTok = cLine.synTokens[pick.ti];
            matchedUnaccSet.add(synTok.normUnacc);
            for (let oi = 0; oi < synTok.origIndices.length; oi++) {
                matchedOrigIdxSet.add(synTok.origIndices[oi]);
            }
        }

        return {
            matched: true,
            accExactCount,
            isContiguous,
            usedPrefix,
            posLists: posLists,
            chosenTi: chosen.map((p) => p.ti),
            origIndices: Array.from(matchedOrigIdxSet),
            unaccWords: Array.from(matchedUnaccSet)
        };
    }

    const PL01_ACC_NUMBER_WORDS = new Set([
        "một",
        "hai",
        "ba",
        "bốn",
        "năm",
        "lăm",
        "sáu",
        "bảy",
        "bẩy",
        "tám",
        "chín",
        "mười",
        "mươi",
        "rưỡi",
        "chục",
        "trăm",
        "nghìn",
        "ngàn",
        "triệu",
        "tỷ"
    ]);
    const PL01_UNACC_NUMBER_WORDS = new Set([
        "mot",
        "hai",
        "ba",
        "bon",
        "nam",
        "sau",
        "bay",
        "tam",
        "chin",
        "muoi",
        "tram",
        "nghin",
        "ngan",
        "trieu",
        "chuc"
    ]);

    function isPl01NumberToken(tok, lineHasDiacritics) {
        if (!tok) return false;
        if (/\d/.test(tok.normUnacc || "")) return true;
        if (tok.normAcc && PL01_ACC_NUMBER_WORDS.has(tok.normAcc)) return true;
        if (!lineHasDiacritics && tok.normUnacc && PL01_UNACC_NUMBER_WORDS.has(tok.normUnacc)) return true;
        return false;
    }

    function findTightestMatchedCluster(allPosLists, synTokens, origTokens) {
        const kCount = allPosLists ? allPosLists.length : 0;
        if (kCount < 2) return { minMaxGap: 0, gap3HasNumber: false, chosenTi: null };

        const lineHasDiacritics = Array.isArray(origTokens)
            ? origTokens.some((t) => t && hasVietnameseDiacritics(t.normAcc))
            : true;

        // Kiểm tra nhanh số tổ hợp; nếu nhỏ (<= 128) tìm chính xác tối ưu toàn cục
        let totalComb = 1;
        const trimmedLists = allPosLists.map((list) => {
            const arr = list.map((p) => p.ti);
            return arr.length > 6 ? arr.slice(0, 6) : arr;
        });
        for (let i = 0; i < kCount; i++) {
            totalComb *= trimmedLists[i].length;
            if (totalComb > 128) break;
        }

        let bestMaxGap = Infinity;
        let bestGap3HasNum = false;
        let bestSpan = Infinity;
        let bestInOrder = false;
        let bestChosen = null;

        const evaluatePick = (picked) => {
            const posArr = synTokens
                ? picked.map((ti) => {
                      const st = synTokens[ti];
                      return st && Array.isArray(st.origIndices) && st.origIndices.length > 0 ? st.origIndices[0] : ti;
                  })
                : picked.slice();
            let isInOrder = true;
            for (let i = 0; i < posArr.length - 1; i++) {
                if (posArr[i] > posArr[i + 1]) {
                    isInOrder = false;
                    break;
                }
            }
            const sorted = posArr.sort((a, b) => a - b);
            let maxGap = 0;
            let gap3AllHaveNum = true;
            let sawGap3 = false;
            for (let i = 0; i < sorted.length - 1; i++) {
                const gap = Math.max(0, sorted[i + 1] - sorted[i] - 1);
                if (gap > maxGap) maxGap = gap;
                if (gap === 3 && Array.isArray(origTokens)) {
                    sawGap3 = true;
                    let intervalHasNum = false;
                    for (let gi = sorted[i] + 1; gi < sorted[i + 1]; gi++) {
                        if (isPl01NumberToken(origTokens[gi], lineHasDiacritics)) {
                            intervalHasNum = true;
                            break;
                        }
                    }
                    if (!intervalHasNum) gap3AllHaveNum = false;
                }
            }
            const gap3HasNum = maxGap === 3 && sawGap3 && gap3AllHaveNum;
            const span = sorted[sorted.length - 1] - sorted[0];
            const isBetter =
                maxGap < bestMaxGap ||
                (maxGap === bestMaxGap && gap3HasNum && !bestGap3HasNum) ||
                (maxGap === bestMaxGap && gap3HasNum === bestGap3HasNum && span < bestSpan) ||
                (maxGap === bestMaxGap &&
                    gap3HasNum === bestGap3HasNum &&
                    span === bestSpan &&
                    isInOrder &&
                    !bestInOrder);
            if (isBetter) {
                bestMaxGap = maxGap;
                bestGap3HasNum = gap3HasNum;
                bestSpan = span;
                bestInOrder = isInOrder;
                bestChosen = picked.slice();
            }
        };

        if (totalComb <= 128) {
            const cur = new Array(kCount);
            const dfs = (idx) => {
                if (idx === kCount) {
                    evaluatePick(cur);
                    return;
                }
                const opts = trimmedLists[idx];
                for (let j = 0; j < opts.length; j++) {
                    cur[idx] = opts[j];
                    dfs(idx + 1);
                    if (bestMaxGap === 0 && bestSpan === kCount - 1 && bestInOrder) return;
                }
            };
            dfs(0);
        } else {
            // Fallback cửa sổ trượt cho dòng có nhiều từ lặp lại
            const cands = [];
            for (let wi = 0; wi < kCount; wi++) {
                const opts = allPosLists[wi];
                for (let j = 0; j < opts.length; j++) {
                    cands.push({ pos: opts[j].ti, wi: wi });
                }
            }
            cands.sort((a, b) => a.pos - b.pos);
            const lastPos = new Array(kCount).fill(-1);
            let seen = 0;
            for (let i = 0; i < cands.length; i++) {
                const c = cands[i];
                if (lastPos[c.wi] === -1) seen++;
                lastPos[c.wi] = c.pos;
                if (seen === kCount) {
                    evaluatePick(lastPos);
                    if (bestMaxGap === 0 && bestSpan === kCount - 1 && bestInOrder) break;
                }
            }
        }

        return { minMaxGap: bestMaxGap, gap3HasNumber: bestGap3HasNum, chosenTi: bestChosen };
    }

    function expandPl01QueryVariants(rawQuery) {
        const raw = String(rawQuery || "").trim();
        if (!raw || (PL01_DICT_STATE.synMultiByLenAcc.size === 0 && PL01_DICT_STATE.synMultiByLenUnacc.size === 0)) {
            return [raw];
        }
        const toks = tokenizeRawLineWithOffsets(raw);
        if (toks.length === 0) return [raw];

        const maxLen = PL01_DICT_STATE.maxSynLen || 1;
        let curVariants = [""];
        let cursor = 0;
        let i = 0;

        while (i < toks.length) {
            let matchedList = null;
            let matchedLen = 0;
            const tryMax = Math.min(maxLen, toks.length - i);
            for (let len = tryMax; len >= 1; len--) {
                const slice = toks.slice(i, i + len);
                const keyAcc = slice.map((t) => t.normAcc).join(" ");
                const mAcc = PL01_DICT_STATE.synMultiByLenAcc.get(len);
                if (mAcc && mAcc.has(keyAcc)) {
                    matchedList = mAcc.get(keyAcc);
                    matchedLen = len;
                    break;
                }
                if (!slice.some((t) => hasVietnameseDiacritics(t.normAcc))) {
                    const keyUnacc = slice.map((t) => t.normUnacc).join(" ");
                    const mUnacc = PL01_DICT_STATE.synMultiByLenUnacc.get(len);
                    if (mUnacc && mUnacc.has(keyUnacc)) {
                        matchedList = mUnacc.get(keyUnacc);
                        matchedLen = len;
                        break;
                    }
                }
            }

            if (matchedList && matchedList.length > 0) {
                const spanStart = toks[i].start;
                const spanEnd = toks[i + matchedLen - 1].end;
                const gapPrefix = raw.slice(cursor, spanStart);
                const nextVariants = [];
                for (let cIdx = 0; cIdx < curVariants.length; cIdx++) {
                    for (let altIdx = 0; altIdx < matchedList.length; altIdx++) {
                        const rep = matchedList[altIdx].map((w) => w.normAcc).join(" ");
                        nextVariants.push(curVariants[cIdx] + gapPrefix + rep);
                        if (nextVariants.length >= 6) break;
                    }
                    if (nextVariants.length >= 6) break;
                }
                curVariants = nextVariants;
                cursor = spanEnd;
                i += matchedLen;
            } else {
                i += 1;
            }
        }

        const tail = raw.slice(cursor);
        const out = [];
        const seen = new Set();
        curVariants.forEach((v) => {
            const full = (v + tail).trim();
            if (full && !seen.has(full)) {
                seen.add(full);
                out.push(full);
            }
        });
        return out.length > 0 ? out : [raw];
    }

    function buildCompiledPl01QuerySpec(qStr, cfg, useSynonyms = true) {
        const parsed = parsePl01Query(qStr, useSynonyms);
        const { quotedPhrases, cleanTokens, buckets } = parsed;
        if (cleanTokens.length === 0) return null;

        const hasQuotes = quotedPhrases.length > 0;
        const { structures, materials, locations, actions, specs } = buckets;
        const nS = structures.length;
        const nM = materials.length;
        const nL = locations.length;
        const nA = actions.length;
        const nP = specs.length;

        if (
            !hasQuotes &&
            cleanTokens.length === 1 &&
            nS === 0 &&
            nM === 0 &&
            nL === 0 &&
            nA === 0 &&
            cleanTokens[0].normUnacc.length < 3
        ) {
            return null;
        }

        const W = cfg.weights;
        const sumItemWords = (arr) =>
            arr.reduce((acc, it) => acc + Math.max(1, it && Array.isArray(it.words) ? it.words.length : 1), 0);
        const wS = nS > 0 ? W.structures * sumItemWords(structures) : 0;
        const wM = nM > 0 ? W.materials * sumItemWords(materials) : 0;
        const wL = nL > 0 ? W.locations * sumItemWords(locations) : 0;
        const wA = nA > 0 ? W.actions * sumItemWords(actions) : 0;
        const wP = nP > 0 ? W.specs * sumItemWords(specs) : 0;
        const activeWeight = wS + wM + wL + wA + wP;
        if (activeWeight <= 0) return null;

        const pagePreFilterTerms = [];
        if (nS > 0) {
            structures.forEach((s) => s.words.forEach((w) => pagePreFilterTerms.push(w.unacc)));
        } else {
            cleanTokens.forEach((t) => pagePreFilterTerms.push(t.normUnacc));
        }

        return {
            isRawSpec: !useSynonyms,
            hasQuotes,
            quotedPhrases,
            cleanTokens,
            structures,
            materials,
            locations,
            actions,
            specs,
            nS,
            nM,
            nL,
            nA,
            nP,
            wS,
            wM,
            wL,
            wA,
            wP,
            activeWeight,
            pagePreFilterTerms,
            minTrailingPrefixLen: cleanTokens.length >= 2 ? 1 : 3
        };
    }

    function applyClusterGapCap(scorePct, maxGap, gap3HasNumber, tiers) {
        if (maxGap > 3) return Math.min(scorePct, tiers.medium);
        if (maxGap === 3) return Math.min(scorePct, gap3HasNumber ? 65 : 60);
        if (maxGap === 2) return Math.min(scorePct, Math.min(tiers.exact - 1, Math.max(tiers.high, 75)));
        if (maxGap === 1) return Math.min(scorePct, Math.min(tiers.exact - 1, Math.max(tiers.high, 85)));
        return scorePct;
    }

    function evaluateBoqLineWithQuerySpec(block, cLine, pageNum, qSpec, cfg) {
        const {
            hasQuotes,
            quotedPhrases,
            structures,
            materials,
            locations,
            actions,
            specs,
            nS,
            nM,
            nL,
            nA,
            nP,
            wS,
            wM,
            wL,
            wA,
            wP,
            activeWeight,
            minTrailingPrefixLen
        } = qSpec;
        const W = cfg.weights;
        const primaryRatio = cfg.multi_structure_primary_ratio;
        const tiers = cfg.tiers;

        if (hasQuotes) {
            for (let qi = 0; qi < quotedPhrases.length; qi++) {
                if (!cLine.unaccPad.includes(quotedPhrases[qi].unaccPadNeedle)) return null;
            }
        }

        const MAX_MATCH_GAP_WORDS = 3;
        let earnedPoints = 0;
        let accExactBonus = 0;
        let contiguousBonus = 0;
        let prefixPenalty = 0;
        const allWordPosLists = [];
        const allWordWeights = [];
        const allChosenTiFallback = [];
        const allOrigIdxSet = new Set();
        const allMatchedUnaccSet = new Set();

        const collectMatch = (mRes, wordWeight = 0) => {
            accExactBonus += mRes.accExactCount;
            if (mRes.isContiguous) contiguousBonus += 1;
            if (mRes.usedPrefix) prefixPenalty += 1;
            if (Array.isArray(mRes.posLists)) {
                for (let pi2 = 0; pi2 < mRes.posLists.length; pi2++) {
                    allWordPosLists.push(mRes.posLists[pi2]);
                    allWordWeights.push(wordWeight);
                }
            }
            if (Array.isArray(mRes.chosenTi)) {
                for (let ci2 = 0; ci2 < mRes.chosenTi.length; ci2++) {
                    allChosenTiFallback.push(mRes.chosenTi[ci2]);
                }
            }
            mRes.origIndices.forEach((idx) => allOrigIdxSet.add(idx));
            mRes.unaccWords.forEach((uw) => allMatchedUnaccSet.add(uw));
        };

        if (nS > 0) {
            const structResults = [];
            let matchedStructCount = 0;
            for (let si = 0; si < nS; si++) {
                const sRes = matchWordsInCompiledLine(
                    structures[si].words,
                    cLine,
                    structures[si].isTrailing,
                    minTrailingPrefixLen
                );
                structResults.push(sRes);
                if (sRes) matchedStructCount++;
            }
            if (matchedStructCount === 0) return null;

            const primaryW = nS === 1 ? wS : wS * primaryRatio;
            const secondaryW = nS > 1 ? (wS * (1 - primaryRatio)) / (nS - 1) : 0;
            for (let si = 0; si < nS; si++) {
                const sRes = structResults[si];
                if (!sRes) continue;
                const itemW = si === 0 ? primaryW : secondaryW;
                const sWordCount = Math.max(1, structures[si].words ? structures[si].words.length : 1);
                earnedPoints += itemW;
                collectMatch(sRes, itemW / sWordCount);
            }
        }

        const secondaryCategories = [
            { items: materials, unitWeight: W.materials },
            { items: locations, unitWeight: W.locations },
            { items: actions, unitWeight: W.actions },
            { items: specs, unitWeight: W.specs }
        ];
        for (let ci = 0; ci < secondaryCategories.length; ci++) {
            const { items, unitWeight } = secondaryCategories[ci];
            if (items.length === 0) continue;
            for (let ii = 0; ii < items.length; ii++) {
                const res = matchWordsInCompiledLine(
                    items[ii].words,
                    cLine,
                    items[ii].isTrailing,
                    minTrailingPrefixLen
                );
                if (res) {
                    const itemWords = Math.max(1, items[ii].words ? items[ii].words.length : 1);
                    earnedPoints += unitWeight * itemWords;
                    collectMatch(res, unitWeight);
                }
            }
        }

        const rawPct = (earnedPoints / activeWeight) * 100;
        let scorePct = Math.round(rawPct);
        if (scorePct < tiers.medium) return null;

        const origToks = cLine.origTokens;
        const clusterInfo = findTightestMatchedCluster(allWordPosLists, cLine.synTokens, origToks);
        let overrideChosenTi = null;

        if (allWordPosLists.length >= 2) {
            if (clusterInfo.minMaxGap > MAX_MATCH_GAP_WORDS) {
                let cappedFull = Math.min(scorePct, tiers.medium);
                if (Array.isArray(clusterInfo.chosenTi) && clusterInfo.chosenTi.length >= 2) {
                    const slotEntries = clusterInfo.chosenTi
                        .map((ti, slotIdx) => {
                            const st = cLine.synTokens[ti];
                            const oi =
                                st && Array.isArray(st.origIndices) && st.origIndices.length > 0
                                    ? st.origIndices[0]
                                    : ti;
                            return { ti, oi, w: allWordWeights[slotIdx] || 0 };
                        })
                        .sort((a, b) => a.oi - b.oi);

                    const subClusters = [];
                    let curSub = [slotEntries[0]];
                    for (let si = 1; si < slotEntries.length; si++) {
                        if (slotEntries[si].oi - slotEntries[si - 1].oi - 1 <= MAX_MATCH_GAP_WORDS) {
                            curSub.push(slotEntries[si]);
                        } else {
                            subClusters.push(curSub);
                            curSub = [slotEntries[si]];
                        }
                    }
                    subClusters.push(curSub);

                    let bestSubPct = cappedFull;
                    for (let sci = 0; sci < subClusters.length; sci++) {
                        const sub = subClusters[sci];
                        const subEarned = sub.reduce((acc, e) => acc + e.w, 0);
                        let subPct = Math.min(tiers.exact - 1, Math.round((subEarned / activeWeight) * 100));
                        let subMaxGap = 0;
                        for (let k = 1; k < sub.length; k++) {
                            const g = Math.max(0, sub[k].oi - sub[k - 1].oi - 1);
                            if (g > subMaxGap) subMaxGap = g;
                        }
                        subPct = applyClusterGapCap(subPct, subMaxGap, true, tiers);
                        if (subPct > bestSubPct) {
                            bestSubPct = subPct;
                            overrideChosenTi = sub.map((e) => e.ti);
                        }
                    }
                    cappedFull = bestSubPct;
                }
                scorePct = cappedFull;
            } else {
                scorePct = applyClusterGapCap(scorePct, clusterInfo.minMaxGap, clusterInfo.gap3HasNumber, tiers);
            }
        }

        const effectiveChosenTi = overrideChosenTi || clusterInfo.chosenTi;
        if (scorePct < tiers.medium) return null;

        const tierPct = scorePct >= tiers.exact ? 100 : scorePct >= tiers.high ? 75 : 50;
        let sortedOrigIdx = [];
        const tightMatchedUnaccSet = new Set();
        if (effectiveChosenTi && effectiveChosenTi.length > 0) {
            const tightOrigSet = new Set();
            for (let ci = 0; ci < effectiveChosenTi.length; ci++) {
                const st = cLine.synTokens[effectiveChosenTi[ci]];
                if (st && st.origIndices) {
                    st.origIndices.forEach((oi) => {
                        tightOrigSet.add(oi);
                        if (origToks[oi] && origToks[oi].normUnacc) {
                            tightMatchedUnaccSet.add(origToks[oi].normUnacc);
                        }
                    });
                }
            }
            sortedOrigIdx = Array.from(tightOrigSet).sort((a, b) => a - b);
        }
        if (sortedOrigIdx.length === 0) {
            sortedOrigIdx = Array.from(allOrigIdxSet).sort((a, b) => a - b);
        }
        if (sortedOrigIdx.length === 0) return null;

        let sliceStart = sortedOrigIdx[0];
        let sliceEnd = sortedOrigIdx[sortedOrigIdx.length - 1];
        if (sliceEnd - sliceStart > 12) {
            const [runStart, runEnd] = findLongestContiguousRun(sortedOrigIdx);
            sliceStart = runStart;
            sliceEnd = runEnd;
        }

        const keptOrigIdx = sortedOrigIdx.filter((oi) => oi >= sliceStart && oi <= sliceEnd);
        const keyText = block.raw.slice(origToks[sliceStart].start, origToks[sliceEnd].end);
        const matchedRanges = keptOrigIdx.map((oi) => [origToks[oi].start, origToks[oi].end]);
        const spanPenalty = Math.max(0, sliceEnd - sliceStart + 1 - keptOrigIdx.length);
        const lineScore = scorePct * 1000 + accExactBonus * 2 + contiguousBonus * 5 - spanPenalty - prefixPenalty * 2;
        const usedSynTi = effectiveChosenTi && effectiveChosenTi.length > 0 ? effectiveChosenTi : allChosenTiFallback;

        return {
            pct: tierPct,
            scorePct: scorePct,
            keyText: keyText,
            normKey: normalizePl01SearchStr(keyText),
            pageNum: pageNum,
            contextLine: block.raw,
            matchedWords:
                tightMatchedUnaccSet.size > 0 ? Array.from(tightMatchedUnaccSet) : Array.from(allMatchedUnaccSet),
            matchedRanges: matchedRanges,
            usedSynTi: usedSynTi,
            score: lineScore
        };
    }

    function evaluateSecondaryClustersOnLine(block, cLine, pageNum, qSpec, cfg, initialBlockedTiSet) {
        const { structures, materials, locations, actions, specs, nS, wS, activeWeight, cleanTokens } = qSpec;
        const W = cfg.weights;
        const primaryRatio = cfg.multi_structure_primary_ratio;
        const tiers = cfg.tiers;
        const origToks = cLine.origTokens;
        const MAX_MATCH_GAP_WORDS = 3;

        const queryItems = [];
        if (nS > 0) {
            const primaryW = nS === 1 ? wS : wS * primaryRatio;
            const secondaryW = nS > 1 ? (wS * (1 - primaryRatio)) / (nS - 1) : 0;
            for (let si = 0; si < nS; si++) {
                const words = structures[si].words || [];
                const itemW = si === 0 ? primaryW : secondaryW;
                queryItems.push({
                    cat: "structures",
                    words: words,
                    unitWeight: itemW / Math.max(1, words.length)
                });
            }
        }
        [
            { cat: "materials", items: materials, uw: W.materials },
            { cat: "locations", items: locations, uw: W.locations },
            { cat: "actions", items: actions, uw: W.actions },
            { cat: "specs", items: specs, uw: W.specs }
        ].forEach(({ cat, items, uw }) => {
            for (let i = 0; i < items.length; i++) {
                queryItems.push({ cat, words: items[i].words || [], unitWeight: uw });
            }
        });

        const initialBlockedOrigSet = new Set();
        initialBlockedTiSet.forEach((ti) => {
            const st = cLine.synTokens[ti];
            if (st && Array.isArray(st.origIndices)) {
                st.origIndices.forEach((oi) => initialBlockedOrigSet.add(oi));
            }
        });

        const blocked = new Set(initialBlockedTiSet);
        const results = [];

        for (let iter = 0; iter < 4; iter++) {
            const wordSlots = [];
            let maxPossible = 0;

            for (let qi = 0; qi < queryItems.length; qi++) {
                const qItem = queryItems[qi];
                const words = qItem.words;
                for (let wi = 0; wi < words.length; wi++) {
                    const w = words[wi];
                    const positions = [];
                    for (let ti = 0; ti < cLine.synTokens.length; ti++) {
                        if (blocked.has(ti)) continue;
                        const bt = cLine.synTokens[ti];
                        if (bt.abbrGroupId > 0 && words.length < 2) continue;
                        const blockUnaccOnProtected = bt.lockedAcc && hasVietnameseDiacritics(w.acc);
                        if (bt.normAcc === w.acc) {
                            positions.push({ ti, exactAcc: true });
                        } else if (!blockUnaccOnProtected && bt.normUnacc === w.unacc) {
                            positions.push({ ti, exactAcc: false });
                        }
                    }
                    if (positions.length > 0) {
                        maxPossible += qItem.unitWeight;
                        wordSlots.push({
                            cat: qItem.cat,
                            itemIdx: qi,
                            itemWordCount: words.length,
                            unitWeight: qItem.unitWeight,
                            positions: positions
                        });
                    }
                }
            }

            if (wordSlots.length === 0) break;
            if (Math.round((maxPossible / activeWeight) * 100) < tiers.medium) break;

            const clusterInfo = findTightestMatchedCluster(
                wordSlots.map((ws) => ws.positions),
                cLine.synTokens,
                origToks
            );
            const pickedTis = wordSlots.length === 1 ? [wordSlots[0].positions[0].ti] : clusterInfo.chosenTi || [];
            if (pickedTis.length === 0) break;

            const pickedOrigSet = new Set();
            for (let i = 0; i < pickedTis.length; i++) {
                const st = cLine.synTokens[pickedTis[i]];
                if (st && st.origIndices) st.origIndices.forEach((oi) => pickedOrigSet.add(oi));
            }
            const allSortedOrig = Array.from(pickedOrigSet).sort((a, b) => a - b);
            if (allSortedOrig.length === 0) break;

            let sliceStart = allSortedOrig[0];
            let sliceEnd = allSortedOrig[allSortedOrig.length - 1];
            if (sliceEnd - sliceStart > 12) {
                const [runStart, runEnd] = findLongestContiguousRun(allSortedOrig);
                sliceStart = runStart;
                sliceEnd = runEnd;
            }

            const survivingOrig = allSortedOrig.filter((oi) => oi >= sliceStart && oi <= sliceEnd);
            const usedSynTi = [];
            const survivingSlots = [];
            const matchedUnaccSet = new Set();
            let accExactBonus = 0;

            for (let i = 0; i < wordSlots.length; i++) {
                const ti = pickedTis[i];
                const st = cLine.synTokens[ti];
                if (!st || !st.origIndices || !st.origIndices.some((oi) => oi >= sliceStart && oi <= sliceEnd)) {
                    continue;
                }
                usedSynTi.push(ti);
                survivingSlots.push(wordSlots[i]);
                const pObj = wordSlots[i].positions.find((p) => p.ti === ti);
                if (pObj && pObj.exactAcc) accExactBonus++;
                st.origIndices.forEach((oi) => {
                    if (origToks[oi] && origToks[oi].normUnacc) matchedUnaccSet.add(origToks[oi].normUnacc);
                });
            }

            if (usedSynTi.length === 0) break;
            usedSynTi.forEach((ti) => blocked.add(ti));

            const structHitsByItem = new Map();
            const hitsByItem = new Map();
            let earnedPoints = 0;
            for (let i = 0; i < survivingSlots.length; i++) {
                const sl = survivingSlots[i];
                earnedPoints += sl.unitWeight;
                hitsByItem.set(sl.itemIdx, (hitsByItem.get(sl.itemIdx) || 0) + 1);
                if (sl.cat === "structures") {
                    structHitsByItem.set(sl.itemIdx, (structHitsByItem.get(sl.itemIdx) || 0) + 1);
                }
            }

            let hasStructMatch = nS === 0;
            if (nS > 0) {
                for (const [itemIdx, hits] of structHitsByItem.entries()) {
                    const req = Math.ceil(queryItems[itemIdx].words.length / 2);
                    if (hits >= req) {
                        hasStructMatch = true;
                        break;
                    }
                }
            }
            if (!hasStructMatch) continue;
            if (cleanTokens.length >= 2 && (nS === 0 || initialBlockedTiSet.size > 0) && survivingSlots.length < 2) {
                continue;
            }

            let hasPartialPhrase = survivingSlots.length < cleanTokens.length;
            if (!hasPartialPhrase) {
                for (const [itemIdx, hits] of hitsByItem.entries()) {
                    if (hits < queryItems[itemIdx].words.length) {
                        hasPartialPhrase = true;
                        break;
                    }
                }
            }

            // Tránh tạo match phụ khi phần dư chỉ là từ lặp/cụm dở dang dính liền ngay cạnh cụm chính
            if (initialBlockedOrigSet.size > 0 && hasPartialPhrase) {
                let touchesPrimaryPhrase = false;
                for (let si = 0; si < survivingOrig.length && !touchesPrimaryPhrase; si++) {
                    const oi = survivingOrig[si];
                    for (const bOi of initialBlockedOrigSet) {
                        if (Math.abs(oi - bOi) <= 1) {
                            const leftOi = Math.min(oi, bOi);
                            const rightOi = Math.max(oi, bOi);
                            if (
                                leftOi === rightOi ||
                                /^\s*$/.test(block.raw.slice(origToks[leftOi].end, origToks[rightOi].start))
                            ) {
                                touchesPrimaryPhrase = true;
                                break;
                            }
                        }
                    }
                }
                if (touchesPrimaryPhrase) continue;
            }

            let scorePct = Math.round((earnedPoints / activeWeight) * 100);
            if (scorePct < tiers.medium) continue;

            if (survivingSlots.length >= 2) {
                scorePct = applyClusterGapCap(scorePct, clusterInfo.minMaxGap, clusterInfo.gap3HasNumber, tiers);
            }
            if (hasPartialPhrase) {
                scorePct = Math.min(scorePct, tiers.exact - 1);
            }
            if (scorePct < tiers.medium) continue;

            const tierPct = scorePct >= tiers.exact ? 100 : scorePct >= tiers.high ? 75 : 50;
            const keyText = block.raw.slice(origToks[sliceStart].start, origToks[sliceEnd].end);
            const matchedRanges = survivingOrig.map((oi) => [origToks[oi].start, origToks[oi].end]);
            const spanPenalty = Math.max(0, sliceEnd - sliceStart + 1 - survivingOrig.length);
            const lineScore = scorePct * 1000 + accExactBonus * 2 - spanPenalty;

            results.push({
                pct: tierPct,
                scorePct: scorePct,
                keyText: keyText,
                normKey: normalizePl01SearchStr(keyText),
                pageNum: pageNum,
                contextLine: block.raw,
                matchedWords: Array.from(matchedUnaccSet),
                matchedRanges: matchedRanges,
                score: lineScore
            });
        }

        return results;
    }

    function evaluateBoqLineClustersWithQuerySpec(block, cLine, pageNum, qSpec, cfg) {
        const primary = evaluateBoqLineWithQuerySpec(block, cLine, pageNum, qSpec, cfg);
        if (qSpec.hasQuotes && !primary) return [];
        const blocked = new Set(primary && Array.isArray(primary.usedSynTi) ? primary.usedSynTi : []);
        const secondaryList = evaluateSecondaryClustersOnLine(block, cLine, pageNum, qSpec, cfg, blocked);
        return primary ? [primary, ...secondaryList] : secondaryList;
    }

    function matchSinglePl01Record(record, rawQuery, onLineMatch) {
        const rawTrimmed = String(rawQuery || "").trim();
        if (!rawTrimmed) return null;
        const hasRawQuotes = /"[^"]+"/.test(rawTrimmed);
        const rawNoQuotes = rawTrimmed.replace(/"/g, "").trim();
        if (!hasRawQuotes && rawNoQuotes.length < 3) {
            return null;
        }

        if (!PL01_DICT_STATE.ready) {
            hydratePl01DictionaryFromCache();
        }

        const cfg = PL01_DICT_STATE.scoring;
        const variantStrings = expandPl01QueryVariants(rawQuery);
        const querySpecs = variantStrings.map((vs) => buildCompiledPl01QuerySpec(vs, cfg, true)).filter(Boolean);
        const anySynHasStruct = querySpecs.some((qs) => qs.nS > 0);
        const synUnaccSet = new Set();
        for (let i = 0; i < querySpecs.length; i++) {
            const toks = querySpecs[i].cleanTokens || [];
            for (let j = 0; j < toks.length; j++) {
                if (toks[j] && toks[j].normUnacc) synUnaccSet.add(toks[j].normUnacc);
            }
        }
        const rawSpec = buildCompiledPl01QuerySpec(rawQuery, cfg, false);
        if (rawSpec) {
            rawSpec.requireRawOnlyTokens =
                anySynHasStruct && rawSpec.nS === 0
                    ? rawSpec.cleanTokens.map((t) => t.normUnacc).filter((u) => !synUnaccSet.has(u))
                    : [];
            if (!(anySynHasStruct && rawSpec.nS === 0 && rawSpec.requireRawOnlyTokens.length === 0)) {
                querySpecs.push(rawSpec);
            }
        }
        if (querySpecs.length === 0) return null;

        const rawMatches = [];

        for (let pIdx = 0; pIdx < record.pages.length; pIdx++) {
            const page = record.pages[pIdx];
            const pagePads = getCompiledBoqPage(page);

            const activeSpecsOnPage = [];
            for (let sIdx = 0; sIdx < querySpecs.length; sIdx++) {
                const qs = querySpecs[sIdx];
                const targetPagePad = qs.isRawSpec ? pagePads.rawUnaccPad : pagePads.synUnaccPad;
                if (qs.hasQuotes) {
                    let quotesOk = true;
                    for (let qi = 0; qi < qs.quotedPhrases.length; qi++) {
                        if (!targetPagePad.includes(qs.quotedPhrases[qi].unaccPadNeedle)) {
                            quotesOk = false;
                            break;
                        }
                    }
                    if (!quotesOk) continue;
                }
                if (qs.pagePreFilterTerms.length > 0) {
                    let pageHasCand = false;
                    for (let ti = 0; ti < qs.pagePreFilterTerms.length; ti++) {
                        const needle = qs.pagePreFilterTerms[ti];
                        const needlePad = needle.length >= 3 ? " " + needle : " " + needle + " ";
                        if (targetPagePad.includes(needlePad)) {
                            pageHasCand = true;
                            break;
                        }
                    }
                    if (!pageHasCand) continue;
                }
                activeSpecsOnPage.push(qs);
            }
            if (activeSpecsOnPage.length === 0) continue;

            for (let lIdx = 0; lIdx < page.lines.length; lIdx++) {
                const block = page.lines[lIdx];
                const cLine = getCompiledBoqLine(block);
                if (cLine.synTokens.length === 0) continue;

                const bestByRange = new Map();
                for (let sIdx = 0; sIdx < activeSpecsOnPage.length; sIdx++) {
                    const qs = activeSpecsOnPage[sIdx];
                    const targetLineView = qs.isRawSpec ? cLine.rawView || cLine : cLine;
                    const cands = evaluateBoqLineClustersWithQuerySpec(block, targetLineView, page.pageNum, qs, cfg);
                    for (let cIdx = 0; cIdx < cands.length; cIdx++) {
                        const cand = cands[cIdx];
                        if (
                            qs.isRawSpec &&
                            Array.isArray(qs.requireRawOnlyTokens) &&
                            qs.requireRawOnlyTokens.length > 0
                        ) {
                            const mw = Array.isArray(cand.matchedWords) ? cand.matchedWords : [];
                            if (!qs.requireRawOnlyTokens.some((u) => mw.includes(u))) {
                                continue;
                            }
                        }
                        const rSig =
                            Array.isArray(cand.matchedRanges) && cand.matchedRanges.length > 0
                                ? cand.matchedRanges.map((r) => `${r[0]}:${r[1]}`).join(",")
                                : cand.normKey;
                        const prev = bestByRange.get(rSig);
                        if (!prev || cand.pct > prev.pct || (cand.pct === prev.pct && cand.score > prev.score)) {
                            bestByRange.set(rSig, cand);
                        }
                    }
                }
                const lineCands = Array.from(bestByRange.values());
                lineCands.sort(
                    (a, b) =>
                        b.pct - a.pct ||
                        b.score - a.score ||
                        (b.matchedRanges ? b.matchedRanges.length : 0) - (a.matchedRanges ? a.matchedRanges.length : 0)
                );
                const keptLineCands = [];
                for (let li = 0; li < lineCands.length; li++) {
                    const cand = lineCands[li];
                    const cRanges = Array.isArray(cand.matchedRanges) ? cand.matchedRanges : [];
                    const overlaps =
                        cRanges.length > 0 &&
                        keptLineCands.some(
                            (k) =>
                                Array.isArray(k.matchedRanges) &&
                                k.matchedRanges.some(([s2, e2]) => cRanges.some(([s1, e1]) => s1 < e2 && e1 > s2))
                        );
                    if (!overlaps) {
                        keptLineCands.push(cand);
                        if (!onLineMatch) rawMatches.push(cand);
                    }
                }
                if (onLineMatch && keptLineCands.length > 0) onLineMatch(block, keptLineCands[0]);
            }
        }

        if (rawMatches.length === 0) return null;

        const groupMap = new Map();
        let bestPct = 0;
        let bestScorePct = 0;
        let totalScore = 0;

        rawMatches.forEach((m) => {
            if (m.pct > bestPct) bestPct = m.pct;
            if (m.scorePct > bestScorePct) bestScorePct = m.scorePct;
            totalScore += m.score;

            const gKey = `${m.pct}|${m.normKey}`;
            if (!groupMap.has(gKey)) {
                groupMap.set(gKey, {
                    pct: m.pct,
                    scorePct: m.scorePct,
                    keyText: m.keyText,
                    normKey: m.normKey,
                    count: 1,
                    firstPage: m.pageNum,
                    bestPage: m.pageNum,
                    bestContextLine: m.contextLine,
                    bestContextScore: m.score,
                    matchedWords: m.matchedWords,
                    matchedRanges: m.matchedRanges,
                    exactLocations: m.pct === 100 ? [m] : undefined,
                    distinctContexts: new Set([m.contextLine])
                });
            } else {
                const g = groupMap.get(gKey);
                g.count++;
                if (m.scorePct > g.scorePct) g.scorePct = m.scorePct;
                if (m.pageNum < g.firstPage) g.firstPage = m.pageNum;
                g.exactLocations?.push(m);
                g.distinctContexts.add(m.contextLine);
                if (m.score > g.bestContextScore) {
                    g.bestContextScore = m.score;
                    g.keyText = m.keyText;
                    g.bestPage = m.pageNum;
                    g.bestContextLine = m.contextLine;
                    g.matchedWords = m.matchedWords;
                    g.matchedRanges = m.matchedRanges;
                }
            }
        });

        const groups = Array.from(groupMap.values()).map((g) => {
            return {
                pct: g.pct,
                scorePct: g.scorePct,
                keyText: g.keyText,
                normKey: g.normKey,
                count: g.count,
                firstPage: g.firstPage,
                bestPage: g.bestPage,
                bestContextLine: g.bestContextLine,
                matchedWords: g.matchedWords,
                matchedRanges: g.matchedRanges,
                exactLocations: g.exactLocations,
                extraLocations: Math.max(0, g.distinctContexts.size - 1)
            };
        });

        groups.sort(
            (a, b) => b.pct - a.pct || b.scorePct - a.scorePct || b.count - a.count || a.firstPage - b.firstPage
        );

        let count100 = 0;
        let count75 = 0;
        let count50 = 0;
        rawMatches.forEach((m) => {
            if (m.pct === 100) count100++;
            else if (m.pct === 75) count75++;
            else if (m.pct === 50) count50++;
        });
        const bestCount = bestPct === 100 ? count100 : bestPct === 75 ? count75 : count50;
        const hasLower75 = bestPct > 75 && count75 > 0;
        const hasLower50 = bestPct > 50 && count50 > 0;
        const hasLowerTier = hasLower75 || hasLower50;

        return {
            fileId: record.fileId,
            maHD: record.maHD,
            apStart: record.apStart,
            rawQuery: rawQuery.trim(),
            bestPct: bestPct,
            bestScorePct: bestScorePct,
            bestCount: bestCount,
            count100: count100,
            count75: count75,
            count50: count50,
            hasLowerTier: hasLowerTier,
            hasLower75: hasLower75,
            hasLower50: hasLower50,
            totalMatches: rawMatches.length,
            totalScore: bestScorePct * 100000 + totalScore,
            groups: groups
        };
    }

    function findLongestContiguousRun(sortedIndices) {
        if (!sortedIndices || sortedIndices.length === 0) return [0, 0];
        let bestStart = sortedIndices[0],
            bestEnd = sortedIndices[0];
        let curStart = sortedIndices[0],
            curEnd = sortedIndices[0];
        for (let i = 1; i < sortedIndices.length; i++) {
            if (sortedIndices[i] - curEnd <= 2) {
                curEnd = sortedIndices[i];
                if (curEnd - curStart > bestEnd - bestStart) {
                    bestStart = curStart;
                    bestEnd = curEnd;
                }
            } else {
                curStart = sortedIndices[i];
                curEnd = sortedIndices[i];
            }
        }
        return [bestStart, bestEnd];
    }

    /**
     * Kiểm toán nhanh chất lượng dữ liệu đã index trong Index_PL01 và kết quả search #.
     */
    function auditPl01IndexQuality(options = {}) {
        if (!PL01_INDEX_STATE.ready) {
            console.warn("Index_PL01 chưa sẵn sàng. Đang đồng bộ hoặc chưa tải xong.");
            return null;
        }
        if (!PL01_DICT_STATE.ready) hydratePl01DictionaryFromCache();

        const allRecords = Array.from(PL01_INDEX_STATE.byFileId.values());
        const sampleSize = Number(options.sampleSize) || 0;
        let records = allRecords;
        if (sampleSize > 0 && sampleSize < allRecords.length) {
            const step = allRecords.length / sampleSize;
            records = [];
            for (let i = 0; i < sampleSize; i++) {
                records.push(allRecords[Math.floor(i * step)]);
            }
        }

        const testQueries = Array.isArray(options.queries)
            ? options.queries
            : [
                  "vach thang may",
                  "phong dem ctb",
                  "cua chong chay",
                  "be tong cot thep",
                  "son lot",
                  "tran thach cao",
                  "vach kinh",
                  "lat gach",
                  "lan can",
                  "ong thoat nuoc"
              ];

        const VALID_BOQ_PREFIXES = new Set([
            "bt",
            "btct",
            "sxld",
            "ccld",
            "ccd",
            "cld",
            "pccc",
            "mba",
            "xlnt",
            "wc",
            "led",
            "mdf",
            "hdf",
            "pvc",
            "upvc",
            "hdpe",
            "ppr",
            "sus",
            "ram",
            "dvt",
            "stt",
            "cnc",
            "alu",
            "acm",
            "acp",
            "mep",
            "hvac",
            "lam",
            "son",
            "op",
            "bo",
            "cua",
            "cot",
            "dam",
            "san",
            "mai",
            "ham",
            "khu",
            "lo",
            "be",
            "go",
            "tu",
            "ke",
            "xe",
            "nha",
            "pha",
            "ba",
            "da",
            "do",
            "ve",
            "ca",
            "co",
            "la",
            "ra",
            "an",
            "at",
            "am",
            "ao",
            "ep",
            "ke",
            "ha",
            "hi",
            "so",
            "tp",
            "kt",
            "kl",
            "vl",
            "nc",
            "dg",
            "tt",
            "qc",
            "tc",
            "ht",
            "td",
            "cs",
            "ms",
            "dt",
            "dv",
            "vp",
            "ph",
            "va"
        ]);
        const NEXT_COUNTED_UNIT_RE =
            /^(tang|lop|cua|bo|cai|mat|ben|loai|he|lan|buoc|chiec|cay|tam|truc|khoi|thang|nam|ngay|gio|phut|mm|cm|dm|m|m2|m3|md|kg|tan|lit|o|vi|diem|cum|can|phan|dot|cot|dam|vach|phong|o|lo|den|quat|van|ong|cap|soi|cuon|thung|bao|nguoi)$/;
        const STT_LEAK_RE = /^(\d{1,3}(?:\.\d{1,2})?|[IVX]{1,4}|[A-Z]{1,2})([.)])?\s+([A-ZÀ-Ỹa-zà-ỹ]{2,})/;
        const UNIT_ONLY_RE =
            /^(?:m|m2|m3|md|mm|cm|dm|kg|tấn|tan|lít|lit|cái|cai|bộ|bo|chiếc|chiec|tấm|tam|viên|vien|cuộn|cuon|cây|cay|ống|ong|điểm|diem|gói|goi|\d[\d.,\s]*)$/i;
        const TAIL_UNIT_NUM_RE =
            /\s+(?:m2|m3|md|cái|bộ|chiếc|tấm|viên|kg|tấn)\s+\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?(?:\s+\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?){0,2}$/i;

        const flaggedFiles = [];
        const totals = {
            totalIndexedFiles: allRecords.length,
            auditedFiles: records.length,
            totalLines: 0,
            cleanFiles: 0,
            sttLeak: 0,
            unitOrNumLeak: 0,
            headerLeak: 0,
            lowLinesSuspect: 0,
            longLineSuspect: 0,
            searchLineDup: 0
        };

        records.forEach((rec) => {
            const issues = { sttLeak: [], unitOrNumLeak: [], headerLeak: [], longLineSuspect: [], searchLineDup: [] };
            let recLines = 0;

            (rec.pages || []).forEach((p) => {
                (p.lines || []).forEach((blk) => {
                    const raw = String(blk.raw || "").trim();
                    if (!raw) return;
                    recLines++;
                    totals.totalLines++;

                    const mStt = raw.match(STT_LEAK_RE);
                    if (mStt) {
                        const tok0 = mStt[1];
                        const punct0 = mStt[2] || "";
                        const tok1 = mStt[3];
                        const tok0Lower = tok0.toLowerCase();
                        const tok1Norm = stripPl01Accents(tok1);
                        const nextStartsUpper = tok1[0] === tok1[0].toUpperCase() && tok1[0] !== tok1[0].toLowerCase();
                        const isNum = /^\d/.test(tok0);
                        const isRoman = /^[IVX]{1,4}$/.test(tok0);
                        const isOcrRomanLike =
                            tok0.length === 2 && (/[IVXH]/.test(tok0) || Boolean(punct0)) && nextStartsUpper;
                        const isSingleLetterStt = tok0.length === 1 && nextStartsUpper;
                        if (
                            !hasVietnameseDiacritics(tok0) &&
                            !VALID_BOQ_PREFIXES.has(tok0Lower) &&
                            !(isNum && !punct0 && NEXT_COUNTED_UNIT_RE.test(tok1Norm)) &&
                            (isNum || isRoman || isOcrRomanLike || isSingleLetterStt)
                        ) {
                            issues.sttLeak.push(`Tr.${p.pageNum}: ${raw.slice(0, 70)}`);
                        }
                    }

                    if (UNIT_ONLY_RE.test(raw) || TAIL_UNIT_NUM_RE.test(raw)) {
                        issues.unitOrNumLeak.push(`Tr.${p.pageNum}: ${raw.slice(0, 70)}`);
                    }

                    const norm = blk.norm || normalizePl01SearchStr(raw);
                    if (
                        /\bstt\b/.test(norm) &&
                        /\b(noi dung|hang muc|dien giai)\b/.test(norm) &&
                        /\b(dvt|don vi|khoi luong|don gia|thanh tien)\b/.test(norm)
                    ) {
                        issues.headerLeak.push(`Tr.${p.pageNum}: ${raw.slice(0, 70)}`);
                    }

                    if (raw.length > 280) {
                        issues.longLineSuspect.push(`Tr.${p.pageNum} (${raw.length}c): ${raw.slice(0, 70)}...`);
                    }
                });
            });

            const lowLines = (rec.pages || []).length >= 2 && recLines <= rec.pages.length;

            testQueries.forEach((q) => {
                const mRes = matchSinglePl01Record(rec, q);
                if (!mRes || !Array.isArray(mRes.groups)) return;
                const byLine = new Map();
                mRes.groups.forEach((g) => {
                    const lk = `${g.bestPage}|${g.bestContextLine}`;
                    if (!byLine.has(lk)) byLine.set(lk, []);
                    byLine.get(lk).push(g);
                });
                byLine.forEach((gs) => {
                    if (gs.length >= 2) {
                        const hasSingleLeftover = gs.some(
                            (g) => normalizePl01SearchStr(g.keyText).split(" ").filter(Boolean).length < 2
                        );
                        if (hasSingleLeftover) {
                            issues.searchLineDup.push(
                                `"${q}" Tr.${gs[0].bestPage}: [${gs.map((x) => `${x.pct}% ${x.keyText}`).join(" | ")}]`
                            );
                        }
                    }
                });
            });

            const issueCount =
                issues.sttLeak.length +
                issues.unitOrNumLeak.length +
                issues.headerLeak.length +
                issues.longLineSuspect.length +
                issues.searchLineDup.length +
                (lowLines ? 1 : 0);

            if (issueCount === 0) {
                totals.cleanFiles++;
            } else {
                if (issues.sttLeak.length) totals.sttLeak++;
                if (issues.unitOrNumLeak.length) totals.unitOrNumLeak++;
                if (issues.headerLeak.length) totals.headerLeak++;
                if (lowLines) totals.lowLinesSuspect++;
                if (issues.longLineSuspect.length) totals.longLineSuspect++;
                if (issues.searchLineDup.length) totals.searchLineDup++;

                const sampleMsg =
                    issues.sttLeak[0] ||
                    issues.unitOrNumLeak[0] ||
                    issues.headerLeak[0] ||
                    issues.searchLineDup[0] ||
                    issues.longLineSuspect[0] ||
                    `Ít dòng (${recLines} dòng / ${rec.pages.length} trang)`;

                flaggedFiles.push({
                    maHD: rec.maHD,
                    fileId: rec.fileId,
                    pages: (rec.pages || []).length,
                    lines: recLines,
                    stt: issues.sttLeak.length,
                    unitNum: issues.unitOrNumLeak.length,
                    header: issues.headerLeak.length,
                    longLine: issues.longLineSuspect.length,
                    lowLines: lowLines ? 1 : 0,
                    searchDup: issues.searchLineDup.length,
                    issueCount: issueCount,
                    sample: sampleMsg,
                    details: issues
                });
            }
        });

        flaggedFiles.sort((a, b) => b.issueCount - a.issueCount);

        if (options.verbose !== false) {
            console.group(
                `📊 [AUDIT PL01] Đã quét ${totals.auditedFiles}/${totals.totalIndexedFiles} file (${totals.totalLines} dòng)`
            );
            console.log("Tổng hợp:", {
                "Sạch 100%": totals.cleanFiles,
                "Dính STT": totals.sttLeak,
                "Lọt ĐVT/Số": totals.unitOrNumLeak,
                "Lọt Header": totals.headerLeak,
                "Dòng quá dài (>280c)": totals.longLineSuspect,
                "Ít dòng bất thường": totals.lowLinesSuspect,
                "Search # tách mảnh": totals.searchLineDup
            });
            if (flaggedFiles.length > 0) {
                console.table(
                    flaggedFiles.slice(0, 20).map((f) => ({
                        maHD: f.maHD,
                        trang: f.pages,
                        dong: f.lines,
                        STT: f.stt,
                        DVT_So: f.unitNum,
                        Header: f.header,
                        Dai: f.longLine,
                        ItDong: f.lowLines,
                        SearchDup: f.searchDup,
                        ViDu: f.sample
                    }))
                );
                const dupFiles = flaggedFiles.filter((f) => f.searchDup > 0);
                if (dupFiles.length > 0) {
                    console.log(
                        "🔍 Chi tiết Search # tách mảnh:",
                        dupFiles.map((f) => ({ maHD: f.maHD, cases: f.details.searchLineDup }))
                    );
                }
                const unitFiles = flaggedFiles.filter((f) => f.unitNum > 0).slice(0, 10);
                if (unitFiles.length > 0) {
                    console.log(
                        "📏 Top mẫu Lọt ĐVT/Số:",
                        unitFiles.map((f) => ({
                            maHD: f.maHD,
                            count: f.unitNum,
                            samples: f.details.unitOrNumLeak.slice(0, 3)
                        }))
                    );
                }
            } else {
                console.log("✅ Không phát hiện lỗi cột hay lỗi tách search # trên tập kiểm tra.");
            }
            console.groupEnd();
        }

        return { summary: totals, flaggedFiles: flaggedFiles };
    }

    BV.pl01Index = {
        state: PL01_INDEX_STATE,
        dictState: PL01_DICT_STATE,
        loadDictionary: loadPl01Dictionary,
        compileDictionary: compilePl01Dictionary,
        parseQuery: parsePl01Query,
        sync: syncPl01Indexes,
        clearLocal: clearLocalPl01Indexes,
        matchContract: matchSinglePl01Record,
        matchPriceRows(rows, queries) {
            const pages = new Map();
            const matches = new Map();
            rows.forEach((row) => {
                if (!pages.has(row.page)) pages.set(row.page, { pageNum: row.page, lines: [] });
                pages.get(row.page).lines.push({ raw: row.workContent ?? row.name, row });
            });
            const record = { pages: Array.from(pages.values()) };
            queries.forEach((query) => {
                matchSinglePl01Record(record, query, ({ row }, match) => {
                    const previous = matches.get(row);
                    if (
                        match.pct >= 75 &&
                        (!previous ||
                            match.pct > previous.pct ||
                            (match.pct === previous.pct && match.score > previous.score))
                    ) {
                        matches.set(row, { ...match, matchedPriceQuery: query });
                    }
                });
            });
            return Array.from(matches, ([row, { pct, matchedRanges, matchedPriceQuery }]) => ({
                ...row,
                pct,
                matchedRanges,
                matchedPriceQuery
            }));
        },
        formatDropdownText: formatPl01DropdownText,
        formatPriceName: formatPl01PriceName,
        normalizePriceGroupingName: normalizePl01PriceGroupingName,
        findPriceLocationLabel: findPl01PriceLocationLabel,
        decodeShard: decompressManifest,
        audit: auditPl01IndexQuality,
        normalize: normalizePl01SearchStr,
        normalizeAccented: normalizePl01AccentedStr
    };

    BV.utils = {
        isConstrainedMobile,
        scalesEqual,
        round1,
        startBackgroundKeepAlive,
        stopBackgroundKeepAlive,
        updateLoaderProgress,
        stopSoftProgress,
        startSoftProgress,
        showLoading,
        hideLoading,
        setAntiExitGuard,
        updateProcessProgress
    };

    BV.storage = {
        putSessionCache,
        getSessionCache,
        openDB,
        bitmapKey,
        getLocalPdfBinary,
        saveLocalPdfBinary,
        deleteLocalPdfBinary,
        getLocalManifest,
        saveLocalManifest,
        deleteLocalManifest,
        clearLocalDocumentCache,
        getPageBitmap,
        savePageBitmap,
        clearFilePageBitmaps,
        rememberLocalFile,
        compressManifest,
        decompressManifest
    };
})();
