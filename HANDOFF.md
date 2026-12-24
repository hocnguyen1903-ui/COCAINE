# HANDOFF — KEN (Bcons Contract & Drawing Management Web App)

- **Project root**: `D:\Projects\COCAINE` (nhánh `dev`, có 3 file chưa commit)
- **Thời điểm cập nhật**: `2026-12-23 14:39 +07:00`
- **Agent thực hiện**: Gemini (Antigravity IDE)

## Mục tiêu hiện tại

Hoàn tất benchmark OCR **14 trang** (`D:\OCR_Benchmark\TEST OCR_FULL`, 3 hợp đồng khác cấu trúc cột) so sánh **KEN** với 5 công cụ OCR/PDF/AI phổ biến, đồng thời bổ sung các cơ chế xử lý/tìm kiếm an toàn cho KEN (không hardcode từ khóa).

## Công việc đã hoàn thành

### 1. Cải tiến an toàn trong `COCAINE` (chưa commit)

- **`Dictionary.json`**: thêm `"shca": "shcđ"` và `"we": "wc"` vào cả `ocr_display.word_fixes` và `manual_synonyms`.
- **`public/js/modules/viewer/JS_Viewer_Search.js`**:
  - Đọc tương đương không dấu hai chiều từ `ocr_display.word_fixes` (`getDictWordFixEquivMap` / `isDictWordFixMatch`).
  - Gộp cặp nét dọc `[Iil1]` cho mã/quy cách có chữ số (`isVerticalGlyphPairMatch`, độ dài `≥ 4`).
  - **Cơ chế A (`isSplitCodePairMatch`)**: ghép 2 token mã chữ–số liền kề bị OCR chèn khoảng trắng (kiểu `W A07` ↔ `WA07`), highlight cả 2 token.
  - **Cơ chế C (`isSlashMisreadSeparator`)**: bỏ qua duy nhất 1 token vạch đơn `1`/`i`/`|`/`\` khi kẹp giữa 2 từ chữ không chứa số (`len ≥ 2`), ví dụ `4 cái 1 bộ` ↔ `4 cái / bộ`, `TIỆN ÍCH I CHI PHÍ` ↔ `TIỆN ÍCH / CHI PHÍ`.
  - Giữ khớp chính xác xếp trước; toàn bộ khớp tương đương (`ocrEquivMatches`) xếp sau.
- **`backend/API_Viewer.js`**:
  - **Cơ chế B (`filterVisionBleedThroughWords_Viewer_`)**: lọc bóng chữ xuyên giấy mặt sau khi thỏa đồng thời 3 điều kiện (`h ≥ 1.8 × medH`, chồng lấn `≥ 50%` lên chữ bình thường, `conf < 0.78`). Đã push & deploy GAS DEV (`@100`).

### 2. Benchmark OCR toàn tập 14 trang (`D:\OCR_Benchmark\TEST OCR_FULL`)

- Tách riêng hoàn toàn khỏi pilot 3 trang cũ (`D:\OCR_Benchmark\`).
- Dựng `source_manifest.json` và `ground_truth/gt_full.json` từ `1.xlsx` (`PL01`, 7 cột), `2.xlsx` (`TDT`, 9 cột), `3.xlsx` (`42NSX_PL01_TPH`, 8 cột); khớp lưới OpenCV **14/14 trang** (`512` dòng, `494` ô Hạng mục, `1.014` số liệu bảng, `12.489` từ — gồm từ + cụm số sau khi bỏ dấu câu).
- Chạy và nạp đủ **6/6 công cụ**: Gemini 3.5 Flash Lite, Tesseract OCR (`v5.5.6`), PaddleOCR (`lang=vi, PP-OCRv5, CPU`), Google Document AI (`Document OCR us`), ABBYY FineReader 16 (`16.2026.6.3`), KEN (ghép P01–P03 từ `[Số hóa] phần còn lại.json` + P04–P14 từ `[Số hóa] ASD_278_2026_dsadsadasd_CCC.json`).
- Hoàn thiện `scripts/score_full.py` & `scripts/generate_full_charts.py`, tuân thủ 5 quy tắc biểu đồ (Tiêu chí 1, 2, 4 đều tính **TB 50/50 từ + cụm ô**; ghi tổng `12.489 từ`; đường biểu đồ mảnh bằng nhau, legend 1 hàng, điểm `N/A` kéo về `0%`).
- Kết quả cuối cùng (`reports/summary_full.json`, `reports/summary_full.csv`, `charts/00_bang_diem_tong_hop.{png,svg}`, `charts/01_do_chinh_xac_theo_do_phuc_tap.{png,svg}`):
  - **KEN** (`HocnkOCR + PriceGrid + v44`): **C1 `99.1%`** (`99.8%` · `98.4%`) | **C2 `93.4%`** (`98.9%` · `87.9%`) | **C3 `100.0%`** (`1.014/1.014`) | **C4 `99.2%`** (`99.9%` · `98.4%`).
  - **Google Document AI**: C1 `98.8%` | C2 `92.8%` | C3 `97.5%` | C4 `98.8%`.
  - **Gemini 3.5 Flash Lite**: C1 `98.0%` | C2 `91.1%` | C3 `99.7%` | C4 `N/A`.
  - **ABBYY FineReader 16**: C1 `N/A` | C2 `62.0%` | C3 `99.3%` | C4 `60.5%` (có dấu).
  - **Tesseract OCR**: C1 `68.8%` | C2 `49.8%` | C3 `80.9%` | C4 `71.3%`.
  - **PaddleOCR**: C1 `40.4%` | C2 `35.0%` | C3 `99.6%` | C4 `35.2%`.

## Công việc đang xử lý

- Không có tác vụ nền đang chạy.

## Các file đã thay đổi

- **`D:\Projects\COCAINE` (chưa commit, nhánh `dev`)**:
  - `Dictionary.json` (`+8/-0`)
  - `backend/API_Viewer.js` (`+41/-0`)
  - `public/js/modules/viewer/JS_Viewer_Search.js` (`+258/-13`)
  - `HANDOFF.md` (cập nhật theo lệnh `cập nhật handoff`)
- **`D:\OCR_Benchmark\TEST OCR_FULL` (ngoài repo Git)**:
  - `source_manifest.json`, `ground_truth/gt_full.json`, `raw_outputs/{tesseract,paddleocr,gemini,document_ai,abbyy,ken_full}/`, `reports/{summary_full.json,summary_full.csv,highlight_word_phrase_full.json}`, `charts/{00_bang_diem_tong_hop,01_do_chinh_xac_theo_do_phuc_tap}.{png,svg}`, `scripts/{build_manifest,run_local_ocr,build_full_ground_truth,ingest_full_external,score_full,generate_full_charts}.py`.

## Kết quả kiểm thử đã xác minh

- `node --check` trên `JS_Viewer_Search.js` và `API_Viewer.js`: **Đạt**.
- `node gdp.js`: Đã push và deploy backend GAS DEV **`@100`** thành công.
- `score_full.py` & `generate_full_charts.py`: Chạy thành công trên **6/6 công cụ**, đã mở kiểm tra trực quan PNG cả `00_bang_diem_tong_hop.png` và `01_do_chinh_xac_theo_do_phuc_tap.png`.
- Đối chiếu ảnh cắt PDF gốc cho toàn bộ 12 ô sai C4 cũ của KEN (`ground_truth/_ken_c4_misses/`): 100% là lỗi OCR gốc, không có lỗi Ground Truth Excel.

## Vấn đề tồn đọng

- **Cơ chế B (`filterVisionBleedThroughWords_Viewer_`)** chưa được chấm lại trên dữ liệu `conf` thật vì file `[Số hóa] *.json` cũ không lưu `conf` (đã không cộng khống ô `P08 R028` trong benchmark).
- **Quy tắc `"we": "wc"`** trong `Dictionary.json`: an toàn trên toàn bộ 17 trang test (0 từ tiếng Anh `"we"`), nhưng cần lưu ý nếu sau này có hợp đồng song ngữ Anh–Việt.
- **Số hóa PDF ghép nhiều phụ lục trên KEN**: `scanAppendixWithVision` dừng ở mốc `"PHỤ LỤC HỢP ĐỒNG SỐ 01"` cuối cùng (`appendixStartPage = 13`) và chế độ DEV chỉ OCR thân hợp đồng từ trang 4 trở đi (`pageNum > 3`).
- Tồn đọng từ đợt `v31` trước (chưa đụng trong phiên này): `DEV_PL01_DATA_SOURCE` trong `backend/Code.js`, `139` dòng chưa xác nhận (`1,92%`) trên sidecar MAIN_TEST.

## Bước tiếp theo

1. _(Tùy chọn)_ Số hóa lại riêng trang 8 trên DEV (`@100`) để kiểm chứng thực tế cơ chế B (`filterVisionBleedThroughWords_Viewer_`) với dữ liệu `conf`.
2. _(Tùy chọn)_ Khóa Ground Truth (`TEST OCR_FULL/ground_truth/gt_full.json`) và cập nhật báo cáo tổng kết trong `D:\OCR_Benchmark\`.
3. Khi người dùng cho phép, review `git diff` rồi commit/sync `dev` (`Dictionary.json`, `backend/API_Viewer.js`, `public/js/modules/viewer/JS_Viewer_Search.js`, `HANDOFF.md`) và release lên `main`.
