# Sổ vật tư Omni

Ghi nhận thông tin vật tư do Omni gửi, xem dashboard và đối soát. Hai vai: **Omni store** và **HQ**.

1. **Ghi nhận**: chọn file Excel (chỉ đọc sheet `OMNI-RECORD`, bố cục tùy ý) hoặc dán nội dung mail / tin nhắn. Xem lại, sửa, lưu.
2. **Dashboard & đối soát**: số theo nhóm, vật tư, tháng, store. Bảng đối soát so số nguồn với số chốt; Omni sửa được số chốt, có lý do và lịch sử.
3. **HQ**: thêm nhập hộ, phân nhóm vật tư, cấp mã đăng nhập.

Nhóm: vật tư đóng gói, văn phòng phẩm, túi xốp / túi nilong siêu thị, và nhóm khác (HQ chia nhóm phụ sau).

## Mã nguồn

Không cần build, GitHub Pages phục vụ thẳng thư mục gốc.

| File | Việc |
|---|---|
| `src/xlsx.js` | Đọc .xlsx trong trình duyệt |
| `src/parse.js` | Hiểu bảng và câu chữ |
| `src/ledger.js` | Nhóm, khớp tên, giá, đối soát, dashboard |
| `src/draft.js` | Bản nháp và phiếu gửi đi |
| `src/api.js` | Gọi máy chủ Supabase đang dùng |
| `src/app.js` | Giao diện |
| `ban-cu/` | Bản đầy đủ trước đây (giá, hóa đơn, tồn, chốt kỳ), chung dữ liệu |

Máy chủ chỉ có hai loại `dong_goi` và `van_phong_pham`. Nhóm túi suy ra từ cờ `isBag` hoặc tên; nhóm khác được ghi trong tên vật tư dạng `Tên [Nhóm: Khác]` và app ẩn phần này.

```bash
npm start          # http://localhost:8080
npm test           # kiểm thử phần đọc và tính
node tests/ui.mjs  # chạy trọn luồng trên trình duyệt với máy chủ giả (cần Playwright)
```
