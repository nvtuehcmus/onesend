# Chính sách quyền riêng tư

> Bản nháp, chưa được luật sư xem xét. Văn bản này có bản tiếng Anh; nếu hai bản khác nhau, bản tiếng Việt được áp dụng.

Chính sách này mô tả những gì onesend tại onesend.click, do cá nhân Tue Nguyen vận hành, lưu về bạn và lưu trong bao lâu. Chính sách mô tả những gì phần mềm làm; mã nguồn được công khai và có thể đối chiếu.

## Những gì dịch vụ không thấy, và khi nào thì thấy

File và text được mã hoá trong trình duyệt của bạn trước khi rời thiết bị. Dịch vụ đọc được gì tuỳ vào cách vào phiên: chỉ bằng mã (Nhanh, mặc định), bằng mật khẩu, hay mã hoá đầu cuối, bằng liên kết.

**Phiên được tạo với mật khẩu** và **phiên mã hoá đầu cuối** đều được mã hoá đầu cuối. Dịch vụ không bao giờ nhận được:

- nội dung file của bạn, hay text của phiên;
- tên và loại file;
- mật khẩu phiên của bạn, hay khoá mà liên kết của phiên mã hoá đầu cuối mang theo;
- bất kỳ khoá nào giải mã được phiên.

Phiên mã hoá đầu cuối mang khoá của nó sau dấu `#` trong liên kết, phần địa chỉ mà trình duyệt không gửi lên máy chủ. Ai có liên kết đều vào được, nên hãy chia sẻ liên kết như chia sẻ chìa khoá.

**Phiên nhanh**, kiểu mặc định, mở được chỉ bằng mã 8 số. File và text của phiên vẫn được mã hoá trước khi rời thiết bị và được lưu ở dạng mã hoá, nhưng dịch vụ còn giữ bí mật dùng để mở khoá phiên, để ai vào bằng mã cũng đọc được phiên. Vì vậy dịch vụ có khả năng giải mã phiên loại này. Nếu những gì bạn gửi phải giữ kín cả với dịch vụ, hãy chọn mật khẩu hoặc mã hoá đầu cuối trong mục Tuỳ chọn trước khi gửi.

**Chủ phiên đặt, đổi hay bỏ mật khẩu được** khi phiên đang chạy. Mật khẩu đặt thêm cho phiên nhanh ngăn được ai không biết mật khẩu, nhưng dịch vụ đã từng giữ bí mật mở khoá phiên, nên hãy coi đó là phiên mà dịch vụ có khả năng giải mã. Bỏ mật khẩu thì phiên thành phiên nhanh.

## Những gì dịch vụ lưu khi phiên còn tồn tại

- **Dữ liệu file đã mã hoá**, chia thành từng phần, và một bản ghi đã mã hoá về tên, kích thước và loại của mỗi file.
- **Ảnh thu nhỏ của mỗi ảnh, video và PDF**, để hiện trong danh sách file, được tạo và mã hoá trên thiết bị gửi file. Dịch vụ biết file nào có ảnh thu nhỏ, và vì vậy biết file đó thuộc một trong các loại này.
- **Ô text đã mã hoá** của phiên: mỗi lần sửa được gõ hay dán vào, đã mã hoá trên thiết bị của bạn. Dịch vụ biết text được sửa lúc nào, từ thiết bị nào và khoảng bao nhiêu, không biết nội dung.
- **Một khe khoá (key slot):** khoá phiên đã được mã hoá. Có mật khẩu thì khoá được mã hoá bằng một khoá dẫn xuất từ mật khẩu, kèm các tham số công khai và một giá trị kiểm chứng cần để kiểm tra mật khẩu của người vào; không thứ nào trong đó làm lộ mật khẩu hay khoá. Mã hoá đầu cuối thì khoá được mã hoá bằng một khoá dẫn xuất từ khoá trong liên kết, kèm một giá trị kiểm chứng cần để kiểm tra liên kết của người vào; không thứ nào trong đó làm lộ khoá. Phiên nhanh thì khoá được mã hoá bằng một bí mật mà dịch vụ giữ riêng, và trao cho mọi thiết bị vào bằng mã.
- **Trạng thái phiên:** mã phiên, các giới hạn và bộ đếm (thiết bị, file, dung lượng, lượt tải), các thiết bị khác có được thay đổi gì hay không, thời điểm hết hạn, số lần vào sai mật khẩu hay liên kết, và giá trị băm của vé ngẫu nhiên của mỗi thiết bị.
- **Một mục trong danh bạ phiên:** mã phiên và mã định danh ngẫu nhiên của nó, thời điểm tạo và hết hạn, và giá trị băm có khoá của địa chỉ internet đã tạo phiên.

Dịch vụ thấy được dữ liệu đã mã hoá lớn bao nhiêu và được gửi lúc nào. Với phiên có mật khẩu hoặc mã hoá đầu cuối, dịch vụ không thấy được đó là gì.

## Xem file ngay trong trang

Ảnh, video, âm thanh và PDF xem được ngay trong trang. Thiết bị của bạn lấy file và giải mã như khi tải về, và không giữ lại bản nào. Dịch vụ tính đó là một lượt tải.

PDF được hiển thị bởi một trang riêng của chính onesend, view.onesend.click. Trình duyệt của bạn trao file PDF cho trang đó ngay trên thiết bị; trang đó không gửi file đi đâu, và vì là một trang khác nên nó không truy cập được phiên, các file khác hay khoá của bạn.

## Gửi trong cùng mạng

Khi các thiết bị của một phiên ở cùng mạng, chúng tự kết nối trực tiếp với nhau, và một thiết bị lấy file thẳng từ thiết bị đã gửi nó thay vì từ dịch vụ (file vẫn được lưu trên dịch vụ như mọi khi). Để nối các thiết bị, dịch vụ chuyển giữa chúng những thông điệp đã mã hoá mà dịch vụ không giữ lại và, với phiên có mật khẩu hoặc mã hoá đầu cuối, không đọc được; trong lúc đó dịch vụ cũng biết kết nối nào của phiên đang mở trang phiên. Các thiết bị khác trong phiên biết địa chỉ mạng nội bộ của thiết bị bạn, hoặc một tên ngẫu nhiên thay cho địa chỉ đó, và tên mà trình duyệt gọi thiết bị của bạn (như "Chrome · macOS").

**Ở chế độ Trong mạng · P2P**, hai máy cùng mạng gửi thẳng file và text cho nhau, không cần phiên, và không có gì trong đó đi qua dịch vụ. Để các máy tìm thấy nhau, dịch vụ gom những máy đang mở chế độ này theo giá trị băm có khoá của địa chỉ internet, và chuyển giữa chúng những thông điệp cần để kết nối. Dịch vụ đọc được các thông điệp này, trong đó có địa chỉ mạng nội bộ của máy hoặc một tên ngẫu nhiên thay cho địa chỉ đó, và không giữ lại. Các máy trong mạng của bạn đang mở chế độ này thấy tên máy bạn ở đó, tên này bạn đổi được, và tên mà trình duyệt gọi thiết bị của bạn.

## Nếu bạn mua gói trả phí

Gói trả phí được cấp dưới dạng một khoá. Dịch vụ giữ:

- **giá trị băm của khoá**, không bao giờ giữ chính khoá, cùng thời điểm mua và thời điểm hết hạn;
- **các thiết bị dùng khoá:** tên thiết bị tự đặt (như "Chrome · macOS"), thời điểm được thêm và lần dùng gần nhất, và giá trị băm của token ngẫu nhiên của thiết bị;
- **những phiên được tạo bằng khoá**, và tổng dung lượng chúng đã gửi, để tính dung lượng của khoá;
- **các đơn hàng:** gói, số ngày và dung lượng đã chọn, số tiền, một mã tham chiếu ngắn, và thời điểm thanh toán; với đơn đặt từ khung chat, cho đến khi được thanh toán, còn có đơn đó đến từ cuộc trò chuyện nào.

Gói được thanh toán bằng chuyển khoản vào tài khoản ngân hàng của người vận hành, với mã tham chiếu của đơn làm nội dung chuyển khoản. Như mọi lần chuyển khoản, ngân hàng của người vận hành và SePay (sepay.vn), bên báo cho dịch vụ biết tiền đã về, thấy số tiền, nội dung, thời điểm, và thường cả tên và số tài khoản của bạn. Dịch vụ chỉ đọc số tiền và nội dung, không lưu gì về bạn với tư cách người trả tiền; nhật ký của dịch vụ giữ mã giao dịch của SePay trong vài ngày, để tìm lại được một khoản thanh toán. Người vận hành vẫn xem được trong sổ ngân hàng ai đã trả cho một đơn. Nếu không muốn người vận hành biết, bạn có thể nhờ người khác trả. Cho đến khi tiền về, trình duyệt của bạn giữ đơn hàng và khoá mà đơn đó mua, để khoá chạy được ngay trên trình duyệt ấy.

Do đó người vận hành biết được những phiên nào thuộc cùng một khoá. Người vận hành vẫn không thấy được bên trong chúng có gì.

## Nếu bạn ủng hộ

Hộp ủng hộ hiện tài khoản ngân hàng của người vận hành và nội dung chuyển khoản dành cho tiền ủng hộ, kèm một mã VietQR. Mã này do chính trình duyệt của bạn vẽ; hiện mã không gửi gì cho ai. Tiền ủng hộ là một khoản chuyển khoản bình thường, nên ngân hàng của người vận hành và SePay thấy nó như thấy một khoản trả cho gói trả phí, thường kèm tên và số tài khoản của bạn. Dịch vụ chỉ đọc số tiền và nội dung, để phân biệt tiền ủng hộ với tiền trả cho một đơn, và không lưu gì về bạn; nhật ký của dịch vụ giữ mã giao dịch của SePay và số tiền trong vài ngày. Người vận hành vẫn xem được trong sổ ngân hàng ai đã ủng hộ.

## Địa chỉ internet

Địa chỉ của bạn được bên lưu trữ dịch vụ xử lý để gửi trang và file. Bản thân onesend chỉ giữ nó dưới dạng giá trị băm một chiều có khoá, ở những chỗ sau: trên mục danh bạ của phiên bạn tạo, cho tới khi phiên kết thúc; cùng thời điểm của mỗi phiên mạng của bạn tạo (giữ một ngày); cùng tổng dung lượng file mạng của bạn gửi vào các phiên không có khoá trong ngày (giữ tối đa hai ngày); trên báo cáo vi phạm bạn gửi; và trên một lần vào phiên thất bại (giữ một ngày). Với địa chỉ IPv6, chỉ nửa đầu được băm, tức là phần chỉ mạng của bạn chứ không chỉ thiết bị. Giá trị băm dùng để giới hạn số phiên một mạng tạo ra và lượng file miễn phí mạng đó gửi, làm chậm việc đoán mã phiên, và xử lý vi phạm.

Trong lúc một trang onesend đang mở, kết nối đếm lượt truy cập của trang (xem "Đếm lượt truy cập") mang theo cùng giá trị băm đó, chỉ để một mạng không giữ quá 20 kết nối cùng lúc. Giá trị này không được lưu lại, và mất đi khi trang đóng. Giá trị băm dùng để gom các máy cùng mạng ở chế độ Trong mạng · P2P cũng vậy.

## Cookie và dữ liệu lưu trên thiết bị của bạn

- Không có cookie quảng cáo. Các trang công khai (trang đầu, chế độ Trong mạng · P2P, các trang hướng dẫn và các chính sách này) có thể tải Google Analytics, công cụ này đặt cookie riêng: xem mục "Google Analytics". Ngoài nó ra, ứng dụng không tải script của bất kỳ công ty nào khác.
- Trước khi bạn tạo hay vào phiên, gửi báo cáo hoặc mua gói, có thể có bước kiểm tra chống bot. Vượt qua bước này sẽ đặt một cookie chứng nhận điều đó trong một giờ, từ mạng bạn đã dùng khi vượt qua. Bước kiểm tra chạy trên một trang riêng, check.onesend.click, hiển thị bên trong onesend. Trang đó tải script của bên thứ ba (Cloudflare Turnstile), và vì là một trang khác nên nó không truy cập được phiên của bạn.
- Nếu bạn mở khung chat, trang của nó (xem "Khung chat") lưu trong trình duyệt cuộc trò chuyện nào là của bạn, để bạn rời đi nửa giờ quay lại vẫn nói tiếp được.
- Trình duyệt của bạn lưu, cho mỗi phiên bạn đang ở trong, một vé và một khoá mà trang dùng được nhưng không đọc được. Với phiên bạn vào bằng liên kết, trình duyệt còn giữ chính liên kết đó để trang hiển thị lại. Chúng bị xoá khi phiên kết thúc. Nếu bạn dùng gói trả phí, trình duyệt còn lưu khoá gói và token của thiết bị này cho khoá đó, đến khi bạn đăng xuất thiết bị. Ngôn ngữ bạn chọn cũng được lưu, và cả tên máy bạn ở chế độ Trong mạng · P2P, nếu bạn đã mở chế độ này.
- Khi một file bạn gửi chưa tải lên xong, trình duyệt lưu tên, kích thước, loại và thời điểm sửa đổi gần nhất của file, cùng dấu vân tay (mã băm SHA-256) của từng phần đã gửi, để việc tải lên có thể tiếp tục sau khi trang được tải lại hoặc bị đóng. Trên Chrome và Edge, trình duyệt còn có thể giữ một tham chiếu tới file đó trên thiết bị, để trang đọc lại file chỉ khi bạn bấm Tiếp tục và trình duyệt cho phép. Chúng bị xoá khi file tải lên xong hoặc bị xoá, hoặc khi phiên kết thúc.
- Trình duyệt lưu ngày gần nhất nó được đếm vào số lượt truy cập. Đó chỉ là một ngày tháng, giống nhau với mọi trình duyệt được đếm hôm đó, để mỗi trình duyệt chỉ được đếm một lần mỗi ngày.
- Nếu bạn trả lời câu hỏi về Google Analytics, hoặc đổi lựa chọn ở cuối trang này, trình duyệt lưu câu trả lời của bạn.

## Khung chat

Góc mỗi trang có một chú cún, bấm vào thì mở khung chat. Chưa bấm thì chưa có gì của khung chat được tải và StepX chưa nhận gì.

- Khung chat do StepX (stepx.vn) vận hành. Khi bạn mở nó, trình duyệt của bạn kết nối tới StepX, và StepX thấy địa chỉ internet của bạn, như mọi trang web bạn ghé.
- Những gì bạn viết ở đó được gửi tới StepX; StepX giữ cuộc trò chuyện và dùng một mô hình AI để trả lời, nên bên cung cấp mô hình đó cũng xử lý nó. Người vận hành onesend đọc được các cuộc trò chuyện. Nếu bạn muốn gặp người vận hành, StepX báo cho người vận hành qua Zalo.
- Những thứ này không được mã hoá như một phiên. Đừng viết vào khung chat điều người khác không được biết, như mật khẩu hay liên kết của một phiên.
- Khung chat chạy trên một trang riêng, chat.onesend.click, hiển thị bên trong onesend. Vì là một trang khác nên nó không truy cập được phiên, file hay khoá của bạn, và không được cho biết bạn đang ở trang nào.
- Bạn có thể mua gói trả phí, hoặc ủng hộ, ngay từ khung chat. Cách thanh toán do chính onesend hiện ra trong một khung riêng ở khung chat: StepX không thấy khoá bạn mua hay tài khoản ngân hàng của bạn. Khi tiền về, dịch vụ báo cho StepX để khung chat báo lại cho bạn: cuộc trò chuyện nào, số tiền, và với gói trả phí thì cả mã tham chiếu của đơn, số ngày và dung lượng. Khoản ủng hộ từ khung chat có mã của cuộc trò chuyện trong nội dung chuyển khoản, nên ngân hàng và SePay cũng thấy mã đó.

## Nhà tài trợ

Các phiên miễn phí có thể do một nhà tài trợ chi trả; tên, logo và liên kết của nhà tài trợ hiển thị dưới trang và trong hộp ủng hộ. Thiết bị dùng gói trả phí chỉ thấy chúng trong hộp ủng hộ.

- Logo được chính onesend lưu và phục vụ. Hiển thị logo không gửi gì cho nhà tài trợ: không địa chỉ của bạn, không trang bạn đang xem, không phiên của bạn.
- onesend đếm số lần logo của mỗi nhà tài trợ được hiển thị, gộp thành một tổng mỗi ngày. Số đếm không ghi địa chỉ, thiết bị, phiên hay bất cứ thứ gì phân biệt người xem này với người xem khác.
- onesend không đếm hay theo dõi lượt bấm. Nếu bạn bấm vào liên kết, trang của nhà tài trợ mở trong thẻ mới mà không biết bạn đến từ trang nào, và từ đó chính sách quyền riêng tư của trang đó được áp dụng. Nhà tài trợ có thể thấy các thẻ chiến dịch trong liên kết; các thẻ này ghi tên onesend và không bao giờ ghi gì về bạn.

## Đếm lượt truy cập

Dưới mỗi trang có ba con số: số trang onesend đang mở, số trình duyệt đã mở onesend hôm nay, và tổng từ lúc bắt đầu đếm.

- Mỗi trang đang mở giữ một kết nối tới onesend. Số kết nối là số "đang online". Trang để ẩn quá năm phút thì nhả kết nối, và nối lại khi bạn quay lại trang.
- Lần đầu một trình duyệt mở onesend trong ngày (theo giờ Việt Nam), nó được đếm một lần vào số của ngày đó. Không có mã định danh, cookie hay dấu vân tay trình duyệt nào được dùng cho việc này.
- onesend chỉ giữ tổng theo ngày: số lần mở trang, số trình duyệt, số trang mở cùng lúc nhiều nhất và thời điểm đó. Không ghi địa chỉ, thiết bị, phiên hay bất cứ thứ gì phân biệt người xem này với người xem khác. Các tổng này được giữ lâu dài.
- Các con số này do chính onesend đếm, không có script, dịch vụ thống kê hay bên nào khác tham gia. Google Analytics, ở mục dưới, là việc riêng, không liên quan tới các con số này.

## Google Analytics

Để biết mọi người tìm đến onesend bằng cách nào và trang nào giúp được họ, các trang công khai (trang đầu, chế độ Trong mạng · P2P, các trang hướng dẫn và các chính sách này) dùng Google Analytics, một dịch vụ của Google.

- **Chỉ trên các trang công khai.** Trang của một phiên không bao giờ tải nó. Mở trang phiên bằng địa chỉ thì chính sách bảo mật của trang chặn nó; khi bạn đi từ một trang công khai vào một phiên trong cùng thẻ, nó được lệnh dừng trước khi trang phiên hiện ra và không gửi gì thêm từ thẻ đó. Nó cũng dừng như vậy khi hai máy kết nối với nhau ở chế độ Trong mạng · P2P. Mã phiên, tên file, ô text, mật khẩu và khoá không bao giờ được gửi cho nó.
- **Những gì nó nhận:** địa chỉ và tiêu đề của trang công khai, địa chỉ trang bạn đến từ đó, bạn xem trang bao lâu và có cuộn tới cuối hay không, loại trình duyệt, thiết bị, ngôn ngữ và kích thước màn hình, cùng vài sự kiện chỉ có số đếm, không có nội dung: một phiên được tạo (phiên nhanh, có mật khẩu hay mã hoá đầu cuối, bao nhiêu file, có text hay không), một mã được nhập, hai máy kết nối ở chế độ Trong mạng · P2P, bảng gói trả phí được mở, một đơn mua gói được tạo hay được thanh toán, kèm số tiền. Google dùng địa chỉ internet của bạn để ước đoán quốc gia và thành phố, và không lưu địa chỉ đó.
- **Cookie:** `_ga` và `_ga_…` trên onesend.click, chứa một mã ngẫu nhiên cho trình duyệt của bạn, giữ tối đa 13 tháng. Google signals và cá nhân hoá quảng cáo được tắt, việc lưu dữ liệu quảng cáo bị từ chối: dữ liệu không dùng cho quảng cáo.
- **Lựa chọn của bạn.** Ở Khu vực Kinh tế châu Âu, Vương quốc Anh và Thuỵ Sĩ, hoặc khi không xác định được quốc gia từ kết nối của bạn, không có gì được tải cho tới khi bạn đồng ý ở hộp cuối trang. Ở nơi khác, nó bật cho tới khi bạn tắt. Bạn tắt, hay bật lại, được ở cuối trang này; tắt thì cookie của nó bị xoá. Chế độ chống theo dõi của trình duyệt hay tiện ích chặn cũng chặn được nó, và không làm hỏng gì.
- Google giữ dữ liệu sự kiện 14 tháng rồi xoá; sau đó báo cáo chỉ còn các con số tổng.

## Khi nào dữ liệu bị xoá

- **File và khoá** bị xoá khi phiên hết hạn, khi chủ phiên huỷ phiên, hoặc sau số lượt tải chủ phiên đã chọn, nếu có chọn. Việc xoá bắt đầu trong vài giây và được kiểm tra lại khoảng 15 phút sau. Sau đó người vận hành không khôi phục được dữ liệu, kho lưu trữ đối tượng của bên lưu trữ cũng không, vì kho này không giữ phiên bản cũ.
- **Phiên đã kết thúc không để lại gì.** Mục danh bạ của phiên, cùng danh sách thiết bị và file của nó, bị xoá cùng lúc với file và khoá.
- **Báo cáo vi phạm** được giữ 180 ngày sau khi đóng.
- **Bản ghi của các tác vụ dọn dẹp** được giữ 30 ngày.
- **Đơn hàng không bao giờ được thanh toán**, cùng khoá mà đơn đó lẽ ra mua, bị xoá sau 7 ngày. **Khoá đã được thanh toán** bị xoá hai năm sau khi hết hạn, cùng các đơn hàng, các thiết bị của khoá và bản ghi những gì các phiên của khoá đã gửi. Thiết bị đã đăng xuất khỏi khoá bị xoá 30 ngày sau. Ngân hàng và SePay giữ bản ghi thanh toán của riêng họ, theo quy định của họ và của pháp luật.
- **Các lần vào phiên thất bại** được ghi lại cùng giá trị băm có khoá của mạng gửi chúng, để làm chậm ai đó đoán mã, và bị xoá sau một ngày.
- **Các phiên được tạo** được ghi lại cùng giá trị băm có khoá của mạng đã tạo chúng và thời điểm, ngoài ra không gì khác, để giới hạn số phiên một mạng tạo trong một ngày, và bị xoá sau một ngày.
- Bên lưu trữ giữ lịch sử khôi phục của cơ sở dữ liệu và của trạng thái phiên tối đa 30 ngày. Lịch sử đó chứa các bản ghi nêu trên và không bao giờ chứa nội dung hay tên file. Với phiên nhanh, trạng thái phiên chứa bí mật đã mở khoá phiên; một khi file và khoá đã mã hoá của phiên bị xoá, bí mật đó không mở được gì nữa.
- Bên lưu trữ giữ nhật ký yêu cầu trong vài ngày. Nhật ký chứa địa chỉ và đường dẫn, không bao giờ chứa nội dung hay khoá.

File mà các thiết bị khác đã tải về trước khi phiên kết thúc vẫn ở trên các thiết bị đó. Dịch vụ không xoá được chúng.

## Báo cáo vi phạm

Khi bạn báo cáo một phiên, dịch vụ lưu những gì bạn viết, mã phiên, thông tin liên hệ bạn chọn cung cấp, bạn có chứng minh được việc mình ở trong phiên hay không, và giá trị băm của địa chỉ của bạn.

## Những bên khác xử lý dữ liệu

- Cloudflare, Inc. lưu trữ ứng dụng, lưu dữ liệu đã mã hoá và các bản ghi nêu trên, và cung cấp bước kiểm tra chống bot.
- Nếu bạn mua gói trả phí hoặc ủng hộ, ngân hàng của người vận hành nhận khoản chuyển khoản của bạn, và SePay (sepay.vn) đọc các khoản tiền vào tài khoản đó để báo cho dịch vụ biết đơn nào đã được thanh toán và khoản nào là tiền ủng hộ.
- Nếu bạn dùng khung chat, StepX (stepx.vn) và các bên StepX sử dụng xử lý những gì bạn viết trong đó, và StepX xử lý cả những gì bạn thanh toán từ đó.
- Nếu bạn viết cho địa chỉ liên hệ, Cloudflare chuyển tiếp thư của bạn vào hộp thư của người vận hành, do Google lưu trữ.
- Khi Google Analytics bật, Google nhận dữ liệu nêu ở mục "Google Analytics" và xử lý cho onesend, có thể ở ngoài quốc gia của bạn, kể cả ở Hoa Kỳ.

## Quyền của bạn và cách liên hệ

Bạn có thể hỏi những gì được lưu về một phiên bạn đã tạo và yêu cầu xoá: huỷ phiên sẽ làm việc đó ngay lập tức. Với mọi việc khác, hãy viết cho [contact@onesend.click](mailto:contact@onesend.click).

Người vận hành có thể cập nhật chính sách này. Ngày thay đổi gần nhất: 8 tháng 12 năm 2026.
