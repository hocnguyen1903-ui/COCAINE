# Lộ trình chuyển đổi sang Supabase (Phương án 1 — Hybrid)

> Tài liệu hướng dẫn chi tiết chuyển toàn bộ **8 sheet ẩn** của file `00. THEO DOI SO HOP DONG P.ĐT-HĐ` (`SHEET_ID = 1y73SqPevgBN7s0_uhUhYQoGD1OXDbDgvHHXbLQD1EH0`) sang **Supabase (Postgres + Edge Functions)**, đồng thời giữ nguyên **7 sheet hiển thị** để nhân sự nhập liệu và theo dõi bình thường mà **không cần đồng bộ 2 chiều** và **không phát sinh lệch dữ liệu**.

---

## 1. Tổng quan kiến trúc & Phân loại 15 Sheet

### Sơ đồ luồng xử lý mới

```mermaid
flowchart LR
    Staff["Nhân sự nhập tay trên Google Sheets"] --> Visible["7 Sheet hiển thị (Single Source of Truth)"]
    Web["Web App SPA (index.html + public/)"] -->|"POST {action, data, token}"| GAS["GAS Backend (Worker mỏng)"]
    GAS -->|"1. Đọc/Ghi User, Drawing, Task"| PG["Supabase Postgres (users, drawings, tasks, bcons_signers)"]
    GAS -->|"2. Gửi form input để tính toán"| EF["Supabase Edge Functions (calc-plhd, calc-hdtcxd, calc-tbkqtt, calc-contracts-summary)"]
    EF -->|"Đọc dữ liệu mới nhất (Viewer SA)"| SheetsAPI["Google Sheets API v4"]
    SheetsAPI --> Visible
    EF -->|"Đọc mốc GUQ"| PG
    EF -->|"Trả JSON: placeholders, sectionIds, logRowValues"| GAS
    GAS -->|"3. Replace Docs & ghi 1 dòng vào Sổ"| DocsDrive["Google Docs / Drive + Visible Sheets"]
```

### Bảng phân loại xử lý 15 Sheet

| Nhóm                       | Sheet                                                                                                     | Trạng thái mới | Nơi xử lý / Lưu trữ                                                                                |
| :------------------------- | :-------------------------------------------------------------------------------------------------------- | :------------- | :------------------------------------------------------------------------------------------------- |
| **Sheet ẩn — Dữ liệu App** | `User_Registry` (979×26)                                                                                  | Chuyển sang DB | Bảng `public.users` trên Supabase Postgres                                                         |
| **Sheet ẩn — Dữ liệu App** | `Drawing_Log` (297×26)                                                                                    | Chuyển sang DB | Bảng `public.drawings` trên Supabase Postgres                                                      |
| **Sheet ẩn — Dữ liệu App** | `Task_Log` (62×26)                                                                                        | Chuyển sang DB | Bảng `public.tasks` trên Supabase Postgres                                                         |
| **Sheet ẩn — Tổng hợp**    | `X` (2.302×19)                                                                                            | Bỏ khỏi Sheets | Edge Function `calc-contracts-summary` đọc `SO HDTCXD BCONS - NTP` + `DATABCONS` qua Sheets API v4 |
| **Sheet ẩn — Nháp/Cũ**     | `Y` (1.013×47)                                                                                            | Xóa bỏ         | Không thấy `backend/` tham chiếu; xóa sau khi kiểm tra không có công thức trỏ vào                  |
| **Sheet ẩn — Sheet mồi**   | `TBKQTT` (19×28)                                                                                          | Bỏ khỏi Sheets | Edge Function `calc-tbkqtt` (pure TypeScript)                                                      |
| **Sheet ẩn — Sheet mồi**   | `HDTCXD` (4×67)                                                                                           | Bỏ khỏi Sheets | Edge Function `calc-hdtcxd` (pure TypeScript)                                                      |
| **Sheet ẩn — Sheet mồi**   | `PLHD` (4×81)                                                                                             | Bỏ khỏi Sheets | Edge Function `calc-plhd` + bảng cấu hình `public.bcons_signers`                                   |
| **7 Sheet hiển thị**       | `SO HDTCXD BCONS - NTP`, `SO THONG BAO`, `SO HSMT`, `CHUYEN HO SO`, `DATANTP`, `DATABCONS`, `DATAGOITHAU` | **Giữ nguyên** | Nguồn dữ liệu gốc duy nhất trên Google Sheets                                                      |

> **Tại sao GAS vẫn giữ vai trò worker mỏng cho Docs/Drive?** Tài khoản Google cá nhân không có Shared Drive; nếu Service Account tự copy Google Docs trên Drive cá nhân sẽ gặp lỗi `storageQuotaExceeded`. Để GAS giữ phần `DocumentApp` + ghi 1 dòng vào sổ giúp loại bỏ hoàn toàn rủi ro quota và không cần viết lại logic sửa Docs phức tạp.

---

## 2. PHẦN A — VIỆC BẠN CẦN LÀM TAY TRƯỚC

> Thực hiện **1 lần** các mục **A1 → A4** trước khi bắt đầu Phase 0; mục **A5** thực hiện khi nghiệm thu cuối mỗi Phase.

### A1. Tạo Project Supabase & lưu thông tin kết nối

- [ ] Đăng nhập [Supabase Dashboard](https://supabase.com/dashboard) → **New Project**.
- [ ] Chọn **Region**: `Southeast Asia (Singapore)` (`ap-southeast-1`) để tối ưu độ trễ về Việt Nam và GAS.
- [ ] Đặt Database Password mạnh và lưu lại an toàn.
- [ ] Vào **Project Settings → API** (hoặc **Connect**), copy lưu lại 4 giá trị:
  - `SUPABASE_URL` (`https://<PROJECT_REF>.supabase.co`)
  - `SUPABASE_ANON_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
  - `SUPABASE_PROJECT_REF` (chuỗi ID trong URL project)

### A2. Cài đặt Supabase CLI trên máy Mac (1 lần)

- [ ] Mở Terminal và chạy:
  ```bash
  brew install supabase/tap/supabase
  supabase login
  ```
- [ ] _(Thực hiện sau khi Phase 0 tạo thư mục `supabase/`)_ Link repo với project Supabase:
  ```bash
  supabase link --project-ref <SUPABASE_PROJECT_REF>
  ```

### A3. Bật Google Sheets API & chia sẻ quyền Viewer cho Service Account

- [ ] Vào **Google Cloud Console** của project đang chứa `SA_CLIENT_EMAIL` (đang cấu hình trong GAS Script Properties cho `API_Viewer.js`).
- [ ] Tìm **Google Sheets API** (`sheets.googleapis.com`) → bấm **Enable**.
- [ ] Mở file Google Sheet `00. THEO DOI SO HOP DONG P.ĐT-HĐ` (`1y73SqPevgBN7s0_uhUhYQoGD1OXDbDgvHHXbLQD1EH0`).
- [ ] Bấm **Share (Chia sẻ)** → thêm email của `SA_CLIENT_EMAIL` với quyền **Viewer (Người xem)**.
  > Tuyệt đối **không cần** cấp quyền Editor cho Service Account; Edge Functions chỉ đọc dữ liệu qua Sheets API v4, việc ghi vẫn do GAS thực hiện.

### A4. Khai báo Secrets đồng bộ giữa Supabase và GAS

**1) Trên Supabase Edge Functions Secrets** (Dashboard → **Edge Functions → Secrets**, hoặc dùng CLI `supabase secrets set`):

- [ ] `GOOGLE_SA_CLIENT_EMAIL`: Copy đúng giá trị `SA_CLIENT_EMAIL` từ GAS Script Properties.
- [ ] `GOOGLE_SA_PRIVATE_KEY`: Copy đúng giá trị `SA_PRIVATE_KEY` từ GAS Script Properties (giữ nguyên `\n`).
- [ ] `GOOGLE_SHEET_ID`: `1y73SqPevgBN7s0_uhUhYQoGD1OXDbDgvHHXbLQD1EH0`
- [ ] `INTERNAL_API_KEY`: Tự tạo 1 chuỗi ngẫu nhiên dài tối thiểu 32 ký tự (dùng xác thực header nội bộ `x-internal-key` giữa GAS và Supabase Edge Functions).
- [ ] `SERVER_HMAC_SECRET`: Copy đúng giá trị `SERVER_HMAC_SECRET` từ GAS Script Properties (để giữ nguyên phiên đăng nhập token `BCONS2.*`, user không bị log out khi chuyển phase).

**2) Trên Google Apps Script → Project Settings → Script Properties:**

- [ ] `SUPABASE_URL`: `https://<PROJECT_REF>.supabase.co`
- [ ] `SUPABASE_SERVICE_ROLE_KEY`: Giá trị Service Role Key đã lưu ở bước A1.
- [ ] `SUPABASE_EDGE_BASE_URL`: `https://<PROJECT_REF>.supabase.co/functions/v1`
- [ ] `INTERNAL_API_KEY`: Chuỗi giống hệt bên Supabase Secrets.
- [ ] `USE_SUPABASE_DB`: `false` _(cờ bật/tắt Phase 1 — rollback tức thì)_
- [ ] `USE_SUPABASE_CALC`: `false` _(cờ bật/tắt Phase 2–4 — rollback tức thì)_

### A5. Việc làm tay khi nghiệm thu cuối mỗi Phase

- [ ] **Trước khi bắt đầu Phase 1:** Tạo 1 bản **File → Make a copy** của Google Sheet `00. THEO DOI SO HOP DONG P.ĐT-HĐ` để backup dự phòng.
- [ ] **Trước khi xóa `Y` (Phase 2):** Kiểm tra nhanh trên 7 sheet hiển thị xem có công thức nào tham chiếu `Y!` không.
- [ ] **Cuối mỗi Phase (sau khi Shadow Test 100% và chạy ổn định 3–7 ngày):** Xóa thủ công (hoặc giữ lưu trữ ngoài) các sheet ẩn đã thay thế xong trên Google Sheets:
  - Sau Phase 1: Xóa `User_Registry`, `Drawing_Log`, `Task_Log`
  - Sau Phase 2: Xóa `X`, `Y`
  - Sau Phase 3: Xóa `TBKQTT`, `HDTCXD`
  - Sau Phase 4: Xóa `PLHD`

---

## 3. PHẦN B — LỘ TRÌNH KỸ THUẬT CHI TIẾT (5 PHASE)

### Phase 0 — Khởi tạo `supabase/` & Cầu nối GAS ↔ Supabase

- **Mục tiêu:** Dựng khung thư mục chuẩn, module dùng chung cho Edge Functions, endpoint `/health`, và cầu nối gọi Supabase từ GAS.
- **Files tạo / sửa:**
  - Tạo cấu trúc thư mục:
    - `supabase/config.toml`
    - `supabase/migrations/`
    - `supabase/functions/_shared/google-sheets.ts` (ký JWT RS256 bằng Web Crypto API, lấy OAuth token scope `spreadsheets.readonly`, wrapper `sheetsGet` & `sheetsBatchGet` có cache ngắn trong request)
    - `supabase/functions/_shared/vnd-words.ts` (chuyển logic đọc tiền bằng chữ `numberToVndWords_PL_` sang TypeScript)
    - `supabase/functions/_shared/date-utils.ts` (parse/format `dd/MM/yyyy`, tách năm, tính ngày)
    - `supabase/functions/_shared/auth.ts` (kiểm tra `x-internal-key`)
    - `supabase/functions/health/index.ts` (trả HTTP 200 `{ ok: true, ts }`)
  - Sửa `backend/Code.js`:
    - Thêm `callSupabaseRest_(path, method, payload, query)` và `callEdgeFunction_(fnName, payload)` dùng `UrlFetchApp`.
    - Cập nhật `keepSystemWarm_Trigger()` ping nhẹ `/functions/v1/health` để Free Tier Supabase không tự pause sau 7 ngày không có traffic.
- **Tiêu chí nghiệm thu:**
  - `supabase functions deploy health` thành công.
  - Chạy test trong GAS Editor gọi `callEdgeFunction_("health", {})` trả về `{ ok: true }`.

---

### Phase 1 — Chuyển 3 sheet độc lập (`User_Registry`, `Drawing_Log`, `Task_Log`) sang Postgres

- **Mục tiêu:** Đưa toàn bộ dữ liệu chỉ phục vụ Web App lên Postgres (rủi ro lệch dữ liệu với sheet hiển thị = 0), xóa bỏ nghẽn `LockService` khi sửa/xóa `Task_Log`.
- **Schema SQL (`supabase/migrations/0001_init_core_tables.sql`):**

```sql
-- 1. Quản lý tài khoản (thay User_Registry)
create table if not exists public.users (
  email text primary key,
  name text not null,
  pass_hash text not null,
  status text not null default 'PENDING' check (status in ('ACTIVE', 'PENDING', 'REJECTED', 'LOCKED')),
  role text not null default 'USER' check (role in ('ADMIN', 'USER')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Nhật ký bản vẽ (thay Drawing_Log)
create table if not exists public.drawings (
  file_id text primary key,
  project_code text not null,
  file_name text not null,
  date_label text,
  sort_value text,
  type text,
  branch text,
  dept text,
  url text,
  created_at timestamptz not null default now()
);
create index if not exists idx_drawings_project on public.drawings (project_code, sort_value);

-- 3. Công việc gắn bản vẽ (thay Task_Log)
create table if not exists public.tasks (
  task_id text primary key,
  project_code text not null,
  file_id text not null references public.drawings(file_id) on delete cascade,
  description text not null,
  team text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_tasks_file on public.tasks (file_id, sort_order);
create index if not exists idx_tasks_project on public.tasks (project_code);

-- 4. Bảng mốc người đại diện & GUQ Bên A theo thời gian (chuẩn bị cho Phase 4)
create table if not exists public.bcons_signers (
  id bigserial primary key,
  company_code text not null default 'BCONS',
  effective_from date not null,
  signer_name text not null,
  role_title text not null,
  auth_doc text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_bcons_signers_lookup on public.bcons_signers (company_code, effective_from desc);

-- Bật RLS: khóa toàn bộ truy cập anon từ ngoài, chỉ Service Role / Edge Function thao tác
alter table public.users enable row level security;
alter table public.drawings enable row level security;
alter table public.tasks enable row level security;
alter table public.bcons_signers enable row level security;
```

- **Chi tiết kỹ thuật & Files sửa:**
  - Tạo script migrate 1 lần (`scripts/migrate-phase1.mjs` hoặc hàm GAS chạy 1 lần) đọc toàn bộ `User_Registry`, `Drawing_Log`, `Task_Log` và `upsert` vào Postgres, đối chiếu số dòng 100%.
  - `backend/Code.js`: Khi `USE_SUPABASE_DB === "true"`, chuyển các hàm sau đọc/ghi Postgres:
    - `loginUser`, `registerUser`, `authenticateAndGetName`, `approveUser_InApp`, `rejectUser_InApp`, `changePassword`, `requestPasswordResetOtp`, `resetPasswordWithOtp`, `resetPasswordByCredentials`, `getSystemData` (phần user list).
  - `backend/API_Drawing.js`: Khi `USE_SUPABASE_DB === "true"`, chuyển các hàm:
    - `getMindmapData`, `getProjectDrawingFullData`, `getActiveProjectFolders_Backend` (phần đọc danh sách dự án), `getTasksByFileId`, `getAllTasksByProject`, `batchAddTasksBackend`, `updateTasksOrderBackend`, `deleteDrawingFileAndTasks_Backend`, `syncDrawingsToSheet_Backend`, `renameAndRouteDrawingFile_Backend`.
  - `backend/API_PhuLuc.js`: Kiểm tra tồn tại `fileId` ở `checkScanExists` / `getExistingScanIds` chuyển sang query `public.drawings(file_id)` thay cho `Drawing_Log!B2:B`.
- **Tiêu chí nghiệm thu:**
  - Số bản ghi trên Postgres khớp 100% với 3 sheet.
  - Đăng nhập, duyệt user, tạo/sắp xếp/xóa task và mindmap trên Web hoạt động mượt, nhanh hơn trước.
  - Sau 3–7 ngày ổn định → xóa tay 3 sheet `User_Registry`, `Drawing_Log`, `Task_Log`.

---

### Phase 2 — Bỏ sheet `X` (2.302 dòng `ARRAYFORMULA`) & dọn `Y`

- **Mục tiêu:** Giải phóng file Sheets khỏi 2.302 dòng công thức nặng trên `X` mà vẫn xuất báo cáo Excel tổng hợp chính xác 100%.
- **Chi tiết kỹ thuật:**
  - Tạo Edge Function `supabase/functions/calc-contracts-summary/index.ts`:
    - `batchGet` đọc `SO HDTCXD BCONS - NTP!B4:P` và `DATABCONS!A3:B`.
    - Tái hiện chính xác logic của `X` + `exportToNewSpreadsheet_PL` (`API_PhuLuc.js`):
      - Tách mã HĐ gốc từ `PLxx - <Mã HĐ>` bằng regex `/^PL\d+\s*-\s*(.*)$/i`.
      - Cộng dồn giá trị trước VAT của HĐ gốc + toàn bộ PLHĐ con.
      - Join mã dự án → tên dự án từ `DATABCONS`.
      - Phân nhóm theo `contractsOnly` (`true`/`false`) và lọc theo `filteredA`.
  - Cập nhật `exportToNewSpreadsheet_PL` trong `backend/API_PhuLuc.js`:
    - Khi `USE_SUPABASE_CALC === "true"`, gọi `callEdgeFunction_("calc-contracts-summary", payload)` lấy danh sách dòng đã tổng hợp sẵn để ghi ra Spreadsheet xuất mới (bỏ hẳn `ss.getSheetByName("X")`).
- **Tiêu chí nghiệm thu:**
  - Chạy **Shadow Test** trên 10 mã HĐ (gồm cả HĐ có nhiều PLHĐ, HĐ không có PLHĐ, chế độ `contractsOnly = true/false`) → file Excel mới khớp 100% từng ô tiền và tên dự án với bản đọc từ `X`.
  - Xác nhận không có sheet hiển thị nào tham chiếu `X!` hoặc `Y!` → xóa tay `X` và `Y`.

---

### Phase 3 — Chuyển `TBKQTT` (28 cột) & `HDTCXD` (67 cột) sang Edge Functions

- **Mục tiêu:** Loại bỏ hoàn toàn bước ghi "sheet mồi" và `SpreadsheetApp.flush()` khi xuất Thông báo kết quả trúng thầu và Hợp đồng thi công xây dựng.
- **Chi tiết kỹ thuật:**
  - Tạo `supabase/functions/calc-tbkqtt/index.ts`:
    - Đọc `DATABCONS!A2:W` qua Sheets API v4.
    - Xử lý toàn bộ 28 cột logic của `TBKQTT`: tách mã/tên 3 dự án, tên gói thầu viết hoa/thường, tên 2 nhà thầu, ngày ký từ chuỗi `"ngày dd tháng mm năm yyyy"`, địa điểm Bên A, cờ điều khoản `A`, `B`, `C`, và mảng `logRowValues` ghi vào `SO THONG BAO`.
  - Tạo `supabase/functions/calc-hdtcxd/index.ts`:
    - `batchGet` 3 dải `DATANTP!C3:Q`, `DATABCONS!A2:AB`, `DATAGOITHAU!A3:T`.
    - Xử lý toàn bộ 67 cột logic của `HDTCXD`:
      - Tra cứu nhà thầu theo mã cột D **và fallback mã cũ cột Q** của `DATANTP`, bỏ hậu tố `" (Cũ)"`.
      - Tra cứu Bên A (`DATABCONS!R3:AB`), thông tin dự án & CHT (`DATABCONS!A2:G`), gói thầu & bảo hành (`DATAGOITHAU`).
      - Tính tiền tạm ứng, `numberToVndWords` cho tổng giá trị HĐ và tiền tạm ứng (bao gồm trường hợp dự thảo `"... | Công ty ..."`).
      - Tính đủ 13 mã điều khoản/section Docs: `Phạm vi cv`, `Bảo hành/QT`, `Loại hợp đồng`, `Tạm ứng`, `Thanh toán`, `BHCT`, `BLTU`, `BLHD`, `Tiến độ`, `TKNH`, `PL01`, `SPECIAL`, `GUQ B`.
      - Trả về `{ placeholders, sectionIds, logRowValues }` (18 cột ghi vào `SO HDTCXD BCONS - NTP` khi `!draftContract`).
  - Cập nhật `backend/API_HopDong.js`:
    - `writeToSheetAndExportDoc_TB` và `writeToSheetAndExportDoc_HD`: khi `USE_SUPABASE_CALC === "true"`, gọi Edge Function nhận JSON → nhân bản Google Docs (`DocumentApp`), xóa điều khoản thừa, replace placeholders, và ghi 1 dòng vào sổ hiển thị (không chạm `TBKQTT` / `HDTCXD`, không `SpreadsheetApp.flush()`).
- **Tiêu chí nghiệm thu:**
  - Chạy **Shadow Test** so sánh JSON `placeholders` + `sectionIds` + `logRowValues` từ Edge Function với kết quả đọc từ sheet `TBKQTT` và `HDTCXD` trên ít nhất 5 hồ sơ (HĐ chính thức, HĐ dự thảo, có/không tạm ứng, có/không BLTU/BLHD, TBKQTT 1–3 dự án) → khớp 100%.
  - Chạy thực tế 3–7 ngày ổn định → xóa tay `TBKQTT` và `HDTCXD`.

---

### Phase 4 — Chuyển `PLHD` (81 cột) sang Edge Function & Bảng `bcons_signers`

- **Mục tiêu:** Xóa sheet mồi cuối cùng (`PLHD` — 81 cột công thức phức tạp nhất) và đưa bảng mốc Giấy ủy quyền từ công thức `IFS` cứng thành dữ liệu quản lý được trong Postgres.
- **Chi tiết kỹ thuật:**
  - Tạo migration `supabase/migrations/0002_seed_bcons_signers.sql`:
    - Nạp toàn bộ các mốc ngày ký và Giấy ủy quyền đang hardcode trong `IFS` của sheet `PLHD` (giai đoạn 2022–2026: `NGUYỄN XUÂN LUẬN`, `NGUYỄN VIẾT ĐẠT`, `VƯƠNG HUY THĂNG`, `HỒ KỲ LÂN`) vào bảng `public.bcons_signers`.
  - Tạo `supabase/functions/calc-plhd/index.ts`:
    - `batchGet` `SO HDTCXD BCONS - NTP!B4:M`, `DATANTP!C5:Q`, `DATABCONS!A3:AA` + query `public.bcons_signers`.
    - Gộp luôn logic `computeContractMetrics_PL_` (tính lũy kế giá trị HĐ + PL trước đó, ngày ký HĐ gốc, ngày ký PL gần nhất, tổng tiến độ & số ngày gia hạn, `bpId` 404/410, `bqId`).
    - Sinh đủ 81 cột placeholders:
      - Tách mã dự án, mã nhà thầu (hỗ trợ cả mã cũ cột Q `DATANTP`, loại `" (Cũ)"`).
      - Tra cứu người đại diện Bên A tại 2 thời điểm: thời điểm ký HĐ gốc/PL trước (`AT3:AV3`) và thời điểm ký PL hiện tại (`BB3:BD3`), cùng quy tắc địa chỉ trước/từ ngày `01/07/2025`.
      - Sinh mảng placeholder động `[404PL01..05]` và `[410PL02..10]`.
    - Trả về `{ placeholders, sectionIds, dynamicTags, logRowValues }`.
  - Cập nhật `backend/API_PhuLuc.js`:
    - `writeToSheetAndExportDoc_PL`: khi `USE_SUPABASE_CALC === "true"`, gọi `calc-plhd` → nhân bản Google Docs, xử lý `sectionIds` & replace placeholders, ghi 1 dòng vào `SO HDTCXD BCONS - NTP` (bỏ `ss.getSheetByName("PLHD")` và `SpreadsheetApp.flush()`).
- **Tiêu chí nghiệm thu:**
  - Chạy **Shadow Test** tối thiểu 5 kịch bản thực tế:
    1. PL01 có phát sinh giá trị
    2. PL02+ chỉ gia hạn tiến độ (không phát sinh giá trị)
    3. PL có ngày ký đổi người đại diện / GUQ Bên A so với HĐ gốc
    4. Nhà thầu dùng mã cũ ở cột Q `DATANTP`
    5. PL khác công ty Bên A (`SBCONS` / `NKP`) hoặc có địa chỉ trước `01/07/2025`
  - Khớp 100% từng placeholder và dòng ghi sổ → chạy thực tế 3–7 ngày → xóa tay `PLHD`.

---

### Phase 5 — Đóng gói vận hành & Dọn dẹp

- **Mục tiêu:** Chuẩn hóa quy trình deploy, cập nhật tài liệu vận hành và dọn code legacy.
- **Công việc:**
  - Thêm script deploy Supabase vào `package.json` (ví dụ `npm run deploy:sb` chạy `supabase functions deploy`).
  - Cập nhật `AGENTS.md`:
    - Bổ sung cấu trúc thư mục `supabase/` vào Section 2.
    - Ghi chú cách cập nhật mốc Giấy ủy quyền mới vào bảng `bcons_signers` (thay vì sửa công thức trên Sheet).
  - Sau khi toàn bộ 5 phase chạy ổn định tối thiểu 2 tuần, dọn bỏ code fallback cũ & feature flags không còn dùng trong `backend/`.

---

## 4. PHẦN C — CHIẾN LƯỢC SHADOW TEST & ROLLBACK

1. **Nguyên tắc an toàn tuyệt đối (Shadow Test):**
   - Trong Phase 2, 3, 4: luôn viết 1 endpoint/hàm kiểm thử tạm so sánh **giá trị từ sheet cũ** vs **JSON từ Supabase Edge Function** trên chính dữ liệu thật (chỉ đọc, không tạo file Docs thừa) cho tới khi sai khác = 0%.
   - Tuyệt đối **không xóa** bất kỳ sheet ẩn nào trên Google Sheets trước khi đã chạy thực tế ổn định ít nhất 3–7 ngày.
2. **Rollback trong 5 giây:**
   - Khi có bất kỳ sự cố nào sau khi bật Phase mới, vào **GAS → Project Settings → Script Properties**:
     - Đổi `USE_SUPABASE_DB` → `false` (quay về `User_Registry`, `Drawing_Log`, `Task_Log`)
     - Hoặc đổi `USE_SUPABASE_CALC` → `false` (quay về `X`, `TBKQTT`, `HDTCXD`, `PLHD`)
   - Không cần deploy lại code vẫn quay về luồng cũ ngay lập tức (miễn là chưa xóa sheet ẩn trên Google Sheets).
3. **Gợi ý câu lệnh để tiếp tục ở các phiên làm việc sau:**
   - Sau khi làm xong **Phần A (A1–A4)**, chỉ cần nhắn:
     - `"Làm xong Phần A rồi, triển khai Phase 0 theo docs/SUPABASE_MIGRATION_PLAN.md"`
     - Tiếp theo lần lượt: `"Triển khai Phase 1..."`, `"Triển khai Phase 2..."`, `"Triển khai Phase 3..."`, `"Triển khai Phase 4..."`, `"Triển khai Phase 5..."`.

---

## 5. TRẠNG THÁI TRIỂN KHAI & CHECKLIST RELEASE LÊN `main` (PROD)

- **Tiến độ đã hoàn thành (trên nhánh `dev` + project Supabase `KEN`):**
  - [x] **Phase 0:** Khởi tạo `supabase/`, `_shared/`, `health`, `backend/API_Supabase.js`, keep-warm trong `Code.js`.
  - [x] **Phase 1:** Tạo 4 bảng Postgres (`users`, `drawings`, `tasks`, `bcons_signers`), migrate 100% (18 users, 61 drawings, 61 tasks), bật `USE_SUPABASE_DB=true` trên DEV.
  - [x] **Phase 2:** Edge Function `calc-contracts-summary` thay thế sheet `X` (Shadow Test khớp 1.751/1.751 dòng, `mismatchCount: 0`).
  - [x] **Phase 3:** Edge Functions `calc-tbkqtt` & `calc-hdtcxd` thay thế sheet `TBKQTT` & `HDTCXD` (Shadow Test khớp 27/27 cột TBKQTT và 67/67 cột HDTCXD, `mismatchCount: 0`).
  - [x] **Phase 4:** Seed `bcons_signers` + Edge Function `calc-plhd` thay thế sheet `PLHD` + tự điền `[404PLxx]`/`[410PLxx]` + sửa typo `[410PL09]` trên template Docs (Shadow Test khớp 68/68 cột, `mismatchCount: 0`).
  - [x] **Phase 5:** Script `npm run deploy:sb`, cập nhật `AGENTS.md` & checklist vận hành.

### Checklist làm tay khi Release lên Production (`main`)

1. [ ] Mở **GAS MAIN (Production) → Project Settings → Script Properties**, thêm đủ 6 biến giống DEV:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_EDGE_BASE_URL`, `INTERNAL_API_KEY`
   - `USE_SUPABASE_DB` = `true`
   - `USE_SUPABASE_CALC` = `true`
2. [ ] Commit sạch thay đổi trên nhánh `dev` rồi chạy lệnh release trong Terminal:
   ```zsh
   npm run release
   ```
3. [ ] Test nhanh trên Production: đăng nhập, tab Drawing, xuất thử dự thảo HĐTCXD / PLHĐ / TBKQTT, xuất Excel.
4. [ ] Sau **3–7 ngày chạy ổn định** (không cần rollback), xóa tay 8 sheet ẩn trên Google Sheet `00. THEO DOI SO HOP DONG P.ĐT-HĐ`:
   - `User_Registry`, `Drawing_Log`, `Task_Log`, `X`, `Y`, `TBKQTT`, `HDTCXD`, `PLHD`.
5. [ ] _(Tùy chọn sau 2 tuần)_ Dọn bỏ nhánh code fallback cũ (`!isSupabaseDbEnabled_()`, `!isSupabaseCalcEnabled_()`) cùng các hàm `migratePhase1ToSupabase`, `testPhase*ShadowCompare` trong `backend/`.

### Ghi chú bảo trì: Thêm mốc Giấy ủy quyền (GUQ) mới cho BCONS

Khi công ty có Giấy ủy quyền / người đại diện mới, chỉ cần chạy câu lệnh SQL sau trong **Supabase Dashboard → SQL Editor** (hoặc thêm dòng qua **Table Editor → `bcons_signers`**):

```sql
insert into public.bcons_signers (company_code, effective_from, signer_name, role_title, auth_doc)
values ('BCONS', '2027-01-01', 'HỌ TÊN IN HOA', 'Chức vụ', 'Số/UQ-BCONS ngày dd/mm/yyyy');
```
