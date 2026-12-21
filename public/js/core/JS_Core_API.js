// Quản lý hàng chờ duyệt gom lô 3 giây
let pendingApprovalBatch_PL = [];
let approvalBatchTimer_PL = null;
let countdownInterval_PL = null;
let countdownSeconds_PL = 3;
let ablyRealtime = null;
let ablyChannel = null;
const ABLY_TAB_CLIENT_ID = "tab_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
let deferredSilentReloadTimer = null;
let systemDataRequestId = 0;
let appliedSystemDataRequestId = 0;

const DEV_CACHE_TTL_MS = 10 * 60 * 1000;

function isLocalDevHost_Core() {
    const h = window.location.hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

function hasFreshDevSystemCache_Core() {
    if (!isLocalDevHost_Core()) return false;
    const ts = parseInt(localStorage.getItem("bcons_cached_system_data_ts") || "0", 10);
    return ts > 0 && Date.now() - ts < DEV_CACHE_TTL_MS && !!localStorage.getItem("bcons_cached_system_data");
}

function persistSystemDataCache_Core() {
    try {
        if (typeof SYSTEM_DATA !== "undefined" && SYSTEM_DATA) {
            localStorage.setItem("bcons_cached_system_data", JSON.stringify(SYSTEM_DATA));
            localStorage.setItem("bcons_cached_system_data_ts", String(Date.now()));
        }
    } catch (_) {}
}
// ==========================================================================
// 1. NHÓM CORE / GLOBAL UI LOGIC
// ==========================================================================

const serverCall = async (serverMethodName, ...args) => {
    try {
        // Gom các tham số thành 1 biến payload duy nhất nếu có nhiều hơn 1 tham số
        const payload = args.length === 1 ? args[0] : args;
        return await callBackend(serverMethodName, payload);
    } catch (error) {
        throw error;
    }
};

/**
 * Hàm tạo ID an toàn từ Email (Tránh lỗi Crash btoa khi gặp Tiếng Việt/Ký tự đặc biệt)
 */
function getSafeId_PL(mail) {
    if (!mail) return "unknown";
    return mail.toLowerCase().replace(/[^a-z0-9]/g, ""); // Lọc sạch chỉ giữ lại chữ cái và số
}

async function openTab(tabId, triggerIntro = true) {
    if (tabId === activeTabId && !isInitialLoad) return;

    if (tabTimeout) {
        clearTimeout(tabTimeout);
        tabTimeout = null;
    }

    localStorage.setItem("bcons_hub_last_tab", tabId);
    const targetTab = document.getElementById(tabId);
    if (!targetTab) return;

    // ĐỒNG BỘ: Tự động lướt tắt Dock Preview nếu đang mở khi chuyển sang tab khác
    if (tabId !== "tab-plhd" && typeof closePreviewModal_PL === "function") {
        closePreviewModal_PL(true);
    }

    // 🚀 XIN SẴN DRIVE TOKEN NGẦM KHI MỞ TAB PL (TRỊ KHỰNG 0% / 15%)
    if (tabId === "tab-plhd") {
        const skipWarmOnDevCache = isInitialLoad && hasFreshDevSystemCache_Core();
        if (!skipWarmOnDevCache) {
            const warmDelay = isInitialLoad ? 600 : 250;
            setTimeout(() => {
                if (localStorage.getItem("bcons_session_token") && window.BconsViewer) {
                    if (typeof window.BconsViewer.warmToken === "function") {
                        window.BconsViewer.warmToken();
                    }
                    if (
                        window.BconsViewer.pl01Index &&
                        !window.BconsViewer.pl01Index.state.ready &&
                        !window.BconsViewer.pl01Index.state.syncing
                    ) {
                        window.BconsViewer.pl01Index.sync(false);
                    }
                }
            }, warmDelay);
        }
    }

    // 🚀 KHỞI TẠO ĐỒNG BỘ TỨC THÌ CHO TAB DRAWING
    if (tabId === "tab-drawing") {
        const projInput = document.getElementById("drawing-project-search");
        if (projInput) {
            projInput.disabled = false;
            projInput.placeholder = "Project"; // Luôn hiển thị Project, không hiện Loading
        }

        // Chỉ kích hoạt cập nhật ngầm danh sách dự án khi đã có phiên đăng nhập hợp lệ
        const sessionTok = localStorage.getItem("bcons_session_token");
        const skipDrawingFetchOnDevCache =
            isInitialLoad && hasFreshDevSystemCache_Core() && !!localStorage.getItem("bcons_cached_drawing_projects");
        if (
            !skipDrawingFetchOnDevCache &&
            sessionTok &&
            sessionTok.startsWith("BCONS2.") &&
            typeof fetchActiveProjectsForDrawing === "function"
        ) {
            fetchActiveProjectsForDrawing();
        }

        setTimeout(async () => {
            if (typeof lazyLoadDrawingLibs === "function" && !isDrawingLibsLoaded) {
                try {
                    await lazyLoadDrawingLibs();
                } catch (e) {
                    console.error("Lỗi nạp thư viện khi mở Tab Drawing:", e);
                }
            }
            if (typeof loadDrawingModule === "function") {
                loadDrawingModule();
            }
            initDrawingUploadZone();
        }, 150);
    }

    const allTabs = document.querySelectorAll(".tab-content");
    const currentTab = document.getElementById(activeTabId);

    if (currentTab && !isInitialLoad) {
        const currentIndex = TAB_MAP[activeTabId] || 0;
        const targetIndex = TAB_MAP[tabId] || 0;

        allTabs.forEach((t) => {
            t.classList.remove(
                "slide-in-right",
                "slide-in-left",
                "slide-out-left",
                "slide-out-right",
                "instant-fade",
                "tab-anim-done"
            );
            if (t.id !== activeTabId && t.id !== tabId) {
                t.style.display = "none";
            }
        });

        if (currentIndex < targetIndex) {
            currentTab.classList.add("slide-out-left");
            targetTab.classList.add("slide-in-right");
        } else {
            currentTab.classList.add("slide-out-right");
            targetTab.classList.add("slide-in-left");
        }

        targetTab.style.display = "flex";

        tabTimeout = setTimeout(() => {
            allTabs.forEach((t) => {
                if (t.id !== tabId) {
                    t.style.display = "none";
                    t.classList.remove("slide-out-left", "slide-out-right");
                }
            });
            tabTimeout = null;
        }, 400);
    } else {
        allTabs.forEach((t) => {
            t.style.display = "none";
            t.classList.remove(
                "slide-in-right",
                "slide-in-left",
                "slide-out-left",
                "slide-out-right",
                "instant-fade",
                "tab-anim-done"
            );
        });
        targetTab.classList.add("instant-fade");
        targetTab.style.display = "flex";
    }

    activeTabId = tabId;

    document.querySelectorAll(".menu a").forEach((a) => a.classList.remove("active"));
    const btnId =
        tabId === "tab-hdtcxd"
            ? "btn-hd"
            : tabId === "tab-plhd"
              ? "btn-pl"
              : tabId === "tab-tbkq"
                ? "btn-tbkq"
                : tabId === "tab-drawing"
                  ? "btn-drawing"
                  : "btn-about";
    const menuBtn = document.getElementById(btnId);
    if (menuBtn) menuBtn.classList.add("active");

    if (isInitialLoad) isInitialLoad = false;

    allTabs.forEach((t) => {
        if (t.id !== tabId) {
            const otherContainer = t.querySelector(".location-date-container");
            if (otherContainer) otherContainer.classList.remove("active-intro");
        }
    });
    const currentLocDateContainer = targetTab.querySelector(".location-date-container");
    if (currentLocDateContainer) {
        setTimeout(() => {
            currentLocDateContainer.classList.add("active-intro");
        }, 150);
    }

    if (typeof updateAppScrollState === "function") {
        updateAppScrollState();
    }
}

let systemLoaderProgressTimer = null;
let systemLoaderHideTimer = null;

function runSystemStartupLoader(loading, durationMs = 2500, onHidden = null) {
    if (!loading) {
        if (typeof onHidden === "function") onHidden();
        return;
    }
    if (systemLoaderProgressTimer) {
        clearInterval(systemLoaderProgressTimer);
        systemLoaderProgressTimer = null;
    }
    if (systemLoaderHideTimer) {
        clearTimeout(systemLoaderHideTimer);
        systemLoaderHideTimer = null;
    }

    loading.style.display = "flex";
    loading.style.opacity = "1";

    const fill = document.getElementById("system-progress-fill");
    const fillDurationMs = Math.max(400, durationMs - 200);
    const startTime = Date.now();
    if (fill) {
        fill.style.transition = "none";
        fill.style.width = "0%";
        void fill.offsetWidth;
        fill.style.transition = "width 0.25s linear";
        fill.style.width = "8%";
    }

    systemLoaderProgressTimer = setInterval(() => {
        if (!fill) {
            clearInterval(systemLoaderProgressTimer);
            systemLoaderProgressTimer = null;
            return;
        }
        const elapsed = Date.now() - startTime;
        const ratio = Math.min(1, elapsed / fillDurationMs);
        const easedPct = 8 + 92 * (1 - Math.pow(1 - ratio, 2.2));
        fill.style.width = Math.min(100, easedPct).toFixed(2) + "%";
        if (ratio >= 1) {
            clearInterval(systemLoaderProgressTimer);
            systemLoaderProgressTimer = null;
        }
    }, 50);

    systemLoaderHideTimer = setTimeout(() => {
        if (systemLoaderProgressTimer) {
            clearInterval(systemLoaderProgressTimer);
            systemLoaderProgressTimer = null;
        }
        if (fill) fill.style.width = "100%";
        loading.style.opacity = "0";
        setTimeout(() => {
            loading.style.display = "none";
            if (typeof onHidden === "function") onHidden();
        }, 350);
    }, durationMs);
}

let contractLoaderRafId = null;
let contractLoaderHideTimer = null;
let contractLoaderCurrentPct = 0;

function startContractLoading(label = "CRAFTING DOCUMENT", expectedMs = 6500) {
    const loading = document.getElementById("contractLoading");
    if (!loading) return;

    if (contractLoaderRafId !== null) {
        cancelAnimationFrame(contractLoaderRafId);
        contractLoaderRafId = null;
    }
    if (contractLoaderHideTimer) {
        clearTimeout(contractLoaderHideTimer);
        contractLoaderHideTimer = null;
    }

    const txt = loading.querySelector(".loader-text");
    if (txt) txt.textContent = label;

    loading.style.transition = "none";
    loading.style.opacity = "1";
    loading.style.display = "flex";

    const fill = document.getElementById("contract-progress-fill");
    contractLoaderCurrentPct = 0;
    if (fill) {
        fill.style.transition = "none";
        fill.style.width = "0%";
        void fill.offsetWidth;
    }

    const startTime = performance.now();
    const tau = Math.max(3500, expectedMs * 0.95);
    const tick = (now) => {
        const elapsed = Math.max(0, now - startTime);
        const pct = Math.min(95, 95 * (1 - Math.exp(-elapsed / tau)));
        contractLoaderCurrentPct = Math.max(contractLoaderCurrentPct, pct);
        if (fill) fill.style.width = contractLoaderCurrentPct.toFixed(2) + "%";
        if (contractLoaderCurrentPct < 94.8) {
            contractLoaderRafId = requestAnimationFrame(tick);
        } else {
            contractLoaderRafId = null;
        }
    };
    contractLoaderRafId = requestAnimationFrame(tick);
}

function finishContractLoading(isSuccess = true) {
    if (contractLoaderRafId !== null) {
        cancelAnimationFrame(contractLoaderRafId);
        contractLoaderRafId = null;
    }
    if (contractLoaderHideTimer) {
        clearTimeout(contractLoaderHideTimer);
        contractLoaderHideTimer = null;
    }

    const loading = document.getElementById("contractLoading");
    const fill = document.getElementById("contract-progress-fill");
    if (!loading) return;

    if (!isSuccess) {
        loading.style.transition = "none";
        loading.style.opacity = "0";
        loading.style.display = "none";
        if (fill) fill.style.width = "0%";
        contractLoaderCurrentPct = 0;
        return;
    }

    const startPct = contractLoaderCurrentPct;
    const finishDuration = 220;
    const finishStart = performance.now();

    const finishTick = (now) => {
        const ratio = Math.min(1, (now - finishStart) / finishDuration);
        const eased = 1 - Math.pow(1 - ratio, 2);
        const pct = startPct + (100 - startPct) * eased;
        contractLoaderCurrentPct = pct;
        if (fill) fill.style.width = pct.toFixed(2) + "%";
        if (ratio < 1) {
            contractLoaderRafId = requestAnimationFrame(finishTick);
        } else {
            contractLoaderRafId = null;
            contractLoaderHideTimer = setTimeout(() => {
                loading.style.transition = "opacity 0.2s ease";
                loading.style.opacity = "0";
                contractLoaderHideTimer = setTimeout(() => {
                    loading.style.display = "none";
                    loading.style.transition = "none";
                    if (fill) fill.style.width = "0%";
                    contractLoaderCurrentPct = 0;
                    contractLoaderHideTimer = null;
                }, 200);
            }, 90);
        }
    };
    contractLoaderRafId = requestAnimationFrame(finishTick);
}

async function loadSystemData(isSilent = false, forceRefresh = false) {
    let token = localStorage.getItem("bcons_session_token");
    if (token && !token.startsWith("BCONS2.")) {
        localStorage.removeItem("bcons_session_token");
        token = null;
    }

    const loading = document.getElementById("loadingSystem");

    // Nếu chưa đăng nhập: không đọc cache nội bộ, không gọi getSystemData lên Server
    if (!token) {
        if (loading && !isSilent) {
            runSystemStartupLoader(loading, 2500, showLoginUI);
        } else {
            showLoginUI();
        }
        return false;
    }

    // Nếu đang mở các panel chỉnh sửa/bàn giao/scan thì hoãn đồng bộ ngầm chờ đóng panel
    const isPanelActive =
        document.getElementById("edit-panel-pl")?.classList.contains("active") ||
        document.getElementById("transfer-panel-pl")?.classList.contains("active") ||
        document.getElementById("scan-panel-pl")?.classList.contains("active");
    if (isPanelActive && isSilent && !forceRefresh) {
        if (!deferredSilentReloadTimer) {
            deferredSilentReloadTimer = setTimeout(() => {
                deferredSilentReloadTimer = null;
                loadSystemData(true);
            }, 2000);
        }
        return false;
    }
    if (deferredSilentReloadTimer) {
        clearTimeout(deferredSilentReloadTimer);
        deferredSilentReloadTimer = null;
    }

    const name = localStorage.getItem("bcons_staff_identity");
    const displayEl = document.getElementById("staffNameDisplay");
    if (displayEl && name) displayEl.textContent = name;
    syncMaintenanceButtonUI_Core();

    // DEV đọc trực tiếp từ GAS khi mở trang để phản ánh thay đổi trên Sheet TEST.
    const useStartupCache = !isSilent && !forceRefresh && !isLocalDevHost_Core();
    if (useStartupCache) {
        try {
            const cachedRaw = localStorage.getItem("bcons_cached_system_data");
            if (cachedRaw) {
                const cachedData = JSON.parse(cachedRaw);
                SYSTEM_DATA = cachedData;
                PRECOMPUTED_PL_DATA = null;
                pendingUsersList_PL = cachedData.pendingUsers || [];
                if (typeof refreshLocationDropdowns === "function") refreshLocationDropdowns();

                if (INITIALIZED_TABS["tab-plhd"] && typeof executeFilter_PL === "function") {
                    executeFilter_PL(false, false, true);
                }
                if (INITIALIZED_TABS["tab-plhd"] && typeof updateContractNo_PL === "function") {
                    updateContractNo_PL();
                }

                if (name) {
                    const bellContainer = document.getElementById("bellNotificationContainer");
                    if (bellContainer) {
                        const currentRole = localStorage.getItem("bcons_staff_role") || "USER";
                        if (currentRole.toUpperCase() === "ADMIN") {
                            bellContainer.style.setProperty("display", "flex", "important");
                        } else {
                            bellContainer.style.setProperty("display", "none", "important");
                        }
                    }
                    updateBellBadge();
                }
                if (cachedData.maintenance) {
                    applyMaintenanceState_Core(cachedData.maintenance);
                } else {
                    syncMaintenanceButtonUI_Core();
                }
            }
        } catch (cacheErr) {
            console.warn("Lỗi đọc cache khởi động:", cacheErr);
        }
    }

    // 2. KHÓA MÀN HÌNH CHỜ ĐÚNG NHỊP RỒI TỰ ĐỘNG HẠ MÀN CHE
    if (loading && !isSilent) {
        runSystemStartupLoader(loading, 2500);
    }

    // Nếu đang ở Tab Drawing (ví dụ vừa đăng nhập xong tại tab này), kích hoạt tải dự án Drawing
    if (!forceRefresh && activeTabId === "tab-drawing" && typeof fetchActiveProjectsForDrawing === "function") {
        fetchActiveProjectsForDrawing();
    }

    // 3. TẢI DỮ LIỆU TƯƠI MỚI NGẦM TRONG NỀN TỪ MÁY CHỦ (ĐÃ ĐÍNH KÈM TOKEN)
    const requestId = ++systemDataRequestId;
    try {
        const sysData = await callBackend("getSystemData");
        if (localStorage.getItem("bcons_session_token") !== token) return false;
        if (requestId < appliedSystemDataRequestId) return true;
        if (sysData) {
            appliedSystemDataRequestId = requestId;
            if (forceRefresh && typeof currentPreviewFileId_PL !== "undefined" && currentPreviewFileId_PL) {
                const previewId = currentPreviewFileId_PL;
                const hasPreviewLink = (data) =>
                    data?.pl?.field0?.some((item) =>
                        String(item.scanId || "")
                            .split(";;")
                            .some((entry) => entry.split("|", 1)[0].trim() === previewId)
                    );
                if (hasPreviewLink(SYSTEM_DATA) && !hasPreviewLink(sysData)) closePreviewModal_PL(true);
            }
            SYSTEM_DATA = sysData;
            PRECOMPUTED_PL_DATA = null;
            pendingUsersList_PL = sysData.pendingUsers || [];
            if (typeof refreshLocationDropdowns === "function") refreshLocationDropdowns();

            localStorage.setItem("bcons_cached_system_data", JSON.stringify(sysData));
            localStorage.setItem("bcons_cached_system_data_ts", String(Date.now()));

            if (sysData.currentUserRole) {
                localStorage.setItem("bcons_staff_role", sysData.currentUserRole);
            }
            if (sysData.maintenance) {
                applyMaintenanceState_Core(sysData.maintenance);
            } else {
                syncMaintenanceButtonUI_Core();
            }

            if (INITIALIZED_TABS["tab-plhd"] && typeof executeFilter_PL === "function") {
                executeFilter_PL(false, false, true);
            }
            if (INITIALIZED_TABS["tab-plhd"] && typeof updateContractNo_PL === "function") {
                updateContractNo_PL();
            }
            if (
                forceRefresh &&
                document.getElementById("scan-panel-pl")?.classList.contains("active") &&
                typeof currentScanMaHD !== "undefined" &&
                currentScanMaHD
            ) {
                renderExistingFiles_PL(currentScanMaHD);
            }

            if (name) {
                const bellContainer = document.getElementById("bellNotificationContainer");
                if (bellContainer) {
                    const currentRole = localStorage.getItem("bcons_staff_role") || "USER";
                    if (currentRole.toUpperCase() === "ADMIN") {
                        bellContainer.style.setProperty("display", "flex", "important");
                    } else {
                        bellContainer.style.setProperty("display", "none", "important");
                    }
                }
                updateBellBadge();
                initAblyRealtimeConnection();
            }
            return true;
        }
    } catch (error) {
        console.error("Lỗi đồng bộ ngầm máy chủ:", error);
        const hasCache = (useStartupCache || isSilent) && !!localStorage.getItem("bcons_cached_system_data");
        if (
            !forceRefresh &&
            !hasCache &&
            (!error.message || (!error.message.includes("UNAUTHORIZED") && !error.message.includes("MAINTENANCE_MODE")))
        ) {
            showToast_PL("⚠️ Lỗi kết nối máy chủ, vui lòng kiểm tra mạng!", "error");
        }
    }
    return false;
}

async function syncDataManually_Core() {
    const button = document.getElementById("btn-data-sync");
    if (!button || button.disabled) return;
    if (!localStorage.getItem("bcons_session_token")?.startsWith("BCONS2.")) {
        showLoginUI();
        return;
    }

    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.setAttribute("aria-label", "Đang đồng bộ dữ liệu");
    try {
        localStorage.removeItem("bcons_cached_system_data");
        localStorage.removeItem("bcons_cached_system_data_ts");
        localStorage.removeItem("bcons_cached_drawing_projects");

        const requests = [["dữ liệu hợp đồng", loadSystemData(true, true)]];
        if (typeof fetchActiveProjectsForDrawing === "function") {
            requests.push(["danh mục dự án bản vẽ", fetchActiveProjectsForDrawing()]);
        }
        const viewer = window.BconsViewer;
        const index = viewer?.pl01Index;
        const indexRefresh = index
            ? Promise.resolve(index.state.syncPromise).then(async () => {
                  await index.clearLocal();
                  return index.sync(true);
              })
            : Promise.resolve(true);
        if (index) {
            requests.push(["chỉ mục PL01", indexRefresh]);
        }
        if (viewer?.syncDigitizedCache) {
            // Để gợi ý PRV sau khi mở lại lấy từ chỉ mục vừa tải.
            requests.push([
                "dữ liệu số hóa PDF",
                indexRefresh.catch(() => false).then(() => viewer.syncDigitizedCache())
            ]);
        }

        const results = await Promise.allSettled(requests.map(([, request]) => request));
        const missing = requests.filter((_, i) => results[i].status !== "fulfilled" || !results[i].value);
        if (missing.length) {
            showToast_PL(`Chưa tải được ${missing.map(([label]) => label).join(", ")}. Vui lòng thử lại.`, "error");
        } else {
            showToast_PL("Đã đồng bộ dữ liệu mới.", "success");
        }
    } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        button.setAttribute("aria-label", "Đồng bộ dữ liệu");
    }
}

function showFieldSmoothly(id) {
    const el = document.getElementById(id);
    if (el) {
        clearTimeout(el._closeTimer);
        const targetDisplay = el.classList.contains("radio-container") ? "flex" : "block";
        if (el.style.display === targetDisplay && !el.classList.contains("field-closing")) {
            return;
        }
        el.style.display = targetDisplay;
        el.classList.remove("field-closing");
        el.classList.add("field-opening");
        el.addEventListener(
            "animationend",
            (e) => {
                if (e.target === el && !el.classList.contains("field-closing")) {
                    el.classList.remove("field-opening");
                }
            },
            { once: true }
        );
    }
}

function closeSmoothly(id) {
    const el = document.getElementById(id);
    if (el && id !== "dropdown-field0-pl" && el.style.display !== "none") {
        if (el.classList.contains("smooth-dropdown")) {
            el.style.display = "none";
        } else {
            clearTimeout(el._closeTimer);
            el.classList.remove("field-opening");
            el.classList.add("field-closing");
            const finishClose = () => {
                clearTimeout(el._closeTimer);
                if (el.classList.contains("field-closing")) {
                    el.style.display = "none";
                }
            };
            el.addEventListener(
                "animationend",
                (e) => {
                    if (e.target === el) finishClose();
                },
                { once: true }
            );
            el._closeTimer = setTimeout(finishClose, 550);
        }
    }
}

function closeAllDropdowns() {
    document.querySelectorAll("#tab-hdtcxd .smooth-dropdown, #tab-tbkq .smooth-dropdown").forEach((dd) => {
        dd.classList.remove("show");
        dd.innerHTML = "";
    });
}

function showToast_PL(message, type) {
    const isPending = type === "pending";
    const toastId = isPending ? "toastNotification-pl-pending" : "toastNotification-pl";
    let toast = document.getElementById(toastId);
    if (!toast) {
        toast = document.createElement("div");
        toast.id = toastId;
        if (isPending) toast.setAttribute("role", "status");
        toast.style.cssText = `position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background-color: #222831; color: white; padding: 12px 25px; border-radius: 8px; font-size: 14.5px; font-weight: 500; z-index: 100000005 !important; opacity: 0; visibility: hidden; transition: all 0.3s ease-in-out; text-align: center;`;
        document.body.appendChild(toast);
    }
    toast.innerHTML = message;
    if (type === "success") {
        toast.style.border = "1px solid #2ECC71";
        toast.style.boxShadow = "0 0 15px rgba(46, 204, 113, 0.3)";
    } else if (isPending) {
        toast.style.border = "1px solid #ffba08";
        toast.style.boxShadow = "0 0 15px rgba(255, 186, 8, 0.25)";
    } else {
        toast.style.border = "1px solid #ff4d4d";
        toast.style.boxShadow = "0 0 15px rgba(255, 77, 77, 0.3)";
    }
    clearTimeout(toast._showTimer);
    clearTimeout(toast._hideTimer);
    toast._showTimer = setTimeout(() => {
        toast.style.opacity = "1";
        toast.style.visibility = "visible";
        toast.style.bottom = isPending ? "98px" : "50px";
    }, 10);
    if (isPending) return toast;
    toast._hideTimer = setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.visibility = "hidden";
        toast.style.bottom = "20px";
    }, 5000);
}

function showSearchGuide_PL() {
    const modal = document.getElementById("infoModal-pl");
    if (modal) {
        modal.style.display = "flex";
        setTimeout(() => modal.classList.add("show"), 10);
    }
}

function closeSearchGuide_PL() {
    const modal = document.getElementById("infoModal-pl");
    if (modal) {
        modal.classList.remove("show");
        setTimeout(() => (modal.style.display = "none"), 300);
    }
}

function updateAppScrollState() {
    const activeTab = document.querySelector('.tab-content[style*="display: flex"]');
    if (!activeTab || activeTab.id === "tab-about") {
        document.body.style.overflowY = "hidden";
        return;
    }
    const form = activeTab.querySelector(".form-container");
    if (form) {
        const uiZoom = parseFloat(window.getComputedStyle(activeTab).zoom) || 1;
        const contentHeight = (form.offsetHeight + 120) * uiZoom;
        const viewportHeight = window.innerHeight;

        // 🚀 THIẾT LẬP VÙNG ĐỆM TRỄ 25PX CHỐNG RUNG LẮC (HYSTERESIS)
        const threshold = 25;
        const currentOverflow = document.body.style.overflowY;

        if (contentHeight > viewportHeight) {
            // Chỉ đổi trạng thái nếu thực sự cần cuộn và trạng thái cũ chưa phải là auto
            if (currentOverflow !== "auto") {
                document.body.style.overflowY = "auto";
            }
        } else if (contentHeight < viewportHeight - threshold) {
            // Chỉ ẩn thanh cuộn nếu chiều cao Form hụt hẳn dưới màn hình quá 25px
            if (currentOverflow !== "hidden") {
                document.body.style.overflowY = "hidden";
                window.scrollTo(0, 0);
            }
        }
    }
}

// ==========================================================================
// 2. NHÓM API HELPERS (SERVER COMMUNICATION)
// ==========================================================================

/**
 * 2. TẢI DỮ LIỆU BẤT ĐỒNG BỘ SONG SONG (PARALLEL FETCH)
 */
/* --- public/JS_Core_API.js --- */

// --- CẤU HÌNH LIÊN KẾT BACKEND API ---
const GAS_API_URL_PROD =
    "https://script.google.com/macros/s/AKfycbxaJkfAEWLuPfw8n3J0kGCpcGHAX2WgC9qQ6Mdh6eCXA4hwzbHCfhkmphOf-uxYKg0/exec";
const GAS_API_URL_DEV =
    "https://script.google.com/macros/s/AKfycbzMmNisco-nc38nk9cDn80TJBhakJEMVf6g2NiEiq-JxsdFVFQD6ilsgIPf8gqk-LCR/exec";
const IS_LOCAL_DEV = ["localhost", "127.0.0.1", "::1", ""].includes(window.location.hostname);
const GAS_API_URL = IS_LOCAL_DEV ? GAS_API_URL_DEV : GAS_API_URL_PROD;

/**
 * Thực thi gọi API đính kèm bảo mật Token
 */
async function callBackend(action, data = {}, retries = 1) {
    const token = localStorage.getItem("bcons_session_token");

    const publicActions = [
        "loginUser",
        "registerUser",
        "requestPasswordResetOtp",
        "resetPasswordWithOtp",
        "resetPasswordByCredentials",
        "getMaintenanceStatus"
    ];

    // Chỉ chặn ở Client nếu là hành động GHI mà chưa đăng nhập
    if (!token && !publicActions.includes(action)) {
        showLoginUI();
        throw new Error("UNAUTHORIZED: Yêu cầu đăng nhập!");
    }

    const writeActions = [
        "handleFullExportProcess_HD",
        "handleFullExportProcess_TB",
        "writeToSheetAndExportDoc_PL",
        "exportToNewSpreadsheet_PL",
        "uploadScanToDrive",
        "getScanUploadSession_Backend",
        "finalizeScanUpload_Backend",
        "updateContractData_PL",
        "updateTransferStatus_PL",
        "deleteContractRow_Backend",
        "deleteScanFilePermanently",
        "batchAddTasksBackend",
        "updateTasksOrderBackend",
        "renameAndRouteDrawingFile_Backend",
        "deleteDrawingFileAndTasks_Backend",
        "approveUser_InApp",
        "rejectUser_InApp",
        "getDrawingUploadSession_Backend",
        "extractDataOnly",
        "extractDataFromImages",
        "requestPasswordResetOtp",
        "resetPasswordWithOtp",
        "resetPasswordByCredentials",
        "changePassword",
        "callCloudVisionApiBatch",
        "saveDriveCacheFast",
        "overwritePdfFile_Backend",
        "getPdfOverwriteSession_Backend",
        "setMaintenanceMode"
    ];

    if (writeActions.includes(action)) {
        retries = 0;
    }

    const timeoutDuration =
        action === "extractDataFromImages" || action === "extractDataOnly" || action === "callCloudVisionApiBatch"
            ? 90000
            : writeActions.includes(action)
              ? 60000
              : 30000;

    for (let attempt = 0; attempt <= retries; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutDuration);

        try {
            const resp = await fetch(GAS_API_URL, {
                method: "POST",
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                redirect: "follow",
                body: JSON.stringify({ action, data, token }),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            const rawText = await resp.text();
            let res;
            try {
                res = JSON.parse(rawText);
            } catch (jsonErr) {
                throw new Error("Máy chủ Google đang khởi động lại hoặc trả về phản hồi không hợp lệ.");
            }

            if (res.status === "error") {
                if (res.code === "MAINTENANCE_MODE" || (res.message && res.message.includes("MAINTENANCE_MODE:"))) {
                    const fallbackMsg = (res.message || "").replace(/^MAINTENANCE_MODE:\s*/i, "").trim();
                    const maintState = res.maintenance || {
                        enabled: true,
                        message: fallbackMsg || DEFAULT_MAINTENANCE_MSG_CORE
                    };
                    applyMaintenanceState_Core(maintState);
                    if (localStorage.getItem("bcons_session_token")) {
                        initAblyRealtimeConnection();
                    }
                }
                if (res.message && res.message.includes("UNAUTHORIZED")) {
                    localStorage.removeItem("bcons_session_token");
                    localStorage.removeItem("bcons_staff_identity");
                    localStorage.removeItem("bcons_staff_role");
                    localStorage.removeItem("bcons_cached_system_data");
                    localStorage.removeItem("bcons_cached_drawing_projects");
                    showLoginUI();
                }
                throw new Error(res.message);
            }
            return res.data;
        } catch (err) {
            clearTimeout(timeoutId);

            const isAbort = err.name === "AbortError";
            const isUnauthorized = err.message && err.message.includes("UNAUTHORIZED");
            const isServerLogicError =
                !err.message.includes("Máy chủ Google") &&
                !err.message.includes("Failed to fetch") &&
                !err.message.includes("NetworkError") &&
                !isAbort;

            if (isUnauthorized || isServerLogicError || attempt === retries) {
                if (isAbort) {
                    throw new Error(`Quá thời gian kết nối máy chủ (${timeoutDuration / 1000}s). Vui lòng thử lại!`);
                }
                throw err;
            }

            await new Promise((r) => setTimeout(r, 800 * Math.pow(1.5, attempt)));
        }
    }
}

/**
 * Xử lý sự kiện nhấn nút SIGN IN (Đồng bộ tên và quyền lên Client)
 */
const SAVED_LOGIN_STORAGE_KEY = "bcons_saved_login_v1";

function getSavedLoginCredentials() {
    try {
        const raw = localStorage.getItem(SAVED_LOGIN_STORAGE_KEY);
        if (!raw) return null;
        const bin = atob(raw);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        if (
            parsed &&
            typeof parsed.mail === "string" &&
            typeof parsed.password === "string" &&
            parsed.mail &&
            parsed.password
        ) {
            return { mail: parsed.mail, password: parsed.password };
        }
    } catch (_) {}
    return null;
}

function saveLoginCredentials(mail, password) {
    if (!mail || !password) return;
    try {
        const bytes = new TextEncoder().encode(JSON.stringify({ mail, password }));
        let bin = "";
        bytes.forEach((b) => {
            bin += String.fromCharCode(b);
        });
        localStorage.setItem(SAVED_LOGIN_STORAGE_KEY, btoa(bin));
    } catch (_) {}
}

function clearSavedLoginCredentials() {
    try {
        localStorage.removeItem(SAVED_LOGIN_STORAGE_KEY);
    } catch (_) {}
}

function applySavedLoginToUI() {
    const saveCb = document.getElementById("savePasswordCheckbox");
    if (saveCb) saveCb.checked = true;

    if (isRegisterMode || isForgotPasswordMode || isForgotFromLoggedIn) return;

    const saved = getSavedLoginCredentials();
    if (!saved) return;

    const mailEl = document.getElementById("loginEmail");
    const passEl = document.getElementById("loginPassword");
    if (mailEl) mailEl.value = saved.mail;
    if (passEl) passEl.value = saved.password;
    resetPasswordVisibility();
}

function clearUnregisteredNotice() {
    const notice = document.getElementById("unregisteredNotice");
    if (notice) notice.style.display = "none";
}

async function performLogin() {
    const mailEl = document.getElementById("loginEmail");
    const passEl = document.getElementById("loginPassword");
    const mail = mailEl ? mailEl.value.trim() : "";
    const password = passEl ? passEl.value : "";

    if (!mail || !password) {
        alert("Sếp vui lòng điền đầy đủ thông tin đăng nhập!");
        return;
    }

    const loginBtn = document.getElementById("loginSubmitBtn");
    if (loginBtn) {
        loginBtn.disabled = true;
        startButtonLoadingDots(loginBtn, "VERIFYING");
    }

    try {
        const res = await callBackend("loginUser", { mail, password });
        if (res && res.token) {
            const shouldSavePass = document.getElementById("savePasswordCheckbox")?.checked !== false;
            if (shouldSavePass) {
                saveLoginCredentials(mail, password);
            } else {
                clearSavedLoginCredentials();
            }

            localStorage.setItem("bcons_session_token", res.token);
            localStorage.setItem("bcons_staff_identity", res.name);
            localStorage.setItem("bcons_staff_role", res.role || "USER");

            const displayEl = document.getElementById("staffNameDisplay");
            if (displayEl) displayEl.textContent = res.name;

            document.getElementById("loginOverlay").style.setProperty("display", "none", "important");
            syncMaintenanceButtonUI_Core();
            if (res.maintenance) {
                applyMaintenanceState_Core(res.maintenance);
            }
            if (!res.maintenance?.enabled || isCurrentUserAdmin_Core()) {
                showToast_PL(`Chào sếp ${res.name}, đăng nhập thành công!`, "success");
            }

            localStorage.removeItem("bcons_cached_system_data_ts");
            loadSystemData();
        }
    } catch (err) {
        if (err.message && err.message.includes("chưa được đăng ký")) {
            if (!isRegisterMode) toggleLoginMode();
            const notice = document.getElementById("unregisteredNotice");
            if (notice) notice.style.display = "block";
            document.getElementById("registerName")?.focus();
        } else {
            alert(err.message || "Xác thực thất bại!");
        }
    } finally {
        stopButtonLoadingDots();
        if (loginBtn) {
            loginBtn.disabled = false;
            if (!isRegisterMode && !isForgotPasswordMode) {
                loginBtn.textContent = "SIGN IN";
            }
        }
    }
}

/**
 * Hiển thị khung đăng nhập chặn tương tác
 */
function showLoginUI() {
    const overlay = document.getElementById("loginOverlay");
    if (overlay) {
        overlay.style.display = "flex";
        // Khắc phục xung đột CSS mặc định opacity: 0 của lớp .form-container
        const formContainer = overlay.querySelector(".form-container");
        if (formContainer) {
            formContainer.style.setProperty("opacity", "1", "important");
        }
        // Tắt loading hệ thống nếu có để nhường không gian tương tác
        const loader = document.getElementById("loadingSystem");
        if (loader) loader.style.display = "none";
        applySavedLoginToUI();
    }
}

/**
 * Xử lý sự kiện ĐĂNG XUẤT TÀI KHOẢN (LOG OUT)
 */
function performLogout() {
    localStorage.removeItem("bcons_session_token");
    localStorage.removeItem("bcons_staff_identity");
    localStorage.removeItem("bcons_staff_role");
    localStorage.removeItem("bcons_cached_system_data");
    localStorage.removeItem("bcons_cached_system_data_ts");
    localStorage.removeItem("bcons_cached_drawing_projects");
    window.location.reload();
}

// Biến trạng thái đăng ký của giao diện
let isRegisterMode = false;
let isForgotPasswordMode = false;
let isForgotFromLoggedIn = false;
let forgotPasswordStep = 1;
let resetOtpCooldownTimer = null;
let resetOtpCooldownSeconds = 0;
let buttonDotsTimer = null;

function startButtonLoadingDots(btn, baseLabel) {
    stopButtonLoadingDots();
    if (!btn) return;
    let dots = 1;
    btn.textContent = `${baseLabel}.`;
    buttonDotsTimer = setInterval(() => {
        dots = (dots % 3) + 1;
        btn.textContent = `${baseLabel}${".".repeat(dots)}`;
    }, 350);
}

function stopButtonLoadingDots() {
    if (buttonDotsTimer) {
        clearInterval(buttonDotsTimer);
        buttonDotsTimer = null;
    }
}

function stopResetOtpCooldown() {
    if (resetOtpCooldownTimer) {
        clearInterval(resetOtpCooldownTimer);
        resetOtpCooldownTimer = null;
    }
    resetOtpCooldownSeconds = 0;
    const resendLink = document.getElementById("resendResetOtpLink");
    if (resendLink) {
        resendLink.textContent = "Resend";
        resendLink.style.pointerEvents = "auto";
        resendLink.style.opacity = "0.85";
    }
}

function startResetOtpCooldown(seconds = 60) {
    stopResetOtpCooldown();
    resetOtpCooldownSeconds = seconds;
    const resendLink = document.getElementById("resendResetOtpLink");
    if (!resendLink) return;

    const updateText = () => {
        if (resetOtpCooldownSeconds > 0) {
            resendLink.textContent = `Resend (${resetOtpCooldownSeconds}s)`;
            resendLink.style.pointerEvents = "none";
            resendLink.style.opacity = "0.5";
        } else {
            stopResetOtpCooldown();
        }
    };

    updateText();
    resetOtpCooldownTimer = setInterval(() => {
        resetOtpCooldownSeconds--;
        updateText();
    }, 1000);
}

function setLoginEmailEditable(editable) {
    const emailEl = document.getElementById("loginEmail");
    const changeEmailLink = document.getElementById("changeResetEmailLink");
    if (emailEl) {
        emailEl.readOnly = !editable;
        emailEl.classList.toggle("readonly-dark", !editable);
    }
    if (changeEmailLink) {
        changeEmailLink.style.display = editable ? "none" : "inline";
    }
}

function resetPasswordVisibility(inputId = "loginPassword", eyeId = "togglePasswordEye") {
    const passEl = document.getElementById(inputId);
    const eyeEl = document.getElementById(eyeId);
    if (passEl) passEl.type = "password";
    if (eyeEl) {
        eyeEl.classList.remove("bi-eye-slash");
        eyeEl.classList.add("bi-eye");
        eyeEl.style.color = "#95a1af";
    }
}

function togglePasswordVisibility(inputId = "loginPassword", eyeEl = null) {
    const passEl = document.getElementById(inputId);
    const targetEye = eyeEl || document.getElementById("togglePasswordEye");
    if (!passEl || !targetEye) return;

    const willShow = passEl.type === "password";
    passEl.type = willShow ? "text" : "password";
    targetEye.classList.toggle("bi-eye", !willShow);
    targetEye.classList.toggle("bi-eye-slash", willShow);
    targetEye.style.color = willShow ? "#ffba08" : "#95a1af";
}

function getSessionEmailFromToken() {
    try {
        const token = localStorage.getItem("bcons_session_token") || "";
        if (!token.startsWith("BCONS2.")) return "";
        const b64Url = token.split(".")[1] || "";
        let b64 = b64Url.replace(/-/g, "+").replace(/_/g, "/");
        while (b64.length % 4 !== 0) b64 += "=";
        const payload = JSON.parse(atob(b64));
        return (payload.m || "").toLowerCase().trim();
    } catch (_) {
        return "";
    }
}

function setLoginSubNote(text = "") {
    const subNote = document.getElementById("loginSubNote");
    if (!subNote) return;
    if (text) {
        subNote.textContent = text;
        subNote.style.display = "block";
    } else {
        subNote.textContent = "";
        subNote.style.display = "none";
    }
}

function formatAuthToggleHtml(prefix, actionText) {
    return `${prefix} <span style="color: #ffba08; font-style: italic; font-weight: 400">${actionText}</span>`;
}

function backToSignInMode() {
    const returnToApp = isForgotFromLoggedIn && Boolean(localStorage.getItem("bcons_session_token"));
    isRegisterMode = false;
    isForgotPasswordMode = false;
    isForgotFromLoggedIn = false;
    forgotPasswordStep = 1;
    stopResetOtpCooldown();
    setLoginEmailEditable(true);
    resetPasswordVisibility();
    clearNameWarning();
    clearUnregisteredNotice();

    document.getElementById("loginTitle").textContent = "MEMBER SIGN IN";
    setLoginSubNote("");
    document.getElementById("passwordLabelText").textContent = "Password";
    document.getElementById("resetOtpContainer").style.setProperty("display", "none", "important");
    document.getElementById("passwordFieldContainer").style.setProperty("display", "flex", "important");
    document.getElementById("forgotPasswordLink").style.display = "inline";
    document.getElementById("savePasswordRow")?.style.setProperty("display", "flex", "important");
    document.getElementById("passwordHintText").style.display = "none";
    document.getElementById("nameFieldContainer").style.setProperty("display", "none", "important");

    const otpInput = document.getElementById("resetOtpCode");
    if (otpInput) otpInput.value = "";

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.textContent = "SIGN IN";
    submitBtn.setAttribute("onclick", "performLogin()");

    const toggleLink = document.getElementById("toggleLoginView");
    toggleLink.innerHTML = formatAuthToggleHtml("Chưa có tài khoản?", "Đăng ký ngay");
    toggleLink.setAttribute("onclick", "toggleLoginMode()");

    if (returnToApp) {
        document.getElementById("loginOverlay")?.style.setProperty("display", "none", "important");
    }
}

function openForgotPasswordMode() {
    isRegisterMode = false;
    isForgotPasswordMode = true;
    forgotPasswordStep = 1;
    stopResetOtpCooldown();
    setLoginEmailEditable(true);
    resetPasswordVisibility();
    clearNameWarning();
    clearUnregisteredNotice();

    document.getElementById("loginTitle").textContent = "RESET PASSWORD";
    setLoginSubNote("Nhập Email đã đăng ký để nhận mã xác thực OTP (6 chữ số).");
    document.getElementById("resetOtpContainer").style.setProperty("display", "none", "important");
    document.getElementById("passwordFieldContainer").style.setProperty("display", "none", "important");
    document.getElementById("nameFieldContainer").style.setProperty("display", "none", "important");

    const otpInput = document.getElementById("resetOtpCode");
    if (otpInput) otpInput.value = "";
    const passInput = document.getElementById("loginPassword");
    if (passInput) passInput.value = "";

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.textContent = "SEND CODE";
    submitBtn.setAttribute("onclick", "performRequestResetOtp()");

    const toggleLink = document.getElementById("toggleLoginView");
    toggleLink.textContent = isForgotFromLoggedIn ? "Hủy & quay lại" : "Quay lại đăng nhập";
    toggleLink.setAttribute("onclick", "backToSignInMode()");

    document.getElementById("loginEmail")?.focus();
}

function openResetPasswordStep2() {
    isRegisterMode = false;
    isForgotPasswordMode = true;
    forgotPasswordStep = 2;
    setLoginEmailEditable(false);
    resetPasswordVisibility();
    clearNameWarning();
    clearUnregisteredNotice();

    document.getElementById("loginTitle").textContent = "RESET PASSWORD";
    setLoginSubNote("Mã OTP (hiệu lực 10 phút) đã được gửi về Email.");
    document.getElementById("resetOtpContainer").style.setProperty("display", "flex", "important");
    document.getElementById("passwordLabelText").textContent = "New Password";
    document.getElementById("passwordFieldContainer").style.setProperty("display", "flex", "important");
    document.getElementById("forgotPasswordLink").style.display = "none";
    document.getElementById("savePasswordRow")?.style.setProperty("display", "none", "important");
    document.getElementById("passwordHintText").style.display = "block";
    document.getElementById("nameFieldContainer").style.setProperty("display", "none", "important");

    const otpInput = document.getElementById("resetOtpCode");
    if (otpInput) otpInput.value = "";
    const passInput = document.getElementById("loginPassword");
    if (passInput) passInput.value = "";

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.textContent = "UPDATE PASSWORD";
    submitBtn.setAttribute("onclick", "performResetPassword()");

    startResetOtpCooldown(60);
    otpInput?.focus();
}

function toggleLoginMode() {
    if (isForgotPasswordMode || isRegisterMode) {
        backToSignInMode();
        return;
    }

    isRegisterMode = true;
    isForgotPasswordMode = false;
    forgotPasswordStep = 1;
    stopResetOtpCooldown();
    setLoginEmailEditable(true);
    resetPasswordVisibility();
    clearNameWarning();
    clearUnregisteredNotice();

    document.getElementById("loginTitle").textContent = "CREATE AN ACCOUNT";
    setLoginSubNote("");
    document.getElementById("passwordLabelText").textContent = "Password";
    document.getElementById("resetOtpContainer").style.setProperty("display", "none", "important");
    document.getElementById("passwordFieldContainer").style.setProperty("display", "flex", "important");
    document.getElementById("forgotPasswordLink").style.display = "none";
    document.getElementById("savePasswordRow")?.style.setProperty("display", "none", "important");
    document.getElementById("passwordHintText").style.display = "block";
    document.getElementById("nameFieldContainer").style.setProperty("display", "flex", "important");

    const submitBtn = document.getElementById("loginSubmitBtn");
    submitBtn.textContent = "REGISTER";
    submitBtn.setAttribute("onclick", "performRegister()");

    const toggleLink = document.getElementById("toggleLoginView");
    toggleLink.innerHTML = formatAuthToggleHtml("Đã có tài khoản?", "Đăng nhập ngay");
}

async function performRegister() {
    const mail = document.getElementById("loginEmail").value.trim();
    const name = document.getElementById("registerName").value.trim().toUpperCase();
    const password = document.getElementById("loginPassword").value;

    if (!mail || !name || !password) {
        alert("Sếp vui lòng điền đầy đủ Email, Name và Password!");
        return;
    }

    if (password.length < 4) {
        alert("Mật khẩu đăng ký phải chứa tối thiểu 4 ký tự!");
        return;
    }

    const registerBtn = document.getElementById("loginSubmitBtn");
    registerBtn.disabled = true;
    startButtonLoadingDots(registerBtn, "REGISTERING");

    try {
        const res = await callBackend("registerUser", { mail, name, password });
        if (res) {
            showToast_PL("🚀 Gửi yêu cầu đăng ký thành công! Hãy liên hệ với Admin để được duyệt!", "success");
            document.getElementById("registerName").value = "";
            backToSignInMode();
            document.getElementById("loginPassword").value = password;
        }
    } catch (err) {
        if (err.message && err.message.includes("đã tồn tại")) {
            showNameWarning(name);
        } else {
            alert(err.message || "Đăng ký thất bại!");
        }
    } finally {
        stopButtonLoadingDots();
        registerBtn.disabled = false;
        if (isRegisterMode) {
            registerBtn.textContent = "REGISTER";
        }
    }
}

async function performRequestResetOtp() {
    const mail = document.getElementById("loginEmail").value.trim();
    if (!mail) {
        alert("Vui lòng nhập Email đã đăng ký!");
        document.getElementById("loginEmail")?.focus();
        return;
    }

    const btn = document.getElementById("loginSubmitBtn");
    btn.disabled = true;
    startButtonLoadingDots(btn, "SENDING");

    try {
        await callBackend("requestPasswordResetOtp", { mail });
        showToast_PL("📧 Mã xác thực 6 chữ số đã được gửi về Email của bạn!", "success");
        openResetPasswordStep2();
    } catch (err) {
        alert(err.message || "Không thể gửi mã xác thực!");
    } finally {
        stopButtonLoadingDots();
        btn.disabled = false;
        if (isForgotPasswordMode && forgotPasswordStep === 1) {
            btn.textContent = "SEND CODE";
        }
    }
}

async function resendResetOtp() {
    if (resetOtpCooldownSeconds > 0) return;
    const mail = document.getElementById("loginEmail").value.trim();
    if (!mail) return;

    const resendLink = document.getElementById("resendResetOtpLink");
    if (resendLink) {
        resendLink.textContent = "Sending...";
        resendLink.style.pointerEvents = "none";
    }

    try {
        await callBackend("requestPasswordResetOtp", { mail });
        showToast_PL("📧 Đã gửi lại mã xác thực mới về Email!", "success");
        startResetOtpCooldown(60);
    } catch (err) {
        alert(err.message || "Không thể gửi lại mã xác thực!");
        stopResetOtpCooldown();
    }
}

async function performChangePasswordOnLogin() {
    const mail = document.getElementById("loginEmail").value.trim();
    const currentPassword = document.getElementById("loginOldPassword")?.value || "";
    const newPassword = document.getElementById("loginPassword")?.value || "";

    if (!mail) {
        alert("Vui lòng nhập Email đã đăng ký!");
        document.getElementById("loginEmail")?.focus();
        return;
    }
    if (!currentPassword) {
        alert("Vui lòng nhập mật khẩu hiện tại!");
        document.getElementById("loginOldPassword")?.focus();
        return;
    }
    if (newPassword.length < 4) {
        alert("Mật khẩu mới phải chứa tối thiểu 4 ký tự!");
        document.getElementById("loginPassword")?.focus();
        return;
    }
    if (newPassword === currentPassword) {
        alert("Mật khẩu mới phải khác mật khẩu hiện tại!");
        document.getElementById("loginPassword")?.focus();
        return;
    }

    const btn = document.getElementById("loginSubmitBtn");
    btn.disabled = true;
    startButtonLoadingDots(btn, "UPDATING");

    try {
        await callBackend("resetPasswordByCredentials", { mail, currentPassword, newPassword });
        isForgotFromLoggedIn = false;
        showToast_PL("✅ Đổi mật khẩu thành công! Vui lòng đăng nhập.", "success");
        document.getElementById("loginPassword").value = "";
        backToSignInMode();
        document.getElementById("loginPassword")?.focus();
    } catch (err) {
        alert(err.message || "Không thể đổi mật khẩu!");
    } finally {
        stopButtonLoadingDots();
        btn.disabled = false;
        if (isChangePasswordOnLoginMode) {
            btn.textContent = "RESET PASSWORD";
        }
    }
}

async function performResetPassword() {
    const mail = document.getElementById("loginEmail").value.trim();
    const otp = document.getElementById("resetOtpCode").value.trim();
    const newPassword = document.getElementById("loginPassword").value;

    if (!/^\d{6}$/.test(otp)) {
        alert("Vui lòng nhập đủ 6 chữ số mã xác thực!");
        document.getElementById("resetOtpCode")?.focus();
        return;
    }

    if (newPassword.length < 4) {
        alert("Mật khẩu mới phải chứa tối thiểu 4 ký tự!");
        document.getElementById("loginPassword")?.focus();
        return;
    }

    const btn = document.getElementById("loginSubmitBtn");
    btn.disabled = true;
    startButtonLoadingDots(btn, "UPDATING");

    try {
        await callBackend("resetPasswordWithOtp", { mail, otp, newPassword });
        const saved = getSavedLoginCredentials();
        if (saved && saved.mail.toLowerCase() === mail.toLowerCase()) {
            saveLoginCredentials(saved.mail, newPassword);
        }
        isForgotFromLoggedIn = false;
        showToast_PL("✅ Đặt lại mật khẩu mới thành công! Vui lòng đăng nhập.", "success");
        backToSignInMode();
        document.getElementById("loginPassword").value = newPassword;
        document.getElementById("loginPassword")?.focus();
    } catch (err) {
        alert(err.message || "Không thể cập nhật mật khẩu mới!");
    } finally {
        stopButtonLoadingDots();
        btn.disabled = false;
        if (isForgotPasswordMode && forgotPasswordStep === 2) {
            btn.textContent = "UPDATE PASSWORD";
        }
    }
}

function openChangePasswordModal() {
    const modal = document.getElementById("changePasswordModal");
    if (!modal) return;

    const emailDisplay = document.getElementById("cpUserEmailDisplay");
    const sessionMail = getSessionEmailFromToken();
    if (emailDisplay) {
        emailDisplay.textContent = sessionMail || localStorage.getItem("bcons_staff_identity") || "";
    }

    ["cpCurrentPassword", "cpNewPassword", "cpConfirmPassword"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });
    resetPasswordVisibility("cpCurrentPassword", "cpCurrentEye");
    resetPasswordVisibility("cpNewPassword", "cpNewEye");
    resetPasswordVisibility("cpConfirmPassword", "cpConfirmEye");

    modal.style.display = "flex";
    setTimeout(() => {
        modal.style.opacity = "1";
        document.getElementById("cpCurrentPassword")?.focus();
    }, 10);
}

function closeChangePasswordModal() {
    const modal = document.getElementById("changePasswordModal");
    if (!modal) return;
    modal.style.opacity = "0";
    setTimeout(() => {
        modal.style.display = "none";
    }, 220);
}

function openForgotFromChangePassword() {
    const sessionMail = getSessionEmailFromToken();
    closeChangePasswordModal();
    isForgotFromLoggedIn = true;
    const emailEl = document.getElementById("loginEmail");
    if (emailEl && sessionMail) {
        emailEl.value = sessionMail;
    }
    showLoginUI();
    openForgotPasswordMode();
}

async function submitChangePassword() {
    const currentPassword = document.getElementById("cpCurrentPassword")?.value || "";
    const newPassword = document.getElementById("cpNewPassword")?.value || "";
    const confirmPassword = document.getElementById("cpConfirmPassword")?.value || "";

    if (!currentPassword) {
        alert("Vui lòng nhập mật khẩu hiện tại!");
        document.getElementById("cpCurrentPassword")?.focus();
        return;
    }
    if (newPassword.length < 4) {
        alert("Mật khẩu mới phải chứa tối thiểu 4 ký tự!");
        document.getElementById("cpNewPassword")?.focus();
        return;
    }
    if (newPassword === currentPassword) {
        alert("Mật khẩu mới phải khác mật khẩu hiện tại!");
        document.getElementById("cpNewPassword")?.focus();
        return;
    }
    if (newPassword !== confirmPassword) {
        alert("Mật khẩu xác nhận không khớp!");
        document.getElementById("cpConfirmPassword")?.focus();
        return;
    }

    const btn = document.getElementById("cpSubmitBtn");
    if (btn) {
        btn.disabled = true;
        startButtonLoadingDots(btn, "UPDATING");
    }

    try {
        await callBackend("changePassword", { currentPassword, newPassword });
        const saved = getSavedLoginCredentials();
        const sessionMail = (getSessionEmailFromToken() || "").toLowerCase();
        if (saved && (!sessionMail || saved.mail.toLowerCase() === sessionMail)) {
            saveLoginCredentials(saved.mail, newPassword);
        }
        closeChangePasswordModal();
        showToast_PL("✅ Đổi mật khẩu thành công!", "success");
    } catch (err) {
        alert(err.message || "Không thể đổi mật khẩu!");
    } finally {
        stopButtonLoadingDots();
        if (btn) {
            btn.disabled = false;
            btn.textContent = "UPDATE PASSWORD";
        }
    }
}

/**
 * Xử lý hiển thị cảnh báo trùng tên ngay dưới ô nhập và đổi màu viền input sang đỏ
 */
function showNameWarning(name) {
    const warningEl = document.getElementById("nameWarningText");
    if (warningEl) {
        warningEl.textContent = `(Tên "${name}" đã được đăng ký, vui lòng chọn tên khác)`;
        warningEl.style.display = "block";
    }
    const inputEl = document.getElementById("registerName");
    if (inputEl) {
        inputEl.style.setProperty("border-color", "#ff4d4d", "important");
    }
}

/**
 * Xóa bỏ cảnh báo đỏ và trả lại màu viền mặc định cho ô nhập
 */
function clearNameWarning() {
    const warningEl = document.getElementById("nameWarningText");
    if (warningEl) {
        warningEl.style.display = "none";
        warningEl.textContent = "";
    }
    const inputEl = document.getElementById("registerName");
    if (inputEl) {
        inputEl.style.setProperty("border-color", "rgba(255, 186, 8, 0.4)", "important");
    }
}

function submitData_HD() {
    if (typeof validateRequiredFields_HD === "function" && !validateRequiredFields_HD()) {
        return;
    }

    const btn = document.getElementById("submitButton-hd");
    const f0 = document.getElementById("field0-hd").value;

    const f2Raw = document.getElementById("field2-hd").value;
    const f2 = f2Raw.includes(" | ") ? f2Raw.split(" | ")[0].trim() : f2Raw.trim();
    const f1 = document.getElementById("field1-hd").value;
    const f3Raw = document.getElementById("field3-hd").value;
    const f3 = f3Raw.includes(" | ") ? f3Raw.split(" | ")[0].trim() : f3Raw.trim();
    const f4Raw = document.getElementById("field4-hd").value;

    if (f2 && f1 && f3 && f4Raw && SYSTEM_DATA.pl && SYSTEM_DATA.pl.field0) {
        const currentCategory = f1.trim().toUpperCase();
        const currentProj = f2.toUpperCase();
        const currentContractor = f3.toUpperCase();
        const currentValClean = f4Raw.replace(/\D/g, "");

        const duplicateContract = SYSTEM_DATA.pl.field0.find((item) => {
            const itemCodeUpper = (item.maHD || (item.display || "").split(" | ")[0] || "").toUpperCase();
            const isMatchProj = itemCodeUpper.includes("HĐTCXD-" + currentProj);
            const isMatchCategory = (item.packageI || "").trim().toUpperCase() === currentCategory;
            const itemValClean = (item.valueK || item.c || "").toString().replace(/\D/g, "");
            const isMatchValue = itemValClean === currentValClean;
            const isMatchContractor =
                itemCodeUpper.endsWith("-" + currentContractor) ||
                itemCodeUpper.includes("-" + currentContractor + "/") ||
                (item.searchK || "").toUpperCase().includes(currentContractor);
            return isMatchProj && isMatchCategory && isMatchValue && isMatchContractor;
        });

        if (duplicateContract) {
            showToast_PL("⚠️ Hợp đồng này đã được tạo trước đó, vui lòng kiểm tra lại DATA!", "error");
            return;
        }
    }

    btn.disabled = true;
    startContractLoading("CRAFTING DOCUMENT", 7000);
    const formData = {
        location: document.getElementById("locationDropdown-hd").value,
        date: document.getElementById("draftContractCheckbox-hd").checked
            ? "ngày ... tháng ... năm ..."
            : document.getElementById("dateDisplay-hd").textContent,
        field0: f0,
        field1: document.getElementById("field1-hd").value,
        field2: document.getElementById("field2-hd").value,
        field3: document.getElementById("field3-hd").value,
        field4: document.getElementById("field4-hd").value,
        field5: document.getElementById("field5-hd").value,
        field6: document.getElementById("field6-hd").value,
        field7: document.getElementById("field7-hd").value,
        field8: document.getElementById("field8-hd").value,
        draftContract: document.getElementById("draftContractCheckbox-hd").checked,
        radioOption: document.querySelector('input[name="option-hd"]:checked')?.value || "",
        radioOption2: document.querySelector('input[name="option2-hd"]:checked')?.value || "",
        pl01: document.getElementById("pl01Checkbox-hd").checked ? "PL01" : ""
    };
    callBackend("handleFullExportProcess_HD", formData)
        .then((res) => {
            finishContractLoading(true);
            btn.disabled = false;
            if (res && res.link) window.open(res.link, "_blank");
            if (!formData.draftContract) {
                const pkgDisplay = formData.field0.includes("|")
                    ? formData.field0.split("|")[1].trim()
                    : formData.field0;
                const staffCreator = localStorage.getItem("bcons_staff_identity") || "";
                SYSTEM_DATA.pl.field0.unshift({
                    maHD: formData.field8,
                    display: `${formData.field8} | ${pkgDisplay} | ${formData.field4}`,
                    note: pkgDisplay,
                    packageI: formData.field1 || "",
                    searchK: formData.field3 || "",
                    searchM: staffCreator,
                    dateH: formData.date || "",
                    valueK: formData.field4 || "",
                    c: formData.field4 || "",
                    transferred: false,
                    scanId: "",
                    hasQ: formData.field5 && formData.field5 !== "0",
                    hasR: formData.radioOption === "BLTU",
                    hasS: formData.radioOption === "BLHD"
                });
                PRECOMPUTED_PL_DATA = null;
                persistSystemDataCache_Core();
                if (INITIALIZED_TABS["tab-plhd"] && typeof executeFilter_PL === "function") {
                    executeFilter_PL(false, false, true);
                }
                if (INITIALIZED_TABS["tab-plhd"] && typeof updateContractNo_PL === "function") {
                    updateContractNo_PL();
                }

                // Kích hoạt phát tin cập nhật ngay tại Client
                publishAblyContractUpdate_Client("CREATE_HD", formData.field8);

                loadSystemData(true);
            }
        })
        .catch((err) => {
            finishContractLoading(false);
            btn.disabled = false;
            alert(err.message || err);
        });
}

function submitData_PL() {
    if (typeof validateRequiredFields_PL === "function" && !validateRequiredFields_PL()) {
        return;
    }
    const f8 = document.getElementById("field8-pl")?.value;
    startContractLoading("CRAFTING DOCUMENT", 6500);
    const hasValueAdj = selectedAdjustmentIds.includes(6);
    const hasProgressAdj = selectedAdjustmentIds.includes(7);
    const formData = {
        field0: document.getElementById("field0-pl")?.value || "",
        field2: hasValueAdj ? document.getElementById("field2-pl")?.value || "" : "",
        field8: f8,
        field9: hasProgressAdj ? document.getElementById("field9-pl")?.value || "" : "",
        date: document.getElementById("dateDisplay-pl")?.innerText || "",
        selectedBF3: selectedAdjustmentLabels.map((label) => label.replace(/điều chỉnh\s*/gi, "").trim()).join(" | "),
        adjustmentIds: selectedAdjustmentIds.join(", ")
    };

    callBackend("writeToSheetAndExportDoc_PL", formData)
        .then((res) => {
            finishContractLoading(true);
            if (res && res.link) window.open(res.link, "_blank");

            // Kế thừa thông tin từ hợp đồng mẹ để PL mới luôn hiển thị đúng trong bộ lọc
            const parentMaTarget = (selectedContractMaHD_PL || formData.field8.match(/^PL\d+\s*-\s*(.*)$/i)?.[1] || "")
                .trim()
                .toUpperCase();
            const parentContract = SYSTEM_DATA.pl.field0.find(
                (i) => (i.display || "").split(" | ")[0].trim().toUpperCase() === parentMaTarget
            );

            SYSTEM_DATA.pl.field0.unshift({
                maHD: formData.field8,
                display: `${formData.field8} | ${formData.selectedBF3 || "Phụ lục"} | ${formData.field2 || formData.field9 || ""}`,
                note: formData.selectedBF3 || "Phụ lục",
                packageI: parentContract ? parentContract.packageI : formData.selectedBF3 || "",
                searchK: parentContract ? parentContract.searchK : "",
                searchM: parentContract ? parentContract.searchM : "",
                dateH: formData.date || "",
                valueK: formData.field2 || formData.field9 || "",
                c: formData.field2 || "",
                transferred: false,
                scanId: "",
                hasQ: formData.field2 && formData.field2 !== "0" && formData.field2 !== "",
                hasR: false,
                hasS: false
            });

            PRECOMPUTED_PL_DATA = null;
            persistSystemDataCache_Core();
            executeFilter_PL(false, false, true);

            selectedAdjustmentIds = [];
            selectedAdjustmentLabels = [];
            const f5 = document.getElementById("field5-pl");
            if (f5) f5.value = "";
            renderAdjustmentOptions_PL();
            ["label-field2-pl", "label-field9-pl", "label-field10-pl"].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.style.display = "none";
            });
            const f2Input = document.getElementById("field2-pl");
            if (f2Input) f2Input.value = "";
            const f10Input = document.getElementById("field10-pl");
            if (f10Input) f10Input.value = "";
            updateContractNo_PL();

            // Kích hoạt phát tin cập nhật Ably
            publishAblyContractUpdate_Client("CREATE_PL", formData.field8);

            loadSystemData(true);
        })
        .catch((err) => {
            finishContractLoading(false);
            alert("Lỗi xuất file: " + (err.message || err));
        });
}

// Khai báo bộ nhớ tạm để khóa các yêu cầu bàn giao đang xử lý ngầm (Client-side Race Lock)
let activeTransferRequests_PL = new Set();

function executeTransferScript_PL(docTypesString) {
    const { maHD, isTransferred } = currentTransferData_PL;

    if (activeTransferRequests_PL.has(maHD)) {
        showToast_PL("⚠️ Hệ thống đang xử lý yêu cầu trước đó, vui lòng đợi trong giây lát!", "error");
        return;
    }

    activeTransferRequests_PL.add(maHD);
    const newStatus = !isTransferred;
    const targetItem = SYSTEM_DATA.pl.field0.find((i) => (i.display || "").split(" | ")[0].trim() === maHD);

    if (targetItem) {
        targetItem.transferred = newStatus;
        PRECOMPUTED_PL_DATA = null;
        persistSystemDataCache_Core();
        executeFilter_PL(false, false, true);
    }

    if (!newStatus) showToast_PL(`🔴 Đã hủy bàn giao: <b style="color:white">${maHD}</b>`, "error");
    else showToast_PL(`🟢 Đã bàn giao: <b style="color:#FFC000">${maHD}</b>`, "success");

    callBackend("updateTransferStatus_PL", [maHD, newStatus, docTypesString])
        .then((res) => {
            activeTransferRequests_PL.delete(maHD);
            if (res !== true) {
                alert(`⚠️ LỖI DATA: Backend không tìm thấy mã [${maHD}]!`);
                if (targetItem) targetItem.transferred = isTransferred;
                PRECOMPUTED_PL_DATA = null;
                persistSystemDataCache_Core();
                executeFilter_PL(false, false, true);
            } else {
                // Kích hoạt phát tin cập nhật ngay tại Client khi hoàn thành
                publishAblyContractUpdate_Client("TRANSFER_STATUS", maHD);
            }
        })
        .catch((err) => {
            activeTransferRequests_PL.delete(maHD);
            alert("🚨 LỖI KẾT NỐI SERVER: " + (err.message || err));
            if (targetItem) targetItem.transferred = isTransferred;
            PRECOMPUTED_PL_DATA = null;
            persistSystemDataCache_Core();
            executeFilter_PL(false, false, true);
        });
}

function updateContractNo_TB() {
    const f6 = document.getElementById("field6-tb");
    if (f6) {
        const dateText = document.getElementById("dateDisplay-tb")?.textContent || "";
        const yearMatch = dateText.match(/\b(20\d{2})\b/);
        const year = yearMatch ? yearMatch[1] : new Date().getFullYear();
        f6.value = `.../${year}/TB/KĐT-BCONS`;
    }
}

function submitData_TB() {
    if (typeof validateRequiredFields_TB === "function" && !validateRequiredFields_TB()) {
        return;
    }
    const f0 = document.getElementById("field0-tb").value;
    const btn = document.getElementById("submitButton-tb");
    btn.disabled = true;
    startContractLoading("CRAFTING DOCUMENT", 6000);
    const formData = {
        location: document.getElementById("locationDropdown-tb").value,
        date: document.getElementById("dateDisplay-tb").textContent,
        field0: f0,
        fieldPkgName: document.getElementById("field-pkg-name-tb").value,
        field1: document.getElementById("field1-tb").value,
        field2: document.getElementById("field2-tb").value,
        field3: document.getElementById("field3-tb").value,
        field4: document.getElementById("field4-tb").value,
        field5: document.getElementById("field5-tb").value,
        field6: document.getElementById("field6-tb").value
    };
    callBackend("handleFullExportProcess_TB", formData)
        .then((res) => {
            finishContractLoading(true);
            btn.disabled = false;
            if (res && res.link) window.open(res.link, "_blank");
        })
        .catch((err) => {
            finishContractLoading(false);
            btn.disabled = false;
            alert(err.message || err);
        });
}

/**
 * Biến lưu trữ tạm thời danh sách mã cần xuất
 */
/**
 * Biến lưu trữ tạm thời danh sách mã cần xuất
 */
let exportDataCache_PL = {
    allCodes: [],
    parentCodes: []
};

function toggleExportOption_UI(event) {
    const cb = document.getElementById("exportContractsOnlyCheckbox-pl");
    if (!cb || event.target === cb) return;
    if (event.target.closest && event.target.closest("label[for='exportContractsOnlyCheckbox-pl']")) return;
    cb.checked = !cb.checked;
    updateExportSummary_PL();
}

function toggleExportGroupByProject_UI(event) {
    const cb = document.getElementById("exportGroupByProjectCheckbox-pl");
    if (!cb || event.target === cb) return;
    if (event.target.closest && event.target.closest("label[for='exportGroupByProjectCheckbox-pl']")) return;
    cb.checked = !cb.checked;
}

function updateExportSummary_PL() {
    const cb = document.getElementById("exportContractsOnlyCheckbox-pl");
    const isContractsOnly = cb ? cb.checked : false;
    const targetCount = isContractsOnly ? exportDataCache_PL.parentCodes.length : exportDataCache_PL.allCodes.length;

    let estimatedTime = "5 giây";
    if (targetCount > 50 && targetCount <= 100) estimatedTime = "6 giây";
    else if (targetCount > 100 && targetCount <= 150) estimatedTime = "7 giây";
    else if (targetCount > 150 && targetCount <= 250) estimatedTime = "8 giây";
    else if (targetCount > 250) estimatedTime = "9 giây";

    const countEl = document.getElementById("export-row-count");
    const timeEl = document.getElementById("export-estimated-time");
    if (countEl) countEl.textContent = targetCount.toLocaleString("vi-VN");
    if (timeEl) timeEl.textContent = estimatedTime;
}

function exportFilteredToNewSheet_PL() {
    const inputField = document.getElementById("field0-pl");
    if (!inputField) return;

    let query = "";
    if (selectedContractMaHD_PL && inputField.value.trim().toUpperCase() === selectedContractMaHD_PL.toUpperCase()) {
        query = (activeSearchQuery_PL || "").toLowerCase().trim();
    } else {
        query = inputField.value.toLowerCase().trim();
    }

    if (typeof precomputePLData === "function") precomputePLData();

    let finalData = [];
    if (typeof filterAndSortData_PL === "function") {
        const result = filterAndSortData_PL(query);
        finalData = result.finalData || [];
    }

    const filteredA = finalData.map((item) => item.maHD).filter(Boolean);

    if (filteredA.length === 0) {
        showToast_PL("⚠️ Không có dữ liệu nào để xuất!", "error");
        return;
    }

    // Bóc tách danh sách HĐ gốc duy nhất
    const uniqueParentMap = new Map();
    filteredA.forEach((code) => {
        let parentCode = code.trim();
        const plMatch = parentCode.match(/^PL\d+\s*-\s*(.*)$/i);
        if (plMatch && plMatch[1]) {
            parentCode = plMatch[1].trim();
        }
        if (!uniqueParentMap.has(parentCode)) {
            uniqueParentMap.set(parentCode, true);
        }
    });

    exportDataCache_PL.allCodes = filteredA;
    exportDataCache_PL.parentCodes = Array.from(uniqueParentMap.keys());

    const modal = document.getElementById("confirmExportModal");
    if (!modal) return;

    // Reset mặc định 2 checkbox khi mở modal
    const cbContractsOnly = document.getElementById("exportContractsOnlyCheckbox-pl");
    const cbGroupByProject = document.getElementById("exportGroupByProjectCheckbox-pl");
    if (cbContractsOnly) cbContractsOnly.checked = false;
    if (cbGroupByProject) cbGroupByProject.checked = false;

    updateExportSummary_PL();

    modal.style.display = "flex";
    setTimeout(() => modal.classList.add("show"), 10);

    window.cancelExport = () => {
        modal.classList.remove("show");
        setTimeout(() => (modal.style.display = "none"), 300);
    };

    document.getElementById("confirmExportBtn").onclick = () => {
        const isContractsOnly = cbContractsOnly ? cbContractsOnly.checked : false;
        const isGroupByProject = cbGroupByProject ? cbGroupByProject.checked : false;
        window.cancelExport();

        const targetCount = isContractsOnly
            ? exportDataCache_PL.parentCodes.length
            : exportDataCache_PL.allCodes.length;
        let expectedMs = 5000;
        if (targetCount > 50 && targetCount <= 100) expectedMs = 6000;
        else if (targetCount > 100 && targetCount <= 150) expectedMs = 7000;
        else if (targetCount > 150 && targetCount <= 250) expectedMs = 8000;
        else if (targetCount > 250) expectedMs = 9000;

        startContractLoading("SYSTEM EXPORTING DATA SPREADSHEET...", expectedMs);

        callBackend("exportToNewSpreadsheet_PL", {
            codes: filteredA,
            contractsOnly: isContractsOnly,
            groupByProject: isGroupByProject
        })
            .then((url) => {
                finishContractLoading(true);
                if (url) window.open(url, "_blank");
            })
            .catch((err) => {
                finishContractLoading(false);
                showToast_PL("⚠️ Lỗi xuất dữ liệu: " + (err.message || err), "error");
            });
    };
}

// ==========================================================================
// TÍNH NĂNG VUỐT (SWIPE) CHUYỂN TAB TRÊN MOBILE
// ==========================================================================
let touchStartX = 0;
let touchStartY = 0;
let touchStartTime = 0;
let touchEndX = 0;
let touchEndY = 0;
let isSwipeAllowed = false;

function isBackgroundSwipeTarget(t) {
    if (!t || t.nodeType !== 1) return false;
    if (t === document.documentElement || t === document.body) return true;
    if (t.classList.contains("tab-content")) return true;
    if (t.id === "drawing-inner-container" || t.classList.contains("drawing-main-layout")) return true;
    if (t.classList.contains("form-container") && t.closest("#tab-about")) return true;
    return false;
}

function hasBlockingOverlayOpen() {
    if (
        document.querySelector(
            ".info-modal-overlay.show, #edit-panel-pl.active, #transfer-panel-pl.active, #scan-panel-pl.active, #customContextMenu-pl.active, .flatpickr-calendar.open"
        )
    ) {
        return true;
    }
    const overlayIds = [
        "loginOverlay",
        "loadingSystem",
        "contractLoading",
        "pl-dock-preview-panel",
        "bellDropdown",
        "drawing-delete-confirm-overlay",
        "drawing-edit-confirm-overlay",
        "data-delete-confirm-overlay",
        "scan-delete-confirm-overlay",
        "cancel-transfer-confirm-overlay",
        "changePasswordModal",
        "maintenanceOverlay",
        "maintenanceModalOverlay"
    ];
    return overlayIds.some((id) => {
        const el = document.getElementById(id);
        return el && window.getComputedStyle(el).display !== "none";
    });
}

document.addEventListener(
    "touchstart",
    function (e) {
        if (!e.touches || e.touches.length !== 1 || hasBlockingOverlayOpen() || !isBackgroundSwipeTarget(e.target)) {
            isSwipeAllowed = false;
            return;
        }

        isSwipeAllowed = true;
        touchStartX = e.changedTouches[0].screenX;
        touchStartY = e.changedTouches[0].screenY;
        touchStartTime = Date.now();
    },
    { passive: true }
);

document.addEventListener(
    "touchcancel",
    function () {
        isSwipeAllowed = false;
    },
    { passive: true }
);

document.addEventListener(
    "touchend",
    function (e) {
        if (!isSwipeAllowed) return;
        isSwipeAllowed = false;
        if (!e.changedTouches || e.changedTouches.length !== 1) return;

        touchEndX = e.changedTouches[0].screenX;
        touchEndY = e.changedTouches[0].screenY;
        handleMobileSwipe();
    },
    { passive: true }
);

function handleMobileSwipe() {
    const diffX = touchEndX - touchStartX;
    const diffY = touchEndY - touchStartY;
    const absX = Math.abs(diffX);
    const absY = Math.abs(diffY);
    const elapsed = Date.now() - touchStartTime;
    const minSwipeDist = Math.max(110, Math.round(window.innerWidth * 0.25));

    // Tránh lướt nhẹ / lướt chéo / giữ tay lâu: cần vuốt ngang rõ rệt và đủ dài
    if (absX >= minSwipeDist && absX > absY * 1.6 && absY < 90 && elapsed <= 650) {
        const swipeSequence = ["tab-hdtcxd", "tab-plhd", "tab-tbkq", "tab-drawing"];
        let currentIndex = swipeSequence.indexOf(activeTabId);

        if (diffX < 0) {
            if (activeTabId === "tab-about") {
                openTab("tab-hdtcxd");
            } else if (currentIndex !== -1 && currentIndex < swipeSequence.length - 1) {
                openTab(swipeSequence[currentIndex + 1]);
            }
        } else {
            if (currentIndex > 0) {
                openTab(swipeSequence[currentIndex - 1]);
            } else if (currentIndex === 0) {
                openTab("tab-about");
            }
        }
    }
}

// --- KHAI BÁO KEY KẾT NỐI ABLY PHÍA CLIENT (DÙNG CHUNG KHÓA Ở BƯỚC 2) ---
const ABLY_CLIENT_KEY = "GNetjA.Fp7ryA:mZOogyAfJeLjEL-J3WN-893xuKX-_vZvj25jv0AR8RU";

/**
 * Trình dựng danh sách chờ duyệt (Chỉ hiện nút APPROVE/REJECT đối với quyền ADMIN)
 */
function renderBellList() {
    const listContainer = document.getElementById("bellListContent");
    if (!listContainer) return;

    if (pendingUsersList_PL.length === 0) {
        listContainer.innerHTML = `<div style="color: #505966; font-size: 11px; font-style: italic; text-align: center; padding: 25px 0;">Không có yêu cầu chờ duyệt</div>`;
        return;
    }

    const currentRole = localStorage.getItem("bcons_staff_role") || "USER";
    const isAdmin = currentRole.toUpperCase() === "ADMIN";

    let html = "";
    pendingUsersList_PL.forEach((u) => {
        const safeId = getSafeId_PL(u.mail);

        // Kiểm tra xem user này có đang nằm trong hàng chờ đếm ngược hay không
        const queuedItem = pendingApprovalBatch_PL.find((item) => item.mail === u.mail);

        let cardStyle = "background: rgba(255,255,255,0.02); border: 1px solid rgba(255,186,8,0.15);";
        let buttonHTML = "";

        if (queuedItem) {
            // Nếu đang trong hàng chờ, đổi viền sang Xanh (Approve) hoặc Đỏ (Reject)
            const borderCol = queuedItem.action === "APPROVE" ? "#2ECC71" : "#E74C3C";
            const actionText = queuedItem.action === "APPROVE" ? "Đang chờ Duyệt" : "Đang chờ Từ chối";
            cardStyle = `background: rgba(255,255,255,0.01); border: 1.5px solid ${borderCol}; opacity: 0.75;`;

            buttonHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; margin-top: 4px;">
                    <span class="batch-status-text" style="color: ${borderCol}; font-size: 11px; font-style: italic; font-weight: bold;">${actionText} (3s)...</span>
                    <button type="button" onclick="undoBatchAction_PL('${u.mail}')" 
                            style="padding: 2px 10px; border: 1px solid #95A1AF; background: transparent; color: #95A1AF; font-size: 10px; border-radius: 4px; cursor: pointer; transition: all 0.2s;">UNDO</button>
                </div>
            `;
        } else if (isAdmin) {
            buttonHTML = `
                <div class="action-buttons-wrapper" style="display: flex; gap: 8px; margin-top: 4px;">
                    <button type="button" class="btn-bell-approve" onclick="queueBatchAction_PL('${u.mail}', '${u.name}', 'APPROVE')" 
                            style="flex: 1; height: 26px; border: none; background: #2ECC71; color: white; font-weight: bold; font-size: 10.5px; border-radius: 4px; cursor: pointer; transition: all 0.2s ease-in-out;">APPROVE</button>
                    <button type="button" class="btn-bell-reject" onclick="queueBatchAction_PL('${u.mail}', '${u.name}', 'REJECT')" 
                            style="flex: 1; height: 26px; border: none; background: #E74C3C; color: white; font-weight: bold; font-size: 10.5px; border-radius: 4px; cursor: pointer; transition: all 0.2s ease-in-out;">REJECT</button>
                </div>
            `;
        } else {
            buttonHTML = `
                <div style="color: #95A1AF; font-size: 10.5px; font-style: italic; text-align: center; margin-top: 4px; border-top: 1px dashed rgba(255,255,255,0.05); padding-top: 6px;">Đang chờ phê duyệt...</div>
            `;
        }

        html += `
            <div id="user-card-${safeId}" class="pending-user-card" 
                 style="display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 6px; transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1); transform-origin: top; ${cardStyle}">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="color: #FFFFFF; font-size: 12.5px; font-weight: bold;">${u.name}</span>
                    <span style="color: #95A1AF; font-size: 10.5px; font-family: monospace;">${u.mail}</span>
                </div>
                ${buttonHTML}
            </div>
        `;
    });
    listContainer.innerHTML = html;
}

/**
 * Đóng mở Dropdown quả chuông và tự động đóng các dropdown khác để tránh đè giao diện
 */
function toggleBellDropdown(event) {
    if (event) event.stopPropagation();
    const dropdown = document.getElementById("bellDropdown");
    const isShowing = dropdown.style.display === "flex";

    // Đóng toàn bộ menu dropdown khác
    document.querySelectorAll(".smooth-dropdown").forEach((d) => d.classList.remove("show"));

    if (isShowing) {
        dropdown.style.display = "none";
    } else {
        dropdown.style.display = "flex";
        renderBellList();
    }
}

/**
 * Cập nhật số đỏ hiển thị trên quả chuông báo
 */
function updateBellBadge() {
    const badge = document.getElementById("bellBadge");
    const count = pendingUsersList_PL.length;

    if (count > 0) {
        badge.textContent = count;
        badge.style.display = "block";
        // Tạo hiệu ứng lắc nhẹ quả chuông để sếp chú ý
        const icon = document.getElementById("bellIcon");
        if (icon) {
            icon.style.transform = "scale(1.2) rotate(15deg)";
            setTimeout(() => {
                icon.style.transform = "scale(1) rotate(0deg)";
            }, 300);
        }
    } else {
        badge.style.display = "none";
    }

    // 🚀 THÊM MỚI: Tự động cập nhật thông báo lên Tiêu đề Tab & Favicon
    updateTabNotification(count);
}

/**
 * Thêm hành động duyệt/từ chối vào hàng chờ đếm ngược 3 giây
 */
function queueBatchAction_PL(mail, name, action) {
    const safeId = getSafeId_PL(mail);

    // 1. Thêm hành động hoặc cập nhật nếu đã tồn tại trong hàng chờ
    const existingIndex = pendingApprovalBatch_PL.findIndex((item) => item.mail === mail);
    if (existingIndex > -1) {
        pendingApprovalBatch_PL[existingIndex].action = action;
    } else {
        pendingApprovalBatch_PL.push({ mail, name, action, safeId }); // Lưu kèm safeId để can thiệp thẻ card
    }

    // Vẽ lại giao diện quả chuông ngay lập tức để hiện viền màu trạng thái chờ duyệt
    renderBellList();

    // 2. KHỞI CHẠY / RESET THỜI GIAN ĐẾM NGƯỢC 3 GIÂY (DEBOUNCE)
    clearTimeout(approvalBatchTimer_PL);
    clearInterval(countdownInterval_PL);
    countdownSeconds_PL = 3;

    // ĐỒNG BỘ: Đã xóa hoàn toàn thông báo Toast gây nhiễu tại đây theo yêu cầu của sếp

    // 🚀 ĐẾM NGƯỢC GIÂY TRỰC TIẾP TRÊN THẺ CARD
    countdownInterval_PL = setInterval(() => {
        countdownSeconds_PL--;
        if (countdownSeconds_PL > 0) {
            // Duyệt qua toàn bộ hàng chờ để giảm giây hiển thị trên màn hình
            pendingApprovalBatch_PL.forEach((item) => {
                const card = document.getElementById(`user-card-${item.safeId}`);
                if (card) {
                    const statusText = card.querySelector(".batch-status-text");
                    if (statusText) {
                        const actionLabel = item.action === "APPROVE" ? "Đang chờ Duyệt" : "Đang chờ Từ chối";
                        statusText.textContent = `${actionLabel} (${countdownSeconds_PL}s)...`;
                    }
                }
            });
        } else {
            clearInterval(countdownInterval_PL);
        }
    }, 1000);

    // Kích hoạt gửi lệnh hàng loạt sau 3 giây nếu sếp dừng không bấm gì thêm
    approvalBatchTimer_PL = setTimeout(async () => {
        await commitApprovalBatch_PL();
    }, 3000);
}

/**
 * Hàm rút lại quyết định (Hủy hàng chờ) cho một tài khoản cụ thể
 */
function undoBatchAction_PL(mail) {
    // Xóa khỏi hàng chờ
    pendingApprovalBatch_PL = pendingApprovalBatch_PL.filter((item) => item.mail !== mail);

    // Khôi phục lại giao diện mặc định
    renderBellList();

    // Nếu hàng chờ trống rỗng hoàn toàn, tắt bộ đếm ngược
    if (pendingApprovalBatch_PL.length === 0) {
        clearTimeout(approvalBatchTimer_PL);
        clearInterval(countdownInterval_PL);
    } else {
        // Nếu vẫn còn người khác, gia hạn lại thời gian đếm ngược về 3 giây
        const firstItem = pendingApprovalBatch_PL[0];
        queueBatchAction_PL(firstItem.mail, firstItem.name, firstItem.action);
    }
}

/**
 * Thực thi gửi lô phê duyệt tuần tự lên Server (Khi hết thời gian chờ 3 giây)
 */
async function commitApprovalBatch_PL() {
    if (pendingApprovalBatch_PL.length === 0) return;

    // Sao lưu lại mảng hàng chờ và danh sách gốc để đề phòng lỗi mạng cần phục hồi (Rollback)
    const currentBatch = [...pendingApprovalBatch_PL];
    const originalPendingUsers = [...pendingUsersList_PL];

    pendingApprovalBatch_PL = []; // Dọn sạch hàng chờ toàn cục ngay để sẵn sàng nhận đợt mới

    // 1. XÓA GIẢ ĐỊNH CÁC THẺ CARD TRÊN UI NGAY LẬP TỨC (0-DELAY)
    currentBatch.forEach((item) => {
        // Xóa khỏi danh sách bộ nhớ tạm thời của máy khách
        pendingUsersList_PL = pendingUsersList_PL.filter((u) => u.mail !== item.mail);

        // Kích hoạt hoạt ảnh bay thẻ mượt mà sang 2 bên màn hình
        const safeId = getSafeId_PL(item.mail);
        const card = document.getElementById(`user-card-${safeId}`);
        if (card) {
            card.style.transform = item.action === "APPROVE" ? "translateX(80px)" : "translateX(-80px)";
            card.style.opacity = "0";
        }
    });

    // Cập nhật số lượng chuông thông báo lập tức
    updateBellBadge();

    // Đợi hiệu ứng trượt bay thẻ 300ms rồi render lại danh sách và tự động đóng dropdown nếu trống
    setTimeout(() => {
        renderBellList();
        if (pendingUsersList_PL.length === 0) {
            const bellDropdown = document.getElementById("bellDropdown");
            if (bellDropdown) bellDropdown.style.display = "none";
        }
    }, 300);

    // 🚀 ĐÃ GOM: Chỉ hiển thị duy nhất 1 thông báo thành công tức thời ở đây
    showToast_PL(`🚀 Đã phê duyệt ${currentBatch.length} tài khoản thành công!`, "success");

    // 2. GỌI BACKEND TUẦN TỰ TRONG NỀN (LẶNG LẼ)
    try {
        for (const item of currentBatch) {
            const action = item.action === "APPROVE" ? "approveUser_InApp" : "rejectUser_InApp";

            const success = await callBackend(action, item.mail);
            if (!success) {
                throw new Error(`Duyệt tài khoản ${item.mail} thất bại!`);
            }
        }

        // Đồng bộ lặng lẽ danh sách sau cùng trong nền
        loadSystemData(true);
    } catch (e) {
        console.error("Lỗi xử lý duyệt lô ngầm:", e);
        showToast_PL("⚠️ Gặp lỗi khi duyệt tài khoản ngầm! Đang khôi phục lại dữ liệu...", "error");

        // ROLLBACK: Khôi phục lại danh sách cũ nếu xảy ra lỗi mạng thực tế
        pendingUsersList_PL = originalPendingUsers;
        updateBellBadge();
        renderBellList();
        loadSystemData(true);
    }
}

// Lắng nghe sự kiện click ngoài màn hình để tự động đóng dropdown Quả chuông báo
document.addEventListener("click", () => {
    const dropdown = document.getElementById("bellDropdown");
    if (dropdown) dropdown.style.display = "none";
});

function initAblyRealtimeConnection() {
    try {
        if (typeof Ably === "undefined") return;
        if (ablyRealtime) return; // Đã kết nối, không khởi tạo lại

        ablyRealtime = new Ably.Realtime(ABLY_CLIENT_KEY);
        ablyChannel = ablyRealtime.channels.get(IS_LOCAL_DEV ? "bcons_notification_dev" : "bcons_notification");

        // 1. Đăng ký nhận thông báo Đăng ký Nhân viên mới
        ablyChannel.subscribe("new_registration", (message) => {
            const newUser = typeof message.data === "string" ? JSON.parse(message.data) : message.data;
            if (newUser && newUser.mail) {
                const exists = pendingUsersList_PL.some((u) => u.mail === newUser.mail);
                if (!exists) {
                    pendingUsersList_PL.push(newUser);
                    updateBellBadge();
                    const dropdown = document.getElementById("bellDropdown");
                    if (dropdown && dropdown.style.display === "flex") {
                        renderBellList();
                    }
                    showToast_PL(`🔔 <b>${newUser.name}</b> vừa đăng ký tài khoản mới!`, "success");
                }
            }
        });

        // 2. Đăng ký nhận thông báo Cập nhật Hợp đồng / Phụ lục Realtime
        ablyChannel.subscribe("contract_update", (message) => {
            const updateInfo = typeof message.data === "string" ? JSON.parse(message.data) : message.data;
            const localStaffName = localStorage.getItem("bcons_staff_identity");
            if (!updateInfo) return;

            // Bỏ qua chính tab vừa phát sự kiện; các tab khác (kể cả cùng user hoặc user khác) đều tự đồng bộ
            if (updateInfo.clientId && updateInfo.clientId === ABLY_TAB_CLIENT_ID) return;
            if (!updateInfo.clientId && updateInfo.staffName === localStaffName) return;

            loadSystemData(true); // tải ngầm dữ liệu
            if (
                window.BconsViewer &&
                window.BconsViewer.pl01Index &&
                typeof window.BconsViewer.pl01Index.sync === "function"
            ) {
                window.BconsViewer.pl01Index.sync(false);
            }

            if (updateInfo.staffName && updateInfo.staffName !== localStaffName) {
                let actionText = "cập nhật";
                if (updateInfo.actionType === "CREATE_HD") actionText = "tạo";
                else if (updateInfo.actionType === "CREATE_PL") actionText = "tạo";
                else if (updateInfo.actionType === "EDIT_DATA") actionText = "cập nhật";
                else if (updateInfo.actionType === "DELETE_DATA") actionText = "xóa";
                else if (updateInfo.actionType === "TRANSFER_STATUS") actionText = "thay đổi trạng thái bàn giao";
                else if (updateInfo.actionType === "UPLOAD_FILE") actionText = "tải lên file cho";
                else if (updateInfo.actionType === "DELETE_FILE") actionText = "xóa file của";

                showToast_PL(
                    `📢 <b>${updateInfo.staffName}</b> vừa <b>${actionText}</b> hồ sơ <b>${updateInfo.contractNo}</b>.`,
                    "success"
                );
            }
        });

        // 3. Đăng ký nhận thông báo Chế độ Bảo trì Hệ thống Realtime
        ablyChannel.subscribe("maintenance_update", (message) => {
            const maintInfo = typeof message.data === "string" ? JSON.parse(message.data) : message.data;
            if (!maintInfo) return;

            const wasBlocked = isMaintenanceOverlayVisible_Core();
            applyMaintenanceState_Core(maintInfo);

            const isSameTab = maintInfo.clientId && maintInfo.clientId === ABLY_TAB_CLIENT_ID;
            if (!isSameTab) {
                if (isCurrentUserAdmin_Core()) {
                    showToast_PL(
                        maintInfo.enabled
                            ? `🛠️ <b>${maintInfo.staffName || "Admin"}</b> vừa bật chế độ bảo trì.`
                            : `✅ <b>${maintInfo.staffName || "Admin"}</b> vừa tắt chế độ bảo trì.`,
                        maintInfo.enabled ? "error" : "success"
                    );
                } else if (!maintInfo.enabled && wasBlocked) {
                    showToast_PL("✅ Hệ thống đã hoàn tất bảo trì!", "success");
                    loadSystemData(true);
                }
            }
        });

        console.log("⚡ [Realtime] Cổng kết nối WebSockets Ably đã sẵn sàng!");
    } catch (e) {
        console.error("[Realtime Error] Lỗi kết nối hệ thống thời gian thực Ably: " + e.message);
    }
}

/**
 * Phát tin cập nhật Ably trực tiếp từ Client (Triệt tiêu độ trễ mạng ngầm trên Apps Script)
 */
function publishAblyContractUpdate_Client(actionType, contractNo) {
    if (!ablyChannel) initAblyRealtimeConnection();
    if (ablyChannel) {
        const staffName = localStorage.getItem("bcons_staff_identity") || "UNKNOWN";
        ablyChannel.publish("contract_update", {
            actionType: actionType,
            contractNo: contractNo,
            staffName: staffName,
            clientId: ABLY_TAB_CLIENT_ID
        });
        console.log(`[Ably-Client] Broadcasted ${actionType} for ${contractNo}`);
    }
}

/**
 * Xử lý cập nhật số lượng thông báo dạng (1) hoặc (2) lên Tiêu đề và Favicon của Tab
 */
function updateTabNotification(count) {
    const baseTitle = "KEN";

    // 1. CẬP NHẬT TIÊU ĐỀ TAB DẠNG (Count) KEN
    if (count > 0) {
        document.title = `(${count}) ${baseTitle}`;
    } else {
        document.title = baseTitle;
    }

    // 2. CẬP NHẬT CHẤM ĐỎ TRÊN FAVICON
    const favicon = document.querySelector('link[rel="icon"]');
    if (!favicon) return;

    const originalSrc = "https://i.postimg.cc/W4v0Vv2C/logo.png";

    if (count <= 0) {
        favicon.href = originalSrc;
        return;
    }

    try {
        const canvas = document.createElement("canvas");
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext("2d");

        const img = new Image();
        img.crossOrigin = "anonymous"; // Cho phép tải ảnh an toàn nếu máy chủ hỗ trợ CORS
        img.src = originalSrc;

        img.onload = function () {
            try {
                // Vẽ logo gốc
                ctx.drawImage(img, 0, 0, 32, 32);
                // Vẽ thêm chấm đỏ thông báo
                drawFaviconBadge(ctx, count);
                // Cập nhật lại liên kết Icon
                favicon.href = canvas.toDataURL("image/png");
            } catch (err) {
                // Dự phòng vẽ tay hoàn toàn bằng Canvas nếu dính lỗi bảo mật CORS từ nhà cung cấp ảnh
                drawFallbackFavicon(favicon, count);
            }
        };
        img.onerror = function () {
            drawFallbackFavicon(favicon, count);
        };
    } catch (e) {
        drawFallbackFavicon(favicon, count);
    }
}

/**
 * Hàm hỗ trợ vẽ chấm tròn đỏ chứa số lượng thông báo
 */
function drawFaviconBadge(ctx, count) {
    ctx.beginPath();
    ctx.arc(24, 8, 7, 0, 2 * Math.PI);
    ctx.fillStyle = "#ff4d4d"; // Màu đỏ thông báo chuẩn
    ctx.fill();

    ctx.font = "bold 9px Arial";
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(count > 9 ? "9+" : count, 24, 8);
}

/**
 * Hàm vẽ favicon dự phòng (Vẽ tay trực tiếp, không sử dụng tài nguyên ảnh ngoài)
 */
function drawFallbackFavicon(favicon, count) {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");

    // Vẽ hình tròn nền tối màu của hệ thống
    ctx.fillStyle = "#031c35";
    ctx.beginPath();
    ctx.arc(16, 16, 15, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#FFBA08";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Vẽ chữ K màu vàng đại diện thương hiệu
    ctx.font = "bold 15px Arial";
    ctx.fillStyle = "#FFBA08";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("K", 15, 16);

    // Vẽ chấm đỏ thông báo
    drawFaviconBadge(ctx, count);

    favicon.href = canvas.toDataURL("image/png");
}

// ==========================================================================
// QUẢN TRỊ CHẾ ĐỘ BẢO TRÌ HỆ THỐNG (ADMIN ONLY)
// ==========================================================================
const DEFAULT_MAINTENANCE_MSG_CORE =
    "The system is currently undergoing maintenance and upgrades. Please check back in a few minutes.";
const LEGACY_MAINTENANCE_MSG_CORE = "Hệ thống đang được bảo trì và nâng cấp. Vui lòng quay lại sau ít phút.";
let SYSTEM_MAINTENANCE_STATE = {
    enabled: false,
    message: DEFAULT_MAINTENANCE_MSG_CORE,
    updatedAt: null,
    updatedBy: ""
};
let isMaintenanceSubmitting_Core = false;

function isCurrentUserAdmin_Core() {
    return (localStorage.getItem("bcons_staff_role") || "").toUpperCase().trim() === "ADMIN";
}

function formatMaintenanceTime_Core(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour12: false
    });
}

function buildMaintenanceMetaText_Core(state) {
    if (!state || !state.updatedAt) return "";
    const timeStr = formatMaintenanceTime_Core(state.updatedAt);
    const byStr = state.updatedBy ? ` by ${state.updatedBy}` : "";
    return timeStr ? `Updated at ${timeStr}${byStr}` : "";
}

function isMaintenanceOverlayVisible_Core() {
    const el = document.getElementById("maintenanceOverlay");
    return Boolean(el && window.getComputedStyle(el).display !== "none");
}

function syncMaintenanceButtonUI_Core() {
    const btn = document.getElementById("btn-maintenance-toggle");
    if (!btn) return;
    if (!isCurrentUserAdmin_Core()) {
        btn.style.display = "none";
        btn.classList.remove("maintenance-active");
        return;
    }
    btn.style.display = "inline-flex";
    const isOn = Boolean(SYSTEM_MAINTENANCE_STATE && SYSTEM_MAINTENANCE_STATE.enabled);
    btn.classList.toggle("maintenance-active", isOn);
    const label = isOn ? "Maintenance Mode: ON" : "Maintenance Mode: OFF";
    btn.setAttribute("aria-label", label);
}

function syncMaintenanceModalContent_Core() {
    const badge = document.getElementById("maintenanceStatusBadge");
    const statusLabel = document.getElementById("maintenanceStatusLabel");
    const metaEl = document.getElementById("maintenanceModalMeta");
    const msgInput = document.getElementById("maintenanceMessageInput");
    const actionBtn = document.getElementById("maintenanceActionBtn");
    if (!badge || !statusLabel || !actionBtn) return;

    const isOn = Boolean(SYSTEM_MAINTENANCE_STATE.enabled);
    badge.classList.toggle("status-on", isOn);
    badge.classList.toggle("status-off", !isOn);
    statusLabel.textContent = isOn ? "MAINTENANCE MODE ACTIVE" : "SYSTEM ONLINE";

    if (metaEl) {
        const metaText = isOn ? buildMaintenanceMetaText_Core(SYSTEM_MAINTENANCE_STATE) : "";
        metaEl.textContent = metaText;
        metaEl.style.display = metaText ? "block" : "none";
    }

    if (msgInput && document.activeElement !== msgInput) {
        msgInput.value = SYSTEM_MAINTENANCE_STATE.message || DEFAULT_MAINTENANCE_MSG_CORE;
    }

    actionBtn.classList.toggle("is-turn-off", isOn);
    actionBtn.classList.toggle("is-turn-on", !isOn);
    actionBtn.textContent = isOn ? "DISABLE MAINTENANCE" : "ENABLE MAINTENANCE";
}

function applyMaintenanceState_Core(state) {
    if (!state || typeof state !== "object") return;
    const rawMsg = typeof state.message === "string" ? state.message.trim() : "";
    const normalizedMsg = !rawMsg || rawMsg === LEGACY_MAINTENANCE_MSG_CORE ? DEFAULT_MAINTENANCE_MSG_CORE : rawMsg;
    SYSTEM_MAINTENANCE_STATE = {
        enabled: Boolean(state.enabled),
        message: normalizedMsg,
        updatedAt: state.updatedAt || null,
        updatedBy: state.updatedBy || ""
    };

    if (typeof SYSTEM_DATA !== "undefined" && SYSTEM_DATA) {
        SYSTEM_DATA.maintenance = { ...SYSTEM_MAINTENANCE_STATE };
    }

    syncMaintenanceButtonUI_Core();

    const modal = document.getElementById("maintenanceModalOverlay");
    if (modal && window.getComputedStyle(modal).display !== "none") {
        if (isCurrentUserAdmin_Core()) {
            syncMaintenanceModalContent_Core();
        } else {
            closeMaintenanceModal_Core();
        }
    }

    const overlay = document.getElementById("maintenanceOverlay");
    if (!overlay) return;

    const hasSession = Boolean(localStorage.getItem("bcons_session_token"));
    const shouldBlock = SYSTEM_MAINTENANCE_STATE.enabled && !isCurrentUserAdmin_Core() && hasSession;

    if (shouldBlock) {
        const msgEl = document.getElementById("maintenanceOverlayMsg");
        const metaEl = document.getElementById("maintenanceOverlayMeta");
        if (msgEl) msgEl.textContent = SYSTEM_MAINTENANCE_STATE.message;
        if (metaEl) {
            const metaText = buildMaintenanceMetaText_Core(SYSTEM_MAINTENANCE_STATE);
            metaEl.textContent = metaText;
            metaEl.style.display = metaText ? "block" : "none";
        }
        overlay.style.display = "flex";
    } else {
        overlay.style.display = "none";
    }
}

async function checkMaintenanceStatus_Core(isSilent = true) {
    try {
        const state = await callBackend("getMaintenanceStatus", {});
        if (state) {
            const wasBlocked = isMaintenanceOverlayVisible_Core();
            applyMaintenanceState_Core(state);
            if (!state.enabled && wasBlocked && !isSilent) {
                showToast_PL("✅ Hệ thống đã mở lại hoạt động!", "success");
                loadSystemData(true);
            }
            return state;
        }
    } catch (err) {
        if (!isSilent) {
            showToast_PL("⚠️ Không kiểm tra được trạng thái bảo trì!", "error");
        }
    }
    return null;
}

async function retryMaintenanceCheck_Core() {
    const btn = document.getElementById("btnRetryMaintenance");
    if (btn) btn.disabled = true;
    try {
        const state = await checkMaintenanceStatus_Core(false);
        if (state && state.enabled && !isCurrentUserAdmin_Core()) {
            showToast_PL("🛠️ Hệ thống vẫn đang trong thời gian bảo trì.", "error");
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

function openMaintenanceModal_Core() {
    if (!isCurrentUserAdmin_Core()) {
        showToast_PL("⛔ Chỉ tài khoản ADMIN mới có quyền truy cập tính năng bảo trì!", "error");
        return;
    }
    const modal = document.getElementById("maintenanceModalOverlay");
    if (!modal) return;
    syncMaintenanceModalContent_Core();
    modal.style.display = "flex";
    setTimeout(() => {
        modal.style.opacity = "1";
    }, 10);
}

function closeMaintenanceModal_Core() {
    const modal = document.getElementById("maintenanceModalOverlay");
    if (!modal || window.getComputedStyle(modal).display === "none") return;
    modal.style.opacity = "0";
    setTimeout(() => {
        modal.style.display = "none";
    }, 220);
}

function publishAblyMaintenanceUpdate_Client(state) {
    if (!ablyChannel) initAblyRealtimeConnection();
    if (ablyChannel && state) {
        const staffName = localStorage.getItem("bcons_staff_identity") || "ADMIN";
        ablyChannel.publish("maintenance_update", {
            enabled: Boolean(state.enabled),
            message: state.message || DEFAULT_MAINTENANCE_MSG_CORE,
            updatedAt: state.updatedAt || new Date().toISOString(),
            updatedBy: state.updatedBy || staffName,
            staffName: staffName,
            clientId: ABLY_TAB_CLIENT_ID
        });
    }
}

async function submitMaintenanceMode_Core(nextEnabled) {
    if (!isCurrentUserAdmin_Core()) {
        showToast_PL("⛔ Chỉ tài khoản ADMIN mới có quyền thực hiện!", "error");
        return;
    }
    if (isMaintenanceSubmitting_Core) return;
    isMaintenanceSubmitting_Core = true;

    const actionBtn = document.getElementById("maintenanceActionBtn");
    if (actionBtn) actionBtn.disabled = true;

    const msgInput = document.getElementById("maintenanceMessageInput");
    const customMessage = msgInput ? msgInput.value.trim() : "";

    try {
        const res = await callBackend("setMaintenanceMode", {
            enabled: Boolean(nextEnabled),
            message: customMessage || DEFAULT_MAINTENANCE_MSG_CORE
        });
        if (res) {
            applyMaintenanceState_Core(res);
            persistSystemDataCache_Core();
            publishAblyMaintenanceUpdate_Client(res);
            syncMaintenanceModalContent_Core();
            showToast_PL(
                res.enabled
                    ? "🛠️ Đã bật chế độ bảo trì toàn hệ thống!"
                    : "✅ Đã tắt chế độ bảo trì, hệ thống hoạt động bình thường.",
                res.enabled ? "error" : "success"
            );
            closeMaintenanceModal_Core();
        }
    } catch (err) {
        showToast_PL("❌ " + (err.message || "Không thể cập nhật trạng thái bảo trì!"), "error");
    } finally {
        isMaintenanceSubmitting_Core = false;
        if (actionBtn) actionBtn.disabled = false;
    }
}

function toggleMaintenanceMode_Core() {
    submitMaintenanceMode_Core(!SYSTEM_MAINTENANCE_STATE.enabled);
}
