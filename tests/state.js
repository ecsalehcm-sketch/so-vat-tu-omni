// Dữ liệu giả cho kiểm thử, cùng hình dạng với state máy chủ trả về.
export const state = () => ({
  today: '2027-03-20', year: 2027, start: '2027-01', settings: {},
  stores: [
    { code: '1001', name: 'Tân Phú', region: 'Nam', type: 'A', active: true, pics: ['Lan', 'Minh'] },
    { code: '1002', name: 'Bình Dương', region: 'Nam', type: 'B', active: true, pics: [] },
    { code: '1003', name: 'Long Biên', region: 'Bắc', type: 'A', active: true, pics: [] },
  ],
  items: [
    { id: 'nho', name: 'Túi xốp nhỏ', shortName: 'Túi nhỏ', unit: 'kg', isBag: true, category: 'dong_goi', status: 'chinh_thuc', prices: [{ from: '2027-01-01', price: 40000 }] },
    { id: 'lon', name: 'Túi xốp lớn', shortName: 'Túi lớn', unit: 'kg', isBag: true, category: 'dong_goi', status: 'chinh_thuc', prices: [{ from: '2027-01-01', price: 42000 }] },
    { id: 'keo', name: 'Băng keo trong', shortName: 'Băng keo', unit: 'cuộn', category: 'dong_goi', status: 'chinh_thuc', prices: [{ from: '2027-01-01', price: 15000 }] },
    { id: 'thung', name: 'Thùng carton', shortName: 'Thùng', unit: 'cái', category: 'dong_goi', status: 'chinh_thuc', prices: [] },
    { id: 'a4', name: 'Giấy A4', shortName: 'Giấy A4', unit: 'ream', category: 'van_phong_pham', status: 'chinh_thuc', prices: [{ from: '2027-01-01', price: 70000 }] },
  ],
  receipts: [], orders: [], expenses: [], noReceipt: [], closed: {}, storeMonths: {}, aliases: {}, learned: {}, suppliers: [], stock: [], invoices: [], omniOrders: {},
});
