# DECISIONS — KEN (Bcons Contract & Drawing Management Web App)

Các quyết định kỹ thuật quan trọng đã được thống nhất và xác minh trong `D:\Projects\COCAINE`. Không tự ý đảo ngược các quyết định đã phê duyệt.

## 1. Tách riêng chỉ mục tìm kiếm `#` và chỉ mục đơn giá PL01

- **Quyết định**: Giữ nguyên `Index_PL01_<YEAR>.json` cho tìm kiếm `#`; lưu chỉ mục đơn giá tại `Index_PL01_Price_<YEAR>[_MAIN_TEST]_v<N>.json` gắn với hằng số `PL01_PRICE_RULE_VERSION_VIEWER` (hiện tại `35`).
- **Lý do**: Cho phép nâng cấp quy tắc trích xuất đơn giá và tải dữ liệu đơn giá theo nhu cầu khi mở bảng **SO SÁNH ĐƠN GIÁ** mà không làm sai lệch hoặc nặng chỉ mục tìm kiếm `#`.
- **Phương án đã loại bỏ**: Nhúng bảng đơn giá trực tiếp vào `Index_PL01_<YEAR>.json`.

## 2. Gỡ bỏ logic tổng hợp giá mục cha–con trên PL01

- **Quyết định**: Chỉ đưa vào chỉ mục tổng hợp đơn giá các đầu mục có đơn giá in trên BOQ với đủ `workContent` + `ĐVT` hợp lệ + đối chiếu `khối lượng × đơn giá ≈ thành tiền` trên cùng hàng. Không tính/cộng giá cho mục cha thiếu đơn giá.
- **Lý do**: Tránh suy diễn đơn giá không có trên phụ lục hợp đồng gốc và giữ bảng so sánh chính xác theo dữ liệu in.
- **Phương án đã loại bỏ**: Tự động cộng gộp đơn giá các mục con lên mục cha.

## 3. Áp dụng quy tắc trích xuất tổng quát và sidecar đối chiếu OCR gắn hash

- **Quyết định**: Mọi cải tiến đọc bảng BOQ phải dùng quy tắc tổng quát (như Fallback dải tiêu đề nhiều dòng, chẻ tiêu đề gộp, tách nhiễu cột kế bên), tuyệt đối không hardcode theo số hợp đồng hoặc tên công việc riêng lẻ. Các trường hợp bản scan OCR thiếu/mờ token nhưng có chữ rõ trên PDF gốc được đối chiếu trực tiếp và lưu trong `Index_PL01_Price_OCR_MAIN_TEST_v14.json` gắn `jsonId` + `manifestHash`.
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

## 8. Nhận diện dải tiêu đề có hai cột tổng trong bảng đơn giá

- **Quyết định**: Khi lượt dò một dòng không tìm được tiêu đề, bộ đọc đơn giá và báo cáo đối soát dùng chung lượt dò nhiều dòng. Chỉ khôi phục bố cục nếu vị trí cột công việc, ĐVT, khối lượng, tổng đơn giá và tổng thành tiền tách rõ. Cả hai cột tổng phải thuộc đúng nhóm trên dải tiêu đề.
- **Lý do**: Một hàng chữ có thể ghi nhóm Đơn giá và Thành tiền, còn hàng ngay dưới ghi từng giá thành phần và nhãn Tổng cộng. Lượt đọc cần xác định được tổng đơn giá in trên BOQ.
- **Phương án đã loại bỏ**: Bật lượt đọc tiêu đề xuống dòng cho mọi bố cục ngay, vì phép nhân đúng vẫn có thể xác nhận nhầm một đoạn giữa ô nội dung nhiều dòng làm tên công việc.

## 9. Đối chiếu toàn bộ ô công việc theo đường kẻ hàng

- **Quyết định**: Khi hồ sơ có lưới PDF đã xác minh, báo cáo đọc toàn bộ chữ trong ô công việc giữa hai đường kẻ ngang và lấy các ô số, ĐVT trong cùng hàng. Dữ liệu bổ sung gắn với bản OCR gốc qua tệp đối chiếu. Giá dương của phụ lục giảm vẫn dùng khi cả khối lượng và thành tiền in dưới dạng số âm trong ngoặc và khớp phép nhân.
- **Lý do**: Chữ bên trái có thể trải nhiều dòng trong khi số liệu bên phải được canh giữa. Một tên công việc cũng có thể xuất hiện ở nhiều hàng với các đơn giá in khác nhau.
- **Ràng buộc**: Chỉ bổ sung giá khác cho tên đã có khi bằng chứng từ PDF chỉ ra các mức giá cũ trên những hàng riêng, có ranh giới không chồng nhau. Các trường hợp chỉ có một đoạn giữa tên hoặc chưa xác định được ranh giới vẫn chờ đối chiếu.

## 10. Tự đo lưới bảng trong lượt số hóa PL01

- **Quyết định**: Đo đường kẻ trên ảnh trang đã dựng cho OCR, lưu tọa độ lưới cùng dữ liệu số hóa và đọc theo lưới ở bộ đơn giá. Hồ sơ cũ dùng cùng cơ chế đi kèm bản PDF đúng phiên bản và dữ liệu lưới gắn hash. Chỉ nhận bố cục có tiêu đề cột rõ, vị trí ô tách riêng và nhiều hàng khớp số liệu. Cột Ký hiệu chỉ nhận chữ chỉ đơn vị đứng riêng.
- **Ràng buộc**: Giữ đơn giá và ĐVT đã xác nhận khi lượt đọc mới xung đột. Chỉ mở rộng nội dung khi cặp giá và ĐVT xác định một hàng duy nhất và tên cũ nằm trọn trong ô công việc. Tọa độ lưới chỉ phục vụ chỉ mục giá. Trang có hướng OCR khác ảnh nguồn chưa dùng tọa độ lưới.
- **Phương án đã loại bỏ**: Quét OCR lại mọi trang, suy đơn giá từ giá thành phần hoặc tự chọn ô lân cận khi thiếu ranh giới hàng.

## 11. Đọc số in trong ô và đối chiếu dấu hiệu lệch hàng

- **Quyết định**: Trong lưới bảng đã nhận diện, số in theo nhóm ba chữ số có thể dùng lẫn khoảng trắng, dấu chấm và dấu phẩy. Bộ đọc giữ nguyên mọi chữ số và chỉ nhận giá khi phép nhân cùng hàng khớp. Bỏ dấu `]` đứng lẻ cuối ô khối lượng khi ô không có dấu mở `[` và các số cùng hàng vẫn khớp.
- **Ràng buộc**: Khi đơn giá lặp, giữ tạm tọa độ ô giá OCR để nối vào hàng PDF trước khi mở rộng tên công việc. Chỉ gộp ứng viên chưa xác nhận với giá đã đọc khi tọa độ xác định đúng hàng, tên và giá khớp, ĐVT in rõ. Khi báo cáo chỉ có dòng chữ OCR và chưa có hai biên hàng, khác biệt tên hoặc số liệu cần rà vị trí trước khi kết luận giá trong chỉ mục sai.

## 12. Đối chiếu đơn giá in trên PDF theo tọa độ ô giá

- Dùng nội dung đầy đủ và ĐVT in trên cùng hàng khi PDF xác nhận đơn giá. Các mảnh OCR có đúng tọa độ ô giá đó được gộp thành một hàng. Gắn kết quả với mã JSON và giá trị băm của bản OCR đã kiểm tra.
- Xác nhận bằng phép nhân khối lượng với đơn giá và tính đến độ chính xác in của khối lượng, thành tiền. Khi dấu mộc che ô Thành tiền, đọc lại vùng ô trên PDF gốc và đối chiếu với khối lượng và đơn giá của cùng hàng. Giữ trạng thái chờ nếu chữ số vẫn chưa đọc rõ.
- Loại khỏi bảng so sánh và thống kê khi PDF cho thấy ô khối lượng bỏ trống, in dấu gạch hoặc số 0, kể cả khi ô Thành tiền có số. Báo cáo `excludedWithoutQuantity` lưu lại các dòng đã đối chiếu theo điều kiện này. Cần nhìn rõ ô khối lượng trên bản gốc trước khi áp dụng.
- Ghi riêng vào `excludedFromComparison` khi dòng in rõ ghi chú loại trừ phạm vi hoặc khi ứng viên thiếu ĐVT trùng một phần mã trên dấu mộc nằm sau khu vực bảng giá. Việc loại bỏ cần khớp tọa độ ô của bản OCR đã đối chiếu và chỉ áp dụng cho ứng viên chưa có giá xác nhận.
- Với ĐVT `m²`, nếu khối lượng in mâu thuẫn với thành tiền nhưng bảng có đủ cột Rộng, Cao và Số lượng, dùng kích thước để đối chiếu đơn giá khi phép tính khớp với thành tiền in và ít nhất ba hàng khác của cùng bảng xác nhận cách tính diện tích. Giữ nguyên khối lượng in trên PDF gốc.
- Xác định cột ĐVT theo tiêu đề và ranh giới ô. Khi tiêu đề ĐVT rõ, vị trí của cột có thể độc lập với các cột số. Các dòng thiếu ĐVT hợp lệ được lưu tại `rowsWithoutComparableUnit` để rà dữ liệu OCR và được loại khỏi chỉ mục so sánh giá cùng mẫu số thống kê chờ xác nhận giá.
