# HANDOFF — Tổng hợp & So sánh đơn giá PL01 (KEN / COCAINE)

Tài liệu bàn giao trạng thái công việc tiếp quản từ phiên Codex **"Đề xuất giao diện tổng hợp đơn giá"** (`01a27ccd-9339-7df3-8711-0427f0ea5e6a`), nhánh `dev`.

---

## 1. Mục tiêu & Phạm vi

Bổ sung tính năng **Tổng hợp / So sánh đơn giá PL01** ngay trong tab **Phụ lục hợp đồng** (`#tab-plhd`), kết nối với luồng tìm kiếm `#` trên `Index_PL01_<YEAR>.json` để người dùng tra cứu, so sánh đơn giá giữa các hợp đồng/dự án và bấm mở trực tiếp trang PDF nguồn để đối chiếu.

---

## 2. Nguyên tắc & Quyết định kỹ thuật đã thống nhất

### 2.1. Giao diện & Trải nghiệm người dùng (UI/UX)

- **Hiển thị tại chỗ trong dashboard (`#dropdown-field0-pl`)**: Bấm nút **Tổng hợp đơn giá** cạnh ô tìm `#` để chuyển khung danh sách hợp đồng sang bảng **SO SÁNH ĐƠN GIÁ**; bấm **Danh sách HĐ** (icon danh sách, hover đổi màu đơn giản) để quay lại với cùng từ khóa.
- **Ô tìm kiếm khi mở bảng giá**: Có nút kính lúp (`#pl-price-submit`) bên phải ô tìm. Người dùng sửa/xóa từ khóa mà không gọi lại API liên tục; chỉ lọc/tra giá lại khi bấm kính lúp hoặc nhấn `Enter`.
- **3 thẻ thống kê + Tiêu đề bảng ghim cố định (`sticky`)**:
  - **Thấp nhất**, **Trung bình**, **Cao nhất** làm tròn đến đồng (`ROUND 0`). Thẻ Thấp nhất/Cao nhất hiển thị thêm mã dự án tương ứng.
  - Chỉ tính thống kê khi các dòng đang hiển thị có **cùng một đơn vị**.
- **5 cột chia đều**:
  1. `Nội dung công việc`: Chỉ lấy từ cột **Nội dung/Hạng mục công việc** của PL01 (loại bỏ cột chủng loại vật tư/thông số), hiển thị tối đa **10 từ + `...`**, không tooltip.
  2. `Mã dự án`: Gộp các hợp đồng có cùng nội dung công việc đầy đủ, cùng đơn vị và cùng đơn giá thành **1 dòng**; liệt kê đầy đủ các mã dự án duy nhất ngăn cách bằng `/` (ví dụ `BBT/BCT2/BS2`).
  3. `Khớp`: Badge `%` đồng bộ giao diện với danh sách hợp đồng (ví dụ `100% ×4`, dấu `+` báo có kết quả `75%`), không tooltip. Bấm vào badge mở đúng trang PDF PL01 nguồn (ưu tiên hợp đồng có mức khớp cao nhất, sau đó đến hợp đồng mới nhất).
  4. `Đơn vị`: Hiển thị dạng `m2`, `m3` (không dùng số mũ), giữ hệ số in trong ĐVT như `100 m2`, `10 m`.
  5. `Đơn giá (VND)`: Có 2 mũi tên sắp xếp (xám nhạt 50% khi chưa chọn, sáng vàng theo chiều tăng/giảm).
- **Xử lý mức khớp `100%` và `75%`**:
  - Mặc định chỉ hiển thị và tính thống kê các dòng khớp **100%**.
  - Dropdown **Bổ sung dữ liệu khớp 75%** (rộng tối đa `500px`) chỉ xuất hiện khi có kết quả `75%`. Gom checkbox theo tên đầu mục chuẩn hóa bỏ dấu (không phân biệt dấu tiếng Việt để gộp lỗi OCR, vẫn giữ mã/quy cách để phân biệt), dùng cơ chế sửa lỗi chính tả/dấu OCR của Preview. Nhãn `<= 15` từ hiện đầy đủ; dài hơn giữ `4 từ đầu ... cụm từ khớp` tối đa `15 từ`, in đậm và tô vàng cụm khớp.

### 2.2. Nghiệp vụ đọc & xác nhận đơn giá PL01

- **Không xử lý mục cha–con**: Đã thống nhất gỡ hoàn toàn logic nhận diện và cộng giá mục cha thiếu đơn giá. Đầu mục nào không có đơn giá in trên BOQ thì **không** đưa vào bảng so sánh.
- **Quy tắc chung, không hardcode trường hợp riêng**: Chỉ đưa vào chỉ mục đơn giá khi đủ 3 yếu tố trên cùng hàng BOQ: tên công việc hợp lệ + ĐVT hợp lệ + đơn giá đối chiếu khớp phép nhân `khối lượng × đơn giá ≈ thành tiền` (hỗ trợ cả dòng giảm trừ có khối lượng và thành tiền đều âm với đơn giá in dương).
- **Ưu tiên cột giá**: Khi BOQ có nhiều cột đơn giá (vật tư, nhân công, tổng...), ưu tiên cột **Tổng đơn giá** / **Tổng cộng** nằm dưới nhóm **Đơn giá** (phân biệt với `Tổng cộng` dưới `Thành tiền`).
- **Tách riêng file index đơn giá theo năm**:
  - Giữ nguyên `Index_PL01_<YEAR>.json` cho tìm kiếm `#`.
  - Lưu đơn giá riêng tại `Index_PL01_Price_<YEAR>[_MAIN_TEST]_v<N>.json` (chỉ tải khi người dùng mở bảng So sánh đơn giá), gắn theo `PL01_PRICE_RULE_VERSION_VIEWER` (hiện là `31`).
- **Cấu hình nguồn đọc DEV**: `DEV_PL01_DATA_SOURCE = "MAIN"` trong `backend/Code.js` (DEV đọc danh sách hợp đồng và BOQ từ MAIN để thử nghiệm; mọi thao tác ghi vẫn dùng TEST). Chỉ chuyển lại `"TEST"` khi người dùng yêu cầu.

---

## 3. Trạng thái hiện tại & Kết quả kiểm tra trên DEV

### 3.1. Các file đã thay đổi / tạo mới trong workspace (chưa commit)

- **Backend & GAS**:
  - `backend/API_Viewer.js`: Bộ trích xuất, chuẩn hóa ĐVT, tách cột bảng BOQ, Fallback dải tiêu đề nhiều dòng & chẻ tiêu đề gộp (`headerBandLines`), áp dụng đối chiếu OCR (`applyPl01PriceOcrReview_Viewer_`), đọc/ghi cache & index đơn giá theo năm (`PL01_PRICE_RULE_VERSION_VIEWER = 31`, `PL01_MAIN_PRICE_OCR_REVIEW_FILE_VIEWER = "Index_PL01_Price_OCR_MAIN_TEST_v12.json"`), trả cảnh báo trang cần đối chiếu khi lưu bản số hóa mới.
  - `backend/Code.js`: `DEV_PL01_DATA_SOURCE = "MAIN"`, `DEV_READ_MAIN_PL01`, action `getPl01PriceIndex` và `getPl01PriceRows`.
  - `backend/API_Supabase.js`: Hỗ trợ `calculateInDev_Backend_` đọc sheet/nguồn chỉ định cho DEV khi đọc dữ liệu MAIN.
- **Frontend & Cấu hình**:
  - `Dictionary.json`: Bổ sung mục `ocr_display` (`word_fixes`, `guard_phrases`, `protected_multi_words`, `confused_prefixes`, `accent_only_synonyms`, `context_fixes`, `price_phrase_fixes`, `price_context_fixes`), tách biệt với `manual_synonyms`.
  - `index.html`: Nút `#pl-price-toggle`, nút kính lúp `#pl-price-submit`, nhúng `JS_Tab_PL_Prices.js`.
  - `public/js/modules/tab_pl/JS_Tab_PL_Prices.js` _(mới)_: Toàn bộ UI, cache, tải lô/index đơn giá theo năm, gộp dòng, sắp xếp, lọc 75%, mở nguồn PDF.
  - `public/js/modules/tab_pl/JS_Tab_PL_Core.js`, `public/js/modules/tab_pl/JS_Tab_PL_Files.js`: Nối `Pl01Prices.update(...)`, mở PDF theo `source` trang/công việc.
  - `public/js/modules/viewer/JS_Viewer_{State,Pipeline,UI}.js`: Phục vụ tách text/chuẩn hóa ngữ cảnh/điều hướng trang nguồn cho bảng giá; riêng `JS_Viewer_State.js` biên dịch động toàn bộ cơ chế sửa lỗi OCR & guard từ `Dictionary.json` (`ocr_display`), nâng `PL01_DICT_STORAGE_KEY` lên `bcons_pl01_dictionary_v2`.
  - `public/css/core/CSS_Theme_Light.css`, `public/css/modules/CSS_Tab_PL.css`, `public/css/modules/CSS_Viewer.css`: Style cho bảng **SO SÁNH ĐƠN GIÁ**, thanh công cụ, dropdown 75%, badge, tooltip sáng/tối, sticky header.
- **Scripts & Tài liệu**:
  - `scripts/build-pl01-price-index.cjs` _(mới)_: Dựng index đơn giá theo năm + hỗ trợ `--main-test` và `--table-layouts`.
  - `scripts/audit-pl01-price-coverage.cjs` _(mới)_: Đối soát độ phủ dữ liệu OCR, ranh giới cột bảng, trang chưa có bảng giá và xuất `PL01_Price_Audit.json`.
  - `AGENTS.md`: Cập nhật bản đồ file và các quy tắc đối soát/dựng index PL01.

### 3.2. Tiến độ bản `v30` vừa hoàn thiện từ điểm Codex bị gián đoạn

- Đã kiểm tra trực quan 12 dòng bổ sung trong ảnh `v30-additional-row-proof.png` (thuộc `105/2026` trang 19 và `PL03 - 209/2025` trang 3).
- Đã sửa `applyPl01PriceOcrReview_Viewer_` trong `backend/API_Viewer.js` để tách biệt `initialRows` (dữ liệu OCR sẵn có) với `review.tableRows`, cho phép cùng một trang có hai dòng `tableRows` trùng `workContent` nhưng khác đơn giá (ví dụ `Lát gạch BTXM tự chèn 40x40x4,5cm` trên trang 3 của `PL03 - 209/2025`: dòng 25 giảm trừ `285.000` và dòng 1 phát sinh `235.000`), vẫn giữ nguyên bất biến không ghi đè/nhân bản dòng đã xác nhận trước đó.
- Đã tạo và publish lên thư mục DEV Drive (`KEN DEV/PL01 INDEX`):
  - `Index_PL01_Price_2024_MAIN_TEST_v30.json` (10 file, 415 verified)
  - `Index_PL01_Price_2025_MAIN_TEST_v30.json` (79 file, 2.545 verified)
  - `Index_PL01_Price_2026_MAIN_TEST_v30.json` (95 file, 3.755 verified)
  - `Index_PL01_Price_OCR_MAIN_TEST_v11.json` (245 OCR review rows + 20 `tableRows`)
  - `PL01_Table_Layout_MAIN_TEST_v4.json` (56 trang có lưới PDF đã xác nhận + 9 trang xác nhận không có bảng giá = 65 trang)
- **Kết quả đối soát `v30` trên 184 hồ sơ / 488 trang MAIN**:
  - `verified`: **6.715 dòng** (+12 so với `v29` là 6.703; `lost = 0`).
  - `pagesWithTableColumns`: **405/488 trang** (`+14` từ lưới PDF được xác nhận trực quan).
  - `tablePagesToReview`: **74 trang** (giảm từ 156 → 88 → 74).
  - `reviewMetrics`: `checked = 6.953`, `pending = 238`, `pendingPercent = 3,42%` (`135 missingUnit`, `102 unverifiedPrice`, `1 unrecognizedUnit`).
  - `missingFromPriceIndex`: `348`.
- **Kiểm tra kỹ thuật đã chạy sau lần sửa cuối**:
  - `node --check` trên toàn bộ file JS/CJS liên quan: **Đạt**.
  - Prettier check trên toàn bộ file frontend/scripts/backend khác và định dạng lại hàm sửa trong `backend/API_Viewer.js`: **Đạt**.
  - Unit test `applyPl01PriceOcrReview_Viewer_` (bao gồm trường hợp 2 mức giá khác nhau cùng trang) & `test-pl01-v22-regressions.cjs`: **Đạt**.
  - `node gdp.js`: Đã push 8 file backend và deploy GAS DEV (`@80`).
  - Kiểm thử giao diện trên Chrome headless (`browser-price-v30-grid.cjs` với fixture dữ liệu `v30`): kiểm tra thành công `368/2026` (`267.513.813 đ/gói`), `PL03 - 209/2025` (hiển thị đủ cả `235.000` và `285.000 đ/m2`, thống kê `235.000 / 260.000 / 285.000`), `105/2026` (`1.610.586 đ/m2`), không có lỗi console/runtime.

### 3.3. Tiến độ bản `v31` — Đưa `pendingPercent` xuống dưới `2%` (`1,92%`) & Giữ nguyên tìm kiếm `#`

- **Cải tiến quy tắc tổng quát trong `backend/API_Viewer.js`**:
  - Cho phép `Pass 1` (`appendPl01PriceRows_Viewer_`) xử lý bảng có nhiều cột số lượng (như `SỐ LƯỢNG (bộ)` + `KHỐI LƯỢNG`) bằng cách thử từng cột và chỉ xác nhận khi kết quả duy nhất hoặc đồng nhất `(amount, unit)`, loại bỏ `28` dòng trùng lặp từ các lượt dự phòng ở `v30`.
  - Sửa điều kiện chạy `Pass 3` / `Pass 4` (`!pageRows.length || pageRows.some(...)`) và dùng `activeCols = repaired || cols` để không bỏ sót các trang trước đây trả về 0 dòng; đồng thời bổ sung `mergePl01VerifiedPriceRows_Viewer_` giữ `unit` và `reviewBox`.
  - Thêm Fallback Pass đọc dải tiêu đề nhiều dòng và chẻ ô tiêu đề bị OCR gộp (ví dụ `KHỐI LƯỢNG ĐƠN GIÁ`, `MẬT ĐỘ TRỒNG | ĐƠN GIÁ`) khi `Pass 1` chưa xác nhận được dòng nào trên trang, bảo toàn `0` mất mát trên mọi trang đã chạy tốt.
  - Chuẩn hóa đọc ô: hỗ trợ ĐVT `panel`; tách ĐVT khi lẫn chữ cột liền kề ở đầu/cuối; hỗ trợ dấu `|` và ghi chú mật độ cột khối lượng (`1.217,783 | Lớp phủ`, `893,000 Nitoproof...`), số tiền lẫn mã dấu mộc / ghi chú bao quanh (`18.566.080`), làm tròn Excel 3 chữ số thập phân với cả khối lượng `< 1` (`0,332`), ghi nhận dòng loại trừ/bao gồm 2 dòng và `Thuộc PVCV / hạ tầng / phạm vi` khi không có chữ số ở KL & Thành tiền; lọc bỏ dòng tổng hợp (`TỔNG GIÁ TRỊ...`) và dòng chân trang mã số thuế (`M.S.D.N...` / `CÔNG TY TNHH`) không có ĐVT.
- **Bổ sung đối chiếu trực quan từ PDF gốc (`Index_PL01_Price_OCR_MAIN_TEST_v12.json`)**:
  - Đã kết xuất ảnh `2x` từ PDF gốc cho các trang thiếu token ĐVT trong OCR, đối chiếu trực tiếp và bổ sung **30 dòng** đã khớp sẵn phép nhân (`BDH_245_2025` tr.15: 11 dòng; `BBT_219_2025` tr.20-21: 7 dòng; `BCT_158_2024` tr.22: 7 dòng; `BCT2_237_2026` tr.15: 3 dòng; `BCT2_09_2026` tr.19: 1 dòng; `BCT_176_2025` tr.17: 1 dòng), giữ nguyên các ô thực sự để trống ĐVT trên PDF (`24/2025`, `25/2025`, `270/2026`, `104/2026`). Tổng sidecar `v12`: **275** dòng OCR + **20** `tableRows`.
- **Kết quả đối soát `v31` trên 184 hồ sơ / 488 trang MAIN**:
  - `verified`: **7.101 dòng** (`+386` so với `v30` là 6.715; `+30` từ `v31-test6` với `lost = 0`).
  - Tìm kiếm `#` (`extractCleanPl01PagesFromManifest_(manifest, null)`): **0 khác biệt** trên cả **184/184** hồ sơ so với `Index_PL01_<YEAR>.json`.
  - `reviewMetrics`: `checked = 7.240`, `pending = 139`, `pendingPercent = 1,92%` (`80 missingUnit`, `59 unverifiedPrice`, `0 unrecognizedUnit`).
  - `missingFromPriceIndex`: **203** (giảm từ 348 ở `v30`).
  - Theo năm (DEV MAIN): `2024`: 475 verified (0 file thiếu); `2025`: 2.779 verified; `2026`: 3.847 verified.
- **Publish & Kiểm thử `v31` trên DEV**:
  - Đã publish `Index_PL01_Price_{2024,2025,2026}_MAIN_TEST_v31.json` và `Index_PL01_Price_OCR_MAIN_TEST_v12.json` lên DEV Drive (`KEN DEV/PL01 INDEX`).
  - `node --check`, Prettier, `test-pl01-v22-regressions.cjs`: **Đạt**.
  - `node gdp.js`: Đã push 8 file backend và deploy GAS DEV (`@81`).
  - Kiểm thử Chrome headless (`browser-price-v31-grid.cjs` với shard `v31`): **Đạt**, không có lỗi console/runtime.

### 3.4. Chuyển cơ chế sửa lỗi OCR & guard vào `Dictionary.json` (`2026-12-17`)

- **Project root**: `D:\Projects\COCAINE` (nhánh `dev`, Agent: Gemini Antigravity).
- **Đã hoàn thành**:
  - Đưa toàn bộ bảng sửa lỗi từ đơn, cụm bảo vệ, tiền tố dễ nhầm, từ chỉ khớp có dấu và quy tắc sửa theo ngữ cảnh (`context_fixes`, `price_phrase_fixes`, `price_context_fixes`) vào mục `ocr_display` trong `Dictionary.json`.
  - Gỡ toàn bộ danh sách từ/cụm hardcode khỏi `public/js/modules/viewer/JS_Viewer_State.js`, đọc và biên dịch động từ `dictJson.ocr_display` qua `compilePl01OcrDisplayConfig`, `compilePl01OcrRegexRules`, `applyPl01OcrRegexRules`; giữ `manual_synonyms` và tìm kiếm `#` độc lập với ngữ cảnh hiển thị; nâng `PL01_DICT_STORAGE_KEY` lên `bcons_pl01_dictionary_v2`.
- **Kết quả kiểm thử đã xác minh**:
  - `node --check public/js/modules/viewer/JS_Viewer_State.js` + kiểm tra JSON hợp lệ `Dictionary.json`: **Đạt**.
  - Kiểm thử Node VM (27 ca sửa lỗi/guard hiển thị + 5 ca tìm kiếm `#` + 1 ca kiểm tra nạp động cấu hình mới từ `Dictionary.json`): **Đạt** (`33/33` assertions).
  - Kiểm thử Chrome headless (`browser-price-v31-grid.cjs`): **Đạt** (`ERR: []`, hiển thị đúng `368/2026`, `PL03 - 209/2025`, `105/2026`).
  - Prettier `--check` trên `Dictionary.json`, `public/js/modules/viewer/JS_Viewer_State.js`, `DECISIONS.md`, `HANDOFF.md`: **Đạt**.

### 3.5. Bỏ thông báo cảnh báo trang thiếu ĐVT/đơn giá sau upload (`2026-12-17`)

- **Đã hoàn thành**: Gỡ bỏ `getPl01PriceReviewPages_Viewer_` trong `backend/API_Viewer.js`, `formatPl01PriceReview` trong `public/js/modules/viewer/JS_Viewer_Pipeline.js` và toast `pl01PriceReviews` trong `public/js/modules/tab_pl/JS_Tab_PL_Files.js`. File scan upload vẫn số hóa và trích xuất đơn giá `v31` bình thường; dòng không xác nhận được tự bỏ qua khỏi bảng thống kê.

### 3.6. Khôi phục dropdown khớp trên ô search preview khi mở file từ badge bảng đơn giá (`2026-12-17`)

- **Đã hoàn thành**:
  - `public/js/modules/tab_pl/JS_Tab_PL_Files.js` (`viewScanFile_PL`): Khi có `source` từ bảng đơn giá, gộp ngữ cảnh `window.activeHashContext_PL.byFileId` (`groups`, `sections`, `apStart`) với `sourcePage` và `rawQuery` thay vì ghi đè mất `groups`.
  - `public/js/modules/viewer/JS_Viewer_UI.js` (`applyPl01ContextToViewer`): Tự fallback đối chiếu `BV.pl01Index.matchContract` khi `ctx` chưa có `groups` và giữ nguyên `S.activePl01Context = ctx` sau lượt tô khớp ban đầu để nút/dropdown `#pl01-variants-dropdown` luôn hoạt động.

---

### 3.7. Rà soát trùng lặp & chuẩn bị trước release (`2026-12-17`)

- **Đã dọn sạch**:
  - Gỡ biến thừa `saved` trong `public/js/modules/viewer/JS_Viewer_Pipeline.js` (trả về nguyên bản, không chạm vào `collectContractBodyPages`).
  - Gỡ cổng `IS_LOCAL_DEV` khỏi `compilePl01DisplayDictionary`, `fixPl01OcrDisplayText`, `formatPl01DropdownText` trong `public/js/modules/viewer/JS_Viewer_State.js` để Production và DEV chạy đồng nhất bộ sửa lỗi/khôi phục dấu hiển thị từ `Dictionary.json`.
  - Gộp điều kiện quy đổi `"sơn nước ngoài nhà"` → `"sơn ngoài nhà"` (cho gói sơn nước) thành một hàm dùng chung `resolvePl01WaterPaintQuery_PL` trong `public/js/modules/tab_pl/JS_Tab_PL_Core.js`, bỏ lặp regex trong `JS_Tab_PL_Prices.js`.

---

## 4. Công việc còn lại & Lưu ý cho Agent tiếp theo

1. **Xác nhận thủ công trên KEN DEV thật (trình duyệt có đăng nhập)**:
   - Reload KEN DEV và kiểm tra trực tiếp các truy vấn `#sàn gỗ phòng ngủ`, `#đổ bê tông sàn`, `#lát gạch btxm tự chèn`, `#lam nhôm cố định`, `#vệ sinh giàn giáo bao che`, chuyển đổi 75%, sắp xếp, mở đúng trang PDF và kiểm tra luồng upload file scan mới.
2. **Phần tồn đọng còn lại của `v31` (nếu tiếp tục rà sâu hơn)**:
   - `139` dòng `unverifiedPrices` (`1,92%`) chủ yếu là các dòng in dấu `-` ở cả Khối lượng và Thành tiền trên BOQ (`~40` dòng) hoặc để trống ô ĐVT ngay trên bản in PDF (nhóm cửa `401/2025`, `402/2025`, `263/2025` tr.18, `24/2025`, `25/2025`, `270/2026`).
   - Lưu ý: các file tạm phân tích và đối chiếu của đợt `v29–v31` đang nằm tại `%TEMP%\cocaine-main-read-f96fa6fa4bfc4587b3cf243cfed5b5a5` (không thuộc git repo).
3. **Checklist trước khi release lên Production (`npm run release`)**:
   - Hỏi người dùng xác nhận trước khi đổi `DEV_PL01_DATA_SOURCE` trong `backend/Code.js` từ `"MAIN"` về `"TEST"` (trên Production, `IS_DEV_BACKEND` là `false` nên luôn dùng MAIN).
   - Khi triển khai chính thức lên Production, chạy `node scripts/build-pl01-price-index.cjs` (không truyền `--main-test`) trên bộ dữ liệu MAIN để dựng sẵn `Index_PL01_Price_<YEAR>_v31.json` vào thư mục index MAIN (`PL01_INDEX_FOLDER_ID_VIEWER`), tránh người dùng đầu tiên phải chờ backend tự tách từng file qua Drive.
   - Kiểm tra `git status`, `npm run format:check` và commit sạch trên `dev` trước khi merge/release.
