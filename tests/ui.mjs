// Chạy thử trọn luồng trên trình duyệt với máy chủ giả: node tests/ui.mjs [thư mục ảnh chụp]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { state } from './state.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.argv[2];
const ROOT = new URL('..', import.meta.url).pathname;
const web = createServer((q, r) => {
  const p = q.url.split('?')[0].replace(/\/$/, '/index.html');
  try { const b = readFileSync(ROOT + p); r.setHeader('content-type', { js: 'text/javascript', css: 'text/css', html: 'text/html' }[p.split('.').pop()] ?? 'application/octet-stream'); r.end(b); } catch { r.statusCode = 404; r.end(); }
}).listen(0);
const url = `http://localhost:${web.address().port}/`;

// Máy chủ giả: chỉ mô phỏng các lệnh giao diện dùng.
const db = state();
let who = null, v = 1, n = 0, confirmOnce = false;
const calls = [];
const exec = {
  addReceipt: (p, by) => {
    if (confirmOnce && !p.confirmed) return { needConfirm: ['Số lượng gấp 5 lần bình quân.'] };
    const slip = `P${++n}`;
    const receipts = p.lines.map((l) => {
      let id = l.itemId;
      if (l.newItem) db.items.push({ id: (id = `m${++n}`), ...l.newItem, shortName: l.newItem.name, status: 'chinh_thuc', ownStore: p.store, prices: [] });
      return { id: `r${++n}`, slip, store: p.store, date: p.date, itemId: id, qty: l.qty, note: p.note, status: 'da_xac_nhan', method: p.method, enteredBy: by, history: [], orderId: null, photo: null };
    });
    db.receipts.push(...receipts);
    return { slip, receipts, status: 'da_xac_nhan' };
  },
  editReceipt: (p, by) => {
    const r = db.receipts.find((x) => x.id === p.id);
    if (r.qty !== p.patch.qty) r.history.push({ at: db.today, by, field: 'Số lượng', old: r.qty, new: p.patch.qty, reason: p.reason });
    Object.assign(r, p.patch);
    return {};
  },
  cancelReceipt: (p) => ((db.receipts.find((x) => x.id === p.id).status = 'da_huy'), {}),
  setItemCategory: (p) => ((db.items.find((x) => x.id === p.itemId).category = p.category), {}),
  updateItem: (p) => ((db.items.find((x) => x.id === p.itemId)[p.field] = p.value), {}),
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.route('**/functions/v1/omni', (route) => {
  const b = JSON.parse(route.request().postData());
  calls.push(b);
  const ok = (json) => route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
  if (b.op === 'info') return ok({ stores: db.stores });
  if (b.op === 'login') { who = b.who; return ok({ token: 't' }); }
  if (b.op === 'load') return ok({ role: who === 'HQ' ? 'hq' : 'omni', store: who === 'HQ' ? null : who, v, state: db });
  if (b.op === 'exec') { const result = exec[b.name](b.payload, b.by); return ok({ result, state: db, v: ++v }); }
  if (b.op === 'access') return ok({ rows: [{ who: 'HQ', created: '2027-01-02', last: '2027-03-19' }] });
  if (b.op === 'issue') return ok({ code: 'AB2C-D3EF' });
  return ok({});
});
const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
const login = async (w) => {
  await page.goto(url);
  await page.selectOption('[name=who]', w);
  await page.fill('[name=code]', 'X');
  await page.click('text=Vào sổ');
  await page.waitForSelector('nav');
};

// Omni: đọc file, xem lại, lưu
await login('1001');
await page.fill('#who', 'Lan');
await page.setInputFiles('#file', `${ROOT}tests/files/chuan.xlsx`);
await page.waitForSelector('.draft');
assert.equal(await page.locator('.draft tbody tr').count(), 4);
await shot('1-xem-lai');
await page.locator('.draft [data-f=qty]').first().fill('17');
await page.keyboard.press('Tab');
for (let i = 0; i < 5 && (await page.locator('[data-act=okLine]').count()); i++) await page.locator('[data-act=okLine]').first().click();
confirmOnce = true;
await page.click('[data-act=save]');
await page.click('dialog >> text=Vẫn lưu');
await page.waitForSelector('#doisoat');
confirmOnce = false;
assert.equal(db.receipts.length, 4);
assert.equal(db.items.at(-1).name, 'Dép đi trong kho [Nhóm: Khác]');
const row = page.locator('.rec tr', { hasText: 'Băng keo trong' });
assert.match(await row.innerText(), /18[\s\S]*−1/);

// Omni: điều chỉnh ngay trên bảng đối soát
const a4 = page.locator('.rec tr', { hasText: 'Giấy A4' });
await a4.locator('[data-qty]').fill('4');
await page.keyboard.press('Enter');
await page.fill('dialog [name=reason]', 'đếm lại');
await page.click('dialog button.pri');
await page.waitForFunction(() => !document.querySelector('dialog').open);
assert.equal(db.receipts.find((r) => r.itemId === 'a4').qty, 4);
assert.match(await a4.innerText(), /5[\s\S]*−1/);

// Omni: tin nhắn, có dòng của store khác
await page.click('nav >> text=Ghi nhận');
await page.fill('#text', '1001: túi nhỏ 5kg, túi lớn 6kg ngày 12/2\n1002: túi nhỏ 7kg');
await page.click('text=Đọc nội dung');
assert.equal(await page.locator('.draft tbody tr').count(), 2);
assert.match(await page.locator('details').innerText(), /1 dòng không lấy/);
await page.click('[data-act=save]');
await page.waitForSelector('#doisoat');
await page.selectOption('#period', '2027-03');
await shot('2-dashboard');
await page.setViewportSize({ width: 390, height: 844 });
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'tràn ngang trên điện thoại');
await shot('3-dien-thoai');
await page.setViewportSize({ width: 1280, height: 900 });
// File sai sheet
await page.click('nav >> text=Ghi nhận');
await page.setInputFiles('#file', `${ROOT}tests/files/thieu_sheet.xlsx`);
await page.waitForSelector('text=không có sheet tên OMNI-RECORD');
// Đọc lại file cũ: dòng đã ghi (cùng số) bị bỏ chọn sẵn
await page.setInputFiles('#file', `${ROOT}tests/files/chuan.xlsx`);
await page.waitForSelector('text=Đã ghi ở phiếu');
await page.click('text=Đăng xuất');
await page.click('dialog button.pri');

// HQ: nhập hộ nhiều store trong một file, phân nhóm
await page.waitForSelector('#login');
await login('HQ');
await page.click('nav >> text=Nhập hộ store');
await page.setInputFiles('#file', `${ROOT}tests/files/store_ngang.xlsx`);
await page.waitForSelector('.draft');
await page.click('[data-act=save]');
await page.waitForSelector('#doisoat');
assert.equal(calls.filter((c) => c.name === 'addReceipt' && c.payload.method === 'HQ').length, 2);
await shot('4-hq');
await page.click('nav >> text=Phân nhóm');
await page.locator('tr', { hasText: 'Dép đi trong kho' }).locator('select').selectOption('+');
await page.fill('dialog [name=n]', 'Đồng phục');
await page.click('dialog button.pri');
await page.fill('dialog [name=reason]', 'phân loại');
await page.click('dialog button.pri');
await page.waitForSelector('text=Đã đổi nhóm');
assert.equal(db.items.at(-1).name, 'Dép đi trong kho [Nhóm: Đồng phục]');
await shot('5-phan-nhom');
await page.click('nav >> text=Mã đăng nhập');
await page.waitForSelector('text=Đã cấp');
assert.deepEqual(errors, []);
console.log('UI: đạt');
await browser.close();
web.close();
