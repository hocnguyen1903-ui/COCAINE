# HANDOFF — KEN (Bcons Contract & Drawing Management Web App)

- **Project root**: `D:\Projects\COCAINE` (nhánh `dev`, synced `83b3e91` & released `main` `ca85b7d`)
- **Thời điểm cập nhật**: `2026-12-18 08:48 +07:00`
- **Agent thực hiện**: Gemini (Antigravity IDE)

## Mục tiêu hiện tại

Ổn định tính năng **Tìm kiếm `#` PL01**, **Bảng SO SÁNH ĐƠN GIÁ (`v31`)** và **Khung preview** sau đợt release lên Production (`main`), cấu hình hiển thị/sửa lỗi OCR tập trung tại `Dictionary.json`.

## Công việc đã hoàn thành

- Hoàn thiện bộ trích xuất đơn giá `v31` trong `backend/API_Viewer.js` + sidecar `Index_PL01_Price_OCR_MAIN_TEST_v12.json` (`verified: 7.101`, `pending: 139`, `pendingPercent: 1,92% < 2%`, `0 unrecognizedUnit`, `0` khác biệt trên `184/184` hồ sơ search `#`).
- Xây dựng hoàn chỉnh bảng **SO SÁNH ĐƠN GIÁ** (`JS_Tab_PL_Prices.js`, `JS_Tab_PL_Core.js`, `index.html`, CSS) tích hợp nút kính lúp tìm giá, thống kê min/avg/max cùng đơn vị, sắp xếp, bổ sung 75% và mở PDF nguồn.
- Chuyển toàn bộ quy tắc sửa lỗi chính tả, ngữ cảnh, cụm bảo vệ và từ khóa chỉ khớp có dấu từ JS sang mục `ocr_display` trong `Dictionary.json` (`bcons_pl01_dictionary_v2`); đồng bộ hành vi Production và DEV trong `JS_Viewer_State.js`.
- Khôi phục dropdown `#pl01-variants-dropdown` trên ô search khung preview khi mở từ badge bảng đơn giá (`JS_Tab_PL_Files.js`, `JS_Viewer_UI.js`), bỏ toast cảnh báo trang thiếu ĐVT/đơn giá sau upload và gộp helper `resolvePl01WaterPaintQuery_PL`.
- Người dùng đã đồng bộ `dev` (`83b3e91`) và release `main` (`ca85b7d`).

## Công việc đang xử lý

- Không có đầu việc dang dở trong working tree (`git status` sạch).

## Các file đã thay đổi

- Đã commit ở `83b3e91` (`dev`) và release ở `ca85b7d` (`main`): `AGENTS.md`, `DECISIONS.md`, `Dictionary.json`, `HANDOFF.md`, `backend/{API_Supabase,API_Viewer,Code}.js`, `index.html`, `public/css/...`, `public/js/modules/tab_pl/JS_Tab_PL_{Core,Files,Prices}.js`, `public/js/modules/viewer/JS_Viewer_{State,UI}.js`, `scripts/{audit-pl01-price-coverage,build-pl01-price-index}.cjs`.
- Working tree hiện tại chỉ cập nhật lại `HANDOFF.md` theo lệnh `UPDATE HANDOFF`.

## Kết quả kiểm thử đã xác minh (trước commit `83b3e91`)

- `node --check` & Prettier `--check` trên toàn bộ file JS/JSON/Markdown sửa đổi: **Đạt**.
- Kiểm thử Node VM (`33` assertions `ocr_display` + `search #`, parity `IS_LOCAL_DEV: false/true`, và dropdown badge + fallback `matchContract`): **Đạt**.
- Chrome headless (`browser-price-v31-grid.cjs`): **Đạt** (`ERR: []`, hiển thị đúng `368/2026`, `PL03 - 209/2025`, `105/2026`).
- `node gdp.js`: Đã push và deploy GAS DEV thành công trước khi release.

## Vấn đề tồn đọng

- `DEV_PL01_DATA_SOURCE` trong `backend/Code.js` đang đặt là `"MAIN"` (DEV đọc MAIN để kiểm thử; Production không bị ảnh hưởng do `IS_DEV_BACKEND === false`). Chỉ chuyển về `"TEST"` khi có yêu cầu.
- `139` dòng chưa xác nhận (`1,92%`) chủ yếu do BOQ gốc in `-` hoặc để trống ĐVT trên PDF (`401/2025`, `402/2025`, `263/2025` tr.18, `24/2025`, `25/2025`, `270/2026`).
- `readMainPl01PriceOcrReview_Viewer_` (`Index_PL01_Price_OCR_MAIN_TEST_v12.json`) mới áp dụng khi `DEV_READ_MAIN_PL01` bật; dữ liệu phụ thêm ở DEV chưa nạp trên Production trừ khi dựng sẵn shard MAIN hoặc mở luồng đọc sidecar cho Production.

## Bước tiếp theo

1. Kiểm tra thực tế trên bản Production (`main` / GitHub Pages) và DEV: tra `#`, mở **SO SÁNH ĐƠN GIÁ**, bấm badge mở preview kiểm tra `#btn-pl01-variants`.
2. Nếu muốn người dùng Production có sẵn shard đơn giá `v31` ngay không cần chờ tách qua Drive, chạy `node scripts/build-pl01-price-index.cjs` (không kèm `--main-test`) trên dữ liệu MAIN vào `PL01_INDEX_FOLDER_ID_VIEWER`.
3. Khi cần commit bản thu gọn `HANDOFF.md` lên `dev`, chạy `npm run sync` hoặc commit thủ công khi có chỉ định.
