import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readOmniSheet } from '../src/xlsx.js';
import { parseGrid, parseText } from '../src/parse.js';
import { toDraft, toSlips, draftError, preselect } from '../src/draft.js';
import { itemGroup, encodeItem, guessGroup, matchItem, originalQty, reconcile, dashboard } from '../src/ledger.js';
import { parseNum } from '../src/text.js';
import { state } from './state.js';

const s = state();
const env = { stores: s.stores, today: s.today };
const read = async (f) => { const b = readFileSync(new URL(`./files/${f}.xlsx`, import.meta.url)); return parseGrid(await readOmniSheet(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), env); };
const brief = (r) => r.lines.map((l) => [l.name, l.qty, l.unit, l.store, l.date].join('|'));

const cases = {
  chuan: ['Băng keo trong|18|cuộn|1001|2027-03-20', 'Thùng carton 30x20x10|50|cái|1001|2027-03-20', 'Giấy A4|5|ream|1001|2027-03-20', 'Dép đi trong kho|4|đôi|1001|2027-03-20'],
  store_ngang: ['Túi xốp nhỏ|19.5|kg|1001|', 'Túi xốp nhỏ|10|kg|1002|', 'Túi xốp lớn|30|kg|1001|'],
  khong_tieu_de: ['Túi xốp nhỏ|20|kg||', 'Băng keo trong|6|cuộn||', 'Giấy A4|2|ream||'],
  xoay_doc: ['Túi xốp nhỏ|12|kg||', 'Giấy A4|3|ream||'],
  canh_nhau: ['Túi xốp nhỏ|5|kg||', 'Túi xốp lớn|6|kg||', 'Giấy A4|2|ream||', 'Kẹp giấy|3|hộp||'],
  lech_vi_tri: ['Túi xốp nhỏ|20|kg||2027-03-15', 'Băng keo trong|6|cuộn||2027-03-15'],
  cau_chu: ['Túi xốp nhỏ|20|kg|1001|', 'Băng keo trong|6|cuộn|1001|', 'Giấy A4|2|ream|1001|'],
  co_ngay: ['Kéo cắt|2|cái|1001|2027-03-02', 'Màng PE|4|cuộn|1002|2027-03-09'],
  ten_thuong: ['Giấy A4|1|ream||'],
};
for (const [f, want] of Object.entries(cases)) test(`Excel: ${f}`, async () => assert.deepEqual(brief(await read(f)), want));
test('Excel: mỗi món một cột', async () => assert.equal((await read('hang_ngang')).lines.length, 5));
test('Excel: tiêu đề nhóm, dòng thiếu số được báo lại', async () => {
  const r = await read('chuan');
  assert.deepEqual(r.lines.map((l) => l.group), ['dong_goi', 'dong_goi', 'van_phong_pham', 'khac']);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0].text, /Bút bi xanh/);
});
test('Excel: file nhiều tháng chỉ chọn sẵn tháng mới nhất', async () => {
  const list = preselect(s, (await read('thang_ngang')).lines.map((l) => toDraft(s, false, '1001', l, 'x')), s.today);
  assert.deepEqual(list.filter((d) => d.on).map((d) => d.from), [13, 3]);
});
test('Excel: không có sheet OMNI-RECORD thì báo lỗi, không đọc sheet khác', () => assert.rejects(read('thieu_sheet'), /không có sheet tên OMNI-RECORD/));

test('Mail: bỏ lời chào, chữ ký, số điện thoại', () => {
  const r = parseText('Dear chị,\nUpdate tháng 2 store Tân Phú:\n1. Túi xốp nhỏ: 20kg\n- Băng keo trong x 10 cuộn\nVăn phòng phẩm:\n- Bút bi 12 cây; kẹp giấy 3 hộp\nHotline: 0909123456\nThanks', env);
  assert.deepEqual(brief(r), ['Túi xốp nhỏ|20|kg|1001|2027-02-28', 'Băng keo trong|10|cuộn|1001|2027-02-28', 'Bút bi|12|cây|1001|2027-02-28', 'kẹp giấy|3|hộp|1001|2027-02-28']);
});
test('Mail: một dòng nhiều món, nhiều store', () => {
  assert.deepEqual(brief(parseText('1001: túi nhỏ 5kg, túi lớn 6kg\n1002: túi nhỏ 7kg', env)), ['túi nhỏ|5|kg|1001|', 'túi lớn|6|kg|1001|', 'túi nhỏ|7|kg|1002|']);
  assert.deepEqual(brief(parseText('chị ơi 1002 nhận 50 thùng carton 30x20x10, 1.500 cái tem niêm phong ngày 12/3', env)), ['thùng carton 30x20x10|50|cái|1002|2027-03-12', 'tem niêm phong|1500|cái|1002|2027-03-12']);
});
test('Mail: bảng dán từ Excel', () => assert.deepEqual(brief(parseText('Tên\tĐVT\tSố lượng\nTúi xốp nhỏ\tkg\t20', env)), ['Túi xốp nhỏ|20|kg||']));
test('Mail: nhiều số mà không rõ thì hỏi lại', () => assert.match(parseText('Giấy in bill 57 80 10', env).lines[0].issue, /Có nhiều số/));

test('Số kiểu Việt Nam', () => {
  assert.equal(parseNum('1.500'), 1500);
  assert.equal(parseNum('15,5'), 15.5);
  assert.equal(parseNum('0.5'), 0.5);
  assert.ok(Number.isNaN(parseNum('abc')));
});
test('Phân nhóm', () => {
  for (const [n, g] of [['Túi xốp lớn', 'tui'], ['Túi nilong siêu thị', 'tui'], ['Túi rác đen', 'van_phong_pham'], ['Túi bóng khí', 'dong_goi'], ['Màng xốp hơi', 'dong_goi'], ['Băng keo trong', 'dong_goi'], ['Bút bi', 'van_phong_pham'], ['Sổ tay', 'van_phong_pham'], ['Dép kho', 'khac']]) assert.equal(guessGroup(n), g, n);
  for (const g of ['dong_goi', 'van_phong_pham', 'tui', 'khac', 'khac:Đồng phục']) for (const n of ['Áo thun', 'Túi vải', 'Túi xốp']) assert.equal(itemGroup(encodeItem(n, g)), g, `${n} ${g}`);
});
test('Khớp tên: đúng tên thì chắc, khác size hoặc khác món thì không', () => {
  assert.equal(matchItem(s, false, '1001', 'túi xốp nhỏ').item.id, 'nho');
  assert.equal(matchItem(s, false, '1001', 'Túi xốp nhỏ').sure, true);
  assert.notEqual(matchItem(s, false, '1001', 'Túi xốp vừa').sure, true);
  assert.equal(matchItem(s, false, '1001', 'Kéo cắt').item, null);
});
test('Khác đơn vị thì phải xem lại', () => assert.match(toDraft(s, false, '1001', { name: 'Giấy A4', qty: 2, unit: 'thùng' }, 'x').ask, /sổ tính theo ream/));
test('Phiếu: cộng dòng trùng, giữ số gốc khi Omni sửa trước khi lưu', () => {
  const a = toDraft(s, false, '1001', { name: 'Giấy A4', qty: 2, unit: 'ream' }, 'Excel: a.xlsx');
  const b = toDraft(s, false, '1001', { name: 'Giấy A4', qty: 3, unit: 'ream' }, 'Excel: a.xlsx');
  b.qty = '4';
  const [slip, ...rest] = toSlips(s, false, [a, b], s.today);
  assert.equal(rest.length, 0);
  assert.deepEqual(slip.lines, [{ itemId: 'a4', qty: 6, orderId: null }]);
  assert.equal(originalQty(s, { itemId: 'a4', qty: 6, note: slip.note, history: [] }), 5);
});
test('Kỳ đã chốt thì không lưu được', () => {
  const x = { ...s, storeMonths: { 1001: { '2027-03': { state: 'chot' } } } };
  assert.match(draftError(x, toDraft(x, false, '1001', { name: 'Giấy A4', qty: 2, unit: 'ream' }, 'x'), s.today), /đã chốt/);
});
test('Đối soát và dashboard', () => {
  const r = (id, itemId, qty, o = {}) => ({ id, slip: `P${id}`, store: '1001', date: '2027-03-10', itemId, qty, status: 'da_xac_nhan', note: '', history: [], enteredBy: 'Lan', method: 'QR', ...o });
  const x = { ...s, receipts: [r(1, 'nho', 18, { history: [{ field: 'Số lượng', old: '20', new: '18' }] }), r(2, 'a4', 2), r(3, 'keo', 5, { status: 'da_huy' }), r(4, 'lon', 5, { status: 'cho_xac_nhan' }), r(5, 'nho', 10, { date: '2027-02-10' })] };
  const rec = reconcile(x, { period: '2027-03', store: '1001' });
  assert.deepEqual(rec.map((e) => [e.r.id, e.origin, e.diff]), [[2, 2, 0], [4, 5, 0], [1, 20, -2]]);
  const d = dashboard(x, { period: '2027-03', store: '' });
  assert.equal(d.cost, 18 * 40000 + 2 * 70000);
  assert.deepEqual([d.pending, d.adjusted], [1, 1]);
  assert.deepEqual(d.items.map((i) => [i.name, i.now, i.prev]), [['Túi xốp nhỏ', 18, 10], ['Giấy A4', 2, 0]]);
});
