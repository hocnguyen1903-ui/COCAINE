# BENCHMARK_STANDARD — KEN OCR/IDP

**APPROVED v1.0.** Người phê duyệt: người dùng KEN trong phiên này. Thời điểm ghi nhận: 2026-12-24 15:36:46 +07:00. Áp dụng cho tập phát triển PL01 gồm 30 trang, 5 hợp đồng. Giữ nguyên các quy tắc và ngưỡng của bản 0.1 đã duyệt.

## 1. Phạm vi và đầu ra

| Nhóm                        | Tiêu chí                        | Dữ liệu chấm                                                                              | Chỉ số                                                                      |
| --------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| OCR Recognition             | 1. Đọc không dấu, 2. Đọc có dấu | Văn bản do API, OCR engine hoặc pipeline sản phẩm xuất, theo thứ tự gốc                   | CER và WER cho mỗi chế độ                                                   |
| Table Structure Recognition | 3. Số liệu đúng ô               | Giá trị và địa chỉ ô do sản phẩm xuất hoặc bằng chứng vị trí cho trường số đã có cấu trúc | Exact Match Precision, Recall, F1. GriTS riêng khi đủ dữ liệu cấu trúc      |
| Native Search               | 4a. Tìm kiếm và Highlight gốc   | Hit truy vấn và vùng tô do chính sản phẩm trả                                             | Precision, Recall, F1 theo lượt xuất hiện. Tỷ lệ đúng ô theo cặp truy vấn–ô |
| Text Localization           | 4b. Định vị nội dung            | Nội dung và bbox/polygon gắn sẵn do API/engine xuất                                       | Precision, Recall, F1 theo đơn vị gốc đã khóa. Tỷ lệ đúng ô nếu có nhãn ô   |

Báo riêng các nhóm và chế độ. Bỏ điểm gộp 50% từ + 50% cụm. CER/WER càng thấp càng tốt. Precision/Recall/F1 càng cao càng tốt. Chỉ xếp hạng trong cùng phép đo, loại đầu ra và tập đối chứng.

- Ưu tiên cache, JSON API, PDF searchable, TSV, log Search và bản scan đã lưu. Lưu phiên bản, cấu hình/model, locale, DPI, lớp đầu ra, tài liệu và mã băm nguồn. Hậu xử lý tích hợp của sản phẩm được tính khi có đầu ra gốc chứng minh. Báo OCR thô và đầu ra hậu xử lý riêng nếu có cả hai trên cùng phạm vi.
- Khóa danh sách trang, mặt nạ vùng, thứ tự đọc GT, ô số, đơn vị định vị và tập truy vấn trước khi chạy. Vùng toàn trang cần GT toàn trang. Nếu chỉ có nhãn thân bảng, dùng cùng mặt nạ thân bảng khóa trước. Chỉ đưa vào phép đó những đầu ra đúng vùng, hoặc cắt bằng tọa độ gốc và giữ nguyên thứ tự. Không phân vào từng ô GT để lắp lại văn bản. Đầu ra toàn trang thiếu tọa độ để cắt là UNVERIFIABLE đối với phép thân bảng.
- Adapter chỉ giải mã định dạng, trích trường sẵn có và quy đổi hệ tọa độ. Bộ chấm không sửa chữ/số, dựng hàng/cột, nối hộp OCR để bổ sung đầu ra hoặc đưa GT cho thuật toán. Nhãn số lấy theo scan, Excel chỉ là nguồn đối chứng sau khi khớp bản scan. Nhãn vùng cần kiểm trên ảnh gốc. Bbox đồng thuận OCR có thể gợi ý vị trí để gán nhãn nhưng chưa qua xác minh thì không dùng làm GT chính.
- Một phép so dùng chung phạm vi và mẫu số dương. Trang đã chạy thành công và có output rỗng là lượt bỏ sót. File hoặc log thất lạc, lượt chạy hỏng hoặc phạm vi không xác minh được là thiếu bằng chứng. Ô in qua trang có một ID logic và nhiều mảnh vật lý. Chữ chấm theo trang. Số và Highlight kiểm đúng mọi mảnh bắt buộc. Chỉ nhóm dự đoán qua trang khi đầu ra có liên kết native.
- **N/A** nghĩa là loại đầu ra hoặc khả năng không được hỗ trợ ở cấu hình đã xác minh. **UNVERIFIABLE** nghĩa là thiếu output, log, nhãn hoặc điều kiện để đánh giá. Dùng **—** khi mẫu số bằng 0 và giữ số đếm. Không quy ba trạng thái này về 0%.

## 2. OCR Recognition — CER và WER

1. Căn chỉnh theo từng trang. GT theo thứ tự đọc đã gán nhãn. Dự đoán theo thứ tự nguồn xuất. Biên đoạn sẵn có được biểu diễn bằng khoảng trắng. Chuẩn Unicode NFC, bỏ BOM và ký tự thuộc Unicode Bidi_Control, co chuỗi Unicode White_Space và cắt khoảng trắng biên. Giữ hoa/thường, dấu câu và chữ số. Không tự nối từ, mở rộng viết tắt hoặc chuẩn hóa lại số.
2. **Có dấu** dùng nguyên văn bản đã chuẩn NFC. **Không dấu** đưa về NFD, bỏ U+0300, U+0301, U+0303, U+0309, U+0323, U+0302, U+0306, U+031B trên cụm có chữ cái Latin làm gốc, đổi Đ/đ thành D/d rồi đưa về NFC. Giữ các ký hiệu ngoài quy tắc này.
3. CER đếm cụm ký tự mở rộng theo Unicode UAX #29, gồm khoảng trắng đã chuẩn. WER tách theo khoảng trắng, cắt ký tự Unicode nhóm P ở hai đầu và bỏ token rỗng. Giữ dấu +/−/- ngay trước chữ số đầu token, và dấu phân cách trong số. Đây là quy tắc token hóa cố định cho PL01.
4. Levenshtein chi phí 1 cho chèn I, xóa D và thay S, chi phí 0 cho khớp C. Khi truy vết đồng chi phí, ưu tiên bước chéo, rồi xóa, rồi chèn để tái lập các bộ đếm. Mẫu số GT là C + D + S. Cộng tử số và mẫu số theo từng trang để gộp micro. Không căn chỉnh qua ranh giới trang.

- **CER = (I ký tự + D ký tự + S ký tự) / số ký tự GT.**
- **WER = (I từ + D từ + S từ) / số từ GT.**
- Báo bổ sung bản chuẩn hóa **(I + D + S) / (I + D + S + C)** nếu cần đối chiếu OCR-D. CER/WER chính giữ mẫu số GT cố định và có thể vượt 100% khi nhiều lượt chèn. Trang GT trống có thể phát sinh lượt chèn vào tử số micro nếu trang đã gán nhãn.

OCR-D mô tả CER/WER theo trang, cụm ký tự và biến thể chuẩn hóa. Quy tắc tiếng Việt, mẫu số WER chính và cách gộp micro là quy ước PL01. [OCR-D Quality Assurance](https://ocr-d.de/en/spec/ocrd_eval) · [Unicode UAX #29](https://www.unicode.org/reports/tr29/)

## 3. Table Structure Recognition — số liệu đúng ô và GriTS

### Exact Match

- Địa chỉ GT gồm tài liệu, bảng, hàng logic và cột/vai trò. Phép chính dùng các ô in có số trong Khối lượng, Đơn giá và Thành tiền. Phân biệt ô trống, gạch giữ chỗ và số 0 in thật. Trường số phát sinh ở ô đã chú giải là trống/gạch tính FP.
- Nhận kết quả số có hàng/ô và vai trò do công cụ xuất. Với bằng chứng vật lý, ghép bảng một–một trên cùng trang ở IoU polygon ≥ 0,50. Ưu tiên số cặp hợp lệ lớn nhất, rồi tổng IoU, rồi thứ tự ID cố định. Sau đó đối chiếu trường đúng vai trò và vị trí nguồn nằm trong ô GT với phần giao đạt ≥ 0,80 diện tích vùng nguồn. Tọa độ chỉ dùng để xác minh trường số đã được sản phẩm gán hàng/vai trò. Không cắt chữ rời trong lưới GT để sinh trường. Với đầu ra chỉ có khóa logic, chấm riêng khi ID bảng, hàng và vai trò đã xuất rõ và ánh xạ duy nhất theo quy tắc khóa trước. Khớp địa chỉ trước khi so giá trị.
- So chính xác bằng Decimal, không dung sai. Ưu tiên trường số có kiểu từ output native. Chuỗi số dùng locale đã khóa cho trường. Với vi-VN, dấu chấm nhóm nghìn, nhóm sau dấu chấm đúng ba chữ số, dấu phẩy thập phân, nhận dấu âm ASCII hoặc Unicode MINUS SIGN. Cắt khoảng trắng biên. Không thử hai cách hiểu dấu, không suy số bằng phép nhân ở bộ chấm. Số 0 tận cùng phần thập phân không đổi trị số. Đúng chuỗi in là chỉ số phụ riêng.
- Mỗi ô tham chiếu có tối đa một TP. Trường thừa, trùng, sai trị, sai địa chỉ hoặc không đọc được giá trị trong trường số đã xuất là FP. Ô GT không được ghép là FN. Một giá trị sai có thể tạo một FP và để lại một FN. Báo số ô theo vai trò và số địa chỉ có nhiều dự đoán. Trường ở vùng chưa chú giải xử lý theo mặt nạ khóa, không tự coi là lỗi.

### GriTS

Chỉ chạy trên bảng có ma trận gốc và GT tương thích, có hàng/cột, spans và trạng thái ô trống đủ cho biến thể đang đo. Dùng mã chấm chính thức tại commit khóa trước khi chạy. Không nạp mô hình phát hiện bảng của Table Transformer để bổ sung cho công cụ.

| Biến thể  | Độ tương tự từng vị trí lưới                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------- |
| GriTS_Top | Độ chồng lấn của khung span tương đối trong lưới theo hàm GriTS chính thức                                |
| GriTS_Loc | Độ chồng lấn bbox ô theo hàm GriTS chính thức, yêu cầu bbox ô native trên cùng hệ trang                   |
| GriTS_Con | Độ tương tự chuỗi theo hàm lcs_similarity của mã chính thức. Điểm mềm nội dung, báo riêng với Exact Match |

Với M là tổng phần thưởng căn chỉnh hai chiều theo mã GriTS, Precision = M / số vị trí lưới dự đoán, Recall = M / số vị trí lưới GT và F1 là trung bình điều hòa hai tỷ lệ. Dùng đúng hàm iou, lcs_similarity và quy ước mẫu số rỗng của commit GriTS đã khóa. Mã Microsoft hiện tính hàm iou của GriTS trên diện tích khung chữ nhật bao hai bbox. Phép ghép bảng và Highlight PL01 dùng diện tích hợp polygon thật theo định nghĩa ở mục 4. Báo theo bảng và trung bình không trọng số trên các cặp đã khóa, kèm số bảng thiếu/thừa và độ phủ ghép bảng. Bảng chưa ghép không tự biến thành cặp GriTS hợp lệ.

Google Document AI là nguồn tham chiếu cho TP/FP/FN theo thực thể. Địa chỉ ô, Exact Match Decimal và cách khóa cấu hình là quy tắc bổ sung của PL01. [Google Document AI Evaluation](https://docs.cloud.google.com/document-ai/docs/evaluate) · [Bài báo GriTS](https://arxiv.org/abs/2203.12555) · [Mã GriTS chính thức](https://github.com/microsoft/table-transformer/blob/main/src/grits.py)

## 4. Native Search và Text Localization

- **Native Search** dùng tập truy vấn khóa trước gồm từ, cụm, mã/số và truy vấn âm. Tìm trên toàn bộ PL01 của đúng tài liệu, khóa chế độ dấu, cách khớp, giới hạn kết quả và phiên bản sản phẩm. Search gốc có thể được báo riêng khi hit có bằng chứng nội dung và vị trí nhưng thiếu vùng tô. Highlight phải có vùng native gắn với đúng hit. Nếu engine cung cấp văn bản hit, văn bản cũng phải khớp. Nếu log chỉ có vùng tô, dùng nhãn độc lập trên scan để kiểm vùng đó có bao phủ trọn nội dung truy vấn.
- **Text Localization** chấm đơn vị cùng cấp trong mỗi bảng kết quả, ví dụ từ, dòng hoặc cụm. Chỉ dùng span, offset, bbox/polygon và quan hệ từ–span có thật trong output. Không chia hộp dòng thành từ, tự tạo hộp cụm hoặc giả lập Search từ text.
- **Nội dung** phải khớp đúng và đủ, theo thứ tự và biên truy vấn/span. NFC, khoảng trắng và chế độ bỏ dấu theo mục 2. Giữ dấu câu và hoa/thường cho phép chính. Search chỉ có chế độ không phân biệt hoa/thường được báo riêng theo quy tắc đã khóa. Từ đồng nghĩa, viết tắt và khớp một phần không được cộng điểm chính.
- **Vị trí.** Phải đúng tài liệu, trang và ô. Quy về hệ tọa độ ảnh scan bằng biến đổi xác định độc lập với nhãn nội dung. Trên từng mảnh, gọi P là hợp các polygon dự đoán, Gᵢ là polygon tham chiếu của từng thành phần nội dung và G là hợp mọi Gᵢ. Yêu cầu **diện tích (P ∩ Gᵢ) / diện tích Gᵢ ≥ 0,80 với mọi Gᵢ** và **diện tích (P ∩ G) / diện tích P ≥ 0,50**. Không đạt nếu phủ **≥ 0,20** diện tích của bất kỳ thành phần chữ nào ngoài lần xuất hiện đích, kể cả nằm trong cùng ô. Cho phép lấn khoảng trắng nếu vẫn đạt các điều kiện. Dùng hợp polygon thật, không dùng hộp bao chung. IoU = diện tích (P ∩ G) / diện tích (P ∪ G), báo thêm và dùng phá hòa. Các ngưỡng này do giao thức PL01 đề xuất để duyệt.
- **Ghép một–một.** Ứng viên phải đạt cả nội dung và vị trí. Tối đa số cặp đạt trước, rồi tối đa tổng IoU, sau đó phá hòa theo thứ tự ID cố định. Một kết quả chỉ khớp một lượt xuất hiện. Lặp chữ thật có nhãn riêng, lượt tô lại cho cùng một nhãn là trùng. Dự đoán sai ô, sai trang, thiếu/thừa nội dung, trùng hoặc hit truy vấn âm trong vùng chú giải là FP. Nhãn không ghép là FN. Báo riêng các lượt nằm trong mặt nạ loại trừ đã khóa.
- **Công thức chung cho C3 và C4:** Precision = TP/(TP+FP), Recall = TP/(TP+FN), F1 = 2TP/(2TP+FP+FN). Gộp micro trên phạm vi chung. Mẫu số Recall Highlight gồm cả lượt dương bị bỏ sót. **Tỷ lệ Highlight đúng ô** = số cặp truy vấn–ô có ít nhất một hit hợp lệ / tổng số cặp truy vấn–ô dương. Báo riêng khỏi Recall theo lượt xuất hiện.

## 5. Áp dụng với sáu cấu hình V9

Ma trận dưới đây dựa trên hồ sơ V9. Xác minh manifest, output và cấu hình thực tế trước khi gán trạng thái cuối cho từng phép.

| Công cụ                   | OCR Recognition                                                                                                    | Native Search / Text Localization                                                                               | Số liệu và cấu trúc                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **KEN v46**               | JSON OCR đã số hóa. Đầu ra hậu xử lý nguyên bản báo riêng nếu có cùng phạm vi. Chỉ mục công việc là phép hẹp riêng | Replay Search KEN không dấu và vùng DOM đã lưu. Có dấu cần replay riêng. Bbox OCR, nếu chấm, nằm ở Localization | PriceGrid/chỉ mục v46 tự dựng. Chấm trường đã xuất, giữ hậu xử lý tích hợp. GriTS khi có lưới và spans gốc   |
| **Google Document AI**    | Text và textAnchor trong JSON Enterprise Document OCR đã lưu                                                       | Token/span và polygon do API xuất. Thiếu log Search UI thì Search UI UNVERIFIABLE                               | Hồ sơ cache OCR không có bảng native. Không dựng bảng từ token. Processor xuất bảng là cấu hình riêng        |
| **Gemini 3.5 Flash-Lite** | Transcript từ phản hồi API. Chỉ giải mã markup mà schema hoặc định dạng gốc xác nhận là cú pháp phi nội dung       | Cấu hình transcript đã lưu không có tọa độ để chấm vị trí                                                       | Bảng do mô hình xuất rõ, địa chỉ logic có hàng/cột ổn định báo riêng. Top/Con khi đủ ma trận, Loc cần bbox ô |
| **ABBYY FineReader 16**   | Lớp chữ PDF searchable theo thứ tự lưu                                                                             | Localization dùng bbox gốc PDF đã đăng ký với scan. Search FineReader cần log hit và vùng tô đúng chế độ        | Cần export cấu trúc native. PDF searchable đơn thuần chưa đủ bằng chứng cho địa chỉ ô                        |
| **PaddleOCR PP-OCRv5**    | rec_texts tiếng Việt theo thứ tự native                                                                            | Chấm đúng cấp hộp dòng, từ hoặc ký tự do engine xuất. Không chia tỷ lệ hộp dòng                                 | Cấu hình OCR phẳng không xuất bảng. Pipeline cấu trúc của nhà cung cấp, nếu dùng, là cấu hình riêng          |
| **Tesseract OCR 5.5.6**   | TXT/hOCR/TSV theo thứ tự gốc, cấu hình vie+eng và PSM 3 theo hồ sơ                                                 | Bbox TSV/hOCR đúng cấp. Cache OCR không có log Search ứng dụng                                                  | Block/line của OCR không phải địa chỉ ô bảng. Không chấm cấu trúc cho cấu hình phẳng                         |

## 6. Phê duyệt và khóa

Chỉ sau khi người dùng phê duyệt mới tạo hồ sơ **APPROVED** có mã/version, người và ngày duyệt, mã băm tài liệu phương pháp, mã phiên bản bộ chấm/GriTS, phiên bản Unicode, mã băm manifest/nhãn/cache, cấu hình, locale, ngưỡng, phép ghép và phạm vi. Dùng tất cả dự đoán đã xuất ở cấu hình khóa, không lọc confidence hậu nghiệm hay chọn ngưỡng dựa vào tập 30 trang. Nếu cần đổi quy tắc, lập bản phương pháp mới kèm lý do và chờ phê duyệt lại, giữ nguyên báo cáo của bản trước.

Báo cáo lần chạy phải ghi phạm vi, tử số và mẫu số, CER/WER theo trang và micro, TP/FP/FN, số vùng/trang bỏ qua theo mặt nạ, N/A và UNVERIFIABLE. Tập 30 trang là tập phát triển. Kết quả kiểm thử độc lập cần xuất riêng từ tập giữ lại độc lập.
