# Kế hoạch kênh & lịch đăng (pilot)

> Bản nháp, cần PO duyệt. Mọi nhóm/Page trong tài liệu này đều **CHƯA XÁC MINH**. Hệ thống khóa đăng vào một destination cho đến khi có người xác minh nội quy cho phép affiliate (spec §10). Không có số liệu doanh thu giả định nào được đưa lên dashboard.

## 1. Nguồn ưu đãi (PO xác nhận 30/11/2026)
| Nguồn | Cách đưa vào hệ thống | Ghi chú |
|---|---|---|
| AccessTrade (`offers_informations`) | Adapter `accesstrade` đồng bộ tự động (cần access key, lưu ở `secrets/ACCESSTRADE_API_KEY`) | Voucher vào hệ thống ở trạng thái `unverified`. Người duyệt xác minh lại điều kiện và hạn dùng trên trang merchant trước khi dùng |
| Internet (trang chính thức của brand, MoMo, ShopeeFood, GrabFood…) | Nhập tay hoặc CSV, `evidence_ref` = URL nguồn chính thức + thời điểm kiểm tra | Không lấy từ trang SEO hay nhóm chia sẻ lại. Không suy diễn ưu đãi từ tiêu đề bài viết |

`voucherhighlands.com.vn` là **site riêng** (không phải alias). Hai site Highlands chỉ nhận chiến dịch Highlands; 2ly.vn nhận nội dung đa thương hiệu.

## 2. Kênh — ưu tiên theo mức độ kiểm soát
1. **Fanpage của chính mình**, kênh an toàn và bền vững nhất. Đề xuất tạo 2 Page:
   - "2ly — Voucher đồ uống" → trỏ về 2ly.vn
   - "Voucher Highlands" → luân phiên trỏ về voucher-highlands.com.vn và voucherhighlands.com.vn (A/B landing page, M4)
   Đăng qua Graph API khi có quyền (M3); trước đó đăng thủ công qua Group Assistant.
2. **Telegram channel của chính mình** ("2ly Deals"): bot được cấp quyền admin (M3).
3. **Nhóm Facebook của người khác**: chỉ những nhóm có nội quy *cho phép* chia sẻ khuyến mại/affiliate. Người vận hành tự đăng qua Group Assistant (copy nội dung, tải banner, mở nhóm, dán permalink). Không đăng tự động.

### Danh sách ứng viên (chưa xác minh)
Nguồn: tìm kiếm web 30/11/2026. Kết quả tìm kiếm không xác nhận được nhóm nào còn hoạt động hay cho phép affiliate.
| Ứng viên | Loại | Nguồn gợi ý | Việc cần làm |
|---|---|---|---|
| "Nghiện ShopeeFood" | Nhóm | Blog Sapo nhắc tới | Tìm đúng nhóm, đọc nội quy, hỏi admin về link affiliate |
| "Xóm Săn Sale" | Nhóm | Blog Sapo nhắc tới | Như trên; nhóm săn sale tổng hợp, cần kiểm tra có chuyên mục F&B hay không |
| Nhóm review ẩm thực/đồ uống theo thành phố (HN, HCM, ĐN) | Nhóm | Blog Sapo gợi ý loại nhóm | Nhiều nhóm cấm quảng cáo; chỉ nhận nhóm có ngày/khung giờ cho phép đăng khuyến mại |
| Highlands Coffee Vietnam (Page chính thức) | Page của brand | facebook.com/highlandscoffeevietnam | **Không đăng vào đây.** Chỉ theo dõi để kiểm chứng ưu đãi (dùng làm evidence) |

### Quy trình xác minh một nhóm (operator thực hiện, hệ thống ghi audit)
1. Tự tìm trên Facebook bằng từ khóa: "săn voucher đồ uống", "săn sale trà sữa", "deal cafe [thành phố]", "ShopeeFood/GrabFood voucher". Ưu tiên nhóm có hoạt động thật, admin đang quản lý, ít spam. Không dùng tool cào dữ liệu.
2. Đọc nội quy (ảnh chụp lưu làm bằng chứng) và ghi lại các mục: có cho phép link affiliate/khuyến mại không, khung giờ hoặc ngày được đăng, số bài tối đa, có yêu cầu gắn tag hay duyệt bài không.
3. Nếu nội quy không rõ, nhắn hỏi admin và chỉ đăng khi được đồng ý bằng văn bản.
4. Nhập vào **Groups/Channels**: URL, nội quy (`rules_text`), `allows_affiliate`, giới hạn (`max_posts_per_window` / `window_minutes`), thời gian tối thiểu giữa hai bài cùng ưu đãi (`dedup_window_days`), rồi bấm **Xác minh** kèm bằng chứng. Hệ thống ghi lại người xác minh và thời điểm.
5. Kiểm tra lại mỗi tuần. Khi nhóm đổi nội quy hoặc admin nhắc nhở, bấm **Thu hồi**: hệ thống tự hủy các bài đang chờ đăng vào nhóm đó.

Mục tiêu pilot là 5–10 nhóm *đã xác minh* có chất lượng, không phải số lượng nhóm (spec §17).

## 3. Lịch đăng đề xuất
- **Slot thử nghiệm** (giờ VN): 07:00, 09:00, 11:30, 14:00, 16:30, 19:00, 21:00. Đây là khung giờ để thử, không phải quota bắt buộc phải lấp đầy.
- **Fanpage của mình**: 2–3 bài/ngày (07:00 hoặc 09:00, 11:30, 19:00).
- **Telegram**: 3–5 tin/ngày, khi có ưu đãi mới đã xác minh.
- **Mỗi nhóm**: theo nội quy, mặc định tối đa **1 bài/ngày/nhóm** và **1 lần cho mỗi ưu đãi trong 7 ngày**. Không đăng cùng một ưu đãi lên nhóm đó qua 3 domain khác nhau; hệ thống chặn trùng theo `offer_key` xuyên domain.
- **Content mix** (spec §9): ưu đãi 35%, hướng dẫn dùng voucher 20%, mua 1 tặng 1 (chỉ khi đã xác minh) 15%, mẹo 10%, review có căn cứ 10%, so sánh 5%, tin tức 5%.

### Mẫu tuần (Fanpage)
| | 07:00/09:00 | 11:30 | 19:00 |
|---|---|---|---|
| T2 | Ưu đãi Highlands | Hướng dẫn dùng voucher | Ưu đãi đa brand |
| T3 | Mẹo tiết kiệm | Ưu đãi | Mua 1 tặng 1 (nếu có) |
| T4 | Ưu đãi Highlands | So sánh ưu đãi các app | Ưu đãi |
| T5 | Tin brand | Ưu đãi | Hướng dẫn |
| T6 | Ưu đãi | Ưu đãi Highlands | Review có căn cứ |
| T7–CN | Ưu đãi cuối tuần | — | Tổng hợp ưu đãi còn hạn |

## 4. Quy trình mỗi ngày (spec §17)
1. 08:00: kiểm tra voucher mới từ AccessTrade/nhập tay → xác minh kèm evidence.
2. Editor tạo campaign → generate draft → chỉnh nội dung/banner → gửi duyệt.
3. Reviewer duyệt. Mọi chỉnh sửa sau khi duyệt sẽ làm mất duyệt.
4. Lên lịch. Bài đến hạn xuất hiện trong **Publish Queue**; operator tự đăng rồi dán permalink.
5. Cuối ngày: xem bài lỗi hoặc chờ admin nhóm duyệt; dừng các ưu đãi đã hết hạn.
6. Hằng tuần: đối soát đơn AccessTrade (M4), cập nhật quyền nhóm, dừng nội dung kém hiệu quả.

## 5. KPI (thử nghiệm, không cam kết)
Traffic, click, đơn **approved** trên AccessTrade, hoa hồng thực nhận, EPC theo landing page. Không lấy số bài đăng làm KPI. Chỉ so sánh A/B khi có đủ mẫu.

## 6. Cần PO cung cấp
- Access key AccessTrade (đặt vào secret file, không gửi qua chat) và danh sách campaign đã được duyệt (Highlands, Katinat, Phê La…).
- Tạo 2 Fanpage và 1 Telegram channel; cấp quyền khi bắt đầu M3.
- Người vận hành chịu trách nhiệm xác minh nhóm.
