# DECISIONS — KEN (Bcons Contract & Drawing Management Web App)

Các quyết định kỹ thuật quan trọng đã được thống nhất và xác minh trong `D:\Projects\COCAINE`. Không tự ý đảo ngược các quyết định đã phê duyệt.

## 1. Tách riêng chỉ mục tìm kiếm `#` và chỉ mục đơn giá PL01

- **Quyết định**: Giữ nguyên `Index_PL01_<YEAR>.json` cho tìm kiếm `#`; lưu chỉ mục đơn giá tại `Index_PL01_Price_<YEAR>[_MAIN_TEST]_v<N>.json` gắn với hằng số `PL01_PRICE_RULE_VERSION_VIEWER` (hiện tại `31`).
- **Lý do**: Cho phép nâng cấp quy tắc trích xuất đơn giá và tải dữ liệu đơn giá theo nhu cầu khi mở bảng **SO SÁNH ĐƠN GIÁ** mà không làm sai lệch hoặc nặng chỉ mục tìm kiếm `#`.
- **Phương án đã loại bỏ**: Nhúng bảng đơn giá trực tiếp vào `Index_PL01_<YEAR>.json`.

## 2. Gỡ bỏ logic tổng hợp giá mục cha–con trên PL01

- **Quyết định**: Chỉ đưa vào chỉ mục tổng hợp đơn giá các đầu mục có đơn giá in trên BOQ với đủ `workContent` + `ĐVT` hợp lệ + đối chiếu `khối lượng × đơn giá ≈ thành tiền` trên cùng hàng. Không tính/cộng giá cho mục cha thiếu đơn giá.
- **Lý do**: Tránh suy diễn đơn giá không có trên phụ lục hợp đồng gốc và giữ bảng so sánh chính xác theo dữ liệu in.
- **Phương án đã loại bỏ**: Tự động cộng gộp đơn giá các mục con lên mục cha.

## 3. Áp dụng quy tắc trích xuất tổng quát và sidecar đối chiếu OCR gắn hash

- **Quyết định**: Mọi cải tiến đọc bảng BOQ phải dùng quy tắc tổng quát (như Fallback dải tiêu đề nhiều dòng, chẻ tiêu đề gộp, tách nhiễu cột kế bên), tuyệt đối không hardcode theo số hợp đồng hoặc tên công việc riêng lẻ. Các trường hợp bản scan OCR thiếu/mờ token nhưng có chữ rõ trên PDF gốc được đối chiếu trực tiếp và lưu trong `Index_PL01_Price_OCR_MAIN_TEST_v12.json` gắn `jsonId` + `manifestHash`.
- **Ràng buộc**: Bảo toàn các dòng đã xác nhận (`lost === 0`) và giữ 0 sai khác trên chỉ mục tìm kiếm `#`.
- **Phương án đã loại bỏ**: Ngoại lệ hardcode theo từng hợp đồng hoặc suy đoán ĐVT khi bản in PDF gốc để trống.

## 4. Nguồn đọc thử nghiệm DEV (`DEV_PL01_DATA_SOURCE = "MAIN"`)

- **Quyết định**: Trên môi trường DEV, `DEV_PL01_DATA_SOURCE` trong `backend/Code.js` đặt là `"MAIN"` để đọc danh sách hợp đồng và BOQ từ dữ liệu MAIN khi kiểm thử; mọi thao tác ghi vẫn hướng về TEST.
- **Ràng buộc**: Chỉ chuyển lại `"TEST"` hoặc release lên Production (`npm run release`) khi người dùng yêu cầu/phê duyệt.

## 5. Bảo trì mốc Giấy ủy quyền (GUQ) BCONS và an toàn dữ liệu ghi

- **Quyết định**: Bảo trì người đại diện theo GUQ bằng cách `INSERT` thêm dòng mới vào bảng `public.bcons_signers` trên Supabase; mọi hàm ghi backend mới phải dùng `LockService.getScriptLock()`.
- **Ràng buộc**: Không sửa công thức trên Sheets để cập nhật GUQ; không xóa/ghi đè hàng loạt trên Sheets hoặc Drive khi chưa có xác nhận.
- **Phương án đã loại bỏ**: Cập nhật thủ công công thức trực tiếp trên Google Sheets.

## 6. Đưa toàn bộ cơ chế xử lý lỗi chính tả / ngữ cảnh OCR vào `Dictionary.json`

- **Quyết định**: Chuyển toàn bộ bảng sửa lỗi từ đơn (`word_fixes`), cụm bảo vệ (`guard_phrases`, `protected_multi_words`), tiền tố dễ nhầm (`confused_prefixes`), từ khóa chỉ khớp có dấu (`accent_only_synonyms`), quy tắc sửa theo ngữ cảnh (`context_fixes`) và quy tắc tên đơn giá (`price_phrase_fixes`, `price_context_fixes`) ra khỏi `public/js/modules/viewer/JS_Viewer_State.js`, lưu thành mục riêng `ocr_display` trong `Dictionary.json`.
- **Lý do**: Giữ toàn bộ cấu hình từ vựng và sửa lỗi OCR tập trung trong `Dictionary.json` (không hardcode danh sách từ trong JS), đồng thời tách biệt với `manual_synonyms` để tìm kiếm `#` (nhất là tìm không dấu) không gán đồng nghĩa sai giữa các cặp phụ thuộc ngữ cảnh (`dây`↔`dày`, `của`↔`cửa`, `tắm`↔`tấm`, `cảnh`↔`cánh`).
- **Ràng buộc**: Nâng `PL01_DICT_STORAGE_KEY` lên `bcons_pl01_dictionary_v2` để không dùng nhầm cache cũ thiếu `ocr_display`.
- **Phương án đã loại bỏ**: Gộp các từ sai chính tả phụ thuộc ngữ cảnh vào `manual_synonyms` hoặc giữ danh sách hardcode trong `JS_Viewer_State.js`.

## 7. Không hiển thị thông báo đối chiếu PL01 sau khi upload/số hóa

- **Quyết định**: Không hiện toast cảnh báo trang thiếu ĐVT/đơn giá sau khi upload hoặc số hóa file scan. Dòng đọc rõ và khớp phép nhân vẫn vào bảng **SO SÁNH ĐƠN GIÁ**; dòng mờ/thiếu ĐVT (`verified: false`) tự bỏ qua khỏi thống kê (chấp nhận ngưỡng sai số `< 2%`).
- **Lý do**: Tránh làm gián đoạn luồng upload/số hóa của người dùng.
- **Phương án đã loại bỏ**: Hiện toast liệt kê số trang cần đối chiếu ĐVT/đơn giá mỗi lần lưu bản số hóa.
