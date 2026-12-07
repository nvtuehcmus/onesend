---
title: Giới thiệu onesend – gửi file và text bằng mã 8 số
description: onesend gửi file, ảnh, video và text giữa hai máy bất kỳ bằng mã 8 số, ngay trên trình duyệt. Mã hoá trước khi gửi, không cần tài khoản, không cần cài app.
label: Giới thiệu
published: 2026-12-05
updated: 2026-12-07
---

# Giới thiệu onesend

onesend là trang web để chuyển file và text từ máy này sang máy khác: điện thoại sang máy tính, iPhone sang Android, máy ở nhà sang máy ở công ty. Không cài ứng dụng, không tạo tài khoản. Máy gửi tạo một phiên và nhận mã 8 số; máy nhận gõ mã đó trên [onesend.click](/) là vào được.

## Cách hoạt động

1. Trên máy gửi, mở onesend.click, chọn file hoặc gõ text, rồi bấm **Gửi**. Phiên được tạo ngay, kèm một mã như `1234 5678`.
2. Trên máy nhận, mở onesend.click, sang tab **Nhận**, gõ mã rồi bấm **Nhận**. Máy nhận là điện thoại thì có thể quét mã QR trong mục **Mời máy khác** thay cho gõ mã.
3. File hiện ra trên cả hai máy. Máy nhận tải về được ngay, kể cả khi máy gửi còn đang tải lên. Ảnh, PDF, video và file âm thanh thì bấm **Xem** là mở ngay trên trang, không cần tải về.

Phiên chỉ là chỗ để file tạm thời: hết giờ là tự xoá, 3 giờ với phiên miễn phí. Người tạo phiên cũng xoá được phiên bất cứ lúc nào.

## File được bảo vệ thế nào

- **Mã hoá ngay trong trình duyệt.** File được cắt thành từng phần 8 MiB, nén khi có lợi, rồi mã hoá bằng AES-256-GCM trước khi rời máy bạn. Nơi lưu trữ chỉ giữ dữ liệu đã mã hoá.
- **Đặt mật khẩu thì mã hoá đầu cuối.** Khoá của phiên được tạo từ mật khẩu ngay trên máy (Argon2id). Máy chủ không biết mật khẩu, không đọc được file, tên file hay text.
- **Mã hoá đầu cuối bằng liên kết.** Khoá nằm sau dấu `#` trong liên kết của phiên, phần địa chỉ mà trình duyệt không bao giờ gửi lên máy chủ. Chỉ ai có liên kết hoặc quét mã QR mới vào được, có mã thôi thì không mở được, và máy chủ không đọc được file, tên file hay text.
- **Nhanh, kiểu mặc định: mã 8 số là đủ để vào.** Khi đó máy chủ giữ bí mật mở khoá phiên để trao cho máy nào có mã, nên máy chủ cũng mở được phiên. Nội dung nhạy cảm thì hãy chọn mật khẩu hoặc mã hoá đầu cuối trong **Tuỳ chọn** trước khi gửi.
- **Hết phiên là xoá.** File, khoá và danh sách thiết bị bị xoá khỏi máy chủ khi phiên kết thúc. File mà máy khác đã tải về thì vẫn nằm trên máy đó.

Những gì được lưu và lưu bao lâu được ghi đầy đủ trong [Chính sách quyền riêng tư](/policy/privacy).

## Cùng Wi-Fi thì gửi thẳng

Khi các máy của một phiên cùng mở trang phiên trên một mạng, chúng tự kết nối thẳng với nhau qua WebRTC, chỉ bằng địa chỉ mạng nội bộ. Máy nhận lấy file trực tiếp từ máy gửi, nhanh bằng tốc độ mạng trong nhà, không phải đi vòng qua máy chủ. Bạn không phải bật gì. File vẫn được lưu lên máy chủ như thường, để máy ở mạng khác cũng tải được.

## Miễn phí và gói Nâng cao

Bản miễn phí đủ cho phần lớn các lần gửi hằng ngày:

- mỗi phiên chứa tối đa 2 GB;
- phiên tự xoá sau 3 giờ;
- mỗi mạng gửi tối đa 20 GB file mỗi ngày.

Số lượt tải về thì không giới hạn.

Cần gửi nhiều hơn hoặc giữ lâu hơn thì có **gói Nâng cao**: một key dùng trên tối đa 3 máy của bạn, tự chọn thời gian (1 đến 30 ngày) và dung lượng (100 GB đến 2 TB), giá đi theo lựa chọn, thanh toán bằng chuyển khoản qua VietQR. Phiên tạo bằng key giữ file đến khi key hết hạn. Người nhận không cần key.

## Ai làm onesend

onesend là phần mềm mã nguồn mở, do một cá nhân phát triển và vận hành. Phần lõi đã chạy và được kiểm thử, đã qua một lượt rà soát bảo mật nội bộ, nhưng chưa được kiểm định độc lập. Khi chưa có kiểm định đó, đừng dùng onesend cho dữ liệu thật sự nhạy cảm.

Góp ý, báo lỗi hay câu hỏi: [contact@onesend.click](mailto:contact@onesend.click).

## Hướng dẫn theo nhu cầu

- [Chuyển file từ điện thoại sang máy tính](/chuyen-file-tu-dien-thoai-sang-may-tinh), không cần cáp
- [Gửi file dung lượng lớn](/gui-file-dung-luong-lon) khi email và ứng dụng chat không nhận
- [Chuyển file giữa iPhone và Android](/chuyen-file-giua-iphone-va-android), việc AirDrop không làm được
- [Gửi text từ điện thoại sang máy tính](/gui-text-tu-dien-thoai-sang-may-tinh): link, đoạn văn, mật khẩu

## Câu hỏi thường gặp

### onesend có miễn phí không?

Có. Mỗi phiên miễn phí chứa tối đa 2 GB và tự xoá sau 3 giờ. Gói Nâng cao là tuỳ chọn, cho ai cần gửi nhiều hơn hoặc giữ file lâu hơn.

### Có cần tài khoản hay cài ứng dụng không?

Không. onesend chạy trong trình duyệt trên điện thoại và máy tính, như Chrome, Safari, Edge hay Firefox. Không có tài khoản, không phải đăng nhập.

### Máy chủ có đọc được file của tôi không?

Phiên có mật khẩu hay mã hoá đầu cuối thì không: file và text được mã hoá đầu cuối, chỉ máy biết mật khẩu, hay có liên kết, mới giải mã được. Phiên nhanh thì mã 8 số là đủ để mở, nên máy chủ cũng mở được.

### File được giữ bao lâu?

Phiên miễn phí tự xoá sau 3 giờ. Phiên tạo bằng key Nâng cao giữ file đến khi key hết hạn. Người tạo phiên xoá được sớm hơn bất cứ lúc nào.

### Người khác có đoán được mã 8 số không?

Có 100 triệu mã khả dĩ, và máy chủ giới hạn số lần vào sai từ mỗi mạng. Muốn chắc chắn hơn, hãy chọn mật khẩu hoặc mã hoá đầu cuối: khi đó có mã thôi là chưa đủ để vào.
