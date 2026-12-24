# KEN — Bcons Contract & Drawing Management Web App

Nếu đã có quyền đọc `D:/Projects/AGENTS.md` và nội dung chưa được nạp, đọc [quy tắc chung](../AGENTS.md) trước khi làm việc trong COCAINE.

## 0. Quy tắc xử lý dữ liệu bắt buộc

- Toàn bộ COCAINE phải dùng quy tắc chung để xử lý dữ liệu, gồm đọc PDF/OCR, tìm kiếm, highlight, gộp công việc và thống kê đơn giá. Cùng điều kiện đầu vào thì áp dụng cùng cách xử lý.
- `Dictionary.json` là nơi duy nhất được khai báo ngoại lệ xử lý dữ liệu đặc biệt. Tuyệt đối không đặt nhánh xử lý dành riêng cho một hợp đồng, ID tệp, trang PDF, dòng dữ liệu, đầu mục hoặc từ khóa cụ thể trong mã nguồn hay bất kỳ tệp cấu hình nào khác.
- Dùng các trường hợp cụ thể làm mẫu đối chiếu và kiểm thử. Khi quy tắc chung và `Dictionary.json` chưa cung cấp đủ căn cứ, ghi nhận ca cần đối chiếu và nguyên nhân.

## 1. Architecture

- **Frontend:** Vanilla HTML/CSS/JS SPA (`index.html` + `public/`), hosted on GitHub Pages. Calls backend via `fetch()` POST `{action, data, token}` to the Google Apps Script Web App (`doPost`). API URL is in `public/js/core/JS_Variables.js`.
- **Backend:** Google Apps Script (`backend/`), synced with `clasp`. Data in Google Sheets (`SHEET_ID`) and Drive (`MASTER_FOLDER_ID`, `ROOT_FOLDER_ID`, `EXPORT_FOLDER_ID`).
- **Supabase:** Postgres (`users`, `drawings`, `tasks`, `bcons_signers`) và Edge Functions (`health`, `calc-contracts-summary`, `calc-tbkqtt`, `calc-hdtcxd`, `calc-plhd`) đọc trực tiếp 7 sheet hiển thị qua Google Sheets API v4 (Service Account Viewer).
- **CDN libs:** PDF.js, `pdf-lib`, Flatpickr, Bootstrap Icons, Ably Realtime, Cytoscape.

## 2. File Map (read the relevant file directly; do NOT scan the repo)

- `index.html`: 5 tabs (`tab-about`, `tab-hdtcxd`, `tab-plhd`, `tab-tbkq`, `tab-drawing`), modals, right dock preview (`#pl-dock-preview-panel`).
- `Dictionary.json`: cấu hình tìm kiếm PL01 `#`, sửa OCR hiển thị và sửa nhãn tiêu đề lưới đơn giá (`pl01_table_header_fixes`).
- `backend/`
  - `Code.js`: `doPost(e)` router, HMAC session auth (`BCONS2.*`), users (`User_Registry`), `getSystemData()`, Ably.
  - `API_Drawing.js`: mindmap (`Drawing_Log`), tasks (`Task_Log`), chunked Drive upload, OCR + Gemini extraction (`extractDataFromImages`).
  - `API_HopDong.js`: export contract (`HDTCXD`) and bid result notice (`TBKQTT`) as Google Docs.
  - `API_PhuLuc.js`: export appendix (`PLHD`), edit/delete rows in `SO HDTCXD BCONS - NTP`, `exportToNewSpreadsheet_PL`, scan PDF upload/delete/overwrite.
  - `API_Supabase.js`: cầu nối GAS ↔ Supabase (`callSupabaseRest_`, `callEdgeFunction_`, `testSupabaseConnection`).
  - `API_Viewer.js`: digitized JSON cache (`[Số hóa] *.json`), Vision OCR batch, index tìm kiếm `Index_PL01_<YEAR>.json` và index đơn giá riêng theo phiên bản bộ đọc.
- `public/js/core/`: `JS_Variables.js` (globals, state, API URL), `JS_Utils.js` (format, toast, tooltip, keyboard nav), `JS_Core_API.js` (fetch wrapper, token).
- `public/js/modules/`
  - `tab_hd/JS_Tab_HD.js` (`CONTRACT`)
  - `tab_pl/JS_Tab_PL_{Core,Actions,Files}.js` (`EXTENSIONS`: list, context menu, handover, scan files)
  - `tab_pl/JS_Tab_PL_Prices.js`: tổng hợp đơn giá PL01 trong dashboard Phụ lục hợp đồng.
  - `tab_tb/JS_Tab_TB.js` (`NOTICES`)
  - `drawing/JS_Drawing_{State,Mindmap,Upload,Tasks}.js` (`DRAWING`)
  - `viewer/JS_Viewer_{State,Search,Pipeline,UI}.js`: PDF reader, invisible text layer, AI search, PL01 page jump.
  - `viewer/JS_Viewer_PriceGrid.js`: nhận diện đường kẻ bảng đơn giá trên ảnh trang PDF trong lượt số hóa.
- `public/css/`: `core/` (`CSS_Base`, `CSS_Forms`, `CSS_Components`, `CSS_Theme_Light`), `modules/` (`CSS_Tab_PL`, `CSS_Viewer`, `CSS_Drawing`).
- `gdp.js`, `release.js`, `sync.js`: deploy GAS DEV cùng bộ tính đóng gói từ Edge Functions, release (`npm run release`), và sync (`npm run sync`).
- `scripts/build-pl01-price-index.cjs`: kiểm tra JSON OCR và dựng index đơn giá theo năm bằng bộ đọc của backend.
- `scripts/gas-staging.cjs`: đóng gói quy tắc sửa nhãn tiêu đề PL01 từ `Dictionary.json` cùng mã GAS khi deploy.
- `scripts/audit-pl01-price-coverage.cjs`: rà ngược hàng có đơn vị, đơn giá và thành tiền từ dữ liệu OCR, rồi đối chiếu với index đơn giá.
- `scripts/test-pl01-total-cell.cjs`: chạy bằng Node để kiểm tra cách đọc số tiền bị tách, chữ dấu mộc và các trường hợp phải giữ chờ đối chiếu.
- `HANDOFF.md`: tài liệu bàn giao tiến độ, quyết định kỹ thuật và công việc còn lại giữa các AI Agent.
- `docs/SUPABASE_MIGRATION_PLAN.md`: lộ trình chuyển 8 sheet ẩn sang Supabase (Postgres + Edge Functions), gồm checklist làm tay và 5 phase triển khai.
- `supabase/`: `deploy.js`, Edge Functions (`health`, `calc-contracts-summary`, `calc-tbkqtt`, `calc-hdtcxd`, `calc-plhd`, `_shared/`) và migrations (`0001_init_core_tables.sql`, `0002_seed_bcons_signers.sql`).
- `.agents/`: Antigravity lifecycle hooks (`hooks.json`, `format-hook.js`, `post-edit-hook.js`, `backup-hook.js`, `safety-hook.js`, `session-start-hook.js`, `stop-verify-hook.js`, `hook-utils.js`).
- `.githooks/`: Git hooks (`pre-commit`, `pre-commit.js`) + `.prettierrc.json`, `.prettierignore`.

## 3. Đọc và sửa mã KEN

1. Khi sửa một tính năng hoặc lỗi, đọc module liên quan và file `backend/API_*.js` tương ứng.
2. Nếu chưa có mục trong File Map, tìm theo tên hàm hoặc action rồi cập nhật mục 2 khi cần. Cập nhật mục 2 khi thêm, đổi tên hoặc xóa file của dự án.
3. Khi đổi tên action `doPost`, cập nhật cả `backend/Code.js` và nơi gọi trong `public/js/`.

## 4. Báo kết quả và thao tác dữ liệu

- Báo kết quả sửa KEN ngắn gọn. Chỉ đi vào chi tiết CSS, pixel hoặc nội bộ hàm khi người dùng cần. Tránh đưa deployment ID hoặc liên kết từng dòng mã vào phần báo cáo sửa lỗi thông thường.
- Xác nhận với người dùng trước khi xóa hoặc ghi đè hàng loạt dữ liệu trên Sheets hoặc Drive.

## 5. Commands

- **Frontend:** open `index.html` with VS Code Live Server (or GitHub Pages).
- **Dựng index đơn giá:** `node scripts/build-pl01-price-index.cjs <thư mục index #> <thư mục hồ sơ hoặc danh sách JSON OCR> <thư mục kết quả> [--main-test [tệp đối chiếu OCR]]`. Dùng thư mục hồ sơ để tự tìm JSON OCR trong các thư mục con. Nếu dùng danh sách, ghi một đường dẫn JSON OCR mỗi dòng. Khi dựng lại index DEV đọc MAIN, thêm đường dẫn đến tệp trong `PL01_MAIN_PRICE_OCR_REVIEW_FILE_VIEWER` ở thư mục index DEV để giữ các giá đã đối chiếu. Chỉ áp dụng các dòng đối chiếu có JSON OCR gốc trùng phiên bản.
- **Đối soát đơn giá:** Mỗi lần dựng index xuất `PL01_Price_Audit.json` trong cùng thư mục kết quả. Xem `missingFromPriceIndex` để ưu tiên ứng viên có đủ số liệu và nằm đúng vị trí cột, `priceColumnsToReview` để kiểm tra các ca chưa xác định được cột, `unverifiedPrices` để đọc lại ô OCR, `namesToReview` để kiểm tra tên công tác và `pagesToReview` cho trang thiếu bằng chứng. Báo cáo lưu trang PDF và tọa độ ô nếu xác định được. Các ứng viên trong báo cáo cần được đối chiếu trước khi xác nhận giá.
- **Đối soát đơn vị PL01.** Dò cột ĐVT theo tiêu đề và đọc ô ĐVT thuộc cùng hàng với khối lượng, đơn giá và thành tiền. Chỉ tách chữ hoặc số OCR lẫn vào ô khi tọa độ cho thấy ký tự chồng lấn hoặc thuộc ô kế bên. Giữ hệ số in trong ĐVT như `100 m2` và phân biệt các đơn vị như `hố` với `hộ`. Báo cáo `rowsWithoutComparableUnit` lưu các dòng chưa đọc được ĐVT (`missingUnit`) hoặc OCR có chữ nhưng chưa xác định được ĐVT (`unrecognizedUnit`). `unverifiedPrices` lưu các dòng có ĐVT nhưng chưa xác nhận được giá. Dùng PDF gốc để xác minh ca mơ hồ và ghi kết quả vào tệp đối chiếu gắn với JSON OCR gốc.
- **Quét lại vùng PL01.** Dùng `reviewBox` trong báo cáo khi đã xác định được biên hàng và bốn cột. Xác nhận theo đúng ô in trên PDF, giữ ký hiệu kỹ thuật trong `workContent` khi hai dòng có cùng tên OCR và giá. Phụ lục giảm trừ dùng đơn giá in dương khi khối lượng và thành tiền đều âm và đối chiếu được phép nhân. Khi OCR ghép ghi chú số người vào thành tiền, chỉ đọc phần tiền nếu ký hiệu tiền là token riêng và phép nhân cùng hàng khớp.
- **Khôi phục cột PL01.** Khi OCR mất tiêu đề hoặc ghép cột, chỉ khôi phục vị trí ĐVT, khối lượng và thành tiền nếu nhiều hàng cùng ủng hộ vị trí đó qua nội dung ô và phép nhân. Khi tách ĐVT khỏi khối lượng, vách chia phải nằm trong khoảng trống chung của nhiều hàng. Từng dòng vẫn cần đủ đơn vị và phép đối chiếu riêng trước khi ghi vào chỉ mục giá.
- **Đọc lại token OCR theo cột PL01.** Khi nhiều hàng xác nhận cùng vị trí cột, dùng tọa độ từng token để đọc lại các ô bị OCR gom nhầm. Chỉ xác nhận giá cho dòng đã nhận diện được tên công việc và vị trí ô giá, có đủ ĐVT và phép nhân khớp ngay trên hàng đó. Kiểm tra ngữ cảnh hàng để tránh lấy ghi chú và thông số kỹ thuật làm công việc.
- **Giữ hệ số và tọa độ khi đối chiếu đơn giá PL01.** Giữ hệ số in trong ĐVT, kể cả `10 m`. Nếu OCR làm mất dấu phân nhóm trong thành tiền, chỉ dùng chuỗi giữ nguyên mọi chữ số để đối chiếu phép nhân. Kết quả OCR theo ô có thể lưu tọa độ ô giá để phân biệt các dòng trùng nội dung và giá trên cùng một trang.
- **Tiêu đề cột xuống dòng trong BOQ.** Khi bảng có một cột Đơn giá được ghi rõ, có thể khôi phục nhãn cột từ các dòng tiêu đề liền kề nếu kiểu dữ liệu lặp lại ở nhiều hàng. Lượt đọc này giữ các giá đã xác nhận, dùng cột nội dung công việc, bỏ qua phần diễn giải kỹ thuật và chỉ bổ sung giá khi gắn được với đúng hàng công việc cùng phép đối chiếu số liệu.
- **Theo dõi chất lượng PL01.** `reviewMetrics.pendingPercent` là tỷ lệ ứng viên đã đọc ra giá nhưng còn cần đối chiếu trên tổng số dòng giá đã xác nhận và các ứng viên ấy. Rà thêm `missingFromPriceIndex` để tìm trường hợp có bằng chứng trong OCR mà index bỏ sót. Khi so sánh trước và sau, kiểm tra số dòng giá đã xác nhận có bị mất và chạy trên cùng tập hồ sơ.
- **Kiểm tra ba cột PL01.** Báo cáo `tableWorkContentToReview`, `tablePricesToReview` và `tablePagesToReview` lưu các ca cần kiểm tra nội dung công việc, ĐVT hoặc đơn giá theo vị trí cột. Để xác nhận chênh lệch, mở PDF gốc ở hàng đã ghi trong báo cáo. Khối lượng và thành tiền làm bằng chứng đối chiếu giá. Khi OCR tách hệ số khỏi ký hiệu ĐVT, chỉ ghép nếu chúng sát nhau trên cùng hàng trong ô ĐVT.
- **Đối chiếu bố cục trang PL01.** Chỉ mượn ranh giới cột của trang liền kề cùng kích thước và góc xoay khi đọc lại khớp ít nhất ba dòng khác nhau đã xác nhận trên trang đang xét. Lệnh dựng index DEV có thể nhận thêm `--table-layouts <tệp bố cục>` để đối chiếu ranh giới từ lưới PDF gốc. Bố cục gắn với đúng bản JSON OCR, cần có các dòng chứng minh trên trang. Chỉ bổ sung dòng giá chưa có trong index từ hàng PDF xác định được STT, toàn bộ ô tên công việc và các ô số khớp phép nhân.
- **Deploy backend (DEV):** `node gdp.js` với Node.js 22.13 trở lên. Script đóng gói bộ tính vào thư mục tạm và cập nhật GAS DEV nếu mã thay đổi. Khi dev có sửa `backend/`, tự động chạy lệnh này để test, không cần hỏi.
- **Dữ liệu thử PL01:** `DEV_PL01_DATA_SOURCE` trong `backend/Code.js` đang là `TEST`. DEV dùng TEST cho danh sách hợp đồng, BOQ, chỉ mục PL01 và các tác vụ ghi. Chỉ đổi nguồn đọc khi người dùng yêu cầu.
- **Deploy Supabase Edge Functions:** `npm run deploy:sb` (hoặc `npm run deploy:sb -- <fn-name>` để deploy 1 hàm; thêm `--yes` khi chạy non-interactive).
- **Release `dev` → `main`:** `npm run release` / `npm run rl` (tự chạy trong Terminal; merge `dev` sang `main`, giữ cấu hình Prod, deploy GAS `MAIN`, push GitHub `origin/main` và quay lại `dev`; `rl` tự xác nhận `-y`).
- **Sync giữa các máy:** `npm run sync` / `npm run sy` (tự chạy trong Terminal; đẩy `origin/dev` khi rời máy hoặc kéo `origin/dev` + fast-forward `main` khi sang máy khác; `sy` tự commit nhanh với `-y`; `npm run sr` chạy gộp `sy` rồi `rl`).
- **Format code:** `npm run format` / `npm run format:check` (cần `npm install` để cài Prettier; tự chạy qua `PostToolUse` và Git `pre-commit`).
- **Tests:** none; verify manually in the relevant tab after reload.

## 6. Conventions & Safety

- **Language:** comments, error messages, UI text in Vietnamese; identifiers and API actions in English `camelCase`. Backend functions use suffixes (`_Backend`, `_HD`, `_PL`, `_TB`, `_Viewer`) to avoid GAS global name collisions.
- **Secrets:** `GEMINI_API_KEY`, `VISION_API_KEY`, `SA_CLIENT_EMAIL`, `SA_PRIVATE_KEY`, `SERVER_HMAC_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_EDGE_BASE_URL`, `INTERNAL_API_KEY` (cùng 2 cờ rollback `USE_SUPABASE_DB`, `USE_SUPABASE_CALC`) live in Script Properties / Supabase Secrets. Never hardcode or log them.
- **Bảo trì mốc Giấy ủy quyền (GUQ) BCONS:** Khi có quyết định/GUQ người đại diện mới, chỉ cần `INSERT` thêm 1 dòng vào bảng `public.bcons_signers` trên Supabase (Table Editor hoặc migration mới) thay vì sửa công thức trên Sheets.
- **Data safety:** no bulk delete/overwrite on Sheets (`SO HDTCXD BCONS - NTP`, `Drawing_Log`, `Task_Log`) or Drive without confirmation. **New** backend write functions must use `LockService.getScriptLock()`.
- **Script load order in `index.html` (keep when editing):**
  1. CDN: `flatpickr` → `pdf.min.js` → `pdf-lib.min.js` → `ably.min-2.js`
  2. Core: `JS_Variables.js` (first) → `JS_Utils.js` → `JS_Core_API.js`
  3. Modules: `tab_hd` → `tab_pl` (Core → Actions → Files → Prices) → `tab_tb` → `drawing` (State → Mindmap → Upload → Tasks) → `viewer` (State → Search → PriceGrid → Pipeline → UI)
