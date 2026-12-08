// ==========================================================================
// 1. BIẾN TOÀN CỤC (GLOBAL VARIABLES) - STATE MANAGEMENT
// ==========================================================================
let SYSTEM_DATA = {
    hd: { project: [], pack: [], contractor: [], warranty: [] },
    pl: { field0: [] },
    locations: []
};

let isDrawingLibsLoaded = false;
let isDrawingLibsLoading = false;

let INITIALIZED_TABS = {
    "tab-hdtcxd": false,
    "tab-plhd": false,
    "tab-tbkq": false,
    "tab-drawing": false
};

let isTBKQInitialized = false;

let mobileTouchTimer;
let currentFocusIndex = -1;
let currentRenderLimit_PL = 50;
let activeDropIndex_PL = -1;
let currentFilterState_PL = "ALL";
let searchTimeout_PL = null;
let PRECOMPUTED_PL_DATA = null;

// Quản lý trạng thái Tab
let currentTabOrder = 1;
let isInitialLoad = true;
let activeTabId = "tab-about";
let tabTimeout = null;
const TAB_MAP = {
    "tab-about": 0,
    "tab-hdtcxd": 1,
    "tab-plhd": 2,
    "tab-tbkq": 3,
    "tab-drawing": 4
};

// Quản lý trạng thái Chỉnh sửa & Bàn giao PL
let currentTransferElement_PL = null;
let currentTransferData_PL = null;
let editingMaHD_PL = "";
let currentEditItemData = {};
let currentEditType = "";
let originalEditValue = "";

// Quản lý trạng thái Điều chỉnh (Adjustment)
let selectedAdjustmentIds = [];
let selectedAdjustmentLabels = [];
let selectedAdjustments_PL = [];

// Quản lý trạng thái File Scan & Upload
let currentScanMaHD = "";
let currentScanFiles = [];
let fileIdToProcess = "";

let pendingUsersList_PL = [];
// ==========================================================================
// 2. HẰNG SỐ CẤU HÌNH (CONSTANTS)
// ==========================================================================
const LIST_LOCATIONS = ["BCONS", "SBCONS", "NKP", "RBCONS", "BLAND", "PMH", "BCONSPS", "DBCONS", "VIETPEARL"];

// 🔥 FIX LỖI FIELD 5 PL: Bổ sung danh sách tùy chọn điều chỉnh
const PL_ADJUSTMENT_OPTIONS = [
    { id: 1, label: "Điều chỉnh người đại diện Bên A", fieldToShow: "" },
    { id: 2, label: "Điều chỉnh địa chỉ Bên A", fieldToShow: "" },
    { id: 3, label: "Điều chỉnh người đại diện Bên B", fieldToShow: "" },
    { id: 4, label: "Điều chỉnh địa chỉ Bên B", fieldToShow: "" },
    { id: 5, label: "Điều chỉnh số tài khoản ngân hàng", fieldToShow: "" },
    { id: 6, label: "Điều chỉnh giá trị hợp đồng", fieldToShow: "label-field2-pl" },
    { id: 7, label: "Gia hạn tiến độ", fieldToShow: "label-field9-pl" },
    { id: 8, label: "Điều chỉnh điều khoản tạm ứng", fieldToShow: "" },
    { id: 9, label: "Điều chỉnh điều khoản quyết toán", fieldToShow: "" }
];

// Audio giữ trình duyệt thức (Keep-alive)
const keepAliveAudio = new Audio(
    "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAA=="
);
keepAliveAudio.loop = true;

// Khởi tạo Tooltip Global
const globalTooltip = document.createElement("div");
globalTooltip.className = "global-tooltip-bcons";
document.body.appendChild(globalTooltip);
let tooltipTimeout;

// ==========================================================================
// 3. SỰ KIỆN KHỞI TẠO HỆ THỐNG (INITIALIZATION)
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
    // Bọc cách ly try-catch cho từng module tab để lỗi cục bộ không chặn đứng luồng nạp hệ thống
    try {
        if (typeof initTabHD === "function") {
            initTabHD();
            INITIALIZED_TABS["tab-hdtcxd"] = true;
        }
    } catch (e) {
        console.error("Lỗi khởi tạo Tab HD:", e);
    }

    try {
        if (typeof initTabPL === "function") {
            initTabPL();
            INITIALIZED_TABS["tab-plhd"] = true;
        }
    } catch (e) {
        console.error("Lỗi khởi tạo Tab PL:", e);
    }

    try {
        if (typeof initTabTB === "function") {
            initTabTB();
            INITIALIZED_TABS["tab-tbkq"] = true;
        }
    } catch (e) {
        console.error("Lỗi khởi tạo Tab TB:", e);
    }

    // Bắt phím Enter cho Form Đăng nhập & Đăng ký
    const bindEnterKey = (elementId, callback) => {
        const el = document.getElementById(elementId);
        if (el) {
            el.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    callback();
                }
            });
        }
    };

    bindEnterKey("loginEmail", () => {
        if (typeof isForgotPasswordMode !== "undefined" && isForgotPasswordMode) {
            if (typeof forgotPasswordStep !== "undefined" && forgotPasswordStep === 2) {
                document.getElementById("resetOtpCode")?.focus();
            } else {
                performRequestResetOtp();
            }
            return;
        }
        const pass = document.getElementById("loginPassword");
        if (pass && pass.offsetParent !== null) pass.focus();
        else {
            const name = document.getElementById("registerName");
            if (name && name.offsetParent !== null) name.focus();
        }
    });
    bindEnterKey("resetOtpCode", () => {
        document.getElementById("loginPassword")?.focus();
    });
    bindEnterKey("loginPassword", () => {
        if (isRegisterMode) performRegister();
        else if (typeof isForgotPasswordMode !== "undefined" && isForgotPasswordMode && forgotPasswordStep === 2) {
            performResetPassword();
        } else {
            performLogin();
        }
    });
    bindEnterKey("registerName", () => {
        const pass = document.getElementById("loginPassword");
        if (pass) pass.focus();
    });
    bindEnterKey("cpCurrentPassword", () => {
        document.getElementById("cpNewPassword")?.focus();
    });
    bindEnterKey("cpNewPassword", () => {
        document.getElementById("cpConfirmPassword")?.focus();
    });
    bindEnterKey("cpConfirmPassword", () => {
        submitChangePassword();
    });

    try {
        const lastTab = localStorage.getItem("bcons_hub_last_tab") || "tab-about";
        openTab(lastTab, false);
    } catch (e) {
        console.error("Lỗi kích hoạt Tab mặc định:", e);
    }

    // Đảm bảo lệnh tải dữ liệu luôn luôn được gọi
    loadSystemData();

    function closeInactiveFormDropdowns(target) {
        document.querySelectorAll(".smooth-dropdown").forEach((d) => {
            if (d.id === "dropdown-field0-pl" || d.id === "dropdown-field5-pl") return;
            const ownContainer = d.closest(".dropdown-container");
            const isInsideOwn = ownContainer ? ownContainer.contains(target) : d.contains(target);
            if (!isInsideOwn) {
                d.classList.remove("show");
            }
        });

        const adjDrop = document.getElementById("dropdown-field5-pl");
        if (adjDrop && adjDrop.classList.contains("open-smooth")) {
            const adjContainer = document.getElementById("field5-pl")?.closest(".dropdown-container");
            const isInsideAdj = adjContainer ? adjContainer.contains(target) : false;
            if (!isInsideAdj && !adjDrop.contains(target)) {
                adjDrop.classList.remove("open-smooth");
            }
        }
    }

    document.addEventListener("click", (e) => {
        closeInactiveFormDropdowns(e.target);

        const ctxMenu = document.getElementById("customContextMenu-pl");
        if (ctxMenu && ctxMenu.classList.contains("active")) {
            if (!ctxMenu.contains(e.target)) {
                closeContextMenu_PL();
            }
        }
    });

    document.addEventListener("focusin", (e) => {
        if (e.target && e.target !== document && e.target !== window) {
            closeInactiveFormDropdowns(e.target);
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" || e.key === "Esc") {
            if (typeof closePreviewModal_PL === "function") closePreviewModal_PL();
            document.querySelectorAll(".smooth-dropdown").forEach((d) => d.classList.remove("show"));
            const adjDrop = document.getElementById("dropdown-field5-pl");
            if (adjDrop) adjDrop.classList.remove("open-smooth");

            closeContextMenu_PL();
            closeEditPanel_PL();
            closeChecklist_PL();
            if (document.getElementById("scan-panel-pl")?.classList.contains("active")) {
                closeScanPanel_PL();
            }
            if (typeof closeSearchGuide_PL === "function") closeSearchGuide_PL();
            if (typeof closeDataDeleteModal === "function") closeDataDeleteModal();
            if (typeof closeCancelTransferModal_PL === "function") closeCancelTransferModal_PL();
            if (typeof cancelDeleteScan_PL === "function") cancelDeleteScan_PL();
            if (typeof closeChangePasswordModal === "function") closeChangePasswordModal();
            if (typeof closeMaintenanceModal_Core === "function") closeMaintenanceModal_Core();

            const hasOpenPanel =
                document.getElementById("edit-panel-pl")?.classList.contains("active") ||
                document.getElementById("transfer-panel-pl")?.classList.contains("active") ||
                document.getElementById("scan-panel-pl")?.classList.contains("active");
            const list = document.getElementById("dropdown-field0-pl");
            if (list && !hasOpenPanel) {
                list.classList.remove("list-dashboard-locked");
                list.style.filter = "none";
                list.style.opacity = "1";
            }
        }
    });
});

document.addEventListener("keydown", function (e) {
    if (e.key === "Tab") {
        const activeTab = document.querySelector(
            '.tab-content[style*="display: flex"]#tab-hdtcxd, .tab-content[style*="display: flex"]#tab-tbkq'
        );
        if (activeTab) {
            if (document.activeElement === document.body || !activeTab.contains(document.activeElement)) {
                const field0 = activeTab.querySelector('input[id*="field0"]');
                if (field0) {
                    e.preventDefault();
                    field0.focus();
                }
            }
        }
    }
});

// Bộ lắng nghe sự kiện Focus an toàn (Chống lặp vô hạn)
document.addEventListener("focusin", function (e) {
    const activeField = e.target;
    const isHDorTB = activeField.closest("#tab-hdtcxd, #tab-tbkq");
    if (isHDorTB && activeField.tagName === "INPUT") {
        // Chỉ kích hoạt tự động Click nếu ô này chưa từng được kích hoạt click trong phiên focus hiện tại
        if (activeField.hasAttribute("onclick") && !activeField.dataset.focusTriggered) {
            activeField.dataset.focusTriggered = "true"; // Đánh dấu đã kích hoạt click an toàn
            setTimeout(() => {
                if (document.activeElement === activeField) {
                    activeField.click();
                }
            }, 100);
        }
    }
});

// Giải phóng cờ bảo vệ khi người dùng rời khỏi ô nhập liệu
document.addEventListener("focusout", function (e) {
    const activeField = e.target;
    if (activeField.tagName === "INPUT") {
        delete activeField.dataset.focusTriggered; // Reset trạng thái để sẵn sàng cho lần focus tiếp theo
    }
});

window.addEventListener("resize", () => {
    if (typeof updateAppScrollState === "function") updateAppScrollState();

    // Tự động tính toán duy trì 3 khoảng trống cân bằng hoàn hảo khi resize cửa sổ
    const tabPL = document.getElementById("tab-plhd");
    if (tabPL && tabPL.classList.contains("split-preview-active") && activeTabId === "tab-plhd") {
        if (typeof syncPrvSplitLayout_PL === "function") {
            syncPrvSplitLayout_PL();
        }
    }
});
