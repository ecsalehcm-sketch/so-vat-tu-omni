"""Tạo file mẫu nhiều kiểu bố cục cho kiểm thử: python3 tests/make_xlsx.py (cần openpyxl)."""
import datetime, os
from openpyxl import Workbook
D = os.path.join(os.path.dirname(__file__), 'files'); os.makedirs(D, exist_ok=True)
def save(name, rows, merges=(), sheet='OMNI-RECORD', tweak=None):
    wb = Workbook(); w0 = wb.active; w0.title = 'Tổng hợp'
    w0.append(['Tên', 'Số lượng']); w0.append(['KHÔNG ĐƯỢC ĐỌC', 999])
    ws = wb.create_sheet(sheet)
    for r in rows: ws.append(r)
    for m in merges: ws.merge_cells(m)
    if tweak: tweak(ws)
    wb.save(f'{D}/{name}.xlsx')
save('chuan', [
    ['BÁO CÁO VẬT TƯ OMNI THÁNG 3/2027'], ['Siêu thị: 1001 Tân Phú'], [],
    ['STT', 'Tên vật tư', 'Quy cách', 'ĐVT', 'SL đặt', 'SL thực nhận', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
    ['I', 'VẬT TƯ ĐÓNG GÓI'],
    [1, 'Băng keo trong', None, 'cuộn', 20, 18, 15000, 270000, 'thiếu 2'], [2, 'Thùng carton', '30x20x10', 'cái', 50, 50, 5000, 250000],
    ['II', 'VĂN PHÒNG PHẨM'], [3, 'Giấy A4', None, 'ream', 5, 5, 70000, 350000], [4, 'Bút bi xanh', None, 'cây', 10, None],
    ['III', 'NHÓM KHÁC'], [5, 'Dép đi trong kho', None, 'đôi', 4, 4],
    [None, 'Tổng cộng', None, None, 89, 77]], ['A1:I1'])
save('store_ngang', [
    ['Vật tư', 'ĐVT', '1001 Tân Phú', None, '1002 Bình Dương', None, 'Tổng'], [None, None, 'SL đặt', 'SL nhận', 'SL đặt', 'SL nhận', None],
    ['Túi xốp nhỏ', 'kg', 20, 19.5, 10, 10, 29.5], ['Túi xốp lớn', 'kg', 30, 30, None, None, 30]], ['A1:A2', 'B1:B2', 'C1:D1', 'E1:F1', 'G1:G2'])
save('thang_ngang', [['Hàng hóa', 'Đơn vị', 'Tháng 1', 'Tháng 2', 'Tháng 3'], ['Túi xốp nhỏ', 'kg', 11, 12, 13], ['Băng keo trong', 'cuộn', 1, 2, 3]])
save('khong_tieu_de', [[1, 'Túi xốp nhỏ', 'kg', 20], [2, 'Băng keo trong', 'cuộn', 6], [3, 'Giấy A4', 'ream', 2]])
save('xoay_doc', [['Tên hàng', 'Túi xốp nhỏ', 'Giấy A4'], ['Đơn vị', 'kg', 'ream'], ['Số lượng', 12, 3]])
save('hang_ngang', [['Ngày', 'Store', 'Túi xốp nhỏ', 'Túi xốp lớn', 'Băng keo trong'], [datetime.date(2027, 3, 5), 1001, 5, 6, 7], [datetime.date(2027, 3, 6), 1002, 8, None, 9]])
save('canh_nhau', [['Tên', 'SL', 'ĐVT', None, 'Tên', 'SL', 'ĐVT'], ['Túi xốp nhỏ', 5, 'kg', None, 'Giấy A4', 2, 'ream'], ['Túi xốp lớn', 6, 'kg', None, 'Kẹp giấy', 3, 'hộp']])
def lech(ws):
    for r, (a, b) in enumerate([('Mặt hàng', 'Số lượng'), ('Túi xốp nhỏ', '20 kg'), ('Băng keo trong', '6 cuộn')]):
        ws.cell(12 + r, 5, a); ws.cell(12 + r, 9, b)
    ws.cell(10, 5, 'Ngày 15/3/2027')
    ws.row_dimensions[14].hidden = True
save('lech_vi_tri', [], tweak=lech)
save('cau_chu', [['Update vật tư store 1001'], ['Túi xốp nhỏ 20kg'], ['Băng keo trong: 6 cuộn'], ['Giấy A4 - 2 ream']])
save('co_ngay', [['Ngày nhận', 'Cửa hàng', 'Nhóm', 'Nội dung', 'Số lượng', 'Đơn vị tính'],
    [datetime.date(2027, 3, 2), 'Tân Phú', 'Văn phòng phẩm', 'Kéo cắt', 2, 'cái'], [datetime.date(2027, 3, 9), 'Bình Dương', 'Đóng gói', 'Màng PE', 4, 'cuộn']])
save('ten_thuong', [['Tên', 'SL', 'ĐVT'], ['Giấy A4', 1, 'ream']], sheet=' omni-record ')
save('thieu_sheet', [['Tên', 'SL'], ['Giấy A4', 1]], sheet='OMNI RECORD 2')
