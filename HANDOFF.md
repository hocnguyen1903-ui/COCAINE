# HANDOFF — KEN (Bcons Contract & Drawing Management Web App)

- **Project root**: `D:\Projects\COCAINE` (nhánh `dev` ở `835e37e`, đã release lên `main`/`origin/main` ở `a7cfccd`, working tree sạch)
- **Thời điểm cập nhật**: `2026-12-25 10:58 +07:00`
- **Agent thực hiện**: Gemini (Antigravity IDE)

## Mục tiêu hiện tại

Hoàn tất benchmark OCR **35 trang / 7 hợp đồng PL01** (`200 DPI`) so sánh **4 công cụ** (KEN, Google Document AI, Gemini 3.5 Flash Lite, Tesseract OCR), triển khai các bản vá an toàn (không hardcode) cho KEN và áp lại dữ liệu `[Số hóa] *.json` trên Google Drive.

## Công việc đã hoàn thành

### 1. Cải tiến an toàn trong `COCAINE` (đã commit `835e37e` & release `a7cfccd`)

- **`backend/API_Viewer.js`**:
  - `filterVisionOverlappingDuplicates_Viewer_()`: lọc token trùng/bóng dọc do Cloud Vision đọc lặp cùng ô (tỷ lệ chồng lấn 2D `IoMin ≥ 0,55`, dáng hộp đứng/cao đè lên token ngang chuẩn), bảo vệ con dấu đỏ ngang và tiêu đề lớn.
  - `filterVisionBorderGluedLeadingI_Viewer_()`: tách chữ hoa `I` đầu từ dính cụm vạch dọc `|` lặp lại biên cột khi phần sau bắt đầu bằng phụ âm đôi giống nhau (`Imm→mm`, `Icc→cc`...) hoặc phụ âm kèm nguyên âm tiếng Việt có dấu (`Imàu→màu`, `Imã→mã`...), bảo vệ các từ thật (`Inox`, `Internet`, `Isolaytor`, `Interior`, `Insee`...).
- **`public/js/modules/viewer/JS_Viewer_Search.js`**:
  - Chuẩn hóa `µ` (`\u00B5`) / `μ` (`\u03BC`) → `u` trong `cleanNaturalToken()` và `cleanSentenceNatural()`.
  - Mở rộng `isVerticalGlyphPairMatch()` thêm đối chiếu `o ↔ 0` cho mã chữ+số có độ dài `≥ 4`.
  - Mở rộng `matchMergedTokensAt()` ghép mã trục/vị trí mất dấu phân cách khi đúng dạng `/^[a-z][0-9]{1,2}$/` + `/^[a-z]$/` (`A1.A↔A1A`, `A1.C↔A1C`), chặn `M7.5↔M75` và `A1.1↔A11`.
  - _(Từ đợt trước đã vào `main`)_: `mergedRows` trong `JS_Viewer_PriceGrid.js`, `JS_Viewer_Pipeline.js`, `JS_Viewer_Search.js` cho ô gộp ngang nhiều dòng.
- **`public/js/modules/viewer/JS_Viewer_State.js`**:
  - Chuẩn hóa `µ/μ → u` trong `normalizePl01SearchStr()` và `normalizePl01AccentedStr()` (giữ nguyên `stripPl01Accents()` để không ảnh hưởng `hasVietnameseDiacritics()`).
- **Deploy**: đã chạy `node gdp.js` cập nhật GAS **DEV** trước khi release sang `main`.

### 2. Áp lại 2 bản vá cho dữ liệu `[Số hóa] *.json` trên Google Drive

- Rà soát **`193` file** `[Số hóa] *.json` từ 3 chỉ mục `Index_PL01_2024/2025/2026.json` bằng chính code thật trong `backend/API_Viewer.js`.
- Cập nhật tại chỗ **`145/145` file** có thay đổi qua `gdrive mutate update` (giữ nguyên ID, liên kết, quyền truy cập và định dạng `GZ:`); `48` file không có thay đổi nên bỏ qua.
- Tổng xử lý: lọc **`958` token trùng/bóng dọc** và tách **`9` từ `I` dính vạch cột** (`Imm→mm` ×7, `Imàu→màu` ×1, `Imã→mã` ×1).
- Đã kiểm chứng tải ngược từ Drive: `319/2026` (`p17`) và `154/2026` (`p16`) giải nén `GZ:` hợp lệ, `remaining_bad = []`.

### 3. Benchmark 4 công cụ — 35 trang / 7 hợp đồng PL01 (`D:\OCR_Benchmark\TEST OCR FULL 3`)

- **Ground Truth chuẩn hóa**: `200 DPI`, 7 hợp đồng (`58/2025`, `196/2025`, `206/2025`, `319/2026`, `368/2026`, `375/2026`, `405/2026`), `9` ô gộp ngang theo Excel gốc, chỉnh `206/2025 p1 r12` (`0,7-1,0m` → `700-1000`) theo bản scan ký gốc. Quy mô: **`20.076` từ │ `863` cụm từ │ `20.255` chữ số │ `5.105` ô dữ liệu** (`1.849` ô số liệu khác 0).
- **Quy tắc chấm công bằng cuối cùng (Phương án B)**:
  - **C1 (Đọc không dấu, 50:50)** & **C2 (Đọc có dấu, 50:50)**: bỏ dấu câu (`r"[^\W_]+"`), bỏ token thuần số (giữ chữ & mã có chữ), chuẩn hóa `×→x` cho cụm kích thước, chuẩn hóa ký tự đồng dạng Hy Lạp → Latin (`ει→ei`, `μ/µ→u`, `ν→v`...), gộp nét dễ nhầm `I/i/l↔1` & `o↔0` cho token `len ≥ 3`, bỏ mực con dấu đỏ đo trực tiếp trên scan PDF (`red_px ≥ 3`, `red_frac ≥ 0,38`, không khớp GT trong ô); C2 áp thêm `Dictionary.json` thật của KEN (`fixPl01OcrDisplayText()` chỉ giữ dấu).
  - **C3 (Số liệu đúng ô)**: `F1` trên `1.849` ô `KL / ĐG / TT` định dạng số Việt Nam.
  - **C4 (Highlight đúng ô, 50:50)**: cùng bộ quy tắc C1 nhưng giữ cả token số và chấm trên GT gộp ô; KEN áp thêm tính năng tìm kiếm tích hợp; Gemini = `N/A`.
- **Kết quả cuối cùng** (`Bang_diem_4_cong_cu_35_trang_YouTube_Shorts.png`, `2160×3840`, sRGB):
  - **KEN**: C1 **`98,37%`** | C2 **`90,06%`** | C3 **`99,84%`** | C4 **`98,43%`**
  - **Google Document AI**: C1 **`98,95%`** | C2 **`92,99%`** | C3 **`96,29%`** | C4 **`98,89%`**
  - **Gemini 3.5 Flash Lite**: C1 **`94,46%`** | C2 **`91,55%`** | C3 **`93,20%`** | C4 **`N/A`**
  - **Tesseract OCR**: C1 **`69,48%`** | C2 **`51,29%`** | C3 **`79,35%`** | C4 **`72,68%`**

## Công việc đang xử lý

- Không có tác vụ nền đang chạy.

## Các file đã thay đổi

- **`D:\Projects\COCAINE` (đã commit & release lên `main`)**:
  - `backend/API_Viewer.js` (`filterVisionOverlappingDuplicates_Viewer_`, `filterVisionBorderGluedLeadingI_Viewer_`)
  - `public/js/modules/viewer/JS_Viewer_Search.js` (`µ/μ→u`, `o↔0`, `matchMergedTokensAt`)
  - `public/js/modules/viewer/JS_Viewer_State.js` (`µ/μ→u` trong `normalizePl01SearchStr` / `normalizePl01AccentedStr`)
- **Ngoài repo Git**:
  - `D:\OCR_Benchmark\TEST OCR FULL 3\Bang_diem_4_cong_cu_35_trang_YouTube_Shorts.png` (poster chốt cuối).
  - Bản sao lưu gốc Drive & script đối soát trong `C:\Users\hocnk\.gemini\antigravity\brain\5b2ab5a3-d33b-48c5-a7b2-3acb9fe5cb7c\scratch\drive_main\` (`jsons/`, `backups_extra/`, `patch_report.json`, `upload_progress.json`).
- **Cập nhật hiện tại (chưa commit)**: `HANDOFF.md`.

## Kết quả kiểm thử đã xác minh

- `node --check` đạt trên `API_Viewer.js`, `JS_Viewer_Search.js`, `JS_Viewer_State.js`.
- Unit test đạt: `filterVisionBorderGluedLeadingI_Viewer_` (**PASS** trên `187` hợp đồng / ~`2.866` trang: `9/9` đúng, `0` dương tính giả), `matchMergedTokensAt` (**PASS**: `A1.A↔A1A`, `A1.C↔A1C`, chặn `M7.5↔M75` & `A1.1↔A11`), kiểm thử `120µm` / `30-60 µm` / `WA07A` / `DRAB1.2` (**4/4 PASS**).
- Regression `mergedRows`: `368/2026 p1` đạt `11/11`; `747` query 35 trang (`+3/-0`); `407` query local (`+0/-0`); `7.973` query Drive MAIN (`+215/-1`).
- Deploy GAS **DEV** đạt; release `main` (`a7cfccd`) đã hoàn tất; kiểm chứng ngược 2 file Drive sau patch (`319/2026`, `154/2026`) đạt.

## Vấn đề tồn đọng

- `Index_PL01_2024/2025/2026.json` trên Drive chưa được rebuild lại sau khi sửa `145` file `[Số hóa] *.json` (PDF Viewer đọc trực tiếp JSON sạch ngay, nhưng chỉ mục tìm kiếm tổng vẫn dùng bản cũ cho đến khi rebuild).
- `HANDOFF.md` vừa cập nhật và chưa commit lên `dev`.
- Các tồn đọng cũ từ đợt trước chưa đụng trong phiên này: `DEV_PL01_DATA_SOURCE` trong `backend/Code.js`, các dòng chưa xác nhận trên sidecar đơn giá, và việc kiểm thử cơ chế B với dữ liệu `conf` thật.

## Bước tiếp theo

1. _(Tùy chọn)_ Rebuild lại `Index_PL01_2024/2025/2026.json` trên Drive để đồng bộ hoàn toàn `958` token trùng và `9` từ `Imm/Imàu/Imã` vào chỉ mục tìm kiếm tổng.
2. _(Tùy chọn)_ Commit `HANDOFF.md` lên nhánh `dev` (hoặc đồng bộ khi chạy `npm run sync` lần tới).
3. _(Tùy chọn)_ Dọn các file tạm/sao lưu trong thư mục `scratch/` sau khi người dùng xác nhận dữ liệu trên Drive hoạt động ổn định.
