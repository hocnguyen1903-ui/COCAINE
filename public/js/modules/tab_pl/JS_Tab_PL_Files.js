// ==========================================================================
// 6. HỆ THỐNG QUẢN LÝ FILE SCAN (VIEW, UPLOAD, RENDER)
// ==========================================================================

let currentScanMode = "single"; // "single" (chuột phải vào 1 HĐ) | "batch" (kéo thả trực tiếp vào Dashboard)
let isScanPanelMinimized_PL = false;
let isScanUploading_PL = false;
let isScanUploadLocked_PL = false;
let scanUploadAbortController_PL = null;
let scanPillState_PL = "idle"; // "idle" | "uploading" | "done" | "error"
let scanPillPct_PL = 0;
let scanPillStageText_PL = "";
let scanCollapseTimer_PL = null;
let scanProgressHideTimer_PL = null;
let scanAutoCloseTimer_PL = null;

function clearScanAutoCloseTimer_PL() {
    if (scanAutoCloseTimer_PL) {
        clearTimeout(scanAutoCloseTimer_PL);
        scanAutoCloseTimer_PL = null;
    }
}

function showScanProgress_PL() {
    const progressContainer = document.getElementById("scan-progress-container");
    if (!progressContainer) return;
    if (scanProgressHideTimer_PL) {
        clearTimeout(scanProgressHideTimer_PL);
        scanProgressHideTimer_PL = null;
    }
    progressContainer.style.display = "block";
    void progressContainer.offsetHeight;
    progressContainer.classList.add("is-visible");
}

function hideScanProgress_PL(immediate = false) {
    const progressContainer = document.getElementById("scan-progress-container");
    if (!progressContainer) return;
    if (scanProgressHideTimer_PL) {
        clearTimeout(scanProgressHideTimer_PL);
        scanProgressHideTimer_PL = null;
    }
    progressContainer.classList.remove("is-visible");
    if (immediate) {
        progressContainer.style.display = "none";
        return;
    }
    scanProgressHideTimer_PL = setTimeout(() => {
        scanProgressHideTimer_PL = null;
        if (!progressContainer.classList.contains("is-visible")) {
            progressContainer.style.display = "none";
        }
    }, 340);
}

function applyScanPanelHeaderAndMode_PL(mode, maHD = "") {
    currentScanMode = mode === "batch" ? "batch" : "single";
    currentScanMaHD = currentScanMode === "batch" ? "" : String(maHD || "").trim();

    const fileInput = document.getElementById("scan-file-input");
    if (fileInput) {
        fileInput.setAttribute("accept", currentScanMode === "batch" ? ".pdf" : ".pdf, .xls, .xlsx");
    }

    const title = document.getElementById("sp-header-title");
    if (!title) return;

    if (currentScanMode === "batch") {
        title.innerHTML = `
            <span style="color: #95A1AF; font-size: 10px; font-weight: 500; letter-spacing: 0.5px;">BATCH UPLOAD (CONTRACT & APPENDIX)</span><br>
            <span style="color: #FFBA08; font-size: 13px; font-weight: 700;">DROP & AUTO-SORT</span>
        `;
    } else {
        title.innerHTML = `
            <span style="color: #95A1AF; font-size: 10px; font-weight: 500; letter-spacing: 0.5px;">QUẢN LÝ FILE:</span><br>
            <span style="color: #FFBA08; font-size: 13px; font-weight: 700;">${currentScanMaHD}</span>
        `;
    }
}

function setScanPanelVisibility_PL(isOpen) {
    const scanPanel = document.getElementById("scan-panel-pl");
    if (scanPanel) {
        if (isOpen) {
            scanPanel.classList.add("active");
            scanPanel.style.display = "flex";
        } else {
            scanPanel.classList.remove("active");
        }
    }

    const list = document.getElementById("dropdown-field0-pl");
    if (list) list.classList.toggle("list-dashboard-locked", isOpen);

    const searchContainer = document.getElementById("main-search-container-pl");
    if (searchContainer) searchContainer.style.zIndex = isOpen ? "2000" : "1000";
}

function resetScanPillProgress_PL() {
    scanPillState_PL = "idle";
    scanPillPct_PL = 0;
    scanPillStageText_PL = "";
}

function updateScanFloatingPill_PL() {
    const pill = document.getElementById("scan-floating-pill-pl");
    if (!pill) return;

    if (!isScanPanelMinimized_PL) {
        pill.style.display = "none";
        return;
    }

    const titleEl = document.getElementById("scan-pill-title");
    const subEl = document.getElementById("scan-pill-sub");
    const uploadBtn = document.getElementById("scan-pill-upload-btn");
    const progressTrack = document.getElementById("scan-pill-progress-track");
    const progressBar = document.getElementById("scan-pill-progress-bar");

    const count = currentScanFiles.length;
    const fileWord = count === 1 ? "FILE" : "FILES";
    const isBatch = currentScanMode === "batch";
    if (isBatch && count > 0 && !isScanUploading_PL && scanPillState_PL === "idle") {
        evaluateBatchScanQueue_PL();
    }
    const issueCount = isBatch ? currentScanFiles.filter((e) => e.status !== "OK").length : 0;
    const canUploadNow = !isScanUploading_PL && count > 0 && issueCount === 0;

    if (uploadBtn) {
        uploadBtn.classList.remove("is-ready", "is-muted", "is-uploading", "is-done", "is-error");
        uploadBtn.removeAttribute("title");
        if (isScanUploading_PL || scanPillState_PL === "uploading") {
            uploadBtn.classList.add("is-uploading");
        } else if (scanPillState_PL === "done") {
            uploadBtn.classList.add("is-done");
        } else if (scanPillState_PL === "error") {
            uploadBtn.classList.add("is-error", "is-ready");
        } else if (canUploadNow) {
            uploadBtn.classList.add("is-ready");
        } else {
            uploadBtn.classList.add("is-muted");
        }
    }

    if (titleEl) {
        if (isScanUploading_PL || scanPillState_PL === "uploading") {
            titleEl.textContent = `UPLOADING... ${scanPillPct_PL}%`;
        } else if (scanPillState_PL === "done") {
            titleEl.textContent = "UPLOAD COMPLETE!";
        } else if (scanPillState_PL === "error") {
            titleEl.textContent = "UPLOAD FAILED";
        } else if (count > 0) {
            titleEl.textContent =
                issueCount > 0
                    ? `${count} ${fileWord} (${issueCount} ISSUE${issueCount > 1 ? "S" : ""})`
                    : `${count} ${fileWord} READY`;
        } else {
            titleEl.textContent = "UPLOAD MINIMIZED";
        }
    }

    if (subEl) {
        if (isScanUploading_PL || scanPillState_PL === "uploading") {
            subEl.textContent = scanPillStageText_PL || "Uploading...";
        } else if (scanPillState_PL === "done") {
            subEl.textContent = "All files uploaded successfully";
        } else if (scanPillState_PL === "error") {
            subEl.textContent = scanPillStageText_PL || "Click icon to retry or panel to inspect";
        } else if (count > 0) {
            if (issueCount > 0) {
                subEl.textContent = "Batch Auto-Sort • Click to fix issues";
            } else if (isBatch) {
                subEl.textContent = "Batch Auto-Sort • Click icon to upload";
            } else {
                subEl.textContent = currentScanMaHD
                    ? `${currentScanMaHD} • Click icon to upload`
                    : "Click icon to upload";
            }
        } else {
            subEl.textContent = isBatch
                ? "Batch Auto-Sort • Click to restore"
                : currentScanMaHD
                  ? `${currentScanMaHD} • Click to restore`
                  : "Click to restore";
        }
    }

    if (progressTrack && progressBar) {
        const showProgress =
            isScanUploading_PL ||
            scanPillState_PL === "uploading" ||
            scanPillState_PL === "done" ||
            scanPillState_PL === "error";
        progressTrack.classList.toggle("is-visible", showProgress);
        progressBar.classList.remove("is-done", "is-error");
        if (scanPillState_PL === "done") progressBar.classList.add("is-done");
        if (scanPillState_PL === "error") progressBar.classList.add("is-error");
        progressBar.style.width = `${Math.max(0, Math.min(100, scanPillPct_PL))}%`;
    }

    pill.style.display = "flex";
}

function triggerPillUpload_PL(event) {
    if (event) event.stopPropagation();
    if (isScanUploading_PL) return;

    if (currentScanFiles.length === 0) {
        restoreScanPanel_PL();
        return;
    }

    if (currentScanMode === "batch") {
        evaluateBatchScanQueue_PL();
        if (currentScanFiles.some((e) => e.status !== "OK")) {
            restoreScanPanel_PL();
            showToast_PL("⚠️ Please remove duplicate or unmatched files before uploading.", "error");
            return;
        }
    }

    startUploadScan_PL();
}

/**
 * Thu gọn bảng Scan xuống góc màn hình để tra cứu Dashboard mà không mất hàng chờ
 */
function minimizeScanPanel_PL() {
    if (!isScanUploading_PL) clearScanAutoCloseTimer_PL();
    isScanPanelMinimized_PL = true;
    setScanPanelVisibility_PL(false);
    updateScanFloatingPill_PL();
}

/**
 * Mở lại bảng Scan từ thanh thu gọn và khôi phục nguyên trạng hàng chờ
 */
function restoreScanPanel_PL() {
    clearScanAutoCloseTimer_PL();
    closeContextMenu_PL();
    isScanPanelMinimized_PL = false;
    if (!isScanUploading_PL) resetScanPillProgress_PL();
    updateScanFloatingPill_PL();

    applyScanPanelHeaderAndMode_PL(currentScanMode, currentScanMaHD);

    if (currentScanMode === "batch") {
        const infoBox = document.getElementById("scan-current-file-info");
        if (infoBox) {
            infoBox.style.display = "none";
            infoBox.innerHTML = "";
        }
    } else {
        renderExistingFiles_PL(currentScanMaHD);
    }

    setScanPanelVisibility_PL(true);
    if (currentScanFiles.length > 0) {
        updateScanQueueUI();
    }
}

function syncScanUploadControlsState_PL() {
    const lockCancel = isScanUploading_PL && isScanUploadLocked_PL;
    const cancelBtn = document.getElementById("btn-cancel-scan-pl");
    const closeBtn = document.getElementById("btn-close-scan-pl");
    const pillCloseBtn = document.getElementById("scan-pill-close-btn");
    const scanPanel = document.getElementById("scan-panel-pl");

    if (scanPanel) {
        scanPanel.classList.toggle("is-uploading-locked", isScanUploading_PL);
    }

    if (cancelBtn) {
        cancelBtn.disabled = lockCancel;
        cancelBtn.removeAttribute("title");
    }
    if (closeBtn) {
        closeBtn.disabled = lockCancel;
        closeBtn.removeAttribute("title");
    }
    if (pillCloseBtn) {
        pillCloseBtn.disabled = lockCancel;
        pillCloseBtn.removeAttribute("title");
    }
}

function cancelActiveScanUpload_PL() {
    if (!isScanUploading_PL || isScanUploadLocked_PL) return false;
    if (scanUploadAbortController_PL && !scanUploadAbortController_PL.signal.aborted) {
        scanUploadAbortController_PL.abort();
    }
    const statusText = document.getElementById("scan-status-text");
    if (statusText) statusText.textContent = "CANCELLING...";
    scanPillStageText_PL = "Cancelling...";
    updateScanFloatingPill_PL();
    return true;
}

/**
 * Mở bảng quản lý file Scan cho một mã hợp đồng cụ thể
 */
function openScanPanel_PL(maHD) {
    if (isScanUploading_PL) {
        showToast_PL("⚠️ Upload in progress. Wait or cancel before switching contract.", "error");
        return;
    }
    const preserveQueue = isScanPanelMinimized_PL && currentScanFiles.length > 0;
    clearScanAutoCloseTimer_PL();
    closeContextMenu_PL();
    isScanPanelMinimized_PL = false;
    updateScanFloatingPill_PL();

    if (!preserveQueue) {
        removeScanFile_PL(null, true);
        hideScanProgress_PL(true);
    } else {
        currentScanFiles.forEach((entry) => {
            entry.targetMaHD = maHD;
            entry.status = "OK";
            entry.reason = "";
        });
    }

    applyScanPanelHeaderAndMode_PL("single", maHD);
    renderExistingFiles_PL(maHD);
    setScanPanelVisibility_PL(true);

    if (preserveQueue) {
        updateScanQueueUI();
    }
}

/**
 * Mở bảng upload hàng loạt khi kéo thả file trực tiếp vào Dashboard (Hợp đồng & Phụ lục)
 */
function openBatchScanPanel_PL(droppedFiles) {
    if (isScanUploading_PL) {
        showToast_PL("⚠️ Upload in progress. Wait or cancel before adding files.", "error");
        return;
    }
    const preserveQueue = isScanPanelMinimized_PL && currentScanFiles.length > 0;
    clearScanAutoCloseTimer_PL();
    closeContextMenu_PL();
    isScanPanelMinimized_PL = false;
    updateScanFloatingPill_PL();

    if (!preserveQueue) {
        removeScanFile_PL(null, true);
        hideScanProgress_PL(true);
    }

    applyScanPanelHeaderAndMode_PL("batch", "");

    const infoBox = document.getElementById("scan-current-file-info");
    if (infoBox) {
        infoBox.style.display = "none";
        infoBox.innerHTML = "";
    }

    setScanPanelVisibility_PL(true);

    if (droppedFiles && droppedFiles.length > 0) {
        handleFilesSelected(droppedFiles);
    } else if (preserveQueue) {
        updateScanQueueUI();
    }
}

/**
 * Đóng bảng Scan và dọn dẹp hàng chờ upload
 */
function closeScanPanel_PL() {
    if (isScanUploading_PL) {
        if (isScanUploadLocked_PL) return;
        cancelActiveScanUpload_PL();
        return;
    }
    clearScanAutoCloseTimer_PL();
    isScanPanelMinimized_PL = false;
    isScanUploading_PL = false;
    isScanUploadLocked_PL = false;
    resetScanPillProgress_PL();
    syncScanUploadControlsState_PL();
    updateScanFloatingPill_PL();
    removeScanFile_PL(null, true);
    hideScanProgress_PL(true);
    currentScanMode = "single";
    currentScanMaHD = "";
    const fileInput = document.getElementById("scan-file-input");
    if (fileInput) fileInput.setAttribute("accept", ".pdf, .xls, .xlsx");

    setScanPanelVisibility_PL(false);
}

/**
 * Hiển thị danh sách các file hiện có trên Server cho mã HĐ này
 */
function renderExistingFiles_PL(maHD) {
    if (!SYSTEM_DATA || !SYSTEM_DATA.pl || !SYSTEM_DATA.pl.field0) return;

    const itemData = SYSTEM_DATA.pl.field0.find((i) => (i.display || "").split(" | ")[0].trim() === maHD);
    const infoBox = document.getElementById("scan-current-file-info");
    if (!infoBox) return;

    if (itemData && itemData.scanId && itemData.scanId.trim() !== "") {
        infoBox.style.display = "block";
        const fileList = itemData.scanId.split(";;").filter((f) => f && f.includes("|"));

        let htmlResult = "";
        fileList.forEach((fileStr) => {
            const parts = fileStr.split("|");
            const id = parts[0].trim();
            const name = parts[1] && parts[1] !== "undefined" ? parts[1].trim() : "Untitled_Scan.pdf";
            const isExcel = name.toLowerCase().match(/\.(xls|xlsx)$/);
            const iconClass = isExcel ? "bi-file-earmark-excel-fill file-excel" : "bi-file-earmark-pdf-fill file-pdf";

            htmlResult += `
                <div class="existing-file-wrapper">
                    <div class="existing-file-info" onclick="viewScanFile_PL('${id}', '${escapeStr(name)}')">
    <div class="file-note-pop">Click to preview</div>
    <i class="bi ${iconClass} file-icon-main"></i>
    <span class="file-name-text">${name}</span>
</div>
                    <div class="existing-file-action">
                        <div class="trash-note-pop note-download-cyan">Download</div>
                        <button type="button" class="btn-trash-simple btn-download-cyan" onclick="downloadScanFile_PL('${id}', event)">
                            <i class="bi bi-download"></i>
                        </button>
                    </div>
                    <div class="existing-file-action">
                        <div class="trash-note-pop note-remove-red">Remove</div>
                        <button type="button" class="btn-trash-simple btn-trash-red" onclick="triggerDeleteConfirm_PL('${id}', '${escapeStr(name)}')">
                            <i class="bi bi-trash3"></i>
                        </button>
                    </div>
                </div>`;
        });
        infoBox.innerHTML = htmlResult;
    } else {
        infoBox.style.display = "none";
        infoBox.innerHTML = "";
    }
}

// ==========================================================================
// 6. ĐIỀU PHỐI DOCK PREVIEW & TÍCH HỢP BCONS NATIVE VIEWER
// ==========================================================================

let currentPreviewFileId_PL = "";
let activePanelTransitionCancel_PL = null;
let activeCloseCleanupCancel_PL = null;
let closePreviewTimer_PL = null;

function clearPendingPreviewClose_PL() {
    if (activeCloseCleanupCancel_PL) {
        activeCloseCleanupCancel_PL();
        activeCloseCleanupCancel_PL = null;
    }
    if (closePreviewTimer_PL) {
        clearTimeout(closePreviewTimer_PL);
        closePreviewTimer_PL = null;
    }
}

const UI_BASE_ZOOM = 1;

function getUiBaseZoom_PL() {
    const raw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--prv-zoom"));
    return isNaN(raw) || raw <= 0 ? UI_BASE_ZOOM : raw;
}

let cachedZoomBehavior_PL = null;

function getZoomBehavior_PL() {
    if (cachedZoomBehavior_PL) return cachedZoomBehavior_PL;
    const probe = document.createElement("div");
    probe.style.cssText =
        "position:fixed;top:0;left:100px;width:100px;height:10px;zoom:2;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;";
    document.body.appendChild(probe);
    const r = probe.getBoundingClientRect();
    document.body.removeChild(probe);
    cachedZoomBehavior_PL = {
        rectScaledByZoom: Math.abs(r.width - 200) < Math.abs(r.width - 100)
    };
    return cachedZoomBehavior_PL;
}

function getFormBoxMetrics_PL(formContainer, uiZoom) {
    const fcRect = formContainer.getBoundingClientRect();
    if (fcRect.height > 0) {
        if (getZoomBehavior_PL().rectScaledByZoom) {
            return {
                top: Math.round(fcRect.top / uiZoom),
                height: Math.round(fcRect.height / uiZoom)
            };
        }
        return {
            top: Math.round(fcRect.top),
            height: Math.round(fcRect.height)
        };
    }
    return {
        top: formContainer.offsetTop,
        height: formContainer.offsetHeight
    };
}

function getViewportRect_PL(el) {
    const raw = el.getBoundingClientRect();
    if (getZoomBehavior_PL().rectScaledByZoom) return raw;
    const uiZoom = getUiBaseZoom_PL();
    return {
        top: raw.top * uiZoom,
        left: raw.left * uiZoom,
        bottom: raw.bottom * uiZoom,
        right: raw.right * uiZoom,
        width: raw.width * uiZoom,
        height: raw.height * uiZoom
    };
}

function getMasterPanelWidth_PL() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--master-panel-width").trim();
    return parseInt(raw, 10) || 1040;
}

function getPrvSplitMetrics_PL() {
    const uiZoom = getUiBaseZoom_PL();
    const viewportW = document.documentElement.clientWidth || window.innerWidth;
    const exactScreenW = viewportW / uiZoom;
    const screenW = Math.round(exactScreenW);
    const masterW = getMasterPanelWidth_PL();
    const minDashW = 760;
    const minPanelW = 420;
    const minGap = 20;
    const isVerticalOrMobile =
        window.innerWidth <= 960 ||
        window.innerWidth < window.innerHeight ||
        screenW < minDashW + minPanelW + 3 * minGap;
    return { uiZoom, exactScreenW, screenW, masterW, minDashW, minPanelW, minGap, isVerticalOrMobile };
}

function getFormLayoutPos_PL(formContainer) {
    const cs = getComputedStyle(formContainer);
    const width = parseFloat(cs.width) || formContainer.offsetWidth;
    let left = parseFloat(cs.marginLeft);
    if (isNaN(left)) left = formContainer.offsetLeft;
    if (cs.transform && cs.transform !== "none") {
        const m = cs.transform.match(/^matrix(?:3d)?\(([^)]+)\)$/);
        if (m) {
            const parts = m[1].split(",").map((v) => parseFloat(v.trim()));
            const tx = cs.transform.startsWith("matrix3d(") ? parts[12] : parts[4];
            if (!isNaN(tx)) left += tx;
        }
    }
    return { width, left };
}

function syncPrvSplitLayout_PL(skipViewerRefresh = false, prepareHiddenState = false) {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
        if (!skipViewerRefresh && window.BconsViewer && typeof window.BconsViewer.refreshFitWidth === "function") {
            window.BconsViewer.refreshFitWidth();
        }
        return;
    }
    const tabPL = document.getElementById("tab-plhd");
    const panel = document.getElementById("pl-dock-preview-panel");
    const formContainer = tabPL ? tabPL.querySelector(".form-container") : null;
    if (!tabPL || !panel || !formContainer) return;

    const { uiZoom, exactScreenW, screenW, masterW, minDashW, minPanelW, minGap, isVerticalOrMobile } =
        getPrvSplitMetrics_PL();

    // TRƯỜNG HỢP 1: MÀN HÌNH DỌC / ĐIỆN THOẠI
    if (isVerticalOrMobile) {
        const screenH = Math.round(window.innerHeight / uiZoom);
        const singleW = Math.min(masterW, Math.max(360, screenW - 30));
        const singleRight = Math.max(15, Math.round((screenW - singleW) / 2));
        const singleTop = 85;
        const singleH = Math.max(480, screenH - singleTop - 20);

        panel.style.setProperty("min-width", "320px", "important");
        panel.style.setProperty("top", `${singleTop}px`, "important");
        panel.style.setProperty("height", `${singleH}px`, "important");
        panel.style.setProperty("width", `${singleW}px`, "important");
        panel.style.setProperty("right", `${singleRight}px`, "important");

        if (prepareHiddenState) {
            panel.style.setProperty("transition", "none", "important");
            panel.style.setProperty("transform", "translate3d(520px, 0, 0)", "important");
            panel.style.setProperty("opacity", "0", "important");
            panel.style.setProperty("pointer-events", "none", "important");
            return;
        }

        panel.style.removeProperty("transition");
        formContainer.style.setProperty("transition", "none", "important");
        formContainer.style.removeProperty("width");
        formContainer.style.removeProperty("max-width");
        formContainer.style.removeProperty("margin-left");
        formContainer.style.removeProperty("margin-right");
        formContainer.style.removeProperty("transform");
        formContainer.style.setProperty("opacity", "0", "important");
        formContainer.style.setProperty("pointer-events", "none", "important");
        void formContainer.offsetWidth;
        formContainer.style.removeProperty("transition");

        panel.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        panel.style.setProperty("opacity", "1", "important");
        panel.style.setProperty("pointer-events", "auto", "important");

        if (!skipViewerRefresh && window.BconsViewer && typeof window.BconsViewer.refreshFitWidth === "function") {
            window.BconsViewer.refreshFitWidth();
        }
        return;
    }

    // TRƯỜNG HỢP 2: MÀN HÌNH NGANG RỘNG
    const halfW = Math.floor((screenW - 3 * minGap) / 2);
    const dashW = Math.min(masterW, Math.max(minDashW, halfW));
    const panelW = Math.min(masterW, Math.max(minPanelW, screenW - 3 * minGap - dashW));
    const G = Math.max(12, Math.floor((screenW - dashW - panelW) / 3));

    if (prepareHiddenState) {
        const { width: startW, left: startLeft } = getFormLayoutPos_PL(formContainer);
        const { top: fcTop, height: fcHeight } = getFormBoxMetrics_PL(formContainer, uiZoom);

        formContainer.style.setProperty("animation", "none", "important");
        formContainer.style.setProperty("opacity", "1", "important");
        formContainer.style.setProperty("pointer-events", "auto", "important");
        formContainer.style.setProperty("transition", "none", "important");

        formContainer.style.setProperty("margin-left", `${G}px`, "important");
        formContainer.style.setProperty("margin-right", "auto", "important");
        formContainer.style.setProperty("transform", `translate3d(${startLeft - G}px, 0, 0)`, "important");

        if (Math.abs(startW - dashW) <= 0.5) {
            formContainer.dataset.splitAnimMode = "gpu";
            formContainer.style.setProperty("width", `${dashW}px`, "important");
            formContainer.style.setProperty("max-width", `${dashW}px`, "important");
        } else {
            formContainer.dataset.splitAnimMode = "width";
            formContainer.style.setProperty("width", `${startW}px`, "important");
            formContainer.style.setProperty("max-width", `${Math.max(startW, dashW)}px`, "important");
        }

        panel.style.setProperty("min-width", "420px", "important");
        panel.style.setProperty("top", `${fcTop}px`, "important");
        panel.style.setProperty("height", `${fcHeight}px`, "important");
        panel.style.setProperty("width", `${panelW}px`, "important");
        panel.style.setProperty("right", `${G}px`, "important");
        panel.style.setProperty("transition", "none", "important");
        panel.style.setProperty("transform", "translate3d(520px, 0, 0)", "important");
        panel.style.setProperty("opacity", "0", "important");
        panel.style.setProperty("pointer-events", "none", "important");
        return;
    }

    const isOpeningPlay = Boolean(skipViewerRefresh && formContainer.dataset.splitAnimMode);

    if (isOpeningPlay) {
        const mode = formContainer.dataset.splitAnimMode;
        delete formContainer.dataset.splitAnimMode;
        panel.style.removeProperty("transition");

        if (mode === "gpu") {
            formContainer.style.setProperty(
                "transition",
                "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
                "important"
            );
            formContainer.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        } else {
            formContainer.style.setProperty(
                "transition",
                "width 0.45s cubic-bezier(0.22, 1, 0.36, 1), transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
                "important"
            );
            formContainer.style.setProperty("width", `${dashW}px`, "important");
            formContainer.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        }

        panel.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
        panel.style.setProperty("opacity", "1", "important");
        panel.style.setProperty("pointer-events", "auto", "important");
        return;
    }

    const { top: fcTop, height: fcHeight } = getFormBoxMetrics_PL(formContainer, uiZoom);

    formContainer.style.setProperty("animation", "none", "important");
    formContainer.style.setProperty("opacity", "1", "important");
    formContainer.style.setProperty("pointer-events", "auto", "important");
    formContainer.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
    formContainer.style.setProperty("margin-left", `${G}px`, "important");
    formContainer.style.setProperty("margin-right", "auto", "important");
    formContainer.style.setProperty("width", `${dashW}px`, "important");
    formContainer.style.setProperty("max-width", `${Math.max(masterW, dashW)}px`, "important");

    panel.style.setProperty("min-width", "420px", "important");
    panel.style.setProperty("top", `${fcTop}px`, "important");
    panel.style.setProperty("height", `${fcHeight}px`, "important");
    panel.style.setProperty("width", `${panelW}px`, "important");
    panel.style.setProperty("right", `${G}px`, "important");
    panel.style.removeProperty("transition");
    panel.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
    panel.style.setProperty("opacity", "1", "important");
    panel.style.setProperty("pointer-events", "auto", "important");

    if (!skipViewerRefresh && window.BconsViewer && typeof window.BconsViewer.refreshFitWidth === "function") {
        window.BconsViewer.refreshFitWidth();
    }
}

function viewScanFile_PL(id, name, targetRowElement = null, source = null) {
    if (!id || id === "undefined") return;
    let targetId = id;
    let targetName = name && name !== "undefined" ? name.trim() : "";

    if (id.includes(";;")) {
        const fileEntries = id.split(";;").filter(Boolean);
        targetId = fileEntries[0].split("|")[0].trim();
        if (!targetName && fileEntries[0].includes("|")) targetName = fileEntries[0].split("|")[1].trim();
        if (name && name.startsWith("PL")) {
            const plNo = name.split(" - ")[0].toUpperCase();
            const match = fileEntries.find((f) => f.toUpperCase().includes(plNo));
            if (match) {
                targetId = match.split("|")[0].trim();
                targetName = match.split("|")[1]?.trim() || targetName;
            }
        }
    } else if (id.includes("|")) {
        const parts = id.split("|");
        targetId = parts[0].trim();
        if (!targetName) targetName = parts[1]?.trim() || "";
    }

    if (!targetId) return;

    const tabPL = document.getElementById("tab-plhd");
    const panel = document.getElementById("pl-dock-preview-panel");
    const nameEl = document.getElementById("preview-file-name");

    if (!panel) return;

    clearPendingPreviewClose_PL();

    const activeHash = window.activeHashContext_PL;
    const hashContext = activeHash?.byFileId?.get(targetId);
    const priceQuery = source?.focusPriceMismatch
        ? String(source.priceText || "").trim() ||
          (Number.isFinite(source.amount) ? Math.round(source.amount).toLocaleString("vi-VN") : "")
        : "";
    const rawQuery = priceQuery || source?.requestedPriceQuery || hashContext?.rawQuery || activeHash?.query;
    const pl01Context =
        rawQuery || source
            ? {
                  ...(source ? {} : hashContext),
                  rawQuery,
                  sourcePage: source?.page,
                  sourceDescription: source?.focusPriceMismatch ? priceQuery : (source?.workContent ?? source?.name),
                  skipPl01Variants: Boolean(source?.focusPriceMismatch)
              }
            : null;

    const wasAlreadyOpen = Boolean(tabPL && tabPL.classList.contains("split-preview-active"));

    if (currentPreviewFileId_PL === targetId && wasAlreadyOpen) {
        document
            .querySelectorAll("#dropdown-field0-pl .hoc-tooltip")
            .forEach((r) => r.classList.remove("is-previewing-row"));
        if (targetRowElement) targetRowElement.classList.add("is-previewing-row");
        if (window.BconsViewer && typeof window.BconsViewer.applyPl01Context === "function") {
            window.BconsViewer.applyPl01Context(pl01Context);
        }
        return;
    }

    currentPreviewFileId_PL = targetId;

    if (!targetName && typeof SYSTEM_DATA !== "undefined" && SYSTEM_DATA?.pl?.field0) {
        for (const item of SYSTEM_DATA.pl.field0) {
            const scanStr = String(item.scanId || "");
            if (scanStr.includes(targetId)) {
                const matchedEntry = scanStr.split(";;").find((entry) => entry.startsWith(targetId + "|"));
                if (matchedEntry) {
                    targetName = matchedEntry.split("|")[1]?.trim() || "";
                    break;
                }
            }
        }
    }
    if (!targetName) targetName = "Tệp đính kèm.pdf";

    if (nameEl) nameEl.textContent = targetName;

    document
        .querySelectorAll("#dropdown-field0-pl .hoc-tooltip")
        .forEach((r) => r.classList.remove("is-previewing-row"));
    if (targetRowElement) targetRowElement.classList.add("is-previewing-row");

    if (activePanelTransitionCancel_PL) {
        activePanelTransitionCancel_PL();
        activePanelTransitionCancel_PL = null;
    }

    if (!wasAlreadyOpen) {
        panel.style.display = "flex";
        syncPrvSplitLayout_PL(true, true);
        void panel.offsetWidth;

        if (window.BconsViewer && typeof window.BconsViewer.setTransitionGate === "function") {
            const gatePromise = new Promise((resolve) => {
                let done = false;
                let timer = null;
                const finish = () => {
                    if (done) return;
                    done = true;
                    panel.removeEventListener("transitionend", onEnd);
                    clearTimeout(timer);
                    if (activePanelTransitionCancel_PL === finish) activePanelTransitionCancel_PL = null;
                    resolve();
                };
                const onEnd = (e) => {
                    if (e.target === panel && e.propertyName === "transform") finish();
                };
                panel.addEventListener("transitionend", onEnd);
                timer = setTimeout(finish, 480);
                activePanelTransitionCancel_PL = finish;
            });
            window.BconsViewer.setTransitionGate(gatePromise);
        }

        if (window.BconsViewer) {
            window.BconsViewer.loadFile(targetId, targetName, undefined, pl01Context);
        }

        requestAnimationFrame(() => {
            if (currentPreviewFileId_PL !== targetId) return;
            if (tabPL) tabPL.classList.add("split-preview-active");
            syncPrvSplitLayout_PL(true, false);
        });
    } else {
        syncPrvSplitLayout_PL(true, false);
        if (window.BconsViewer) {
            if (typeof window.BconsViewer.setTransitionGate === "function") {
                window.BconsViewer.setTransitionGate(Promise.resolve());
            }
            window.BconsViewer.loadFile(targetId, targetName, undefined, pl01Context);
        }
    }
}

function closePreviewModal_PL(isInstant = false) {
    const tabPL = document.getElementById("tab-plhd");
    const panel = document.getElementById("pl-dock-preview-panel");
    const formContainer = tabPL ? tabPL.querySelector(".form-container") : null;

    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
        currentPreviewFileId_PL = "";
        if (activePanelTransitionCancel_PL) {
            activePanelTransitionCancel_PL();
            activePanelTransitionCancel_PL = null;
        }
        clearPendingPreviewClose_PL();
        document
            .querySelectorAll("#dropdown-field0-pl .hoc-tooltip")
            .forEach((r) => r.classList.remove("is-previewing-row"));
        if (tabPL) {
            tabPL.classList.remove("split-preview-active", "slide-in-right", "slide-in-left", "instant-fade");
            tabPL.classList.add("tab-anim-done");
        }
        if (window.BconsViewer && typeof window.BconsViewer.abortActiveTasks === "function") {
            window.BconsViewer.abortActiveTasks();
        }

        const finishCloseAfterFs = () => {
            if (window.BconsViewer) window.BconsViewer.close();
            if (panel) {
                panel.style.display = "none";
                panel.style.removeProperty("top");
                panel.style.removeProperty("height");
                panel.style.removeProperty("right");
                panel.style.removeProperty("width");
                panel.style.removeProperty("transform");
                panel.style.removeProperty("opacity");
                panel.style.removeProperty("pointer-events");
            }
            if (formContainer) {
                delete formContainer.dataset.splitAnimMode;
                formContainer.style.setProperty("transition", "none", "important");
                formContainer.style.removeProperty("width");
                formContainer.style.removeProperty("max-width");
                formContainer.style.removeProperty("margin-left");
                formContainer.style.removeProperty("margin-right");
                formContainer.style.removeProperty("opacity");
                formContainer.style.removeProperty("pointer-events");
                formContainer.style.removeProperty("animation");
                formContainer.style.removeProperty("transform");
                formContainer.style.removeProperty("transform-origin");
                void formContainer.offsetWidth;
                formContainer.style.removeProperty("transition");
            }
        };

        if (document.exitFullscreen) {
            document
                .exitFullscreen()
                .catch(() => {})
                .finally(() => setTimeout(finishCloseAfterFs, 40));
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
            setTimeout(finishCloseAfterFs, 80);
        } else {
            finishCloseAfterFs();
        }
        return;
    }

    currentPreviewFileId_PL = "";

    if (activePanelTransitionCancel_PL) {
        activePanelTransitionCancel_PL();
        activePanelTransitionCancel_PL = null;
    }
    clearPendingPreviewClose_PL();

    document
        .querySelectorAll("#dropdown-field0-pl .hoc-tooltip")
        .forEach((r) => r.classList.remove("is-previewing-row"));

    if (isInstant) {
        if (panel) {
            panel.style.display = "none";
            panel.style.removeProperty("top");
            panel.style.removeProperty("height");
            panel.style.removeProperty("right");
            panel.style.removeProperty("width");
            panel.style.removeProperty("transform");
            panel.style.removeProperty("opacity");
            panel.style.removeProperty("pointer-events");
            panel.style.removeProperty("transition");
        }
        if (formContainer) {
            delete formContainer.dataset.splitAnimMode;
            formContainer.style.removeProperty("width");
            formContainer.style.removeProperty("max-width");
            formContainer.style.removeProperty("margin-left");
            formContainer.style.removeProperty("margin-right");
            formContainer.style.removeProperty("opacity");
            formContainer.style.removeProperty("pointer-events");
            formContainer.style.removeProperty("animation");
            formContainer.style.removeProperty("transition");
            formContainer.style.removeProperty("transform");
            formContainer.style.removeProperty("transform-origin");
        }
        if (tabPL) {
            tabPL.classList.remove("split-preview-active", "slide-in-right", "slide-in-left", "instant-fade");
            tabPL.classList.add("tab-anim-done");
        }

        setTimeout(() => {
            if (window.BconsViewer) window.BconsViewer.close();
        }, 500);
        return;
    }

    if (window.BconsViewer && typeof window.BconsViewer.abortActiveTasks === "function") {
        window.BconsViewer.abortActiveTasks();
    }

    const wasOpen = Boolean(tabPL && tabPL.classList.contains("split-preview-active"));
    const { exactScreenW, masterW, isVerticalOrMobile } = getPrvSplitMetrics_PL();

    if (tabPL) tabPL.classList.remove("split-preview-active");

    const finishCloseCleanup = () => {
        clearPendingPreviewClose_PL();
        if (tabPL && tabPL.classList.contains("split-preview-active")) return;

        if (formContainer) {
            if (tabPL) {
                tabPL.classList.remove("slide-in-right", "slide-in-left", "instant-fade");
                tabPL.classList.add("tab-anim-done");
            }
            formContainer.style.setProperty("transition", "none", "important");
            formContainer.style.removeProperty("width");
            formContainer.style.removeProperty("max-width");
            formContainer.style.removeProperty("margin-left");
            formContainer.style.removeProperty("margin-right");
            formContainer.style.removeProperty("transform");
            formContainer.style.removeProperty("transform-origin");
            formContainer.style.removeProperty("animation");
            formContainer.style.removeProperty("opacity");
            formContainer.style.removeProperty("pointer-events");
            void formContainer.offsetWidth;
            formContainer.style.removeProperty("transition");
        }
        if (panel) {
            panel.style.display = "none";
            panel.style.removeProperty("min-width");
            panel.style.removeProperty("top");
            panel.style.removeProperty("height");
            panel.style.removeProperty("right");
            panel.style.removeProperty("width");
            panel.style.removeProperty("transform");
            panel.style.removeProperty("opacity");
            panel.style.removeProperty("pointer-events");
            panel.style.removeProperty("transition");
        }
        if (window.BconsViewer) window.BconsViewer.close();
    };

    if (formContainer && wasOpen && !isVerticalOrMobile) {
        const { width: curW, left: curLeft } = getFormLayoutPos_PL(formContainer);
        const targetW = Math.min(masterW, exactScreenW - 30);
        const targetLeft = Math.max(15, (exactScreenW - targetW) / 2);

        formContainer.style.setProperty("animation", "none", "important");
        formContainer.style.setProperty("opacity", "1", "important");
        formContainer.style.setProperty("pointer-events", "auto", "important");
        formContainer.style.setProperty("transition", "none", "important");

        const isSameWidth = Math.abs(curW - targetW) <= 0.5;

        formContainer.style.setProperty("margin-left", `${targetLeft}px`, "important");
        formContainer.style.setProperty("margin-right", "auto", "important");
        formContainer.style.setProperty("transform", `translate3d(${curLeft - targetLeft}px, 0, 0)`, "important");

        if (isSameWidth) {
            formContainer.style.setProperty("width", `${targetW}px`, "important");
            formContainer.style.setProperty("max-width", `${masterW}px`, "important");
        } else {
            formContainer.style.setProperty("width", `${curW}px`, "important");
            formContainer.style.setProperty("max-width", `${Math.max(curW, targetW)}px`, "important");
        }

        void formContainer.offsetWidth;

        requestAnimationFrame(() => {
            if (tabPL && tabPL.classList.contains("split-preview-active")) return;

            const pendingProps = new Set();
            if (Math.abs(curLeft - targetLeft) > 0.05) pendingProps.add("transform");
            if (!isSameWidth && Math.abs(curW - targetW) > 0.05) pendingProps.add("width");

            if (pendingProps.size > 0) {
                const onFcEnd = (e) => {
                    if (e.target === formContainer && pendingProps.has(e.propertyName)) {
                        pendingProps.delete(e.propertyName);
                        if (pendingProps.size === 0) finishCloseCleanup();
                    }
                };
                formContainer.addEventListener("transitionend", onFcEnd);
                activeCloseCleanupCancel_PL = () => formContainer.removeEventListener("transitionend", onFcEnd);
            } else if (panel) {
                const onPanelEnd = (e) => {
                    if (e.target === panel && e.propertyName === "transform") {
                        finishCloseCleanup();
                    }
                };
                panel.addEventListener("transitionend", onPanelEnd);
                activeCloseCleanupCancel_PL = () => panel.removeEventListener("transitionend", onPanelEnd);
            }

            if (isSameWidth) {
                formContainer.style.setProperty(
                    "transition",
                    "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
                    "important"
                );
                formContainer.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
            } else {
                formContainer.style.setProperty(
                    "transition",
                    "width 0.45s cubic-bezier(0.22, 1, 0.36, 1), transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
                    "important"
                );
                formContainer.style.setProperty("width", `${targetW}px`, "important");
                formContainer.style.setProperty("transform", "translate3d(0, 0, 0)", "important");
            }

            if (panel) {
                panel.style.setProperty("transform", "translate3d(calc(100% + 60px), 0, 0)", "important");
                panel.style.setProperty("opacity", "0", "important");
                panel.style.setProperty("pointer-events", "none", "important");
            }
        });
    } else {
        if (formContainer) {
            formContainer.style.setProperty("transition", "none", "important");
            formContainer.style.removeProperty("width");
            formContainer.style.removeProperty("max-width");
            formContainer.style.removeProperty("margin-left");
            formContainer.style.removeProperty("margin-right");
            formContainer.style.removeProperty("transform");
            void formContainer.offsetWidth;
            formContainer.style.setProperty("transition", "opacity 0.28s ease", "important");
            formContainer.style.setProperty("opacity", "1", "important");
            formContainer.style.setProperty("pointer-events", "auto", "important");
        }
        if (panel) {
            const onPanelEnd = (e) => {
                if (e.target === panel && e.propertyName === "transform") {
                    finishCloseCleanup();
                }
            };
            panel.addEventListener("transitionend", onPanelEnd);
            activeCloseCleanupCancel_PL = () => panel.removeEventListener("transitionend", onPanelEnd);

            panel.style.setProperty("transform", "translate3d(calc(100% + 60px), 0, 0)", "important");
            panel.style.setProperty("opacity", "0", "important");
            panel.style.setProperty("pointer-events", "none", "important");
        }
    }

    closePreviewTimer_PL = setTimeout(finishCloseCleanup, 520);
}

// ==========================================================================
// 7. UPLOAD LOGIC & QUEUE MANAGEMENT
// ==========================================================================

const MAX_DIGITAL_SCAN_SIZE_PL = 20 * 1024 * 1024; // > 20MB: cho phép upload nhưng không số hóa
const MAX_UPLOAD_SCAN_SIZE_PL = 30 * 1024 * 1024; // Giới hạn trần upload 30MB

function escapeHtmlAttr_PL(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function formatScanBytes_PL(bytes) {
    if (!bytes || bytes <= 0) return "0 KB";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function classifyBatchPdfFile_PL(fileName) {
    const raw = String(fileName || "")
        .normalize("NFC")
        .trim();
    if (!raw || !/\.pdf$/i.test(raw)) {
        return { excluded: true, isPL: false, reason: "PDF only (non-PDF excluded)" };
    }

    const isPdg =
        window.BconsViewer && typeof window.BconsViewer.isPdgFile === "function"
            ? window.BconsViewer.isPdgFile(raw)
            : /pdg|pđg|phe\s*duyet\s*gia|phê\s*duyệt\s*giá/i.test(raw);
    if (isPdg) {
        return { excluded: true, isPL: false, reason: "Contract & PL only (PDG excluded)" };
    }

    const baseNoExt = raw.replace(/\.pdf$/i, "").trim();
    const norm = typeof normalizeText_PL === "function" ? normalizeText_PL(baseNoExt) : baseNoExt.toLowerCase();
    const isPl = /(^|[^a-z0-9])pl\s*\d+([^a-z0-9]|$)|(^|[_\s-])pl([_\s-]|$)|phu\s*luc/i.test(norm);

    return { excluded: false, isPL: isPl, reason: "" };
}

function normalizePlUploadFileName_PL(fileName, maHD) {
    const rawName = String(fileName || "")
        .normalize("NFC")
        .trim();
    const rawMa = String(maHD || "").trim();
    if (!rawName || !/\.pdf$/i.test(rawName) || !/^PL\s*\d+\s*-\s*/i.test(rawMa)) return fileName;

    const cls = classifyBatchPdfFile_PL(rawName);
    if (cls.excluded) return fileName;

    const contractPart = rawMa.replace(/^PL\s*\d+\s*-\s*/i, "").trim();
    const yearMatch = contractPart.match(/^[^/]+\/((?:19|20)\d{2})\//);
    if (!yearMatch) return fileName;
    const year = yearMatch[1];

    const baseName = rawName.replace(/\.pdf$/i, "").trim();
    const alreadyHasYear =
        /^[A-Za-z0-9À-ỹ-]+?[_\s-]+PL\s*\d{1,3}[_\s-]+\d{1,5}[_\s-]+(?:19|20)\d{2}(?:[_\s._-]|$)/i.test(baseName) ||
        /^PL\s*\d{1,3}[_\s-]+[A-Za-z0-9À-ỹ-]+?[_\s-]+\d{1,5}[_\s-]+(?:19|20)\d{2}(?:[_\s._-]|$)/i.test(baseName) ||
        /^[A-Za-z0-9À-ỹ-]+?[_\s-]+\d{1,5}[_\s-]+(?:19|20)\d{2}[_\s-]+PL\s*\d{1,3}(?:[_\s._-]|$)/i.test(baseName);
    if (alreadyHasYear) return rawName;

    let m = baseName.match(/^([A-Za-z0-9À-ỹ-]+?)([_\s-]+)(PL\s*\d{1,3})([_\s-]+)(\d{1,5})((?:[_\s-]+.*)?)$/i);
    if (!m) {
        m = baseName.match(/^(PL\s*\d{1,3})([_\s-]+)([A-Za-z0-9À-ỹ-]+?)([_\s-]+)(\d{1,5})((?:[_\s-]+.*)?)$/i);
    }
    if (!m) return rawName;

    return `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}_${year}${m[6] || ""}.pdf`;
}

function parseContractMaHD_PL(maHD) {
    const raw = String(maHD || "").trim();
    if (!raw) return null;

    let isPL = false;
    let plNo = "";
    let contractRaw = raw;

    const plPrefix = raw.match(/^PL\s*(\d+)\s*-\s*(.+)$/i);
    if (plPrefix) {
        isPL = true;
        plNo = String(parseInt(plPrefix[1], 10));
        contractRaw = plPrefix[2].trim();
    } else if (/^PL\d+/i.test(raw)) {
        return null;
    }

    const m = contractRaw.match(/^(\d+)\s*\/\s*(\d{4})\s*\/\s*H[ĐÐD]TCXD\s*-\s*([^\/\s]+)(?:\/(.*))?$/i);
    if (!m) return null;

    const normProj =
        typeof normalizeText_PL === "function" ? normalizeText_PL(m[3]).toUpperCase() : m[3].trim().toUpperCase();
    const normSuffix =
        typeof normalizeText_PL === "function"
            ? normalizeText_PL(m[4] || "").toUpperCase()
            : String(m[4] || "")
                  .trim()
                  .toUpperCase();
    const contractNo = String(parseInt(m[1], 10));
    const year = m[2].trim();

    return {
        maHD: raw,
        isPL: isPL,
        plNo: plNo,
        project: normProj,
        contractNo: contractNo,
        year: year,
        suffix: normSuffix,
        noYearKey: isPL ? `PL_NOYEAR|${normProj}|${plNo}|${contractNo}` : "",
        key: isPL ? `PL|${normProj}|${plNo}|${contractNo}|${year}` : `HD|${normProj}|${contractNo}|${year}`
    };
}

function parseContractFileName_PL(fileName) {
    const cls = classifyBatchPdfFile_PL(fileName);
    if (cls.excluded) {
        return { valid: false, reason: cls.reason };
    }

    const baseName = String(fileName || "")
        .normalize("NFC")
        .replace(/\.pdf$/i, "")
        .trim();

    let rawProject = "";
    let rawPlNo = "";
    let rawNo = "";
    let rawYear = "";

    if (cls.isPL) {
        const plPatterns = [
            // Format chuẩn: BCT2_PL02_39_2026_TEN GOI THAU_DUCKHANGMINH
            {
                re: /^([A-Za-z0-9À-ỹ-]+?)[_\s-]+PL\s*(\d{1,3})[_\s-]+(\d{1,5})[_\s-]+((?:19|20)\d{2})(?:[_\s._-]|$)/i,
                map: (m) => [m[1], m[2], m[3], m[4]]
            },
            // Biến thể: PL02_BCT2_39_2026_...
            {
                re: /^PL\s*(\d{1,3})[_\s-]+([A-Za-z0-9À-ỹ-]+?)[_\s-]+(\d{1,5})[_\s-]+((?:19|20)\d{2})(?:[_\s._-]|$)/i,
                map: (m) => [m[2], m[1], m[3], m[4]]
            },
            // Biến thể: BCT2_39_2026_PL02_...
            {
                re: /^([A-Za-z0-9À-ỹ-]+?)[_\s-]+(\d{1,5})[_\s-]+((?:19|20)\d{2})[_\s-]+PL\s*(\d{1,3})(?:[_\s._-]|$)/i,
                map: (m) => [m[1], m[4], m[2], m[3]]
            },
            // File PLHD cũ thiếu năm: BCT2_PL02_39_... (sẽ tự chèn năm khi khớp duy nhất 1 dòng)
            {
                re: /^([A-Za-z0-9À-ỹ-]+?)[_\s-]+PL\s*(\d{1,3})[_\s-]+(\d{1,5})(?:[_\s._-]|$)/i,
                map: (m) => [m[1], m[2], m[3], ""]
            },
            {
                re: /^PL\s*(\d{1,3})[_\s-]+([A-Za-z0-9À-ỹ-]+?)[_\s-]+(\d{1,5})(?:[_\s._-]|$)/i,
                map: (m) => [m[2], m[1], m[3], ""]
            }
        ];
        for (const p of plPatterns) {
            const m = baseName.match(p.re);
            if (m) {
                [rawProject, rawPlNo, rawNo, rawYear] = p.map(m);
                break;
            }
        }
        if (!rawProject || !rawPlNo || !rawNo) {
            return { valid: false, reason: "PL filename missing Project / PLxx / No" };
        }
    } else {
        const parts = baseName
            .split("_")
            .map((s) => s.trim())
            .filter(Boolean);

        if (parts.length >= 3 && /^\d+$/.test(parts[1]) && /^(19|20)\d{2}$/.test(parts[2])) {
            rawProject = parts[0];
            rawNo = parts[1];
            rawYear = parts[2];
        } else {
            const m = baseName.match(/^([A-Za-z0-9À-ỹ-]+?)[_\s-]+(\d{1,5})[_\s-]+((?:19|20)\d{2})(?:[_\s._-]|$)/);
            if (m) {
                rawProject = m[1];
                rawNo = m[2];
                rawYear = m[3];
            }
        }
        if (!rawProject || !rawNo || !rawYear) {
            return { valid: false, reason: "Filename missing Project / No / Year" };
        }
    }

    const project =
        typeof normalizeText_PL === "function"
            ? normalizeText_PL(rawProject).toUpperCase()
            : rawProject.trim().toUpperCase();
    const plNo = cls.isPL ? String(parseInt(rawPlNo, 10)) : "";
    const contractNo = String(parseInt(rawNo, 10));
    const year = rawYear.trim();
    const hasYear = Boolean(year);

    return {
        valid: true,
        isPL: cls.isPL,
        hasYear: hasYear,
        plNo: plNo,
        project: project,
        contractNo: contractNo,
        year: year,
        noYearKey: cls.isPL ? `PL_NOYEAR|${project}|${plNo}|${contractNo}` : "",
        key: cls.isPL
            ? hasYear
                ? `PL|${project}|${plNo}|${contractNo}|${year}`
                : ""
            : `HD|${project}|${contractNo}|${year}`
    };
}

function getExistingContractFilesForItem_PL(item, expectPL = false) {
    if (!item || !item.scanId) return [];
    const entries = String(item.scanId)
        .split(";;")
        .filter((f) => f && f.includes("|"));
    const result = [];
    entries.forEach((entry) => {
        const parts = entry.split("|");
        const fId = (parts[0] || "").trim();
        const fName = (parts[1] || "").trim();
        if (!fId) return;
        const cls = classifyBatchPdfFile_PL(fName);
        if (cls.excluded) return;
        if (!expectPL && cls.isPL) return;
        result.push({ id: fId, name: fName || (expectPL ? "PL.pdf" : "Contract.pdf") });
    });
    return result;
}

function evaluateBatchScanQueue_PL() {
    const rows =
        typeof SYSTEM_DATA !== "undefined" && SYSTEM_DATA && SYSTEM_DATA.pl && Array.isArray(SYSTEM_DATA.pl.field0)
            ? SYSTEM_DATA.pl.field0
            : [];

    const contractsByKey = new Map();
    const plByNoYearKey = new Map();
    rows.forEach((item) => {
        const maHD = (item.maHD || (item.display || "").split(" | ")[0] || "").trim();
        const parsed = parseContractMaHD_PL(maHD);
        if (!parsed) return;
        if (!contractsByKey.has(parsed.key)) contractsByKey.set(parsed.key, []);
        contractsByKey.get(parsed.key).push({ item, parsed });
        if (parsed.isPL && parsed.noYearKey) {
            if (!plByNoYearKey.has(parsed.noYearKey)) plByNoYearKey.set(parsed.noYearKey, []);
            plByNoYearKey.get(parsed.noYearKey).push({ item, parsed });
        }
    });

    const claimedKeysInQueue = new Set();

    currentScanFiles.forEach((entry) => {
        const fileObj = entry.file;
        entry.uploadFileName = fileObj ? fileObj.name : "";
        entry.noDigital = Boolean(fileObj && fileObj.size > MAX_DIGITAL_SCAN_SIZE_PL);
        const parsedFile = parseContractFileName_PL(fileObj.name);
        if (!parsedFile.valid) {
            entry.status = "NOT_FOUND";
            entry.targetMaHD = "";
            entry.matchKey = "";
            entry.existingFiles = [];
            entry.reason = parsedFile.reason || "No matching contract";
            return;
        }

        const isPlNoYearLookup = parsedFile.isPL && !parsedFile.hasYear;
        let candidates = isPlNoYearLookup
            ? plByNoYearKey.get(parsedFile.noYearKey) || []
            : contractsByKey.get(parsedFile.key) || [];

        if (candidates.length > 1) {
            const normFileName =
                typeof normalizeText_PL === "function"
                    ? normalizeText_PL(fileObj.name).toUpperCase()
                    : fileObj.name.toUpperCase();
            const disambiguated = candidates.filter((c) => {
                const suffixTokens = c.parsed.suffix.split(/[-/\s]+/).filter((t) => t.length >= 2);
                const lastToken = suffixTokens[suffixTokens.length - 1];
                return lastToken && normFileName.includes(lastToken);
            });
            if (disambiguated.length === 1) candidates = disambiguated;
        }

        if (candidates.length === 0) {
            entry.status = "NOT_FOUND";
            entry.targetMaHD = "";
            entry.matchKey = parsedFile.key || parsedFile.noYearKey;
            entry.existingFiles = [];
            entry.reason = parsedFile.isPL
                ? parsedFile.hasYear
                    ? `No PL${parsedFile.plNo} for ${parsedFile.project} • #${parsedFile.contractNo} • ${parsedFile.year}`
                    : `No PL${parsedFile.plNo} for ${parsedFile.project} • #${parsedFile.contractNo}`
                : `No contract for ${parsedFile.project} • #${parsedFile.contractNo} • ${parsedFile.year}`;
            return;
        }

        if (candidates.length > 1) {
            entry.status = "NOT_FOUND";
            entry.targetMaHD = "";
            entry.matchKey = parsedFile.key || parsedFile.noYearKey;
            entry.existingFiles = [];
            entry.reason = isPlNoYearLookup
                ? `Ambiguous PL across years (${candidates.length}) — add year`
                : `Multiple contracts matched (${candidates.length})`;
            return;
        }

        const matched = candidates[0];
        const targetMaHD = matched.parsed.maHD;
        const resolvedKey = matched.parsed.key;

        if (claimedKeysInQueue.has(resolvedKey)) {
            entry.status = "DUPLICATE";
            entry.targetMaHD = targetMaHD;
            entry.matchKey = resolvedKey;
            entry.existingFiles = [];
            entry.reason = "Duplicate in upload queue";
            return;
        }
        claimedKeysInQueue.add(resolvedKey);

        const existingFiles = getExistingContractFilesForItem_PL(matched.item, parsedFile.isPL);
        if (existingFiles.length > 0) {
            entry.status = "DUPLICATE";
            entry.targetMaHD = targetMaHD;
            entry.matchKey = resolvedKey;
            entry.existingFiles = existingFiles;
            entry.reason = `Existing: ${existingFiles.map((x) => x.name).join(", ")}`;
            return;
        }

        entry.status = "OK";
        entry.targetMaHD = targetMaHD;
        entry.matchKey = resolvedKey;
        entry.uploadFileName = parsedFile.isPL ? normalizePlUploadFileName_PL(fileObj.name, targetMaHD) : fileObj.name;
        entry.existingFiles = [];
        entry.reason = targetMaHD;
    });
}

function syncScanDropZoneHeight_PL() {
    const dropZone = document.getElementById("scan-drop-zone");
    const stateFile = document.getElementById("scan-state-file");
    if (!dropZone) return;

    const BASE_H = 114;
    if (!currentScanFiles || currentScanFiles.length === 0 || !stateFile) {
        dropZone.style.height = BASE_H + "px";
        return;
    }

    const targetH = Math.max(BASE_H, stateFile.offsetHeight + 26);
    dropZone.style.height = targetH + "px";
}

function updateScanQueueUI() {
    if (currentScanFiles.length === 0) {
        removeScanFile_PL();
        return;
    }

    const isBatch = currentScanMode === "batch";
    if (isBatch) evaluateBatchScanQueue_PL();

    const dropZone = document.getElementById("scan-drop-zone");
    const stateEmpty = document.getElementById("scan-state-empty");
    const stateFile = document.getElementById("scan-state-file");
    const countBadge = document.getElementById("scan-queue-count");
    const sizeLabel = document.getElementById("scan-file-size");
    const queueList = document.getElementById("scan-queue-list");
    const uploadBtn = document.getElementById("btn-upload-scan");

    if (scanCollapseTimer_PL) {
        clearTimeout(scanCollapseTimer_PL);
        scanCollapseTimer_PL = null;
    }

    const totalBytes = currentScanFiles.reduce((sum, entry) => sum + (entry.file ? entry.file.size : 0), 0);
    if (dropZone) dropZone.classList.add("has-files");
    if (stateEmpty) {
        stateEmpty.style.display = "none";
        stateEmpty.style.opacity = "1";
    }
    if (stateFile) {
        stateFile.style.display = "flex";
        stateFile.style.opacity = "1";
    }

    let allReady = currentScanFiles.length > 0;
    const isFileOverDigital = (entry) => Boolean(entry && entry.file && entry.file.size > MAX_DIGITAL_SCAN_SIZE_PL);

    if (isBatch) {
        const notFoundCount = currentScanFiles.filter((e) => e.status === "NOT_FOUND").length;
        const dupCount = currentScanFiles.filter((e) => e.status === "DUPLICATE").length;
        const noDigitalCount = currentScanFiles.filter((e) => e.status === "OK" && isFileOverDigital(e)).length;
        allReady = notFoundCount === 0 && dupCount === 0;

        if (countBadge) {
            countBadge.classList.remove("is-warn", "is-error");
            if (notFoundCount > 0 && dupCount > 0) {
                countBadge.textContent = `STATUS: ${dupCount} DUPLICATE • ${notFoundCount} NOT FOUND`;
                countBadge.classList.add("is-error");
            } else if (notFoundCount > 0) {
                countBadge.textContent = `STATUS: ${notFoundCount} NOT FOUND`;
                countBadge.classList.add("is-error");
            } else if (dupCount > 0) {
                countBadge.textContent = `STATUS: ${dupCount} DUPLICATE`;
                countBadge.classList.add("is-warn");
            } else if (noDigitalCount > 0) {
                countBadge.textContent = `STATUS: ${noDigitalCount} NO DIGITAL`;
                countBadge.classList.add("is-warn");
            } else {
                countBadge.textContent = `STATUS: OK (${currentScanFiles.length} ${currentScanFiles.length > 1 ? "FILES" : "FILE"})`;
            }
        }
    } else if (countBadge) {
        const noDigitalCount = currentScanFiles.filter((e) => isFileOverDigital(e)).length;
        countBadge.classList.remove("is-warn", "is-error");
        if (noDigitalCount > 0) {
            countBadge.textContent = `STATUS: ${noDigitalCount} NO DIGITAL`;
            countBadge.classList.add("is-warn");
        } else {
            countBadge.textContent = `STATUS: OK (${currentScanFiles.length} ${currentScanFiles.length > 1 ? "FILES" : "FILE"})`;
        }
    }

    if (sizeLabel) sizeLabel.textContent = `Total: ${formatScanBytes_PL(totalBytes)}`;
    if (uploadBtn) {
        uploadBtn.disabled = !allReady;
        uploadBtn.innerHTML = `<i class="bi bi-cloud-upload-fill"></i> UPLOAD`;
    }

    if (queueList) {
        queueList.innerHTML = currentScanFiles
            .map((entry, idx) => {
                const f = entry.file;
                const isExcel = /\.(xls|xlsx)$/i.test(f.name);
                const iconClass = isExcel ? "bi-file-earmark-excel-fill" : "bi-file-earmark-pdf-fill";
                const typeClass = isExcel ? "is-excel" : "is-pdf";
                const extTag = isExcel ? "EXCEL" : "PDF";
                const isNoDigital = isFileOverDigital(entry);
                const effectiveName = isBatch
                    ? entry.uploadFileName || f.name
                    : normalizePlUploadFileName_PL(f.name, currentScanMaHD);
                const isRenamed = Boolean(effectiveName && effectiveName !== f.name);
                const safeName = escapeHtmlAttr_PL(effectiveName || f.name);
                const nameTitle = isRenamed ? escapeHtmlAttr_PL(`${f.name} -> ${effectiveName}`) : safeName;

                let rowClass = "";
                let subInfo = isNoDigital
                    ? `<span>${extTag}</span><span style="opacity:0.35;">•</span><span>${formatScanBytes_PL(f.size)}</span><span style="opacity:0.35;">•</span><span class="scan-queue-sub-text">&gt;20MB (No digital)</span>`
                    : `<span>${extTag}</span><span style="opacity:0.35;">•</span><span>${formatScanBytes_PL(f.size)}</span>`;
                let rightControls = "";

                if (isBatch) {
                    const subText =
                        entry.status === "OK"
                            ? isNoDigital
                                ? `${entry.targetMaHD} — >20MB (No digital)`
                                : `${entry.targetMaHD}`
                            : entry.status === "DUPLICATE"
                              ? `${entry.targetMaHD} — ${entry.reason}`
                              : entry.reason;
                    const safeSub = escapeHtmlAttr_PL(subText);
                    subInfo = `<span>${formatScanBytes_PL(f.size)}</span><span style="opacity:0.35;">•</span><span class="scan-queue-sub-text" title="${safeSub}">${safeSub}</span>`;

                    if (entry.status === "OK") {
                        if (isNoDigital) {
                            rowClass = "is-no-digital";
                            rightControls = `<span class="scan-status-pill is-no-digital"><i class="bi bi-exclamation-triangle-fill"></i> NO DIGITAL</span>`;
                        } else {
                            rightControls = `<span class="scan-status-pill is-ok"><i class="bi bi-check-circle-fill"></i> OK</span>`;
                        }
                    } else if (entry.status === "DUPLICATE") {
                        rowClass = "is-duplicate";
                        rightControls = `<span class="scan-status-pill is-duplicate"><i class="bi bi-exclamation-triangle-fill"></i> DUPLICATE</span>`;
                    } else {
                        rowClass = "is-not-found";
                        rightControls = `<span class="scan-status-pill is-not-found"><i class="bi bi-x-circle-fill"></i> NOT FOUND</span>`;
                    }
                } else if (isNoDigital) {
                    rowClass = "is-no-digital";
                    rightControls = `<span class="scan-status-pill is-no-digital"><i class="bi bi-exclamation-triangle-fill"></i> NO DIGITAL</span>`;
                } else {
                    rightControls = `<span class="scan-status-pill is-ok"><i class="bi bi-check-circle-fill"></i> OK</span>`;
                }

                return `
                <div class="scan-queue-item ${rowClass}">
                    <div class="scan-queue-icon ${typeClass}">
                        <i class="bi ${iconClass}"></i>
                    </div>
                    <div class="scan-queue-meta">
                        <div class="scan-queue-name" title="${nameTitle}">${safeName}</div>
                        <div class="scan-queue-sub">${subInfo}</div>
                    </div>
                    <div class="scan-queue-actions-right">
                        ${rightControls}
                        <button type="button" class="btn-icon-delete" onclick="removeSingleScanFile_PL(${idx}, event)" title="Xóa tệp này">
                            <i class="bi bi-x-lg"></i>
                        </button>
                    </div>
                </div>`;
            })
            .join("");
    }

    requestAnimationFrame(syncScanDropZoneHeight_PL);
}

function removeScanFile_PL(event, immediate = false) {
    if (event) event.stopPropagation();
    if (scanCollapseTimer_PL) {
        clearTimeout(scanCollapseTimer_PL);
        scanCollapseTimer_PL = null;
    }

    currentScanFiles = [];
    const fileInput = document.getElementById("scan-file-input");
    if (fileInput) fileInput.value = "";

    const uploadBtn = document.getElementById("btn-upload-scan");
    if (uploadBtn) {
        uploadBtn.disabled = true;
        uploadBtn.innerHTML = `<i class="bi bi-cloud-upload-fill"></i> UPLOAD`;
    }

    const dropZone = document.getElementById("scan-drop-zone");
    const queueList = document.getElementById("scan-queue-list");
    const stateEmpty = document.getElementById("scan-state-empty");
    const stateFile = document.getElementById("scan-state-file");

    const shouldAnimate =
        !immediate &&
        dropZone &&
        stateFile &&
        stateFile.style.display !== "none" &&
        (dropZone.classList.contains("has-files") || dropZone.offsetHeight > 114);

    if (!shouldAnimate) {
        if (dropZone) {
            dropZone.classList.remove("has-files");
            dropZone.style.height = "114px";
        }
        if (queueList) queueList.innerHTML = "";
        if (stateEmpty) {
            stateEmpty.style.display = "flex";
            stateEmpty.style.opacity = "1";
        }
        if (stateFile) {
            stateFile.style.display = "none";
            stateFile.style.opacity = "1";
        }
        return;
    }

    dropZone.style.height = dropZone.offsetHeight + "px";
    void dropZone.offsetHeight;
    stateFile.style.opacity = "0";
    dropZone.classList.remove("has-files");
    dropZone.style.height = "114px";

    scanCollapseTimer_PL = setTimeout(() => {
        scanCollapseTimer_PL = null;
        if (currentScanFiles.length > 0) return;
        if (queueList) queueList.innerHTML = "";
        stateFile.style.display = "none";
        stateFile.style.opacity = "1";
        if (stateEmpty) {
            stateEmpty.style.opacity = "0";
            stateEmpty.style.display = "flex";
            requestAnimationFrame(() => {
                if (currentScanFiles.length === 0) stateEmpty.style.opacity = "1";
            });
        }
    }, 220);
}

function removeSingleScanFile_PL(index, event) {
    if (event) event.stopPropagation();
    currentScanFiles.splice(index, 1);
    updateScanQueueUI();
}

/**
 * Bắt đầu tiến trình upload nhiều file (Kết hợp nén PDF và giữ kết nối)
 */
async function startUploadScan_PL() {
    if (isScanUploading_PL || !currentScanFiles.length) return;
    const isBatch = currentScanMode === "batch";

    if (isBatch) {
        evaluateBatchScanQueue_PL();
        const allReady = currentScanFiles.every((e) => e.status === "OK");
        if (!allReady) {
            updateScanQueueUI();
            showToast_PL("⚠️ Vui lòng xóa các file trùng hoặc không khớp hợp đồng trước khi upload.", "error");
            return;
        }
    }

    const filesToUpload = [...currentScanFiles];

    const btn = document.getElementById("btn-upload-scan");
    const progressBar = document.getElementById("scan-progress-bar");
    const percentText = document.getElementById("scan-percent-text");
    const statusText = document.getElementById("scan-status-text");

    scanUploadAbortController_PL = new AbortController();
    const uploadSignal = scanUploadAbortController_PL.signal;
    const throwIfScanUploadAborted = () => {
        if (uploadSignal.aborted) {
            const err = new Error("Upload cancelled");
            err.name = "AbortError";
            throw err;
        }
    };
    const setUploadLocked = (locked) => {
        isScanUploadLocked_PL = Boolean(locked);
        syncScanUploadControlsState_PL();
    };

    showScanProgress_PL();
    isScanUploading_PL = true;
    isScanUploadLocked_PL = false;
    syncScanUploadControlsState_PL();
    scanPillState_PL = "uploading";
    scanPillPct_PL = 0;
    scanPillStageText_PL = "Starting upload...";
    if (!isScanPanelMinimized_PL) {
        minimizeScanPanel_PL();
    } else {
        updateScanFloatingPill_PL();
    }
    btn.disabled = true;

    progressBar.classList.remove("finished");
    progressBar.style.backgroundColor = "#FFBA08";
    progressBar.style.width = "0%";
    percentText.textContent = "0%";

    acquireKeepAlive("pl_scan_upload");

    const setStepProgress = (fileIdx, localPct, label) => {
        if (uploadSignal.aborted) return;
        const overall = Math.round(((fileIdx + localPct / 100) / filesToUpload.length) * 100);
        const clamped = Math.max(0, Math.min(100, overall));
        const stageText = `[${fileIdx + 1}/${filesToUpload.length}] ${label}`;
        progressBar.style.width = clamped + "%";
        percentText.textContent = clamped + "%";
        statusText.textContent = stageText;
        scanPillState_PL = "uploading";
        scanPillPct_PL = clamped;
        scanPillStageText_PL = stageText;
        updateScanFloatingPill_PL();
    };

    const bufferToBase64 = (buf) => {
        const bytes = new Uint8Array(buf);
        const CHUNK = 0x8000;
        const parts = [];
        for (let offset = 0; offset < bytes.length; offset += CHUNK) {
            parts.push(String.fromCharCode.apply(null, bytes.subarray(offset, offset + CHUNK)));
        }
        return btoa(parts.join(""));
    };

    const readFileBufferSafe = async (f) => {
        try {
            if (f._bufferPromise) {
                const cached = await f._bufferPromise;
                if (cached instanceof ArrayBuffer) return cached;
            }
            return await f.arrayBuffer();
        } catch (readErr) {
            const detail =
                readErr && readErr.message ? readErr.message : (readErr && readErr.name) || "NotReadableError";
            throw new Error(
                `Không thể đọc tệp "${f.name}" từ máy tính (${detail}). Nếu tệp nằm trong thư mục sâu (>260 ký tự) hoặc kéo từ Zalo/OneDrive, hãy lưu tệp ra Desktop rồi chọn lại.`
            );
        }
    };

    const getScanMimeType = (name, fallbackType) => {
        const lower = String(name || "").toLowerCase();
        if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
        if (lower.endsWith(".pdf")) return "application/pdf";
        return fallbackType || "application/octet-stream";
    };

    const uploadLargeScanResumable_PL = async (fileObj, targetMaHD, uploadFileName, reportLocal) => {
        throwIfScanUploadAborted();
        const mimeType = getScanMimeType(uploadFileName, fileObj.type);
        reportLocal(8, "INIT UPLOAD SESSION...");
        const session = await callBackend("getScanUploadSession_Backend", [
            targetMaHD,
            uploadFileName,
            fileObj.size,
            mimeType,
            window.location.origin || ""
        ]);
        throwIfScanUploadAborted();
        if (!session || !session.success || !session.uploadUrl) {
            throw new Error((session && session.error) || "Không thể khởi tạo phiên tải tệp lớn.");
        }

        const chunkSize = 5 * 1024 * 1024;
        const totalChunks = Math.ceil(fileObj.size / chunkSize);
        let uploadedDriveId = "";

        for (let c = 0; c < totalChunks; c++) {
            throwIfScanUploadAborted();
            const isFinalChunk = c === totalChunks - 1;
            if (isFinalChunk) setUploadLocked(true);

            const start = c * chunkSize;
            const end = Math.min(start + chunkSize, fileObj.size);
            const chunkBlob = fileObj.slice(start, end);
            const pct = 12 + Math.round(((c + 1) / totalChunks) * 76);
            reportLocal(pct, `UPLOADING (${Math.round(((c + 1) / totalChunks) * 100)}%)...`);

            try {
                const resp = await fetch(session.uploadUrl, {
                    method: "PUT",
                    headers: { "Content-Range": `bytes ${start}-${end - 1}/${fileObj.size}` },
                    body: chunkBlob,
                    signal: isFinalChunk ? undefined : uploadSignal
                });

                if (resp.status !== 308 && resp.status !== 200 && resp.status !== 201) {
                    throw new Error(`Drive phản hồi lỗi ${resp.status} khi tải phân mảnh ${c + 1}/${totalChunks}.`);
                }
                if (resp.status === 200 || resp.status === 201) {
                    try {
                        const json = await resp.json();
                        if (json && json.id) uploadedDriveId = json.id;
                    } catch (_) {}
                }
            } catch (fetchErr) {
                if (fetchErr && fetchErr.name === "AbortError") throw fetchErr;
                const isCorsErr =
                    fetchErr.name === "TypeError" || (fetchErr.message && fetchErr.message.includes("Failed to fetch"));
                if (isFinalChunk && isCorsErr) {
                    break;
                }
                throw fetchErr;
            }
        }

        setUploadLocked(true);
        reportLocal(92, "SAVING...");
        return await callBackend("finalizeScanUpload_Backend", [
            targetMaHD,
            uploadedDriveId,
            uploadFileName,
            session.targetFolderId
        ]);
    };

    let digitizedCount = 0;
    let uploadedCount = 0;
    const uploadedContracts = new Set();

    try {
        for (let i = 0; i < filesToUpload.length; i++) {
            throwIfScanUploadAborted();
            setUploadLocked(false);

            const entry = filesToUpload[i];
            const file = entry.file;
            const targetMaHD = isBatch ? entry.targetMaHD : currentScanMaHD;
            const uploadFileName = normalizePlUploadFileName_PL(file.name, targetMaHD);
            const isOverDigitalLimit = file.size > MAX_DIGITAL_SCAN_SIZE_PL;

            let res = null;
            let digitizedPack = null;

            if (isOverDigitalLimit) {
                // File > 20MB: cho phép upload trực tiếp lên Drive (Resumable), không số hóa
                res = await uploadLargeScanResumable_PL(file, targetMaHD, uploadFileName, (localPct, label) => {
                    setStepProgress(i, localPct, label);
                });
            } else {
                const shouldDigitize = Boolean(
                    window.BconsViewer &&
                    typeof window.BconsViewer.shouldDigitizeFile === "function" &&
                    window.BconsViewer.shouldDigitizeFile(uploadFileName, targetMaHD)
                );

                setStepProgress(i, 5, "READING FILE...");
                const rawBuffer = await readFileBufferSafe(file);
                throwIfScanUploadAborted();
                const uploadFileObj =
                    uploadFileName === file.name
                        ? file
                        : new File([rawBuffer], uploadFileName, {
                              type: file.type || "application/pdf",
                              lastModified: file.lastModified
                          });

                let base64Data = "";

                if (shouldDigitize) {
                    try {
                        digitizedPack = await window.BconsViewer.prepareDigitizedUploadPdf(
                            uploadFileObj,
                            (localPct, stageLabel) => {
                                setStepProgress(i, Math.round(localPct * 0.6), stageLabel);
                            },
                            rawBuffer,
                            targetMaHD,
                            uploadSignal
                        );
                        base64Data = digitizedPack.base64Data;
                    } catch (digErr) {
                        if (digErr && digErr.name === "AbortError") throw digErr;
                        console.warn(
                            `[Upload Digitize] Số hóa thất bại cho "${uploadFileName}", chuyển sang upload file gốc:`,
                            digErr
                        );
                        digitizedPack = null;
                        setStepProgress(i, 35, "PREPARING ORIGINAL FILE...");
                        base64Data = bufferToBase64(rawBuffer);
                    }
                } else {
                    setStepProgress(i, 40, "PREPARING FILE...");
                    base64Data = bufferToBase64(rawBuffer);
                }

                throwIfScanUploadAborted();
                setUploadLocked(true);
                setStepProgress(i, digitizedPack ? 72 : 60, "UPLOADING...");
                res = await callBackend("uploadScanToDrive", [base64Data, targetMaHD, uploadFileName]);
            }

            if (res && res.success) {
                const item = SYSTEM_DATA.pl.field0.find(
                    (it) => (it.display || "").split(" | ")[0].trim().toUpperCase() === targetMaHD.toUpperCase()
                );
                if (item) {
                    const newEntry = res.id + "|" + res.fileName;
                    item.scanId = (item.scanId || "").trim() !== "" ? item.scanId + ";;" + newEntry : newEntry;
                    PRECOMPUTED_PL_DATA = null;
                    localStorage.setItem("bcons_cached_system_data", JSON.stringify(SYSTEM_DATA));
                    executeFilter_PL(false, false, true);
                    if (!isBatch && currentScanMaHD === targetMaHD) renderExistingFiles_PL(targetMaHD);
                }

                if (digitizedPack) {
                    setStepProgress(i, 90, "SAVING DIGITIZED DATA...");
                    try {
                        await window.BconsViewer.commitDigitizedUploadCache(
                            res.id,
                            res.fileName,
                            digitizedPack.manifest,
                            digitizedPack.pdfBuffer
                        );
                        digitizedCount++;
                    } catch (commitErr) {
                        console.warn(
                            `[Upload Digitize] Đã upload file nhưng lỗi lưu bản số hóa "${file.name}":`,
                            commitErr
                        );
                    }
                }

                uploadedCount++;
                if (targetMaHD) uploadedContracts.add(targetMaHD);
                const qIdx = currentScanFiles.indexOf(entry);
                if (qIdx !== -1) currentScanFiles.splice(qIdx, 1);
            } else {
                throw new Error(res ? res.error : "Lỗi Upload Server");
            }

            setStepProgress(i, 100, "DONE");
        }

        statusText.textContent = "COMPLETE!";
        progressBar.classList.add("finished");
        progressBar.style.backgroundColor = "#2ECC71";
        scanPillState_PL = "done";
        scanPillPct_PL = 100;
        scanPillStageText_PL = "All files uploaded successfully";
        updateScanFloatingPill_PL();

        const msg =
            digitizedCount > 0
                ? `🚀 UPLOADED & DIGITIZED ${uploadedCount} FILE(S) SUCCESSFULLY!`
                : `🚀 UPLOADED ${uploadedCount} FILE(S) SUCCESSFULLY!`;
        showToast_PL(msg, "success");

        clearScanAutoCloseTimer_PL();
        scanAutoCloseTimer_PL = setTimeout(() => {
            scanAutoCloseTimer_PL = null;
            closeScanPanel_PL();
        }, 900);
    } catch (e) {
        if (e && e.name === "AbortError") {
            statusText.textContent = "CANCELLED";
            progressBar.style.backgroundColor = "#95A1AF";
            resetScanPillProgress_PL();
            hideScanProgress_PL(true);
            showToast_PL("⚠️ Upload cancelled. Remaining files stay in queue.", "error");
        } else {
            statusText.textContent = "FAILED!";
            progressBar.style.backgroundColor = "#ff4d4d";
            scanPillState_PL = "error";
            scanPillStageText_PL = "Click icon to retry or panel to inspect";
            updateScanFloatingPill_PL();
            alert(`Upload Error: ${e.message || e}`);
        }
    } finally {
        isScanUploading_PL = false;
        isScanUploadLocked_PL = false;
        scanUploadAbortController_PL = null;
        syncScanUploadControlsState_PL();
        if (scanPillState_PL === "uploading") resetScanPillProgress_PL();
        releaseKeepAlive("pl_scan_upload");
        if (uploadedContracts.size > 0 && typeof publishAblyContractUpdate_Client === "function") {
            const list = Array.from(uploadedContracts);
            const summary = list.length <= 2 ? list.join(", ") : `${list.slice(0, 2).join(", ")} (+${list.length - 2})`;
            publishAblyContractUpdate_Client("UPLOAD_FILE", summary);
        }
        if (currentScanFiles.length > 0) {
            updateScanQueueUI();
        } else if (btn) {
            btn.disabled = true;
        }
        updateScanFloatingPill_PL();
    }
}

// ==========================================================================
// 8. DELETE ENGINE (XÓA DÒNG DỮ LIỆU & FILE SCAN)
// ==========================================================================

/**
 * Modal xác nhận xóa toàn bộ dòng dữ liệu của hợp đồng
 */
function deleteContractRow_PL() {
    const overlay = document.getElementById("data-delete-confirm-overlay");
    const dialog = overlay ? overlay.querySelector(".scan-delete-dialog") : null;
    const maText = document.getElementById("delete-data-mahd");
    if (overlay && maText) {
        maText.textContent = editingMaHD_PL;
        overlay.style.display = "flex";
        setTimeout(() => {
            overlay.style.opacity = "1";
            if (dialog) dialog.style.transform = "scale(1)";
        }, 10);
    }
}

function closeDataDeleteModal() {
    const overlay = document.getElementById("data-delete-confirm-overlay");
    const dialog = overlay ? overlay.querySelector(".scan-delete-dialog") : null;
    if (overlay) {
        overlay.style.opacity = "0";
        if (dialog) dialog.style.transform = "scale(0.9)";
        setTimeout(() => {
            overlay.style.display = "none";
        }, 200);
    }
}

function executeActualDeleteData_PL() {
    closeDataDeleteModal();
    const maToDelete = editingMaHD_PL;

    const backupItem = SYSTEM_DATA.pl.field0.find((item) => (item.display || "").split(" | ")[0].trim() === maToDelete);
    const backupIndex = SYSTEM_DATA.pl.field0.indexOf(backupItem);

    if (backupItem) {
        const deletedFileIds = String(backupItem.scanId || "")
            .split(";;")
            .filter(Boolean)
            .map((e) => (e.split("|")[0] || "").trim())
            .filter(Boolean);

        SYSTEM_DATA.pl.field0 = SYSTEM_DATA.pl.field0.filter(
            (item) => (item.display || "").split(" | ")[0].trim() !== maToDelete
        );
        PRECOMPUTED_PL_DATA = null;
        if (typeof persistSystemDataCache_Core === "function") persistSystemDataCache_Core();

        executeFilter_PL(false, false, true);
        if (typeof updateContractNo_PL === "function") updateContractNo_PL();
        closeEditPanel_PL();

        if (deletedFileIds.length > 0) {
            if (currentPreviewFileId_PL && deletedFileIds.includes(currentPreviewFileId_PL)) {
                closePreviewModal_PL(true);
            }
            if (window.BconsViewer && typeof window.BconsViewer.purgeLocalCacheForFile === "function") {
                deletedFileIds.forEach((fId) => window.BconsViewer.purgeLocalCacheForFile(fId));
            }
        }

        showToast_PL(`🗑️ Đã xóa dữ liệu: <b style="color:white">${maToDelete}</b>`, "success");

        callBackend("deleteContractRow_Backend", maToDelete)
            .then(() => {
                publishAblyContractUpdate_Client("DELETE_DATA", maToDelete);
                if (
                    deletedFileIds.length > 0 &&
                    window.BconsViewer &&
                    window.BconsViewer.pl01Index &&
                    typeof window.BconsViewer.pl01Index.sync === "function"
                ) {
                    setTimeout(() => window.BconsViewer.pl01Index.sync(true), 300);
                }
                loadSystemData(true);
            })
            .catch((err) => {
                if (backupIndex !== -1) {
                    SYSTEM_DATA.pl.field0.splice(backupIndex, 0, backupItem);
                }
                PRECOMPUTED_PL_DATA = null;
                if (typeof persistSystemDataCache_Core === "function") persistSystemDataCache_Core();
                executeFilter_PL(false, false, true);
                if (typeof updateContractNo_PL === "function") updateContractNo_PL();
                showToast_PL(`⚠️ Thao tác xóa ${maToDelete} thất bại! Đã khôi phục dữ liệu.`, "error");
                loadSystemData(true);
            });
    }
}

/**
 * Modal xác nhận xóa file Scan riêng lẻ
 */
function triggerDeleteConfirm_PL(id, fileName) {
    if (!id || id === "undefined") return showToast_PL("⚠️ ID không hợp lệ!", "error");
    fileIdToProcess = id;
    const overlay = document.getElementById("scan-delete-confirm-overlay");
    const dialog = overlay.querySelector(".scan-delete-dialog");
    const nameDisplay = document.getElementById("delete-scan-filename");
    if (overlay && nameDisplay) {
        nameDisplay.textContent = fileName;
        overlay.style.display = "flex";
        setTimeout(() => {
            overlay.style.opacity = "1";
            if (dialog) dialog.style.transform = "scale(1)";
        }, 10);
    }
}

function cancelDeleteScan_PL() {
    const overlay = document.getElementById("scan-delete-confirm-overlay");
    const dialog = overlay.querySelector(".scan-delete-dialog");
    if (overlay) {
        overlay.style.opacity = "0";
        if (dialog) dialog.style.transform = "scale(0.9)";
        setTimeout(() => {
            overlay.style.display = "none";
        }, 200);
    }
}

let deleteScanQueuePromise_PL = Promise.resolve();

/**
 * THỰC THI XÓA FILE SCAN RIÊNG LẺ CHẠY NGẦM (OPTIMISTIC BACKGROUND DELETION)
 */
function executeActualDelete_PL() {
    if (!fileIdToProcess) return;

    const targetFileId = String(fileIdToProcess).trim();
    const targetMaHD = String(currentScanMaHD || "").trim();
    fileIdToProcess = ""; // Giải phóng biến toàn cục ngay lập tức
    cancelDeleteScan_PL(); // Đóng nhanh hộp thoại xác nhận xóa
    if (!targetFileId || !targetMaHD) return;

    const findContractItem = () =>
        SYSTEM_DATA?.pl?.field0?.find(
            (i) =>
                String(i.maHD || (i.display || "").split(" | ")[0])
                    .trim()
                    .toUpperCase() === targetMaHD.toUpperCase()
        );

    // 1. SAO LƯU DỮ LIỆU ĐỂ PHỤC VỤ HOÀN TÁC (ROLLBACK) NẾU LỖI
    const item = findContractItem();
    if (!item) return;

    const originalScanId = item.scanId || ""; // Bản sao lưu danh sách file scan thô gốc

    // 2. XÓA GIẢ ĐỊNH NGAY LẬP TỨC TRÊN GIAO DIỆN (0.1 GIÂY - KHÔNG KHÓA MÀN HÌNH)
    const updatedFiles = String(originalScanId)
        .split(";;")
        .filter((f) => f && f.split("|")[0].trim() !== targetFileId);
    item.scanId = updatedFiles.join(";;");
    PRECOMPUTED_PL_DATA = null;
    try {
        localStorage.setItem("bcons_cached_system_data", JSON.stringify(SYSTEM_DATA));
    } catch (e) {}

    if (typeof currentPreviewFileId_PL !== "undefined" && currentPreviewFileId_PL === targetFileId) {
        closePreviewModal_PL(true);
    }

    renderExistingFiles_PL(targetMaHD); // Vẽ lại danh sách file trong khung scan ngay lập tức
    executeFilter_PL(false, false, true); // Giữ nguyên vị trí cuộn

    // Chỉ thông báo đang xử lý; chỉ báo thành công khi Backend đã xử lý xong
    const pendingToast = showToast_PL("⏳ Đang xóa file, vui lòng đợi...", "pending");

    // 3. XẾP HÀNG TUẦN TỰ GỌI BACKEND (tránh tranh chấp ScriptLock khi xóa nhiều file liên tiếp)
    const deletion = deleteScanQueuePromise_PL
        .catch(() => {})
        .then(() => callBackend("deleteScanFilePermanently", [targetMaHD, targetFileId]))
        .then((res) => {
            if (res && res.success) {
                if (typeof publishAblyContractUpdate_Client === "function") {
                    publishAblyContractUpdate_Client("DELETE_FILE", targetMaHD);
                }
                if (window.BconsViewer && typeof window.BconsViewer.purgeLocalCacheForFile === "function") {
                    window.BconsViewer.purgeLocalCacheForFile(targetFileId);
                }
                if (res.driveDeleted === false) {
                    showToast_PL(
                        `⚠️ Đã gỡ link trên Sheet nhưng chưa xóa được file trên Drive: ${escapeHtmlAttr_PL(res.driveError || "Không rõ lỗi")}`,
                        "error"
                    );
                } else {
                    showToast_PL("🗑️ Đã xóa file scan thành công!", "success");
                }
            } else {
                throw new Error(res && res.error ? res.error : "Không xác nhận được từ máy chủ");
            }
        })
        .catch((err) => {
            console.error("Lỗi xóa file scan ngầm:", err);
            const rawErr = err && err.message ? err.message : "Lỗi kết nối máy chủ";
            const isOutOfSync = /không thuộc hồ sơ|không tìm thấy hồ sơ/i.test(rawErr);

            showToast_PL(`⚠️ Không thể xóa file: ${escapeHtmlAttr_PL(rawErr)}. Đang khôi phục...`, "error");

            // 🚀 BƯỚC PHÒNG VỆ (ROLLBACK): Khôi phục lại tệp tin cũ nếu xóa ngầm bị thất bại
            const restoreItem = findContractItem();
            if (restoreItem) {
                restoreItem.scanId = originalScanId;
                PRECOMPUTED_PL_DATA = null;
                try {
                    localStorage.setItem("bcons_cached_system_data", JSON.stringify(SYSTEM_DATA));
                } catch (e) {}
                if (currentScanMaHD === targetMaHD) {
                    renderExistingFiles_PL(targetMaHD);
                }
                executeFilter_PL(false, false, true);
            }

            if (isOutOfSync && typeof loadSystemData === "function") {
                loadSystemData(true);
            }
        })
        .finally(() => {
            if (deleteScanQueuePromise_PL === deletion) pendingToast.remove();
        });
    deleteScanQueuePromise_PL = deletion;
}

// ==========================================================================
// KÍCH HOẠT SEARCH & TOOLTIP NOTE (DÁN CUỐI FILE JS_Tab_PL.html)
// ==========================================================================
document.addEventListener("DOMContentLoaded", function () {
    // 1. KÍCH HOẠT SEARCH ENGINE CHO Ô FIELD0-PL (ĐÃ KHÔI PHỤC)
    const inputField0PL = document.getElementById("field0-pl");
    if (inputField0PL) {
        inputField0PL.addEventListener("input", () => {
            const val = inputField0PL.value.trim();
            // Nếu người dùng đang chủ động gõ tìm kiếm thì xóa vết hợp đồng cũ
            if (val.toUpperCase() !== (window.selectedContractMaHD_PL || "").toUpperCase()) {
                window.selectedContractMaHD_PL = "";
                window.selectedRowDisplay_PL = "";
                window.activeSearchQuery_PL = val;
            }
            if (typeof filterField0_PL === "function") {
                filterField0_PL(true);
            }
        });
    }

    // 2. KÍCH HOẠT TOOLTIP NOTE KHI HOVER (DÒNG DỮ LIỆU + 2 DẤU CHẤM HĐ / PĐG)
    const dashboardContainer = document.getElementById("dropdown-field0-pl");
    if (dashboardContainer && typeof globalTooltip !== "undefined") {
        let activeTooltipTarget = null;

        dashboardContainer.addEventListener("mouseover", function (e) {
            const fileDot = e.target.closest(".file-icon");
            const row = e.target.closest(".hoc-tooltip");
            if (!row) return;

            const targetEl = fileDot || row;
            if (activeTooltipTarget === targetEl) return;
            activeTooltipTarget = targetEl;

            clearTimeout(tooltipTimeout);
            tooltipTimeout = setTimeout(
                () => {
                    if (fileDot) {
                        const dotTitle = fileDot.getAttribute("data-dot-title");
                        const dotDesc = fileDot.getAttribute("data-dot-desc");
                        if (!dotTitle) return;

                        const isActiveDot = fileDot.classList.contains("active");
                        const isPendingDot = fileDot.classList.contains("pending");
                        const descColor = isActiveDot ? "#2ECC71" : isPendingDot ? "#FFBA08" : "#95A1AF";

                        // Đổi sang dạng Micro-Chip 1 dòng
                        globalTooltip.classList.add("tooltip-compact");
                        globalTooltip.innerHTML = `
                        <span style="color: #95A1AF; font-weight: 600;">${dotTitle}</span>
                        <span style="color: rgba(255, 255, 255, 0.2); font-size: 7px; margin: 0 2px;">|</span>
                        <span style="color: ${descColor}; font-weight: 500;">${dotDesc}</span>
                    `;

                        const rect = getViewportRect_PL(fileDot);
                        const halfW = (globalTooltip.offsetWidth || 120) / 2;
                        const safeLeft = Math.min(window.innerWidth - halfW - 10, rect.left + rect.width / 2);

                        globalTooltip.style.top = rect.top - 10 + "px";
                        globalTooltip.style.left = safeLeft + "px";
                        globalTooltip.classList.add("show-tooltip");
                        return;
                    }

                    const hoverText = row.getAttribute("data-hovertext");
                    if (!hoverText) return;

                    globalTooltip.classList.remove("tooltip-compact");
                    globalTooltip.innerHTML = `
                    <b>RIGHT-CLICK / HOLD TO OPEN</b>
                    ${hoverText}
                `;

                    const rect = getViewportRect_PL(row);
                    globalTooltip.style.top = rect.top - 8 + "px";
                    globalTooltip.style.left = rect.left + rect.width / 2 + "px";
                    globalTooltip.classList.add("show-tooltip");
                },
                fileDot ? 60 : 100
            );
        });

        dashboardContainer.addEventListener("mouseout", function (e) {
            const currentRow = e.target.closest(".hoc-tooltip");
            const relatedRow = e.relatedTarget ? e.relatedTarget.closest(".hoc-tooltip") : null;
            const fromDot = e.target.closest(".file-icon");
            const toDot = e.relatedTarget ? e.relatedTarget.closest(".file-icon") : null;

            // Chỉ giữ nguyên tooltip khi chuột di chuyển trong cùng dòng VÀ không ra/vào 2 dấu chấm
            if (currentRow && relatedRow === currentRow && fromDot === toDot) {
                return;
            }

            activeTooltipTarget = null;
            clearTimeout(tooltipTimeout);
            globalTooltip.classList.remove("show-tooltip");
        });

        dashboardContainer.addEventListener(
            "scroll",
            () => {
                activeTooltipTarget = null;
                clearTimeout(tooltipTimeout);
                globalTooltip.classList.remove("show-tooltip");
            },
            { passive: true }
        );
    }

    // 3. KHU VỰC THẢ FILE TRONG BẢNG SCAN PANEL
    const dropZone = document.getElementById("scan-drop-zone");
    const fileInput = document.getElementById("scan-file-input");
    if (dropZone && fileInput) {
        dropZone.addEventListener("click", () => {
            if (currentScanFiles.length === 0) fileInput.click();
        });
        fileInput.addEventListener("change", (e) => {
            handleFilesSelected(e.target.files);
            fileInput.value = "";
        });
        dropZone.addEventListener("dragover", (e) => {
            e.preventDefault();
            dropZone.classList.add("dragover");
        });
        dropZone.addEventListener("dragleave", (e) => {
            if (!dropZone.contains(e.relatedTarget)) {
                dropZone.classList.remove("dragover");
            }
        });
        dropZone.addEventListener("drop", (e) => {
            e.preventDefault();
            dropZone.classList.remove("dragover");
            handleFilesSelected(e.dataTransfer.files);
        });
    }

    // 4. KÉO THẢ FILE TRỰC TIẾP VÀO KHUNG DASHBOARD (NHẬN DIỆN THEO TÊN FILE HỢP ĐỒNG)
    if (dashboardContainer) {
        let dashboardDragCounter = 0;

        const ensureDashboardDropOverlay = () => {
            const parent = dashboardContainer.parentElement;
            if (!parent) return null;
            let overlay = document.getElementById("pl-dashboard-drop-overlay");
            if (!overlay) {
                overlay = document.createElement("div");
                overlay.id = "pl-dashboard-drop-overlay";
                overlay.innerHTML = `<svg class="pl-drop-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="pl-drop-chev-top" d="M6 11l6-6 6 6"/><path class="pl-drop-chev-bot" d="M6 18l6-6 6 6"/></svg>`;
                parent.appendChild(overlay);
            }
            return overlay;
        };

        const setDashboardDragActive = (active) => {
            if (active) {
                dashboardContainer.classList.add("dashboard-file-dragover");
                const overlay = ensureDashboardDropOverlay();
                if (overlay) {
                    overlay.style.top = `${dashboardContainer.offsetTop}px`;
                    overlay.style.left = `${dashboardContainer.offsetLeft}px`;
                    overlay.style.width = `${dashboardContainer.offsetWidth}px`;
                    overlay.style.height = `${dashboardContainer.offsetHeight}px`;
                    overlay.classList.add("is-active");
                }
            } else {
                dashboardContainer.classList.remove("dashboard-file-dragover");
                const overlay = document.getElementById("pl-dashboard-drop-overlay");
                if (overlay) overlay.classList.remove("is-active");
            }
        };

        dashboardContainer.addEventListener("dragenter", (e) => {
            if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
            if (dashboardContainer.classList.contains("list-dashboard-locked")) return;
            e.preventDefault();
            dashboardDragCounter++;
            setDashboardDragActive(true);
        });

        dashboardContainer.addEventListener("dragover", (e) => {
            if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
            if (dashboardContainer.classList.contains("list-dashboard-locked")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setDashboardDragActive(true);
        });

        dashboardContainer.addEventListener("dragleave", (e) => {
            if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
            dashboardDragCounter = Math.max(0, dashboardDragCounter - 1);
            if (dashboardDragCounter === 0 || !dashboardContainer.contains(e.relatedTarget)) {
                dashboardDragCounter = 0;
                setDashboardDragActive(false);
            }
        });

        dashboardContainer.addEventListener("drop", (e) => {
            if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
            e.preventDefault();
            e.stopPropagation();

            dashboardDragCounter = 0;
            setDashboardDragActive(false);

            if (dashboardContainer.classList.contains("list-dashboard-locked")) return;

            const droppedFiles = e.dataTransfer.files;
            if (!droppedFiles || droppedFiles.length === 0) return;

            openBatchScanPanel_PL(droppedFiles);
        });

        window.addEventListener("dragend", () => {
            dashboardDragCounter = 0;
            setDashboardDragActive(false);
        });

        window.addEventListener("drop", () => {
            dashboardDragCounter = 0;
            setDashboardDragActive(false);
        });
    }

    // 5. CHẶN TRÌNH DUYỆT TỰ Ý MỞ FILE TOÀN TRANG KHI THẢ TRƯỢT
    window.addEventListener("dragover", (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
            e.preventDefault();
        }
    });
    window.addEventListener("drop", (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
            e.preventDefault();
        }
        if (dashboardContainer) dashboardContainer.classList.remove("dashboard-file-dragover");
        const overlay = document.getElementById("pl-dashboard-drop-overlay");
        if (overlay) overlay.classList.remove("is-active");
    });
});

function handleFilesSelected(files) {
    if (!files || !files.length) return;

    let oversizedFiles = [];
    let unreadableFiles = [];

    // Chấp nhận PDF và Excel vào hàng chờ (20-30MB: cho phép up nhưng đánh dấu NO DIGITAL; > 30MB: chặn)
    const incomingFiles = Array.from(files).filter((f) => {
        const name = f.name.toLowerCase();
        return f.type === "application/pdf" || name.endsWith(".pdf") || name.endsWith(".xls") || name.endsWith(".xlsx");
    });

    if (incomingFiles.length === 0) {
        showToast_PL(
            currentScanMode === "batch"
                ? "⚠️ Chỉ hỗ trợ tệp PDF Hợp đồng / PLHĐ!"
                : "⚠️ Sếp chỉ được chọn định dạng PDF hoặc Excel!",
            "error"
        );
        return;
    }

    incomingFiles.forEach((newFile) => {
        if (!newFile.size || newFile.size === 0) {
            unreadableFiles.push(newFile.name);
            return;
        }

        if (newFile.size > MAX_UPLOAD_SCAN_SIZE_PL) {
            const sizeMB = (newFile.size / (1024 * 1024)).toFixed(1);
            oversizedFiles.push(`${newFile.name} (${sizeMB}MB)`);
            return;
        }

        const isDuplicateInList = currentScanFiles.some(
            (oldEntry) => oldEntry.file && oldEntry.file.name === newFile.name && oldEntry.file.size === newFile.size
        );
        if (!isDuplicateInList) {
            currentScanFiles.push({
                file: newFile,
                status: "OK",
                noDigital: newFile.size > MAX_DIGITAL_SCAN_SIZE_PL,
                targetMaHD: currentScanMaHD || "",
                matchKey: "",
                existingFiles: [],
                reason: ""
            });
        }
    });

    if (unreadableFiles.length > 0) {
        showToast_PL(
            "⚠️ Trình duyệt không đọc được tệp kéo thả (đường dẫn quá dài). Hãy bấm vào khung để chọn tệp!",
            "error"
        );
    }

    if (oversizedFiles.length > 0) {
        showToast_PL("⚠️ File vượt quá dung lượng tối đa. Vui lòng nén file ≤ 30MB trước khi tải lên.", "error");
    }

    updateScanQueueUI();
}

window.markScanFileDigitized_PL = function (fileId) {
    if (!fileId || !SYSTEM_DATA?.pl?.field0) return;

    let changedInRam = false;
    SYSTEM_DATA.pl.field0.forEach((item) => {
        const scanStr = String(item.scanId || "");
        if (!scanStr.includes(fileId + "|")) return;

        const entries = scanStr.split(";;").filter(Boolean);
        let itemChanged = false;
        const updatedEntries = entries.map((entry) => {
            const parts = entry.split("|");
            if (parts[0].trim() === fileId && (parts[2] || "").trim() !== "1") {
                itemChanged = true;
                return `${parts[0].trim()}|${(parts[1] || "").trim()}|1`;
            }
            return entry;
        });

        if (itemChanged) {
            item.scanId = updatedEntries.join(";;");
            changedInRam = true;
        }
    });

    if (changedInRam) {
        PRECOMPUTED_PL_DATA = null;
        localStorage.setItem("bcons_cached_system_data", JSON.stringify(SYSTEM_DATA));
        if (typeof executeFilter_PL === "function") {
            executeFilter_PL(false, false, true); // Giữ nguyên vị trí cuộn
        }
        callBackend("markScanDigitized_PL", fileId).catch(() => {});
    }
};
