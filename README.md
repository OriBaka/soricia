# Soricia — nhạc & anime do cộng đồng bình chọn

Trang web gồm hai trang riêng: `index.html` (nhạc) và `anime.html` (anime), dùng chung CSS/JS, dữ liệu và bảng quản lý.
Chạy hoàn toàn bằng HTML/CSS/JavaScript tĩnh, không cần cài đặt hay build.

**Website:** https://oribaka.github.io/soricia/

> Nếu website chưa tải được, cần bật GitHub Pages **một lần duy nhất**:
> vào `Settings → Pages → Build and deployment → Source → Deploy from a branch`,
> chọn `main` / `/(root)` rồi bấm `Save`.

## Thêm/sửa ngay trên web (chế độ chủ web)

Người xem bình thường **chỉ thấy nút chấm điểm**. Để hiện nút Quản lý / Thêm / Sửa / Xoá trên trình duyệt của bạn:

- Mở `https://oribaka.github.io/soricia/?admin=1` một lần. Trình duyệt sẽ nhớ chế độ này.
- Mở link gốc `https://oribaka.github.io/soricia/` sau đó vẫn thấy đủ nút quản lý trên máy bạn.
- Để tắt trên máy đó: mở `?admin=0`.

Đây là chế độ ẩn giao diện, không phải đăng nhập bảo mật: ai biết tham số cũng bật được, nhưng họ chỉ sửa được dữ liệu trong **trình duyệt của họ**, không đổi được web chung hay repo GitHub.

1. Vào website ở chế độ chủ web, bấm nút **Quản lý** ở góc trên (hoặc **+ Thêm bài hát** / **+ Thêm anime** trong từng mục).
2. Điền thông tin: tên, nghệ sĩ/tên phụ, thể loại (gõ thể loại mới tuỳ thích; một anime có thể có nhiều thể loại, cách nhau bằng dấu phẩy như `Action, Drama, Mecha`), điểm 0–10, năm, số tập, trạng thái và ghi chú. Bộ lọc anime sẽ tách từng thể loại để lọc riêng.
3. Chọn ảnh bìa/poster nếu có — ảnh tự động nén trước khi lưu. Với anime, bấm **✦ Tìm poster gợi ý** để lấy ảnh từ Jikan theo tên anime, rồi đổi sang ảnh khác nếu muốn.
4. Bấm **Thêm** hoặc **Lưu thay đổi**. Nút **✎ Sửa / ✕ Xoá** luôn hiện trên từng bài/anime — bấm **✎ Sửa** để đổi điểm, ghi chú hoặc thêm ảnh cho mục đã có. Sau khi xoá, toast hiện nút **Hoàn tác** trong 8 giây để khôi phục.

Dữ liệu được lưu trong **trình duyệt của thiết bị đó** (`localStorage`). Ảnh bìa có sẵn nằm riêng trong `assets/covers/` và `data/data.js` chỉ giữ đường dẫn tới file. Ảnh bạn tự tải lên được cất trong **IndexedDB**, localStorage chỉ giữ mã `idb:<key>` nên không vướng hạn mức ~5MB; khi đẩy lên Firebase hoặc xuất file thì ảnh được nhét lại thành `data:image/...` đầy đủ. Để mang sang thiết bị khác hoặc đưa lên GitHub, mở tab **Dữ liệu**:

- **Tải file JSON**: sao lưu / nhập lại ở thiết bị khác.
- **Tải file data.js**: thay nội dung `data/data.js` trên GitHub, commit/push để mọi người đều thấy danh sách mới. Nếu file từ Drive còn nhét ảnh base64, chạy `node tools/extract-covers.js` để tách ảnh sang `assets/covers/` trước khi commit. File xuất ra tự gắn mốc `version` mới, nên người xem cũ sẽ tự lấy bản mới thay vì dùng dữ liệu đã lưu trong trình duyệt.
- **Thêm hàng loạt**: dán nhiều dòng `Tên | Nghệ sĩ | YouTube | Thể loại` (nhạc) hoặc `Tên | Tên phụ | Thể loại | Năm | Số tập` (anime), bấm **Xem trước** rồi **Thêm**. Dòng trùng tên tự động bỏ qua.
- **Khôi phục dữ liệu gốc**: quay lại nội dung hiện trong `data/data.js`.

Sau khi push lên `main`, GitHub Pages tự build lại trong vài phút. Nếu vẫn thấy bản cũ, mở `https://oribaka.github.io/soricia/?new=1` hoặc ép tải lại (`Ctrl+Shift+R` / `Cmd+Shift+R`).

## Đồng bộ từ Google Drive

Bạn có thể để file `data.js` trên Google Drive và nhắn mình cập nhật. Mình đọc file, thay `data/data.js`, commit/merge rồi kiểm tra lại web.

`data.js` nên có trường `version` (mốc thời gian). Khi phiên bản mới lên web, dữ liệu trong repo sẽ thắng dữ liệu đang lưu trong trình duyệt; bản cũ đã lưu được giữ lại và có thể khôi phục bằng nút **Khôi phục bản cũ trong trình duyệt** trong tab **Dữ liệu**. Nếu bạn tự sửa trên web sau đó, bản đó vẫn được giữ cho đến lần `data.js` tiếp theo thay đổi.

Ảnh trong `data.js` có thể là `data:image/...` (đã nén) hoặc URL `https://` công khai; ảnh chỉ nằm riêng trong Drive sẽ không tải được trên web công khai.

Tagline ở `profile.tagline` trong `data.js` được hiển thị ở chân trang của cả 4 trang (`assets/js/site-info.js`); không có tagline thì web giữ câu mặc định. Sau mỗi lần đồng bộ, chạy `node tools/extract-covers.js` để tách ảnh base64 sang `assets/covers/` và tăng `?v=` trong cả 4 file HTML.

## Tự động cập nhật lên web (không cần sửa file / nhắn mình)

Sau khi cấu hình, mỗi lần **Thêm / Sửa / Xoá** trong bảng Quản lý sẽ ghi thẳng lên Firebase. Khách truy cập thấy dữ liệu mới ngay, không cần commit `data.js` hay đợi Pages build.

### Thiết lập 1 lần trong Firebase Console
1. **Authentication → Sign-in method** → bật **Email/Password**.
2. **Authentication → Users → Add user** → tạo tài khoản chủ web (email + mật khẩu). Nhớ email này.
3. **Project settings → Your apps → Web app** → copy **Web API key** (giá trị này public, không phải secret).
4. **Realtime Database → Rules**: trong `firebase/rules.json`, thay `THAY_EMAIL_CHU_WEB@example.com` bằng email ở bước 2, rồi dán toàn bộ nội dung file vào tab Rules → **Publish**.
5. Điền Web API key vào `data/config.js`, trường `authApiKey` (hoặc nhắn mình để mình điền và commit). Chưa điền thì web vẫn chạy chế độ lưu trong trình duyệt như cũ.

### Ảnh: không cần trả phí (mặc định)
Firebase Storage yêu cầu nâng cấp project lên **Blaze (thanh toán)** — web này **không yêu cầu** và vẫn chạy miễn phí với Realtime Database. Mặc định `storageBucket: ""` trong `data/config.js`: ảnh bạn thêm được lưu trong **IndexedDB của trình duyệt**, còn danh sách (kèm đường dẫn ảnh) vẫn đồng bộ qua Firebase miễn phí.

Lưu ý: ảnh trong IndexedDB chỉ hiển thị trên **thiết bị đã thêm ảnh đó**. Để ảnh hiển thị với mọi người, gửi file `data.js` (có ảnh base64) cho mình qua Drive, mình sẽ trích xuất vào `assets/covers/` và đăng lên web — cách này không tốn phí.

Nếu sau này bạn bật Blaze: tạo bucket Storage, vào Storage → Rules dán `firebase/storage.rules` → **Publish**, rồi điền tên bucket vào `storageBucket` trong `data/config.js`. Ảnh mới sẽ tự đẩy lên `covers/...`; nếu upload lỗi thì vẫn rơi về IndexedDB.

### Nhóm C — gọn và an toàn hơn
- Ảnh tự thêm được **nén JPEG tối đa 1200px** trước khi lưu vào IndexedDB (hoặc upload lên Storage nếu sau này bật Blaze).
- Nút **🧹 Dọn ảnh cũ không dùng** trong tab Dữ liệu xoá các ảnh IndexedDB không còn được danh sách hiện tại hay bản sao lưu tham chiếu — nhớ bấm sau khi xoá nhiều bài/anime có ảnh.
- Khi thêm lẻ, web báo ngay nếu trùng tên + nghệ sĩ/tên phụ với mục đã có; vẫn cho phép sửa chính mục đó.
- **Nhật ký chủ web** ghi lại thêm/sửa/xoá/đổi trạng thái/thêm hàng loạt/nhập dữ liệu/khôi phục/đăng lên web/dọn ảnh, kèm `updatedAt` trên từng mục. Nhật ký **chỉ lưu trong trình duyệt của chủ web** và chỉ hiện trong tab Dữ liệu sau khi đăng nhập — không đẩy lên Firebase, nên khách xem thường không thấy. Tối đa 60 dòng gần nhất, có nút xoá.

### Trạng thái “Chưa xem” và điểm gốc trống
- Anime có thêm trạng thái **Chưa xem** (mặc định cho mục mới), cạnh `Đang xem` và `Đã xem`. Chip lọc và nút đổi nhanh trên card đều có cả ba trạng thái, bấm nhiều lần sẽ xoay vòng `Chưa xem → Đang xem → Đã xem → Chưa xem`, luôn có **Hoàn tác**.
- Ô **Điểm /10** của bài hát/anime có thể để trống — hiểu là **“chưa chấm”**, hiển thị `—`. Điểm trống không tính vào điểm trung bình và được xếp cuối khi chọn sort “Điểm cao nhất”.
- Phiếu vote của người xem vẫn chỉ nhận `1–10`; để trống nghĩa là chưa vote, mục vẫn nằm trong chip **Chưa vote**.

### Nhóm B — tiện hơn khi dùng hằng ngày
- Cả hai trang đều có thêm lựa chọn sắp xếp **Mới thêm**: mục có nhãn MỚI / vừa thêm lên đầu, kể cả khi chưa có điểm vote.
- Chip lọc trạng thái anime hiện kèm **số lượng** (`Đã xem 12`, `Đang xem 3`). Trên mỗi card anime có nút đổi nhanh `▶ Đang xem` / `✓ Đã xem xong`; chủ web đổi là đăng luôn lên Firebase và có **Hoàn tác**.
- Trang nhạc có card **🎧 Bài hát hôm nay**: chọn theo ngày cố định (UTC), ai mở cùng ngày thấy cùng một bài. Nút 🔗 copy link dạng `?daily=YYYY-MM-DD#item=song:...` để chia sẻ đúng bài của đúng ngày; bấm vào card sẽ mở trình phát YouTube.

### Tài khoản người xem, bình luận và phiếu vote
- Trên đầu trang có nút **👤 Đăng nhập**. Khách tạo tài khoản (Email/Password) để **bình luận bài hát/anime** và **gửi điểm**; mỗi tài khoản chỉ một phiếu cho mỗi mục, hạn chế spam vote.
- Khi tạo/đăng nhập tài khoản, web tự động **chuyển các phiếu ẩn danh đã vote trước đó sang UID tài khoản** và xoá bản ẩn danh — điểm không bị mất, cũng không bị tính trùng. Muốn tính năng này chạy được, Regina phải dán nội dung cập nhật của `firebase/rules.json` vào Firebase Console → Realtime Database → **Rules → Publish**.
- Bình luận là công khai (ai cũng đọc được), nhưng chỉ tài khoản đăng nhập mới gửi và chỉ người viết mới xoá được bình luận của mình. Tối đa 500 ký tự.
- **Thả tim và trả lời**: mỗi bình luận có nút ❤️ (bấm lại để bỏ tim, mỗi tài khoản một tim, số tim hiện ngay) và nút **↩ Trả lời** mở ô trả lời ngay bên dưới; trả lời hiện thụt lề dưới bình luận gốc kèm dấu ↳, xoá bình luận gốc thì các trả lời cũng ẩn theo. Thanh trên danh sách có **số bình luận/số trả lời** và 2 chip sắp xếp **Mới nhất / Nhiều tim**. Tim lưu ở node riêng `commentLikes/{item}/{commentId}/{uid}` nên **cần Publish bản Rules mới** (xem `firebase/rules.json`) thì mới lưu được; chưa Publish vẫn đọc/gửi bình luận bình thường, chỉ nút tim báo chưa lưu được.
- Nếu phiếu cũ chưa hiện dù đã đăng nhập, mở lại ô tài khoản và bấm **Đồng bộ lại phiếu đã vote**. Web thử chuyển lại phiếu ẩn danh; trong lúc chưa đồng bộ được, phiếu trên máy vẫn được giữ và không bị gắn nhầm “Chưa vote”. Lỗi `HTTP 401` ở bước này nghĩa là Rules trong Console chưa được Publish.
- Tài khoản người xem **không cấp quyền quản lý**; quyền sửa danh sách vẫn chỉ thuộc email chủ web. Đăng nhập chung một ô **Tài khoản**: nhập email chủ web + mật khẩu rồi bấm **Đăng nhập** là mở chế độ quản lý (không cần `?admin=1`); dùng email khác để bình luận và gửi điểm.
- Quá trình gộp/thu hồi phiếu chạy 5 phiếu một đợt, báo tiến độ, một phiếu lỗi không dừng cả quá trình — bấm chạy lại sẽ tiếp tục phần còn dở. Danh sách danh tính cũ hiện tách số phiếu nhạc/anime và 5 ký tự đầu của mã tài khoản để đối chiếu với Firebase Console → Authentication trước khi thu hồi.
- Nếu tài khoản Firebase của chủ web từng bị xoá/tạo lại (đổi mã UID) khiến phiếu cũ thành "mồ côi" không còn đăng nhập được, chủ web có mục **Thu hồi phiếu từ danh tính cũ** ngay trong ô Tài khoản: chọn danh tính cũ để chuyển toàn bộ phiếu + bình luận về tài khoản quản lý hiện tại. Việc xoá phiếu của danh tính khác cần quyền chủ web trong Rules (`auth.token.email` của chủ web khi xoá).
- Người từng vote bằng nhiều tài khoản có thể **gộp phiếu về một tài khoản**: ô Tài khoản (khi đã đăng nhập) có mục *Gộp phiếu từ tài khoản khác* — đăng nhập tài khoản cũ ngay tại đó, web chép mọi phiếu chưa có sang tài khoản hiện tại (điểm đã có được giữ nguyên), xoá bản ở tài khoản cũ và chuyển quyền sở hữu bình luận. Việc xoá phiếu UID cần thêm điều kiện `auth.uid == $voter` khi xoá trong `firebase/rules.json` (Publish lại sau khi cập nhật).
- **Biệt danh chỉ đặt 1 lần**: sau khi đặt, ô nhập biến mất và hiện "Biệt danh của bạn: … 🔒" (cơ chế đổi tên bằng xu/thẻ đổi tên để sau). Biệt danh **không được trùng**: web xí chỗ trong `names/{khoá-không-dấu}` nên cả biến thể bỏ dấu cũng tính là trùng; cần Publish `firebase/rules.json` bản có nút `names`. Tài khoản đã đặt tên từ trước được tự khoá và xí chỗ bổ sung khi đăng nhập.
- Mỗi tài khoản có **tên hiển thị** tự đặt (ô Tài khoản → Lưu tên hiển thị, tối đa 30 ký tự), lưu ở `users/{uid}.name`; bình luận hiện tên này thay cho phần đầu email, tên này cũng được đọc công khai (chỉ riêng trường `name` — cần Publish lại `firebase/rules.json`) để bảng **🏆 Người chấm tích cực** trong trang Của tôi hiện tên thay vì mã lạ. Trang Của tôi còn có **🌐 Số liệu vui**: tổng phiếu, điểm TB cộng đồng, số mục đã có người chấm, mục được chấm nhiều nhất và biểu đồ phân bố điểm 1–10.
- Tài khoản quản lý dùng được mọi tính năng như tài khoản thường: khi đăng nhập quản lý, web tự nối sang phiên người xem cùng email nên vote, bình luận và đồng bộ phiếu chạy bình thường; bình luận của quản lý hiện thêm nhãn **Chủ web**. Nếu đang đăng nhập sẵn một tài khoản thường khác, web giữ nguyên tài khoản đó thay vì ghi đè.
- Ô tìm kiếm và ô chấm điểm được chống trình duyệt tự điền nhầm: chúng ở trạng thái `readonly` cho đến khi người dùng thật sự chạm/bấm vào (trình duyệt không tự điền email/mật khẩu đã lưu vào ô readonly), kèm `name="q"`/`name="diem"` để không bị nhận diện là ô đăng nhập. Ô đăng nhập thật trong modal Tài khoản vẫn cho trình duyệt tự điền bình thường.
- Người dùng tự **đặt avatar** ngay trên trang cá nhân của mình (chỉ hiện khi trang là của mình và đang đăng nhập cùng trình duyệt): ảnh được cắt vuông, nén 128×128 JPEG và lưu ở `users/{uid}.avatar` (không dùng Storage trả phí); trường `avatar` được đọc công khai như `name` để người khác thấy — cần Publish `firebase/rules.json` bản mới nhất. Chưa Publish thì chủ trang vẫn tự thấy avatar của mình.
- **Huy hiệu**: mỗi người có lưới **🏅 Huy hiệu (đã mở/tổng)** ở trang cá nhân và trong **Của tôi**, tính hoàn toàn từ dữ liệu công khai nên không cần sửa Rules: 🌱 *Nhát chấm đầu tiên*, 🎧 *Thính giả* (10 bài), 🎼 *Dân chơi hệ Phonk* (30 bài), 🎬 *Mọt anime*, 💬 *Mở lời*, 🗣️ *Chủ xị bình luận* (10 bình luận), ⭐ *Đột phá* (Lv.6 Trúc Cơ), 🏆 *Kiến trúc sư Tier List* (5 mục) và 🌙 *Kẻ Dò Đường* (chỉ hiện với chính chủ trên máy đã tìm ra bí mật). Huy hiệu chưa mở hiện 🔒 kèm tiến độ kiểu `12/30 bài`; mở rồi thì sáng viền tím và ghi “Đã mở khoá”.
- **Chia sẻ đẹp**: dán link web lên Zalo/Facebook/Messenger giờ có **ảnh xem trước 1200×630** (`assets/share/og-soricia.jpg`, khai báo `og:image` + `twitter:card` cho cả 4 trang). Bấm **🔗 Chia sẻ** ở một bài/anime (hoặc nút chia sẻ “Bài hát hôm nay”) sẽ mở khung **thẻ chia sẻ 1080×1080** vẽ ngay trên máy bằng canvas — có ảnh bìa, tên, nghệ sĩ, thể loại, điểm cộng đồng và địa chỉ web; kèm nút **Chia sẻ** (gửi kèm ảnh qua hộp chia sẻ của điện thoại), **Tải ảnh** và **Copy link**. Ảnh bìa lỗi/chặn CORS hoặc máy không vẽ được canvas thì tự lùi về ảnh xem trước mặc định + copy link, không treo khung.
- **Easter egg**: bí mật nhỏ ở mọi trang, mở bằng **chạm 3 lần vào logo**, **giữ logo ~1 giây**, **gõ “soricia”** (gõ được ngay trong ô tìm kiếm, chỉ bỏ qua khi đang viết bình luận dài), hoặc chuỗi ↑ ↑ ↓ ↓ ← → ← → B A. Cuối trang có dòng **“🥚 Có một bí mật nhỏ trốn trong trang này · Xin gợi ý”** bấm vào để nhận gợi ý tăng dần nên người xem không bị bí; mỗi lần chạm logo có phản hồi rung nhẹ để biết mình đi đúng hướng. Mở ra khung có hiệu ứng nhẹ (tắt khi giảm chuyển động), tặng danh hiệu ẩn **🌙 Kẻ Dò Đường**; máy tự nhớ, logo có thêm 🌙 và danh hiệu hiện ở dòng thống kê trang cá nhân của chính bạn. Có gợi ý ẩn trong mã nguồn HTML cho ai tò mò xem source.
- Trang nhạc có khối **🆕 Cập nhật hôm nay**: liệt kê những bài được thêm hoặc chỉnh sửa trong ngày (giờ cập nhật + nhãn “Mới thêm”/“Vừa chỉnh sửa”, bấm vào là nhảy tới đúng bài trong bảng xếp hạng); hôm nào không có gì thì hiện một dòng nhắc nhẹ thay vì khối trống.
- Người xem có **Tier List tự do** tại `tierlist.html`: kéo thả (hoặc chạm chọn rồi chạm hạng trên điện thoại) bài hát/anime vào các hạng S–D mặc định như bảng mẫu, được **đổi tên/đổi màu/thêm/xoá hạng**, thêm **mục tự do ngoài danh sách**, đặt tên bảng, và **⚡ tự xếp theo điểm mình đã vote** (S ≥ 9.5 · A ≥ 9 · B ≥ 8 · C ≥ 7 · D < 7). Bảng tự lưu trên máy; đăng nhập thì đồng bộ lên `users/{uid}.tierlist` (giữ nguyên email/tên/avatar) và hiện nút **👀 Xem Tier List / ✏️ Tạo / sửa** ở trang cá nhân cùng nút trong trang Của tôi — người khác mở `tierlist.html?u=<uid>` xem được khi trường `tierlist` được đọc công khai trong `firebase/rules.json` (cần Publish bản mới nhất; chưa Publish thì chủ tài khoản vẫn tự xem/sửa được).
- Mỗi người dùng có **trang cá nhân công khai** tại `profile.html?u=<uid>`: avatar chữ cái, biệt danh, cấp độ, hạng EXP, số phiếu/bình luận và danh sách đã vote. Vào từ nút trong trang Của tôi (kèm nút copy link), bấm vào tên người bình luận, hoặc tên trong bảng vinh danh.
- **Cấp độ & kinh nghiệm (EXP)**: vote **+10 EXP/phiếu**, bình luận **+15 EXP cho bình luận đầu tiên trên mỗi mục** (bình luận thêm cùng mục không tính). EXP tính thẳng từ dữ liệu phiếu/bình luận hiện có nên mọi tài khoản cũ đều được **bù cấp ngược**, kể cả chủ web. Cấp hiển thị ở trang Của tôi, chip `Lv.x` cạnh tên trong bình luận và bảng Người chấm tích cực; mốc cấp (lên chậm): Lv.2=60, Lv.3=170, Lv.4=330, Lv.5=540, Lv.6=800 EXP… (mỗi cấp cần thêm hơn cấp trước 50 EXP). Mỗi **cảnh giới tu tiên gồm 5 cấp (tầng 1–5)**, đủ tầng 5 thì lên cấp kế là **đột phá** sang cảnh giới mới: 🌿 Luyện Khí → 🧱 Trúc Cơ → 💊 Kim Đan → 👶 Nguyên Anh → 🔥 Hóa Thần → 🌀 Luyện Hư → 💪 Hợp Thể → 🏔️ Đại Thừa → ⚡ Độ Kiếp → 🌌 Chân Tiên → 🌠 Địa Tiên → ☁️ Thiên Tiên → 🌟 Kim Tiên → ♾️ Đại La Kim Tiên → 🌙 Chuẩn Thánh → 🌞 Thánh Nhân. Ở tầng 5, thanh tiến độ báo "⚡ … ĐỘT PHÁ lên …!"; khi đột phá thật, trang Của tôi hiện thông báo chúc mừng một lần. Trang cá nhân có **khung avatar động theo cảnh giới**: Luyện Khí vòng thường, Trúc Cơ thở nhẹ, Kim Đan vòng vàng xoay, Nguyên Anh hai vòng ngược chiều, Hóa Thần rực lửa phát sáng, Luyện Hư xoáy tím, Hợp Thể cực quang, Đại Thừa hào quang vàng, Độ Kiếp chớp điện, Chân Tiên vòng vũ trụ đa sắc, trên nữa là hào quang thánh nhân (CSS thuần, tự tắt khi người dùng bật giảm chuyển động).
- Sau khi đăng nhập, nút **⭐ Của tôi** ở đầu trang mở trang cá nhân: thống kê số bài đã vote và điểm trung bình của mình, danh sách bài hát/anime đã vote kèm điểm của mình và điểm trung bình cộng đồng (bấm vào để nhảy tới đúng mục), cùng các bình luận mình đã viết (xoá được tại chỗ). Tên người bình luận là chủ web hiện **màu đỏ** kèm nhãn **Chủ web**, khác với người xem thường.
- Ô **Tài khoản** có **Quên mật khẩu?** (Firebase gửi email đặt lại mật khẩu) và **Đổi mật khẩu** khi đã đăng nhập (người xem hoặc quản lý). Bài hát chưa có ảnh bìa sẽ tự mượn thumbnail YouTube làm bìa hiển thị tạm. Nút **🔗 Chia sẻ** trên từng bài hát/anime mở hộp chia sẻ của máy trên điện thoại, không thì copy link `#item=…` mở đúng mục đó.
- Ô **Tài khoản** có **Quên mật khẩu?** (Firebase gửi email đặt lại mật khẩu) và **Đổi mật khẩu** khi đã đăng nhập (người xem hoặc quản lý). Bài hát chưa có ảnh bìa sẽ tự mượn thumbnail YouTube làm bìa hiển thị tạm. Nút **🔗 Chia sẻ** trên từng bài hát/anime mở hộp chia sẻ của máy trên điện thoại, không thì copy link `#item=…` mở đúng mục đó.

### Nhóm A — chắc chắn trước khi mở rộng
- Trong tab **Dữ liệu** của bảng quản lý có nút **📦 Gói cập nhật cho Drive**: tải về file zip gồm `data.js` + các ảnh bìa **Regina tự thêm** (đã nén JPEG tối đa 1200px) + `README.txt`. Regina chỉ cần gửi zip này qua Google Drive, Lucia giải nén đè vào repo là ảnh hiển thị public, không cần Storage trả phí.
- Cũng trong tab **Dữ liệu**, nút **Chạy kiểm tra** báo trạng thái đọc công khai, số mục trên web/Firebase, lần đồng bộ cuối và thử ghi một key tạm để xác nhận Rules đã Publish và đúng email chủ web. Key tạm tự xoá ngay sau khi thử.
- Khi có người đăng dữ liệu mới trong lúc bảng quản lý đang mở, một banner **“Có dữ liệu mới…”** hiện lên; bấm **Tải bản mới** sẽ lấy bản đó sau khi xác nhận (tránh đè mất thay đổi chưa lưu).

### Cách dùng
- Mở `https://oribaka.github.io/soricia/index.html?admin=1` (hoặc `anime.html?admin=1`) → bảng Quản lý hiện ô **Đăng nhập chủ web**.
- Đăng nhập xong thì thêm/sửa/xoá như trước. Mỗi thay đổi được đẩy lên node `collection` trên Firebase kèm `version` mới, nên mọi trình duyệt tự lấy bản mới.
- Lần đầu, bấm **Đăng danh sách hiện tại lên web** để đẩy dữ liệu bạn đang có lên Firebase.
- Khách bình thường không cần `?admin=1`: họ chỉ thấy nút vote và dữ liệu mới nhất. Đăng xuất bằng nút **Đăng xuất** trong bảng Quản lý.

## Bình chọn của người xem (Firebase Realtime Database)

Khách bấm vào ô chấm điểm (ô text lớn, hiện bàn phím số trên điện thoại), gõ điểm 1–10 (có thể lẻ như `8.5` hoặc `8,5`) rồi bấm **Gửi**. Web hiển thị **điểm trung bình cộng đồng** ở trên và **điểm gốc** bên dưới. Mỗi trình duyệt có một mã ngẫu nhiên nên chỉ một phiếu cho mỗi bài, nhưng **có thể gửi lại để sửa điểm** bất kỳ lúc nào — nút sẽ đổi thành **Sửa**.

Cài đặt một lần:

1. Tạo project miễn phí tại https://console.firebase.google.com (gói Spark).
2. Vào **Build → Realtime Database → Create database**.
3. Vào tab **Rules**, thay toàn bộ nội dung bằng file [`firebase/rules.json`](firebase/rules.json) rồi bấm **Publish**.
4. Giữ nguyên Database URL trong `data/config.js`:

```js
window.SITE_CONFIG = {
  firebaseUrl: "https://soricia-default-rtdb.firebaseio.com",
  votesPath: "votes"
};
```

5. Commit/push lên `main`. Nếu `firebaseUrl` để trống, web vẫn chạy và chỉ hiện điểm gốc.

Rules chỉ cho phép khách đọc bảng `votes` và ghi số từ 1–10 vào từng lượt chấm; không cho xoá hoặc ghi dữ liệu ngoài phạm vi đó. URL database là thông tin công khai, không phải secret.

### Publish Rules bằng dòng lệnh (không cần dán tay)

Repo đã có sẵn `firebase.json` (trỏ `database.rules` → `firebase/rules.json`) và `.firebaserc` (project `soricia`), nên chỉ cần 2 lệnh trong thư mục repo:

```bash
npx firebase-tools@latest login                 # đăng nhập fghrtyu1203@gmail.com
npx firebase-tools@latest deploy --only database --project soricia
```

Lần đầu `login` sẽ mở trình duyệt để chọn tài khoản. Máy chưa có Node thì cài Node LTS trước (`node --version` ≥ 18). Sau khi deploy, Console → **Realtime Database → Rules** sẽ hiện đúng nội dung file, và tab **Rules** báo *“Published”*.

Kiểm tra nhanh sau khi publish (đã có `commentLikes` là đúng bản mới):

```bash
curl "https://soricia-default-rtdb.firebaseio.com/commentLikes.json?shallow=true"
```

Cách khác nếu không muốn cài gì: mở https://console.firebase.google.com/project/soricia/database/soricia-default-rtdb/rules, dán toàn bộ `firebase/rules.json` rồi bấm **Publish**.

**Không có repo trên máy?** Dán nguyên khối này vào Terminal (macOS/Linux) — nó tự tải `rules.json` mới nhất từ GitHub rồi deploy:

```bash
npx --yes firebase-tools@latest login
mkdir -p ~/soricia-rules && cd ~/soricia-rules
curl -L -o rules.json https://raw.githubusercontent.com/OriBaka/soricia/main/firebase/rules.json
printf '{"database":{"instance":"soricia-default-rtdb","rules":"rules.json"}}' > firebase.json
npx --yes firebase-tools@latest deploy --only database --project soricia
curl "https://soricia-default-rtdb.firebaseio.com/commentLikes.json?shallow=true"
```

Deploy thành công sẽ in `✔  database: rules syntax for database soricia-default-rtdb is valid` và `✔  Deploy complete!`.

## Hai chế độ xem bài hát

Phần Âm nhạc có 2 tab:

- **Mỗi thể loại là một trang riêng**: `index.html` mở thẳng **trang Phonk** (trang khởi đầu); hàng nút **Chọn dòng nhạc: Phonk · LoFi · …** ngay dưới tiêu đề mục cho phép chuyển trang bằng một cú bấm, URL đổi theo (`?genre=Phonk`, `?genre=lofi` — gõ không dấu, không phân biệt hoa thường) và nút Back của trình duyệt hoạt động. Mở link chia sẻ của một bài ở thể loại khác thì web tự sang đúng trang thể loại đó. Mỗi trang chỉ có bài của thể loại ấy, số hạng `#01`, `#02`… đếm lại từ đầu, tiêu đề/kicker/mô tả/tên tab và bài nổi bật — bài hát hôm nay — thống kê đều theo trang đang mở.
- **Bảng xếp hạng**: xếp theo **điểm trung bình vote cộng đồng** (mặc định), hiện điểm trung bình, điểm gốc và ô chấm điểm. Mỗi bài có số hạng riêng `#01`, `#02`… (không chia sẻ hạng). Các bài cùng điểm được xếp ngẫu nhiên với nhau; thứ tự ngẫu nhiên này được lưu trong trình duyệt để không đổi mỗi lần tải lại. Có thể đổi kiểu sắp xếp bằng ô “Sắp xếp bài hát”. Có thêm 3 chip lọc **Tất cả / Đã vote / Chưa vote** (kèm số bài tính trong trang thể loại đang mở), dùng được ở cả hai tab; tab Vote còn có thanh tiến độ “Bạn đã chấm X/Y bài”. Sau khi gửi điểm, bài đó vẫn hiện lại tại chỗ để bạn kịp xem điểm, cho đến khi đổi bộ lọc.
- **Vote nhạc**: ẩn điểm cộng đồng, điểm gốc, thanh điểm và ô thống kê điểm trung bình. Mỗi bài chỉ hiện ô chấm 1–10; sau khi bạn bấm **Gửi**, bài đó mới lộ điểm trung bình, điểm gốc và cho phép **Sửa** điểm. Các bài chưa chấm vẫn giấu điểm. Tab này tự sắp theo thứ hạng có sẵn để không lộ điểm qua thứ tự sắp xếp; quay lại **Bảng xếp hạng** sẽ khôi phục kiểu sắp xếp cũ.

Phần Anime dùng **cùng cơ chế 2 tab** (`Bảng xếp hạng` / `Vote anime`): xếp theo điểm vote cộng đồng, số hạng riêng `#01`, cùng điểm thì trộn ngẫu nhiên, chip lọc **Tất cả / Đã vote / Chưa vote**, và tab Vote giấu điểm + sao cho đến khi bạn gửi phiếu. Phiếu anime được lưu riêng (`anime-<tên bộ>`) trên Firebase nên không lẫn với phiếu bài hát.

Ngoài chip thể loại, anime có thêm chip lọc **Tất cả / Đã xem / Đang xem**. Mục mới thêm trong vòng 7 ngày có nhãn **MỚI**. Mỗi bài/anime có nút **🔗 Chia sẻ** để copy link dạng `#item=anime:<tên>` — mở link sẽ cuộn tới đúng mục. Khi chế độ Firebase đang bật, web kiểm tra phiên bản dữ liệu mỗi 30 giây và tự lấy bản mới mà không cần tải lại trang (kể cả khi bạn đang mở tab cũ).

## 📊 Bảng điều khiển cho chủ web

Mở web bằng `?admin=1` (hoặc đang ở chế độ chủ web) → bấm **Quản lý** → tab **📊 Tổng quan**. Toàn bộ số liệu đọc trực tiếp từ Firebase, chỉ chủ web thấy, không ghi gì lên database.

- **4 thẻ số**: *Trong danh sách* (số bài + anime), *Tổng phiếu* (tách nhạc/anime), *Người đã chấm* (kèm trung bình phiếu/người), *Bình luận* (kèm số trả lời).
- **Biểu đồ 14 ngày**: số phiếu theo từng ngày (dựa trên `voteTimes`), kèm pill `🔥 N phiếu / 7 ngày`. Chưa có `voteTimes` thì hiện dòng nhắc publish Rules.
- **Top tăng hạng tuần này**: 5 mục nhận nhiều phiếu nhất trong 7 ngày, bấm tên là nhảy tới đúng bài/anime.
- **Cần chú ý**: mục thiếu ảnh bìa, bài thiếu link YouTube, mục chưa có lượt chấm — kèm tên vài mục đầu.
- **Bình luận mới nhất**: 5 bình luận gần nhất, có nhãn *trả lời* và thời gian tương đối (“3 giờ trước”).
- Nút **↻ Làm mới** tải lại số liệu; rời tab rồi quay lại cũng tự tải mới.
- Không tốn thêm quyền nào: chỉ đọc `votes`, `voteTimes`, `comments` (đều đang cho đọc công khai).

## Bảng xếp hạng tuần / tháng

Ngoài **Điểm cộng đồng**, ô **Sắp xếp** có thêm **🔥 Nổi bật tuần này** và **📅 Nổi bật tháng này** (cả trang nhạc và anime): mục nào nhận nhiều phiếu trong 7 / 30 ngày gần nhất thì đứng trước, hoà thì xếp theo điểm cộng đồng. Mỗi dòng hiện chip `🔥 N phiếu tuần này` (hoặc tháng) để thấy ngay mục đang được chấm nhiều; dưới thanh công cụ có dòng ghi chú nêu rõ mốc ngày đang tính.

Cách hoạt động: khi gửi/sửa điểm, web ghi thêm một dấu thời gian vào `voteTimes/{mục}/{uid}` (node riêng, vì `votes/{mục}/{uid}` chỉ chứa số điểm). Web đọc cả `votes` và `voteTimes` để tính. Nhờ vậy **không phải sửa dữ liệu phiếu cũ**.

Lưu ý:
- Các phiếu gửi **trước khi bật tính năng** không có mốc thời gian nên không được tính vào bảng tuần/tháng — bảng sẽ có dữ liệu ngay từ những phiếu đầu tiên sau đó, và ghi chú trên web nói rõ điều này.
- Cần publish lại Rules (đã có node `voteTimes`) theo mục **Publish Rules bằng dòng lệnh** ở trên; nếu chưa publish, việc chấm điểm **vẫn chạy bình thường** (bước ghi dấu thời gian chỉ là best-effort), chỉ bảng tuần/tháng chưa có số.
- Dấu thời gian lấy theo đồng hồ máy người gửi; sai lệch vài phút không ảnh hưởng thứ hạng.

## Tìm kiếm toàn trang và thanh điều hướng trên điện thoại

- **Tìm kiếm**: nút 🔍 trên thanh tiêu đề (mọi trang) hoặc bấm phím **`/`** (hoặc **Ctrl/⌘ + K**) để mở ô tìm kiếm. Gõ **tên bài, nghệ sĩ, tên anime hoặc thể loại** — không cần dấu, không phân biệt hoa thường (`sinos de natal` vẫn ra *Sinos De Natal*). Kết quả chia nhóm 🎵 Bài hát / 🎬 Anime, mỗi dòng có điểm và bấm là nhảy tới đúng mục (`index.html?genre=…#item=song:…` hoặc `anime.html#item=anime:…`). Điều khiển bằng **↑ ↓** để chọn, **Enter** để mở, **Esc** hoặc bấm ra ngoài để đóng. Khi chưa gõ gì, ô tìm kiếm gợi ý sẵn vài mục điểm cao. Phím `/` **không** cướp chữ khi bạn đang gõ trong ô nhập liệu, và dữ liệu luôn là bản mới nhất đang hiển thị (kể cả khi dữ liệu vừa được cập nhật từ Firebase).
- **Thanh điều hướng dưới đáy (điện thoại ≤760px)**: menu ngang trên tiêu đề được thay bằng thanh 5 mục cố định dưới đáy màn hình — **🎵 Nhạc · 🎬 Anime · 🏆 Tier · 🔍 Tìm · 👤 Của tôi** — có khoảng đệm an toàn cho iPhone và làm mờ nền. Mục đang mở được tô sáng; **Của tôi** tự trỏ tới `profile.html?u=<uid>` khi bạn đã đăng nhập. Không có cuộn ngang, không che nội dung (trang được chừa đệm dưới đáy), và giữ nguyên trên máy tính.

## Nghe nhạc ngay trên web

Mỗi bài có nút **▶ Nghe**: bấm mở trình phát YouTube dạng cửa sổ nhỏ góc màn hình, nhạc chạy ngay mà **vẫn cuộn trang, gõ điểm và vote được**. Kéo bằng thanh tiêu đề (có ký hiệu ⠿) để đặt cửa sổ nhạc ở bất cứ đâu; vị trí được nhớ lại sau khi tải lại trang. Nút **⤢** phóng to full màn hình, **🗕** thu nhỏ lại về vị trí đã kéo, **✕** đóng; phím Esc thu nhỏ rồi đóng. Link được lưu trong trường `youtube` của từng bài trong `data/data.js` (77/77 bài). Chủ web có thể dán link mới vào ô **Link YouTube** trong form Sửa/Thêm rồi lưu; chấp nhận cả `https://youtu.be/...`, `youtube.com/watch?v=...` hoặc ID 11 ký tự.

YouTube có thể chặn nhúng ở một số video/quốc gia; nút **Mở YouTube ↗** luôn có sẵn làm phương án dự phòng. Web chỉ nhúng video, không tải hoặc lưu file nhạc có bản quyền.

## Cấu trúc dữ liệu trong `data/data.js`

```js
window.SITE_DATA = {
  profile: { name: "Soricia" },
  songs: [
    { title: "Tên bài", artist: "Nghệ sĩ", genre: "Phonk", score: 10,
      year: 2025, note: "Cảm nghĩ", image: "assets/covers/ten-bai.jpg",
      youtube: "gIYb014up6g" }
  ],
  anime: [
    { title: "Tên anime", genre: "Drama", score: 9, year: 2018,
      episodes: 13, status: "Đã xem", note: "Cảm nghĩ", image: "assets/poster.jpg" }
  ]
};
```

- `score` thang 0–10; `rank` có thể thêm nếu muốn giữ thứ hạng riêng.
- `status`: `"Đã xem"` hoặc `"Đang xem"`.
- `image` tuỳ chọn: đường dẫn/local hoặc URL `https://`. Khi thêm trên web, ảnh được lưu dạng nén trong trình duyệt.

Chạy thử locally:

```bash
python3 -m http.server 8000
# mở http://localhost:8000
```

## Cấu trúc

```
index.html            Trang âm nhạc + bảng quản lý dùng chung
anime.html            Trang anime + bảng quản lý dùng chung
assets/css/style.css  Giao diện, ảnh thumbnail, bảng quản lý
assets/js/app.js      Render, lọc, lưu trình duyệt, nén ảnh, xuất/nhập
data/data.js          Dữ liệu khởi tạo (seed, chỉ chứa đường dẫn ảnh)
assets/covers/        Ảnh bìa/poster tách riêng khỏi data.js
data/config.js        Cấu hình Firebase Realtime Database
tools/extract-covers.js  Tách ảnh base64 sang assets/covers/ sau mỗi lần sync data.js
firebase/rules.json   Quyền cho khách vote (dán vào Firebase → Rules)
```
