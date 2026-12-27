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

## 4. Nguồn đọc thử nghiệm DEV

- **Quyết định**: DEV đã chuyển về `"TEST"` theo yêu cầu của người dùng sau đợt kiểm thử đơn giá với dữ liệu MAIN. `DEV_PL01_DATA_SOURCE` xác định nguồn đọc danh sách hợp đồng, BOQ và chỉ mục PL01. Các thao tác ghi DEV dùng TEST.
- **Ràng buộc**: Đổi nguồn đọc DEV hoặc release lên Production (`npm run release`) khi có yêu cầu hoặc phê duyệt của người dùng.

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

## 13. Tô sáng cụm từ xuống dòng trong preview PL01

- Đọc cụm từ theo thứ tự dòng trong cùng ô của bảng. Dùng đường kẻ ngang riêng của từng cột khi xác định được và tạo một vùng tô cho từng dòng. Dùng chỉ mục `#` như trước để tìm hồ sơ.
- Khi tìm nguyên văn không có kết quả, chỉ cho phép sửa một ký tự OCR trong tên kỹ thuật nếu có ngữ cảnh khớp ở trước và mã số khớp ngay sau tên. Các từ khớp nguyên văn được ưu tiên.
- Nếu PDF trên Drive còn trang trắng đã bỏ trong bản số hóa, ánh xạ trang PDF trong phiên preview khi số trang, ngưỡng độ phủ mực và kích thước trang đồng nhất. Giữ nguồn PDF, bản số hóa và chỉ mục `#` trên Drive như cũ.
- Khi mở preview từ danh sách hợp đồng hoặc bảng giá, ô tìm kiếm giữ cụm `#` người dùng đã nhập, bỏ ký tự `#` mở đầu. Tên công việc của dòng giá chỉ dùng để định vị kết quả trên trang nguồn. Điều hướng giữa các highlight giữ nguyên cụm đang tìm.

## 14. Chọn đơn vị trong bảng so sánh đơn giá

- Bảng và các thẻ Min, Avg, Max dùng cùng một đơn vị. Khi có nhiều đơn vị, mặc định chọn nhóm có nhiều dòng khớp 100% nhất sau khi gộp các dòng trùng. Giữ lựa chọn của người dùng trong cùng lượt tìm khi đơn vị đó có kết quả.
- Chỉ gộp các cách ghi tương đương của cùng đơn vị như `m²` và `m2`. Đơn vị có hệ số in kèm như `100 m2` có nhóm riêng.

## 15. Gộp nội dung công việc gần giống trong kết quả khớp 100%

- Trong kết quả tìm kiếm khớp 100%, có thể gộp các dòng cùng hợp đồng gốc, đơn giá và ĐVT khi tên sau chuẩn hóa giống nhau hoặc thỏa một trong hai điều kiện về cấu trúc bên dưới.
- Khi mô tả kết thúc bằng danh sách nhãn một chữ cái phân cách bằng dấu phẩy, so nguyên phần mô tả đến nhãn đầu tiên. Chỉ gộp nếu phần này khớp và danh sách ngắn là phần đầu nguyên vẹn của danh sách dài. Độ dài danh sách nối thêm không ảnh hưởng đến kết quả.
- Nếu hai mô tả có phần công việc giống nhau trước dấu phân cách, so từ khóa đã khớp với phần công việc đó. Các từ khóa cần xuất hiện theo đúng thứ tự ở bất kỳ vị trí nào trong phần công việc. Phần phân loại sau dấu phân cách có thể là một từ kèm số đứng cuối dòng hoặc nhãn kèm số và danh sách mã có nhãn sau dấu hai chấm. Cho phép gộp khác biệt ở số phân loại và danh sách mã khi hai mô tả có cùng các nhãn. Khi từ khóa bao gồm phần phân loại, giữ riêng các số phân loại khác nhau.
- Với dạng nhãn một từ đứng cuối dòng, có thể gộp mô tả thiếu số phân loại vào nhóm có số nếu cùng phần công việc, cùng nhãn và từ khóa khớp trong phần công việc.
- Trong phần phân loại đã tách rõ, nhận dạng cả số Ả Rập và số La Mã ngắn. Giữ nguyên nội dung nguồn để mở preview.
- Với vị trí ở cuối mô tả, chỉ gộp phần khác biệt khi nhãn thuộc nhóm vị trí của từ điển hiện có và đi kèm mã, phần công việc còn lại giống nhau và chứa các từ trong key theo đúng thứ tự. Dòng chỉ có phần công việc có thể vào nhóm nếu phần đó trùng đầy đủ. Khi so nhóm trong cùng hợp đồng, chỉ bung từ viết tắt đứng đầu nếu từ điển có đúng một cách diễn giải.
- Một biến thể chỉ vào nhóm khi thỏa điều kiện gộp với mọi mô tả trong nhóm. Các dòng tìm kiếm khớp 75% được bổ sung theo lựa chọn của người dùng.
- Giữa các hợp đồng, gộp các dòng có cùng nội dung đại diện đã chuẩn hóa, đơn giá và ĐVT theo cơ chế so khớp nguyên văn. Chọn hợp đồng mới nhất theo năm rồi đến STT và hiển thị các mã dự án của cả nhóm. Bảng và thống kê dùng dòng đại diện.

## 16. Quy tắc chung và ngoại lệ dữ liệu trong COCAINE

- Áp dụng quy tắc chung trên toàn bộ phần mềm. `Dictionary.json` là nơi duy nhất được khai báo cấu hình ngoại lệ cho dữ liệu đặc biệt. Dùng hợp đồng, tệp, trang, dòng, đầu mục hoặc cụm từ cụ thể làm mẫu đối chiếu và kiểm thử, tránh biến các mẫu đó thành điều kiện xử lý riêng trong phần mềm.
- Khi so công việc gần giống, dùng quy tắc chung tại mục 15. Tuyệt đối không thêm nhánh tự cắt đuôi theo cụm từ hoặc mẫu riêng để gộp một ca cụ thể. Các trường hợp chưa có căn cứ xử lý cần được ghi nhận cùng nguyên nhân.
- Các tệp đối chiếu OCR theo hồ sơ được nêu ở các quyết định trước mục này là cơ chế đã có. Khi bổ sung hoặc sửa cấu hình ngoại lệ, áp dụng quy tắc tại mục này.

## 17. Khôi phục ô công việc hai dòng từ vị trí đơn giá

- Dùng ranh giới cột giá để tìm ô công việc có hai dòng, trong đó dòng phụ có dấu gạch in ở đầu và ĐVT nằm ngang với dòng tên đầu. Chỉ dùng token nằm trong cột ĐVT. Yêu cầu khối lượng, đơn giá và thành tiền khớp trên hàng giá.
- Khi nối được dòng đã đọc theo đúng vị trí giá, chỉ bổ sung tên đầy đủ nếu tên cũ nằm trong ô và giá cùng ĐVT đã xác nhận trùng khớp. Lượt đọc này dùng cho chỉ mục giá PL01.
- Với dòng đã xác nhận giá, khi OCR gán khối lượng hoặc STT sang dòng chữ lân cận, chỉ khôi phục nếu hai dòng nằm trong cột công việc, khớp với điểm bắt đầu và ô đơn giá đã nhận diện, ghép lại đúng tên OCR đã gắn với ô giá và số liệu đối chiếu ngay quanh ô giá. Giữ các ký hiệu được đọc trong ô công việc.
- Nếu tiêu đề nhiều tầng đã cho biết vị trí cột tổng đơn giá hoặc thành tiền nhưng tên cột con bị OCR tách, có thể dùng tọa độ tiêu đề để đối chiếu tên công việc cho giá đã xác nhận. Giữ nguyên các điều kiện khớp tọa độ và số liệu của hàng.
- Bảng giá dùng cùng nội dung cột công việc để chấm khớp, tô từ khóa và hiển thị. Tên OCR gộp từ nhiều ô không làm một mô tả thiếu ngữ cảnh trở thành kết quả khớp.

## 18. Giá trị đã ký theo từng phụ lục khi xuất PLHĐ

- Các dòng “Giá trị hợp đồng đã ký theo PLHĐ” trong mẫu xuất hiển thị giá trị hợp đồng gốc cộng phát sinh qua từng số PL. Dùng cùng phép tính trong bộ tính PLHĐ và nhánh Sheet dự phòng.
- Cột K của sổ theo dõi vẫn lưu phát sinh riêng của mỗi PL. Tổng sau điều chỉnh cộng giá trị gốc, phát sinh của các PL có số nhỏ hơn PL đang xuất, và phát sinh kỳ hiện tại. Khi hồ sơ thiếu một mốc PL, giữ ô giá trị của mốc đó trống.

## 19. Khôi phục dấu phân cách số theo lưới PL01

- Bộ đọc v45 chỉ thử khôi phục một ô khi lưới và tiêu đề cột đã được xác nhận bằng các hàng đọc được. Giữ nguyên dãy chữ số của tiền, chỉ bỏ vạch OCR đứng riêng tại biên ô và chỉ đặt lại dấu thập phân khối lượng khi ít nhất ba hàng đã kiểm chứng trong cùng cột cùng xác nhận độ chính xác.
- Chỉ bổ sung kết quả khi phép nhân từ các ô trong hàng khớp thành tiền sau khi làm tròn đến đồng và cho đúng một ứng viên. Dùng ảnh cắt từ ô gốc để rà lại ca OCR đổi chữ số. Giữ chuỗi OCR nguồn để đối chiếu.

## 20. Đối chiếu khối lượng qua đơn giá và thành tiền thành phần

- Khi BOQ có cột Đơn giá và Thành tiền chia theo thành phần, ghép các cột có cùng nhãn trong hai nhóm tiêu đề. Dùng các ô nằm trọn trong cột đã nhận diện và trên cùng hàng có STT, ĐVT hợp lệ. Chỉ dùng bố cục có ít nhất ba hàng đối chiếu được.
- Chỉ xác nhận khối lượng khi mọi cặp đọc được cùng khớp một ứng viên OCR sau khi làm tròn thành tiền đến đồng. Lưu kết quả kèm chuỗi OCR, vị trí và cặp số đối chiếu trong dữ liệu dẫn xuất. Quy tắc xác nhận đơn giá tổng tiếp tục dùng các điều kiện riêng của bộ đọc giá.

## 21. Xác nhận thêm đường kẻ và so giá trị ô kích thước trong preview PL01

- Giữ các ranh giới ô đã nhận diện trong preview. Chỉ bổ sung đường kẻ khi còn nét mực trong chính cột đang xét, đủ cột khác xác nhận cùng cao độ và có cả hai vách dọc tại giao điểm. Điều kiện vách dọc loại chữ trải ngang trong ô gộp.
- Với truy vấn số thuần, so giá trị chính xác theo dấu phẩy thập phân khi đã nhận diện tiêu đề cột kích thước hoặc số lượng và toàn bộ nội dung ô là một số. Tô đúng chuỗi in trên trang. Các cột mã, mô tả, khối lượng và tiền dùng cơ chế tìm hiện có.
- Ô Excel in qua hai trang được chấm theo hai vùng đã đối chiếu với đúng bản scan. Từng từ tính theo trang chứa nó. Nguyên cụm tính một lần theo thứ tự các phần. Highlight từng phần theo vùng in tương ứng.

## 22. Tìm quy cách nhiều chiều và chấm kết quả KEN sau xử lý

- Trong preview PL01, quy cách có thể dùng `x` hoặc `×` và khoảng trắng quanh dấu nhân. So nguyên thứ tự các thành phần số và đơn vị. Chỉ nối các phần nằm sát nhau trên cùng dòng trong một ô có lưới, giữ tọa độ in để tô sáng.
- Điểm Đọc không dấu của KEN tính các lượt khớp sau xử lý, gồm lượt tìm bằng từ điển, đối chiếu mã và nối mã đã có kết quả đúng vị trí. Từng từ đối chiếu một lần theo trang. Nguyên cụm chỉ cộng khi toàn bộ cụm khớp đúng thứ tự trong ô. Giữ số liệu theo OCR thô để đối chiếu.
- Dùng cách sắp dòng theo tọa độ hiện có nếu tìm được nguyên cụm. Khi OCR làm mất chữ, đổi mã hoặc cho tọa độ chồng lấn không xác định được thứ tự, giữ dữ liệu nguồn để đối chiếu.

## 23. Chấm dấu theo OCR gốc cho nguyên cụm KEN

- Ở tiêu chí Đọc có dấu, tính nguyên cụm là chưa khớp nếu kết quả chỉ khớp nhờ sửa dấu tiếng Việt sau OCR. Giữ nguyên cụm trong mẫu số để phản ánh lỗi đọc dấu. Từng từ vẫn chấm theo đầu ra sau xử lý.
- Dùng cùng ô đối chứng để so ba bản văn bản gồm scan đã đối chiếu, OCR gốc và kết quả sau xử lý. Chỉ ghi nhận trường hợp sửa dấu nằm trong chính đoạn khớp. Hiệu chỉnh này thuộc bộ chấm benchmark.

## 24. Khóa phương pháp benchmark OCR/IDP v1.0

- Người dùng phê duyệt toàn bộ bản 0.1. Phiên bản APPROVED v1.0 khóa công thức, mẫu số, quy tắc chuẩn hóa, ghép kết quả, ngưỡng vị trí và ranh giới giữa nhận diện, Search, định vị và cấu trúc bảng.
- Các phép V7–V9 dùng trọng số 50:50 hoặc lưới hỗ trợ chỉ dùng để tra cứu lịch sử. Báo cáo v1.0 tuân theo [BENCHMARK_STANDARD.md](docs/BENCHMARK_STANDARD.md) và ghi UNVERIFIABLE khi thiếu bằng chứng. Thay đổi phương pháp cần bản mới và phê duyệt lại.

## 25. Chuẩn hóa nhãn tiêu đề lưới đơn giá PL01

- Dùng `pl01_table_header_fixes` trong `Dictionary.json` để sửa nhãn khớp toàn ô khi nhận diện tiêu đề. Áp dụng cùng cấu hình ở GAS và lệnh dựng chỉ mục cục bộ. Các bước xác nhận hàng và đối chiếu số liệu giữ nguyên điều kiện hiện có.

## 26. Tách đọc số đúng ô khỏi đối chiếu phép nhân PL01

- Khi OCR tách giữa nhóm nghìn của thành tiền, chỉ ghép hai mảnh sát nhau, cùng dòng và cùng ô, giữ nguyên mọi chữ số. Khi có một token tiền nguyên vẹn, có thể dùng nó để đối chiếu dấu của khối lượng nếu chữ dấu mộc tách khỏi dòng tiền hoặc ghi chú nằm tách hẳn bên phải. Không cắt chữ số cuối của thành tiền để làm cho phép nhân khớp.

- Bộ đọc v49 phục hồi nhóm nghìn cuối đủ ba chữ số bị OCR tách khỏi phần đầu của thành tiền khi hai token nằm sát nhau trong cùng ô. Quy tắc dùng dấu phân nhóm của cột và yêu cầu đúng một cách đọc khối lượng nhân với đơn giá in khớp thành tiền vừa ghép. Khi thiếu bằng chứng, giữ dữ liệu để đối chiếu.

- Trong phép kiểm tra này, khóa thành tiền theo giá trị đã đọc. Chỉ thử cách hiểu dấu `.` và `,` ở khối lượng hoặc đơn giá, giữ nguyên dãy chữ số. OCR thiếu, thừa hoặc nhầm chữ số vẫn chấm sai ở ô đó, kể cả khi phép tính suy ra đúng số in.
- Đối chiếu `Khối lượng × Đơn giá = Thành tiền` khi cả ba giá trị có bằng chứng đọc từ đúng ba ô trên cùng hàng. Ô trống, dấu gạch và ô chưa đọc rõ không đủ điều kiện đối chiếu. Không suy ngược giá trị còn thiếu từ hai ô khác.
- Chấm từng giá trị đã đọc theo số in và vị trí ô, kể cả ô Thành tiền ở dòng tổng nhóm. ĐVT dùng để xác định giá có thể đưa vào chỉ mục tổng hợp. Dữ liệu đối chứng chỉ dùng để chấm giá trị và vị trí mà KEN đã xuất.
- Báo riêng phạm vi truy xuất chỉ mục đơn giá và phạm vi nhận diện số đúng ô. Điểm chỉ mục đơn giá đã công bố là kết quả của phép đo lịch sử trên đầu ra chỉ mục, không dùng làm điểm đọc số cho toàn bộ PL01.

## 27. Phạm vi tìm trong bảng đơn giá và trong PDF

- Bảng đơn giá áp dụng các bộ lọc hồ sơ và chấm truy vấn trên chỉ mục đơn giá. Kết quả khớp văn bản của `#` không quyết định hồ sơ có được xét giá hay không.
- Khi mở PDF từ dòng giá, dùng truy vấn của dòng đã chọn và ưu tiên trang nguồn cho điểm mở. Giữ toàn bộ kết quả định vị trong PDF để điều hướng, kể cả khi trang nguồn không có vùng tô khớp.

## 28. Chiều rộng vùng Highlight trên PDF

- Xác định phần chữ cần tô trong chuỗi OCR gốc, kể cả khi truy vấn đã bỏ dấu hoặc chỉ khớp một phần mã. Cache cũ chỉ có khung từ nên ước lượng vị trí phần khớp theo độ rộng tương đối của ký tự, sau đó giới hạn trong khung từ. Với số thập phân cùng giá trị, tô đủ số được in.
- Dùng tọa độ phần cần tô để vẽ. Tọa độ ghép và sắp xếp kết quả tìm kiếm tiếp tục phục vụ lượt tìm và điều hướng. Viền nằm trong chiều rộng khung để tránh tô lấn chữ kế bên.
