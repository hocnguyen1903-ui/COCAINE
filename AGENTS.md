# KEN — Bcons Contract & Drawing Management Web App

## 1. Architecture

- **Frontend:** Vanilla HTML/CSS/JS SPA (`index.html` + `public/`), hosted on GitHub Pages. Calls backend via `fetch()` POST `{action, data, token}` to the Google Apps Script Web App (`doPost`). API URL is in `public/js/core/JS_Variables.js`.
- **Backend:** Google Apps Script (`backend/`), synced with `clasp`. Data in Google Sheets (`SHEET_ID`) and Drive (`MASTER_FOLDER_ID`, `ROOT_FOLDER_ID`, `EXPORT_FOLDER_ID`).
- **Supabase:** Postgres (`users`, `drawings`, `tasks`, `bcons_signers`) và Edge Functions (`health`, `calc-contracts-summary`, `calc-tbkqtt`, `calc-hdtcxd`, `calc-plhd`) đọc trực tiếp 7 sheet hiển thị qua Google Sheets API v4 (Service Account Viewer).
- **CDN libs:** PDF.js, `pdf-lib`, Flatpickr, Bootstrap Icons, Ably Realtime, Cytoscape.

## 2. File Map (read the relevant file directly; do NOT scan the repo)

- `index.html`: 5 tabs (`tab-about`, `tab-hdtcxd`, `tab-plhd`, `tab-tbkq`, `tab-drawing`), modals, right dock preview (`#pl-dock-preview-panel`).
- `Dictionary.json`: PL01 `#` search config (`scoring_config`, `manual_synonyms`, `auto_extracted`).
- `backend/`
  - `Code.js`: `doPost(e)` router, HMAC session auth (`BCONS2.*`), users (`User_Registry`), `getSystemData()`, Ably.
  - `API_Drawing.js`: mindmap (`Drawing_Log`), tasks (`Task_Log`), chunked Drive upload, OCR + Gemini extraction (`extractDataFromImages`).
  - `API_HopDong.js`: export contract (`HDTCXD`) and bid result notice (`TBKQTT`) as Google Docs.
  - `API_PhuLuc.js`: export appendix (`PLHD`), edit/delete rows in `SO HDTCXD BCONS - NTP`, `exportToNewSpreadsheet_PL`, scan PDF upload/delete/overwrite.
  - `API_Supabase.js`: cầu nối GAS ↔ Supabase (`callSupabaseRest_`, `callEdgeFunction_`, `testSupabaseConnection`).
  - `API_Viewer.js`: digitized JSON cache (`[Số hóa] *.json`), Vision OCR batch, GZIP search index `Index_PL01_<YEAR>.json`.
- `public/js/core/`: `JS_Variables.js` (globals, state, API URL), `JS_Utils.js` (format, toast, tooltip, keyboard nav), `JS_Core_API.js` (fetch wrapper, token).
- `public/js/modules/`
  - `tab_hd/JS_Tab_HD.js` (`CONTRACT`)
  - `tab_pl/JS_Tab_PL_{Core,Actions,Files}.js` (`EXTENSIONS`: list, context menu, handover, scan files)
  - `tab_tb/JS_Tab_TB.js` (`NOTICES`)
  - `drawing/JS_Drawing_{State,Mindmap,Upload,Tasks}.js` (`DRAWING`)
  - `viewer/JS_Viewer_{State,Search,Pipeline,UI}.js`: PDF reader, invisible text layer, AI search, PL01 page jump.
- `public/css/`: `core/` (`CSS_Base`, `CSS_Forms`, `CSS_Components`, `CSS_Theme_Light`), `modules/` (`CSS_Tab_PL`, `CSS_Viewer`, `CSS_Drawing`).
- `gdp.js`, `release.js`, `sync.js`: clasp push/deploy, release (`npm run release`), và sync (`npm run sync`).
- `docs/SUPABASE_MIGRATION_PLAN.md`: lộ trình chuyển 8 sheet ẩn sang Supabase (Postgres + Edge Functions), gồm checklist làm tay và 5 phase triển khai.
- `supabase/`: `deploy.js`, Edge Functions (`health`, `calc-contracts-summary`, `calc-tbkqtt`, `calc-hdtcxd`, `calc-plhd`, `_shared/`) và migrations (`0001_init_core_tables.sql`, `0002_seed_bcons_signers.sql`).
- `.agents/`: Antigravity lifecycle hooks (`hooks.json`, `format-hook.js`, `post-edit-hook.js`, `backup-hook.js`, `safety-hook.js`, `session-start-hook.js`, `stop-verify-hook.js`, `hook-utils.js`).
- `.githooks/`: Git hooks (`pre-commit`, `pre-commit.js`) + `.prettierrc.json`, `.prettierignore`.

## 3. Token-Saving Rules (MANDATORY)

1. Never read dump/backup files (e.g. `dump_du_lieu.txt`) or `node_modules/`.
2. For a feature/bugfix, read only that module's files + its matching `backend/API_*.js`.
3. For long files, use targeted `grep` or line ranges instead of reading the whole file.
4. If something is not in the File Map, use targeted `grep` by function/action name, then update Section 2.
5. When adding/renaming/deleting files, update Section 2.
6. Do not rename a `doPost` action without updating both `backend/Code.js` and `public/js/`.

## 4. Response Style (MANDATORY)

- Reply to the user in Vietnamese; keep code identifiers in English.
- Sửa code/báo kết quả: tối đa 1–4 dòng, không preamble, không recap, không closing fluff. Không trích dẫn deployment ID hay link dẫn file/dòng code; sau khi sửa chỉ nêu ngắn gọn đã khắc phục/làm được gì (hoặc lỗi gì nếu thất bại).
- Không liệt kê chi tiết CSS/pixel/code từng dòng/internals của function, trừ khi user yêu cầu.
- User hỏi giải thích ("tại sao/như thế nào"): trả lời đủ ý nhưng vẫn súc tích, không lan man.
- Nhiều phương án: ghi phương án đề xuất trước, đánh dấu "(Recommended)"; mỗi phương án 1 dòng + trade-off ngắn.
- Chỉ hỏi khi bị chặn; còn lại nêu giả định rồi làm.
- Gặp lỗi hoặc không verify được: nói thẳng 1 dòng (lỗi gì / chưa kiểm tra gì), không đoán, không im lặng.
- Thao tác nguy hiểm (xóa/ghi đè hàng loạt Sheets/Drive): hỏi xác nhận 1 dòng, chờ user trả lời có/không.

## 5. Commands

- **Frontend:** open `index.html` with VS Code Live Server (or GitHub Pages).
- **Deploy backend (DEV):** `node gdp.js` (runs `npx clasp push`; updates the fixed DEV deployment only if code changed). Khi dev có sửa `backend/`, tự động chạy `node gdp.js` lên GAS DEV để test, không cần hỏi.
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
  3. Modules: `tab_hd` → `tab_pl` (Core → Actions → Files) → `tab_tb` → `drawing` (State → Mindmap → Upload → Tasks) → `viewer` (State → Search → Pipeline → UI)
