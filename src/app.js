import { api, AppError } from './api.js';
import { readFile, FileError, SHEET } from './xlsx.js';
import { parseGrid, parseText } from './parse.js';
import { NEW, toDraft, draftDate, draftQty, draftError, preselect, toSlips } from './draft.js';
import { clean, fmt, fmtMoney, fmtDate, fmtMonth, inputNum, parseNum, monthOf, round3 } from './text.js';
import {
  GROUPS, STATUS, groupName, mainGroup, itemGroup, itemName, encodeItem, storeName, activeStores, periods, isLocked, visibleItems,
  reconcile, sourceOf, dashboard, byUnit, sumCost,
} from './ledger.js';

/* ---------- Dựng HTML an toàn: mọi giá trị chèn vào đều được escape ---------- */
class Raw { constructor(s) { this.s = s; } }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const out = (v) => (v == null || v === false || v === true ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(out).join('') : esc(v));
const h = (parts, ...vals) => new Raw(parts.reduce((t, p, i) => t + out(vals[i - 1]) + p));
const $ = (sel, el = document) => el.querySelector(sel);
const root = $('#root');
const dlg = $('#dlg');

/* ---------- Trạng thái màn hình ---------- */
const UI_KEY = 'so-vat-tu-omni-v2';
const saved = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) ?? {}; } catch { return {}; } })();
const ui = {
  tab: '', period: '', who: saved.who ?? {}, store: '',
  f: { group: '', status: '', q: '' }, chart: 'tien',
  draft: [], skipped: [], tables: [], source: null, text: '', date: '', err: '', busy: false, allItems: false,
  codes: [], access: null,
};
const persist = () => { try { localStorage.setItem(UI_KEY, JSON.stringify({ who: ui.who })); } catch { /* máy chặn lưu */ } };
const S = () => api.state;
const isHq = () => api.who?.role === 'hq';
const myStore = () => (isHq() ? ui.store : api.who.store);
const userName = () => (isHq() ? 'HQ Operation' : clean(ui.who[api.who.store]));
const TABS = {
  omni: [['ghi', 'Ghi nhận'], ['so', 'Dashboard & đối soát']],
  hq: [['so', 'Dashboard & đối soát'], ['ghi', 'Nhập hộ store'], ['nhom', 'Phân nhóm vật tư'], ['ma', 'Mã đăng nhập']],
};
const message = (e) => (e instanceof AppError || e instanceof FileError ? e.message : (console.error(e), 'Có lỗi ngoài dự kiến, chưa lưu. Tải lại trang rồi thử lại.'));

let toastTimer;
function toast(t) {
  const el = $('#toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 5000);
}

/** Hộp thoại. ok(form) chạy khi bấm nút chính; ném lỗi thì hiện ngay trong hộp. Trả true nếu đã làm xong. */
function ask({ title, body = '', ok = 'Lưu', reason = false, onOk }) {
  return new Promise((done) => {
    let finished = false;
    dlg.innerHTML = out(h`<form method="dialog"><h3>${title}</h3><div class="stack">${body}
      ${reason && h`<label class="f">Lý do (bắt buộc)<input name="reason" autocomplete="off" /></label>`}</div>
      <p class="err gap" role="alert" hidden></p>
      <div class="row end gap"><button type="button" data-x>${onOk ? 'Bỏ qua' : 'Đóng'}</button>${onOk && h`<button class="pri">${ok}</button>`}</div></form>`);
    $('[data-x]', dlg).onclick = () => dlg.close();
    dlg.onclose = () => done(finished);
    $('form', dlg).onsubmit = async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const err = $('.err', dlg);
      err.hidden = true;
      const btn = $('button.pri', dlg);
      btn.disabled = true;
      try {
        if (reason && clean(f.reason).length < 3) throw new AppError('Ghi lý do trước khi tiếp tục.');
        await onOk(f);
        finished = true;
        dlg.close();
      } catch (x) {
        err.textContent = message(x);
        err.hidden = false;
        btn.disabled = false;
      }
    };
    dlg.showModal();
  });
}
const run = (name, payload) => api.exec(userName(), name, payload);
/** Lệnh có thể trả needConfirm: hỏi lại rồi gửi lần hai. */
async function runConfirm(name, payload) {
  const r = await run(name, { ...payload, confirmed: false });
  if (!r.needConfirm) return r;
  let res = null;
  const go = await ask({
    title: 'Kiểm tra lại trước khi lưu', ok: 'Vẫn lưu',
    body: h`<p class="b">${storeName(S(), payload.store ?? payload.patch.store)}, ${fmtDate(payload.date ?? payload.patch.date)}</p><ul>${r.needConfirm.map((t) => h`<li>${t}</li>`)}</ul>`,
    onOk: async () => { res = await run(name, { ...payload, confirmed: true }); },
  });
  return go ? res : null;
}

/* ---------- Khung ---------- */
function render() {
  const s = S();
  if (!s) return;
  const tabs = TABS[isHq() ? 'hq' : 'omni'];
  if (!tabs.some(([id]) => id === ui.tab)) ui.tab = tabs[0][0];
  if (!periods(s).includes(ui.period)) ui.period = periods(s).at(-1) ?? monthOf(s.today);
  ui.date ||= s.today;
  const views = { ghi: viewRecord, so: viewBook, nhom: viewGroups, ma: viewCodes };
  root.innerHTML = out(h`
    <header><div class="wrap"><h1>Sổ vật tư Omni 2027</h1><b>${isHq() ? 'EC OP HQ' : storeName(s, api.who.store)}</b>
      ${!isHq() && whoField()}<button class="lnk s" data-act="logout">Đăng xuất</button></div></header>
    <nav aria-label="Màn hình"><div class="wrap">${tabs.map(([id, t]) => h`<button data-act="tab" data-v="${id}" ${id === ui.tab && new Raw('aria-current="page"')}>${t}</button>`)}</div></nav>
    <main class="wrap">${views[ui.tab]()}</main>`);
}
function whoField() {
  const pics = (S().stores.find((x) => x.code === api.who.store)?.pics ?? []).filter(Boolean);
  return h`<label>Người nhập <input id="who" list="pics" value="${ui.who[api.who.store] ?? ''}" placeholder="Họ tên" autocomplete="off" /></label>
    <datalist id="pics">${pics.map((p) => h`<option value="${p}"></option>`)}</datalist>`;
}
const opt = (v, label, cur) => h`<option value="${v}" ${String(v) === String(cur) && new Raw('selected')}>${label}</option>`;
const dis = (b) => b && new Raw('disabled');
const swatch = (g) => h`<i class="dot g-${mainGroup(g)}"></i>`;
const subGroups = () => [...new Set(S().items.map(itemGroup).filter((g) => g.startsWith('khac:')))].sort((a, b) => a.localeCompare(b, 'vi'));
const groupOptions = (cur) => h`${GROUPS.map((g) => opt(g.id, g.name, cur))}${[...new Set([...subGroups(), ...(cur?.startsWith?.('khac:') ? [cur] : [])])].map((g) => opt(g, `Khác – ${groupName(g)}`, cur))}<option value="+">+ Nhóm phụ mới…</option>`;
/** Đổi lựa chọn "+ Nhóm phụ mới…" thành mã nhóm. Trả null nếu bỏ qua. */
async function resolveGroup(v) {
  if (v !== '+') return v;
  let g = null;
  await ask({
    title: 'Nhóm phụ mới', ok: 'Dùng nhóm này', body: h`<label class="f">Tên nhóm<input name="n" maxlength="40" placeholder="VD: Đồng phục" /></label>`,
    onOk: async (f) => {
      const n = clean(f.n).replace(/[[\]|]/g, '');
      if (!n) throw new AppError('Nhập tên nhóm.');
      g = GROUPS.find((x) => x.name.toLowerCase() === n.toLowerCase())?.id ?? (/^khác$/i.test(n) ? 'khac' : `khac:${n}`);
    },
  });
  return g;
}

/* ---------- Màn 1: ghi nhận ---------- */
function viewRecord() {
  const s = S();
  return h`<section><h2>Ghi nhận vật tư Omni${isHq() ? ' (HQ nhập hộ)' : ''}</h2>
    <div class="grid2">
      <div class="pick stack">
        <h3>File Excel</h3>
        <label class="drop" id="drop">Chọn hoặc thả file .xlsx vào đây<input type="file" id="file" accept=".xlsx,.xlsm" /></label>
        <p class="s mu">Chỉ đọc sheet tên <b>${SHEET}</b>, các sheet khác bỏ qua. Dòng, cột sắp xếp thế nào cũng được.</p>
      </div>
      <div class="pick stack">
        <label class="f">Nội dung mail hoặc tin nhắn<textarea id="text" rows="5" placeholder="VD:
Túi xốp nhỏ 20kg, băng keo trong 6 cuộn
Giấy A4: 2 ream">${ui.text}</textarea></label>
        <div><button class="pri" data-act="readText">Đọc nội dung</button></div>
      </div>
    </div>
    <div class="row gap">
      ${isHq() && h`<label class="f">Store mặc định<select id="defStore">${opt('', 'Theo file / chọn từng dòng', ui.store)}${activeStores(s).map((x) => opt(x.code, storeName(s, x.code), ui.store))}</select></label>`}
      <label class="f">Ngày ghi nhận (dòng không có ngày riêng)<input type="date" id="defDate" max="${s.today}" value="${ui.date}" /></label>
      <button class="low-btn" data-act="addLine">+ Thêm dòng tay</button>
    </div>
    ${ui.err && h`<p class="err gap" role="alert">${ui.err}</p>`}</section>
    ${ui.draft.length > 0 || ui.skipped.length > 0 ? viewDraft() : ''}`;
}
const needsLook = (d) => d.on && !!d.ask;
function viewDraft() {
  const s = S();
  const on = ui.draft.filter((d) => d.on);
  const look = on.filter(needsLook).length;
  const bad = on.filter((d) => draftError(s, d, ui.date)).length;
  return h`<section><div class="row sp"><h2>Xem lại trước khi lưu</h2><button data-act="clearDraft">Bỏ hết, đọc lại</button></div>
    <p class="mu" style="margin-bottom:10px">Đọc được ${ui.draft.length} dòng${ui.source && h` từ <b>${ui.source}</b>`}. Sửa thẳng trên bảng nếu cần.</p>
    ${ui.tables.filter((t) => t.key && t.values.length === 1 && t.choices.length > 1).map((t) => h`<label class="f colpick">Bảng ở ${t.where}, cột số lượng đang đọc
        <select data-table="${t.key}">${t.choices.map((c) => opt(c.at, c.label, t.values[0]))}</select></label>`)}
    ${ui.draft.length > 0 && h`<div class="scroll"><table class="draft"><thead><tr><th><span class="vh">Ghi</span></th><th>Vật tư</th><th>Nhóm</th><th>Số lượng</th><th>ĐVT</th><th>Ngày</th>${isHq() && h`<th>Store</th>`}<th>Cần xem</th></tr></thead>
      <tbody>${ui.draft.map(draftRow)}</tbody></table></div>`}
    ${ui.skipped.length > 0 && h`<details class="gap" ${ui.draft.length === 0 && new Raw('open')}><summary>${ui.skipped.length} dòng không lấy</summary><div class="scroll"><table><tbody>${ui.skipped.map((k, i) => h`<tr><td class="k mu">${k.where}</td><td class="w">${k.text}</td><td>${k.why}</td><td><button class="sm" data-act="takeSkipped" data-v="${i}">Đưa vào bảng</button></td></tr>`)}</tbody></table></div></details>`}
    ${ui.draft.length > 0 && h`<div class="savebar"><button class="pri" data-act="save" ${dis(!on.length || ui.busy)}>${ui.busy ? 'Đang lưu…' : `Lưu ${on.length} dòng`}</button>
      <span>${look > 0 && h`<b class="t-warn">${look} dòng cần xem lại.</b> `}${bad > 0 && h`<b class="err">${bad} dòng còn thiếu thông tin.</b>`}</span></div>`}</section>`;
}
function draftRow(d) {
  const s = S();
  const item = s.items.find((i) => i.id === d.itemId);
  const err = d.on ? draftError(s, d, ui.date) : null;
  const items = visibleItems(s, isHq(), d.store);
  return h`<tr data-id="${d.id}" class="${!d.on ? 'off' : err ? 'bad' : d.ask ? 'look' : ''}">
    <td><input type="checkbox" data-f="on" aria-label="Ghi dòng này" ${d.on && new Raw('checked')} /></td>
    <td class="w"><select data-f="itemId" aria-label="Vật tư">${opt(NEW, 'Vật tư mới', d.itemId)}${GROUPS.map((g) => {
      const list = items.filter((i) => mainGroup(itemGroup(i)) === g.id);
      return list.length > 0 && h`<optgroup label="${g.name}">${list.map((i) => opt(i.id, `${itemName(i)} (${i.unit})`, d.itemId))}</optgroup>`;
    })}</select>
      ${!item && h`<input data-f="name" aria-label="Tên vật tư mới" value="${d.name}" placeholder="Tên vật tư" />`}
      ${d.raw && h`<div class="s mu">${d.where && `${d.where}: `}“${d.raw}”</div>`}</td>
    <td><select data-f="group" aria-label="Nhóm" ${dis(item)}>${groupOptions(d.group)}</select></td>
    <td><input class="n" data-f="qty" inputmode="decimal" aria-label="Số lượng" value="${d.qty}" /></td>
    <td>${item ? item.unit : h`<input data-f="unit" aria-label="Đơn vị" value="${d.unit}" list="units" />`}</td>
    <td><input type="date" data-f="date" aria-label="Ngày" max="${s.today}" value="${draftDate(d, ui.date)}" /></td>
    ${isHq() && h`<td><select data-f="store" aria-label="Store">${opt('', 'Chọn…', d.store)}${activeStores(s).map((x) => opt(x.code, storeName(s, x.code), d.store))}</select></td>`}
    <td class="why">${err && h`<span class="err">${err}</span>`}${d.on && d.ask && h`<span>${d.ask}</span> <button class="sm" data-act="okLine">Đúng rồi</button>`}${!d.on && d.skip && h`<span class="mu">${d.skip}</span>`}</td></tr>`;
}

let lastSheet = null; // giữ để đọc lại khi đổi cột số lượng
const env = (pick) => ({ stores: S().stores, today: S().today, pick });
function takeResult(r, source) {
  const s = S();
  const store = myStore();
  ui.source = source;
  ui.tables = r.tables;
  ui.skipped = r.skipped;
  let lines = r.lines;
  if (!isHq()) {
    // Store chỉ ghi được sổ của mình.
    const other = lines.filter((l) => l.store && l.store !== store);
    if (other.length) {
      lines = lines.filter((l) => !l.store || l.store === store);
      ui.skipped = [...ui.skipped, ...other.map((l) => ({ where: l.where, text: l.raw, why: `Của store ${storeName(s, l.store)}`, foreign: true, line: { ...l, store: null } }))];
    }
  }
  ui.draft = preselect(s, lines.map((l) => toDraft(s, isHq(), store, l, source)), ui.date);
  ui.err = ui.draft.length ? '' : ui.skipped.length ? 'Chưa lấy được dòng nào có số lượng. Xem các dòng bên dưới.' : 'Không tìm thấy vật tư nào có số lượng.';
}
async function readExcel(file) {
  ui.err = '';
  try {
    lastSheet = await readFile(file);
    takeResult(parseGrid(lastSheet, env()), `Excel: ${file.name}`);
    if (lastSheet.sheetHidden) toast(`Sheet ${SHEET} đang bị ẩn trong file, app vẫn đọc.`);
  } catch (e) {
    Object.assign(ui, { draft: [], skipped: [], tables: [], err: message(e) });
  }
  render();
  if (ui.draft.length) $('.draft')?.closest('section').scrollIntoView({ behavior: 'smooth' });
}
async function saveDraft() {
  const s = S();
  if (!userName()) { toast('Nhập tên người nhập ở góc trên trước khi lưu.'); return $('#who')?.focus(); }
  const on = ui.draft.filter((d) => d.on);
  if (on.some((d) => draftError(s, d, ui.date))) return toast('Còn dòng thiếu thông tin, xem cột “Cần xem”.');
  if (on.some((d) => d.ask)) return toast('Còn dòng cần xem lại. Sửa, hoặc bấm “Đúng rồi” ở từng dòng.');
  ui.busy = true;
  ui.err = '';
  render();
  let count = 0;
  let lastDate = '';
  const stores = new Set();
  try {
    // Dựng lại phiếu sau mỗi lần lưu: món mới tạo ở phiếu trước sẽ được dùng lại, dòng đã lưu không gửi lần hai.
    for (;;) {
      const [slip] = toSlips(S(), isHq(), ui.draft.filter((d) => d.on), ui.date);
      if (!slip) break;
      const { ids, ...p } = slip;
      const r = await runConfirm('addReceipt', { ...p, method: isHq() ? 'HQ' : 'QR', photo: null });
      if (!r) break;
      count += ids.length;
      stores.add(p.store);
      if (p.date > lastDate) lastDate = p.date;
      ui.draft = ui.draft.filter((d) => !ids.includes(d.id));
    }
  } catch (e) {
    ui.err = `${count ? `Đã lưu ${count} dòng. Phần còn lại chưa lưu: ` : ''}${message(e)}`;
  }
  ui.busy = false;
  if (!S()) return; // vừa bị đăng xuất
  if (count && !ui.draft.some((d) => d.on)) {
    Object.assign(ui, { draft: [], skipped: [], tables: [], text: '', source: null, tab: 'so', period: monthOf(lastDate), f: { group: '', status: '', q: '' } });
    if (isHq()) ui.store = stores.size === 1 ? [...stores][0] : '';
    toast(`Đã lưu ${count} dòng.`);
    scrollTo(0, 0);
  }
  render();
}

/* ---------- Màn 2: dashboard + đối soát ---------- */
const units = (list) => (list.length ? list.map(([u, q]) => `${fmt(q)} ${u}`).join(' · ') : 'Chưa có');
const money = (x) => (x.cost == null ? null : fmtMoney(x.cost));
function viewBook() {
  const s = S();
  const store = myStore();
  const d = dashboard(s, { period: ui.period, store });
  const locked = store && isLocked(s, ui.period, store);
  return h`<div class="row filters-top">
      <label class="f">Kỳ<select id="period">${[...periods(s)].reverse().map((p) => opt(p, `${fmtMonth(p)}${isLocked(s, p, store) ? ' (đã chốt)' : ''}`, ui.period))}</select></label>
      ${isHq() && h`<label class="f">Store<select id="store">${opt('', 'Tất cả store', ui.store)}${activeStores(s).map((x) => opt(x.code, storeName(s, x.code), ui.store))}</select></label>`}
      ${locked && h`<span class="tag">Kỳ đã chốt, chỉ xem</span>`}</div>
    <section><h2>Dashboard ${fmtMonth(ui.period)}${store ? `, ${storeName(s, store)}` : ''}</h2>
      <div class="tiles">${d.groups.map((g) => h`<button class="tile ${ui.f.group === g.id ? 'on' : ''}" data-act="group" data-v="${g.id}" aria-pressed="${ui.f.group === g.id}">
          <span class="b">${swatch(g.id)}${g.name}</span><span class="v">${g.items} món</span><span>${units(g.units)}</span>
          <span class="s mu">${money(g) ?? (g.list.length ? 'Chưa có giá' : 'Chưa ghi nhận')}${g.missing > 0 && g.cost != null && `, ${g.missing} dòng chưa có giá`}</span></button>`)}</div>
      ${!d.now.length ? h`<p class="note gy gap">Kỳ này chưa ghi nhận vật tư nào.</p>` : h`<div class="ch gap">${chart(d)}${itemsTable(d)}</div>`}
      ${isHq() && !store && storeTable(d)}</section>
    ${viewReconcile(d)}`;
}
function itemsTable(d) {
  const list = d.items.filter((i) => !ui.f.group || mainGroup(i.group) === ui.f.group);
  const shown = ui.allItems ? list : list.slice(0, 10);
  return h`<div><h3>Theo vật tư</h3>${list.length ? h`<div class="scroll"><table><thead><tr><th>Vật tư</th><th class="n">Kỳ này</th><th class="n">Kỳ trước</th><th class="n">Tăng giảm</th></tr></thead><tbody>${shown.map((i) => {
    const diff = round3(i.now - i.prev);
    return h`<tr><td>${swatch(i.group)}${i.name}</td><td class="n b">${fmt(i.now)} ${i.unit}</td><td class="n">${i.prev ? fmt(i.prev) : '–'}</td><td class="n">${i.prev ? `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${fmt(Math.abs(diff))}` : '–'}</td></tr>`;
  })}</tbody></table></div>${list.length > 10 && h`<button class="lnk s" data-act="allItems">${ui.allItems ? 'Thu gọn' : `Xem đủ ${list.length} món`}</button>`}` : h`<p class="mu">Nhóm này chưa có món nào.</p>`}</div>`;
}
/* Biểu đồ cột 6 tháng. Chi phí hoặc số dòng: xếp chồng theo nhóm. Từng món: một màu của nhóm đó. */
function chart(d) {
  const keys = d.items.filter((i) => i.now || i.prev);
  if (ui.chart.startsWith('mon:') && !keys.some((i) => `mon:${i.key}` === ui.chart)) ui.chart = 'tien';
  const hasCost = d.months.some((m) => m.groups.some((g) => g.cost));
  if (ui.chart === 'tien' && !hasCost) ui.chart = 'dong';
  const item = keys.find((i) => `mon:${i.key}` === ui.chart);
  const label = (v) => (item ? `${fmt(v)} ${item.unit}` : ui.chart === 'tien' ? fmtMoney(v) : `${fmt(v)} dòng`);
  const short = (v) => (!item && ui.chart === 'tien' ? (v >= 1e6 ? `${fmt(v / 1e6, 1)} tr` : v >= 1e3 ? `${fmt(v / 1e3, 0)} k` : fmt(v, 0)) : fmt(v));
  const cols = d.months.map((m) => {
    const parts = item ? [{ id: mainGroup(item.group), v: m.qty(item.key) }] : m.groups.filter((g) => !ui.f.group || g.id === ui.f.group).map((g) => ({ id: g.id, v: (ui.chart === 'tien' ? g.cost : g.lines) ?? 0 }));
    return { period: m.period, parts, total: parts.reduce((t, p) => t + p.v, 0) };
  });
  const max = Math.max(...cols.map((c) => c.total), 1e-9);
  const legend = GROUPS.map((g) => g.id).filter((id) => cols.some((c) => c.parts.some((p) => p.id === id && p.v)));
  return h`<div><div class="row sp"><h3>Theo tháng</h3><select id="chart" class="auto" aria-label="Số liệu biểu đồ">${hasCost && opt('tien', 'Chi phí', ui.chart)}${opt('dong', 'Số dòng ghi nhận', ui.chart)}<optgroup label="Số lượng từng món">${keys.map((i) => opt(`mon:${i.key}`, `${i.name} (${i.unit})`, ui.chart))}</optgroup></select></div>
    <div class="cols" role="img" aria-label="${cols.map((c) => `${fmtMonth(c.period)}: ${label(c.total)}`).join('; ')}">${cols.map((c) => h`<div data-tip="${[fmtMonth(c.period), ...c.parts.filter((p) => p.v && !item).map((p) => `${groupName(p.id)}: ${label(p.v)}`), item ? `${item.name}: ${label(c.total)}` : `Cộng: ${label(c.total)}`].join('\n')}" tabindex="0">
        <span>${c.total ? short(c.total) : ''}</span>${[...c.parts].reverse().filter((p) => p.v).map((p) => new Raw(`<i class="g-${p.id}" style="height:${((p.v / max) * 82).toFixed(2)}%"></i>`))}</div>`)}</div>
    <div class="colx">${cols.map((c) => h`<span class="${c.period === ui.period ? 'b' : ''}">${fmtMonth(c.period)}</span>`)}</div>
    ${legend.length > 1 && h`<p class="s legend">${legend.map((g) => h`<span>${swatch(g)}${groupName(g)}</span>`)}</p>`}
    ${ui.chart === 'tien' && h`<p class="s mu">Chỉ gồm dòng đã có giá.</p>`}</div>`;
}
function storeTable(d) {
  return h`<div class="gap"><h3>Theo store</h3><div class="scroll"><table><thead><tr><th>Store</th>${GROUPS.map((g) => h`<th>${swatch(g.id)}${g.name}</th>`)}<th class="n">Chi phí</th></tr></thead><tbody>
    ${d.stores.map((x) => h`<tr><td><button class="lnk" data-act="store" data-v="${x.code}">${storeName(S(), x.code)}</button></td>${x.lines ? h`${x.groups.map((g) => h`<td>${g.lines ? units(g.units) : h`<span class="mu">–</span>`}</td>`)}<td class="n">${money(x) ?? 'Chưa có giá'}${x.missing > 0 && x.cost != null && ' *'}</td>` : h`<td colspan="5"><span class="tag t-am">Chưa ghi nhận</span></td>`}</tr>`)}</tbody></table></div>
    ${d.stores.some((x) => x.missing > 0 && x.cost != null) && h`<p class="s mu">* Còn dòng chưa có giá.</p>`}</div>`;
}
const TONE = { cho_xac_nhan: 'am', da_xac_nhan: 'gr', tra_lai: 'red', da_huy: '' };
const listNow = () => reconcile(S(), { period: ui.period, store: myStore(), ...ui.f });
function viewReconcile(d) {
  const list = listNow();
  const many = isHq() && !ui.store;
  const span = many ? 10 : 9;
  const blocks = [];
  for (const x of list) (blocks.at(-1)?.g === x.group ? blocks.at(-1) : (blocks.push({ g: x.group, list: [] }), blocks.at(-1))).list.push(x);
  return h`<section id="doisoat"><div class="row sp"><h2>Bảng đối soát ${fmtMonth(ui.period)}</h2><button data-act="csv" ${dis(!list.length)}>Xuất CSV</button></div>
    <p class="mu">“Số nguồn” là số đọc từ file hoặc tin nhắn, “Số chốt” là số dùng trong dashboard. Sửa thẳng ô “Số chốt” khi cần điều chỉnh.</p>
    ${(d.pending > 0 || d.returned > 0 || d.adjusted > 0) && h`<p class="row jump">${d.pending > 0 && h`<button class="sm" data-act="status" data-v="cho_xac_nhan">${d.pending} dòng chờ xác nhận, chưa tính vào dashboard</button>`}${d.returned > 0 && h`<button class="sm" data-act="status" data-v="tra_lai">${d.returned} dòng HQ trả lại</button>`}${d.adjusted > 0 && h`<button class="sm" data-act="status" data-v="lech">${d.adjusted} dòng lệch so với nguồn</button>`}</p>`}
    <div class="filters"><label class="f">Nhóm<select id="fgroup">${opt('', 'Tất cả nhóm', ui.f.group)}${GROUPS.map((g) => opt(g.id, g.name, ui.f.group))}${subGroups().map((g) => opt(g, `Khác – ${groupName(g)}`, ui.f.group))}</select></label>
      <label class="f">Trạng thái<select id="fstatus">${opt('', 'Tất cả, trừ đã hủy', ui.f.status)}${opt('lech', 'Lệch so với nguồn', ui.f.status)}${Object.entries(STATUS).map(([k, t]) => opt(k, t, ui.f.status))}</select></label>
      <label class="f">Tìm<input type="search" id="fq" value="${ui.f.q}" placeholder="Tên vật tư, mã phiếu, file…" /></label></div>
    ${!list.length ? h`<p class="note gy">Không có dòng nào khớp.</p>` : h`<div class="scroll"><table class="rec"><thead><tr><th>Ngày</th>${many && h`<th>Store</th>`}<th>Vật tư</th><th class="n">Số nguồn</th><th class="n">Số chốt</th><th>ĐVT</th><th class="n">Lệch</th><th class="n">Thành tiền</th><th>Nguồn</th><th>Trạng thái</th></tr></thead>
      ${blocks.map((b) => h`<tbody><tr class="gh"><td colspan="${span}">${swatch(b.g)}<b>${b.g.startsWith('khac:') ? `Khác – ${groupName(b.g)}` : groupName(b.g)}</b> <span class="mu">${b.list.length} dòng, số chốt ${units(byUnit(b.list.filter((x) => x.r.status !== 'da_huy')))}</span></td></tr>${b.list.map((x) => recRow(x, many))}</tbody>`)}</table></div>`}</section>`;
}
const canEdit = (r) => r.status !== 'da_huy' && !isLocked(S(), monthOf(r.date), r.store);
function recRow({ r, item, origin, diff, cost }, many) {
  const edit = canEdit(r);
  const src = sourceOf(r);
  return h`<tr data-r="${r.id}" class="${r.status === 'da_huy' ? 'x' : ''}"><td class="k">${fmtDate(r.date)}</td>${many && h`<td>${storeName(S(), r.store)}</td>`}
    <td class="w">${itemName(item)}</td><td class="n">${fmt(origin)}</td>
    <td class="n">${edit ? h`<input class="n qtyin" data-qty inputmode="decimal" aria-label="Số chốt ${itemName(item)}" value="${inputNum(r.qty)}" />` : h`<b>${fmt(r.qty)}</b>`}</td><td>${item.unit}</td>
    <td class="n">${diff ? h`<b class="t-warn">${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}</b>` : h`<span class="mu">0</span>`}</td>
    <td class="n">${r.borrow ? '–' : cost == null ? h`<span class="mu">Chưa có giá</span>` : fmt(cost, 0)}</td>
    <td class="s src">${src || 'Nhập tay'}<div class="mu">${r.slip}, ${r.enteredBy}</div></td>
    <td class="ns"><span class="tag ${TONE[r.status] && `t-${TONE[r.status]}`}">${STATUS[r.status] ?? r.status}</span>
      <div class="acts">${edit && r.status === 'cho_xac_nhan' && h`<button class="sm pri" data-act="confirm">Xác nhận</button>`}${edit && isHq() && r.status === 'cho_xac_nhan' && h`<button class="sm" data-act="return">Trả lại</button>`}${edit && h`<button class="lnk s" data-act="edit">Sửa</button><button class="lnk s" data-act="cancel">Hủy</button>`}${(r.history ?? []).length > 0 && h`<button class="lnk s" data-act="history">Lịch sử (${r.history.length})</button>`}</div></td></tr>`;
}
const patchOf = (r, p) => ({ date: r.date, store: r.store, itemId: r.itemId, qty: r.qty, orderId: r.orderId ?? null, note: r.note ?? '', ...p });
function needName() {
  if (userName()) return false;
  toast('Nhập tên người nhập ở góc trên trước khi sửa.');
  $('#who')?.focus();
  return true;
}
function checkQty(v, unit) {
  const n = parseNum(v);
  if (n == null || Number.isNaN(n) || n <= 0) throw new AppError('Số lượng phải lớn hơn 0.');
  if (['cái', 'cuộn'].includes(unit) && n % 1) throw new AppError(`Số ${unit} phải là số nguyên.`);
  return n;
}
/** Gửi sửa phiếu; phần hỏi lại của máy chủ hiện sau khi hộp hiện tại đóng. */
async function editFlow({ title, body, r, build }) {
  let sent = null;
  const go = await ask({
    title, body, reason: true,
    onOk: async (f) => {
      const patch = patchOf(r, build(f));
      const res = await run('editReceipt', { id: r.id, patch, reason: clean(f.reason), confirmed: false });
      sent = { patch, reason: clean(f.reason), warn: res.needConfirm };
    },
  });
  if (!go) return false;
  if (!sent.warn) return true;
  return ask({
    title: 'Kiểm tra lại trước khi lưu', ok: 'Vẫn lưu', body: h`<ul>${sent.warn.map((t) => h`<li>${t}</li>`)}</ul>`,
    onOk: () => run('editReceipt', { id: r.id, patch: sent.patch, reason: sent.reason, confirmed: true }),
  });
}
async function changeQty(r, input) {
  const item = S().items.find((i) => i.id === r.itemId);
  let n;
  try {
    n = checkQty(input.value, item.unit);
  } catch (e) {
    toast(e.message);
    return render();
  }
  if (n === r.qty) return render();
  if (needName()) return (input.value = inputNum(r.qty));
  const ok = await editFlow({ title: 'Điều chỉnh số chốt', r, build: () => ({ qty: n }), body: h`<p>${itemName(item)}, ${fmtDate(r.date)}: ${fmt(r.qty)} → <b>${fmt(n)} ${item.unit}</b></p>` });
  if (ok) toast('Đã điều chỉnh.');
  render();
}
async function editRow(r) {
  if (needName()) return;
  const s = S();
  const item = s.items.find((i) => i.id === r.itemId);
  const list = visibleItems(s, isHq(), r.store);
  const ok = await editFlow({
    title: `Sửa ${r.slip}`, r,
    body: h`<div class="grid"><label class="f">Ngày<input type="date" name="date" max="${s.today}" value="${r.date}" /></label>
      ${isHq() && h`<label class="f">Store<select name="store">${activeStores(s).map((x) => opt(x.code, storeName(s, x.code), r.store))}</select></label>`}
      <label class="f">Vật tư<select name="itemId">${!list.includes(item) && opt(item.id, itemName(item), r.itemId)}${list.map((i) => opt(i.id, `${itemName(i)} (${i.unit})`, r.itemId))}</select></label>
      <label class="f">Số chốt<input name="qty" inputmode="decimal" value="${inputNum(r.qty)}" /></label></div>`,
    build: (f) => {
      if (!f.date || f.date > s.today) throw new AppError('Chọn ngày từ hôm nay trở về trước.');
      const p = { date: f.date, store: f.store ?? r.store, itemId: f.itemId, qty: checkQty(f.qty, s.items.find((i) => i.id === f.itemId).unit) };
      return p.itemId !== r.itemId || p.store !== r.store ? { ...p, orderId: null } : p;
    },
  });
  if (ok) toast('Đã lưu sửa.');
  render();
}
function exportCsv() {
  const s = S();
  const safe = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : /^[=+\-@]/.test(v ?? '') ? `'${v}` : String(v ?? ''));
  const cell = (v) => (/[;"\r\n]/.test(safe(v)) ? `"${safe(v).replace(/"/g, '""')}"` : safe(v));
  const rows = [
    ['Ngày', 'Store', 'Nhóm', 'Vật tư', 'Số nguồn', 'Số chốt', 'Lệch', 'ĐVT', 'Thành tiền', 'Nguồn', 'Mã phiếu', 'Người nhập', 'Trạng thái'],
    ...listNow().map((x) => [fmtDate(x.r.date), storeName(s, x.r.store), groupName(x.group), itemName(x.item), x.origin, x.r.qty, x.diff, x.item.unit, x.cost, sourceOf(x.r), x.r.slip, x.r.enteredBy, STATUS[x.r.status]]),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv' }));
  a.download = `doi-soat-omni-${myStore() || 'tat-ca'}-${ui.period}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- HQ: phân nhóm ---------- */
function viewGroups() {
  const s = S();
  const list = s.items.filter((i) => i.status === 'chinh_thuc' && !i.mergedInto).map((i) => ({ i, g: itemGroup(i) }))
    .sort((a, b) => Number(mainGroup(b.g) === 'khac') - Number(mainGroup(a.g) === 'khac') || Number(!!b.i.ownStore) - Number(!!a.i.ownStore) || a.g.localeCompare(b.g) || itemName(a.i).localeCompare(itemName(b.i), 'vi'));
  const n = list.filter((x) => x.g === 'khac').length;
  return h`<section><h2>Phân nhóm vật tư</h2><p class="mu" style="margin-bottom:10px">${n ? `${n} món đang ở “Nhóm khác”, chờ phân loại.` : 'Mọi món đã có nhóm.'} Đổi nhóm là dashboard và bảng đối soát đổi theo, kể cả các kỳ trước.</p>
    <div class="scroll"><table><thead><tr><th>Vật tư</th><th>ĐVT</th><th>Store thêm</th><th>Nhóm</th></tr></thead><tbody>${list.map(({ i, g }) => h`<tr><td>${swatch(g)}${itemName(i)}</td><td>${i.unit}</td><td>${i.ownStore ? storeName(s, i.ownStore) : h`<span class="mu">Danh mục chung</span>`}</td><td><select class="auto" data-regroup="${i.id}" aria-label="Nhóm ${itemName(i)}">${groupOptions(g)}</select></td></tr>`)}</tbody></table></div>
    <p class="gap">Giá, hóa đơn NCC, tồn năm và chốt kỳ vẫn nằm ở <a href="./ban-cu/">bản đầy đủ cũ</a>, dùng chung một sổ.</p></section>`;
}
async function regroup(id, value) {
  const g = await resolveGroup(value);
  const item = S().items.find((i) => i.id === id);
  if (g && g !== itemGroup(item)) {
    const next = encodeItem(item.name, g, item.isBag);
    const short = encodeItem(item.shortName || item.name, g, item.isBag);
    const ok = await ask({
      title: 'Đổi nhóm', ok: 'Đổi nhóm', reason: true, body: h`<p>${itemName(item)}: ${groupName(itemGroup(item))} → <b>${groupName(g)}</b></p>`,
      onOk: async (f) => {
        const reason = clean(f.reason);
        if ((item.category ?? 'dong_goi') !== next.category) await run('setItemCategory', { itemId: id, category: next.category, reason });
        if (item.name !== next.name) await run('updateItem', { itemId: id, field: 'name', value: next.name, reason });
        // Tên gọn chỉ cần bỏ nhãn cũ, nhãn nhóm nằm ở tên chuẩn.
        const plain = short.name.replace(/\s*\[Nhóm: [^\]]*\]$/, '');
        if (item.shortName && item.shortName !== plain) await run('updateItem', { itemId: id, field: 'shortName', value: plain, reason });
      },
    });
    if (ok) toast('Đã đổi nhóm.');
  }
  render();
}

/* ---------- HQ: mã đăng nhập ---------- */
function viewCodes() {
  const s = S();
  if (!ui.access) api.accessList().then((r) => { ui.access = r; if (ui.tab === 'ma') render(); }, (e) => toast(message(e)));
  const rows = ['HQ', ...activeStores(s).map((x) => x.code)];
  return h`<section><h2>Mã đăng nhập</h2><p class="mu" style="margin-bottom:10px">Mỗi store một mã, chỉ mở được sổ của store đó. Quên mã thì đổi mã mới.</p>
    ${ui.codes.length > 0 && h`<div class="note am"><b>Mã vừa cấp, chỉ hiện lần này. Copy trước khi rời màn.</b><table>${ui.codes.map((c) => h`<tr><td>${c.who === 'HQ' ? 'EC OP HQ' : storeName(s, c.who)}</td><td><b class="code">${c.code}</b></td></tr>`)}</table></div>`}
    <div class="scroll"><table><thead><tr><th>Nơi</th><th>Mã</th><th>Đăng nhập gần nhất</th><th></th></tr></thead><tbody>${rows.map((w) => {
      const a = ui.access?.rows.find((x) => x.who === w);
      return h`<tr><td><b>${w === 'HQ' ? 'EC OP HQ' : storeName(s, w)}</b></td><td>${!ui.access ? '…' : a ? h`<span class="tag t-gr">Đã cấp ${fmtDate(a.created)}</span>` : h`<span class="tag">Chưa cấp</span>`}</td><td>${a?.last ? fmtDate(a.last) : h`<span class="mu">Chưa có</span>`}</td><td><button class="sm" data-act="issue" data-v="${w}" ${dis(!ui.access)}>${a ? 'Đổi mã' : 'Cấp mã'}</button></td></tr>`;
    })}</tbody></table></div></section>`;
}

/* ---------- Đăng nhập ---------- */
async function showLogin() {
  root.innerHTML = out(h`<div class="login stack"><h1>Sổ vật tư Omni 2027</h1><p class="mu">Đang kết nối…</p></div>`);
  let info;
  try {
    info = await api.info();
  } catch (e) {
    root.innerHTML = out(h`<div class="login stack"><h1>Sổ vật tư Omni 2027</h1><p class="err" role="alert">${message(e)}</p><button data-act="retry">Thử lại</button></div>`);
    return;
  }
  const last = localStorage.getItem('so-vat-tu-omni-store') ?? '';
  root.innerHTML = out(info.setup
    ? h`<div class="login stack"><h1>Sổ vật tư Omni 2027</h1><p>Sổ chưa có mã HQ. Tạo mã, sau đó cấp mã cho từng store.</p><button class="pri big" data-act="setup">Tạo mã HQ</button></div>`
    : h`<form class="login stack" id="login"><h1>Sổ vật tư Omni 2027</h1>
      <label class="f">Đăng nhập với tư cách<select name="who">${opt('', 'Chọn store hoặc HQ…', last)}${opt('HQ', 'EC OP HQ', last)}<optgroup label="Omni store">${info.stores.map((x) => opt(x.code, `${x.code} ${x.name}`, last))}</optgroup></select></label>
      <label class="f">Mã đăng nhập<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="VD: AB2C-D3EF" /></label>
      <button class="pri big">Vào sổ</button><p class="err" role="alert" hidden></p><p class="s mu">Máy này nhớ đăng nhập. Chưa có mã thì hỏi EC OP HQ.</p></form>`);
}
async function openBook() {
  root.innerHTML = out(h`<div class="login"><p class="mu">Đang mở sổ…</p></div>`);
  try {
    await api.load();
    render();
  } catch (e) {
    if (!api.token) return;
    root.innerHTML = out(h`<div class="login stack"><p class="err" role="alert">${message(e)}</p><button class="pri" data-act="retry">Thử lại</button></div>`);
  }
}
const start = () => (api.token ? openBook() : showLogin());
api.onSignedOut = () => {
  if (dlg.open) dlg.close();
  Object.assign(ui, { tab: '', store: '', draft: [], skipped: [], tables: [], text: '', codes: [], access: null, err: '', busy: false });
  showLogin();
};

/* ---------- Sự kiện ---------- */
const actions = {
  tab: (v) => { ui.tab = v; if (v !== 'ma') ui.codes = []; ui.access = null; render(); scrollTo(0, 0); },
  retry: () => start(),
  logout: () => ask({ title: 'Đăng xuất', ok: 'Đăng xuất', body: h`<p>Lần sau phải nhập lại mã.</p>`, onOk: () => api.logout() }),
  setup: async () => {
    try {
      const code = await api.setup();
      await ask({ title: 'Mã đăng nhập của HQ', body: h`<b class="code">${code}</b><p class="note am">Lưu mã này ngay, mã chỉ hiện một lần.</p>` });
      openBook();
    } catch (e) { toast(message(e)); }
  },
  readText: () => {
    ui.err = '';
    if (!ui.text.trim()) ui.err = 'Dán nội dung mail hoặc tin nhắn vào ô trước.';
    else {
      lastSheet = null;
      takeResult(parseText(ui.text, env()), 'Mail / tin nhắn');
    }
    render();
    if (ui.draft.length) $('.draft').closest('section').scrollIntoView({ behavior: 'smooth' });
  },
  addLine: () => {
    ui.draft.push({ ...toDraft(S(), isHq(), myStore(), { name: '', unit: '', qty: null }, ui.source ?? 'Nhập tay') });
    ui.err = '';
    render();
    $(`tr[data-id="${ui.draft.at(-1).id}"] select`)?.focus();
  },
  takeSkipped: (v) => {
    const [k] = ui.skipped.splice(Number(v), 1);
    ui.draft.push(toDraft(S(), isHq(), myStore(), k.line ?? { name: k.text, unit: '', qty: null, raw: k.text, where: k.where }, ui.source));
    render();
  },
  clearDraft: () => { Object.assign(ui, { draft: [], skipped: [], tables: [], source: null, err: '' }); render(); },
  okLine: (_, el) => { draftOf(el).ask = null; render(); },
  save: saveDraft,
  group: (v) => { ui.f.group = ui.f.group === v ? '' : v; render(); },
  store: (v) => { ui.store = v; render(); scrollTo(0, 0); },
  status: (v) => { ui.f.status = v; render(); $('#doisoat').scrollIntoView(); },
  allItems: () => { ui.allItems = !ui.allItems; render(); },
  csv: exportCsv,
  edit: (_, el) => editRow(rowOf(el)),
  cancel: async (_, el) => {
    const r = rowOf(el);
    if (needName()) return;
    const item = S().items.find((i) => i.id === r.itemId);
    if (await ask({ title: 'Hủy dòng này', ok: 'Hủy dòng', reason: true, body: h`<p>${itemName(item)}, ${fmt(r.qty)} ${item.unit}, ${fmtDate(r.date)}. Dòng vẫn xem lại được ở trạng thái “Đã hủy”.</p>`, onOk: (f) => run('cancelReceipt', { id: r.id, reason: clean(f.reason) }) })) toast('Đã hủy dòng.');
    render();
  },
  return: async (_, el) => {
    const r = rowOf(el);
    if (await ask({ title: 'Trả lại cho store sửa', ok: 'Trả lại', reason: true, onOk: (f) => run('returnReceipt', { id: r.id, reason: clean(f.reason) }) })) toast('Đã trả lại.');
    render();
  },
  confirm: async (_, el) => {
    const r = rowOf(el);
    if (needName()) return;
    el.disabled = true;
    try { await run('confirmReceipt', { id: r.id }); toast('Đã xác nhận, số đã vào dashboard.'); } catch (e) { toast(message(e)); }
    render();
  },
  history: (_, el) => {
    const r = rowOf(el);
    const show = (v) => { const t = S().items.find((i) => i.id === v); return t ? itemName(t) : v; };
    ask({ title: `Lịch sử ${r.slip}`, body: h`<div class="scroll"><table><thead><tr><th>Lúc</th><th>Ai</th><th>Mục</th><th>Cũ → mới</th><th>Lý do</th></tr></thead><tbody>${[...r.history].reverse().map((x) => h`<tr><td>${x.at}</td><td>${x.by}</td><td>${x.field}</td><td>${show(x.old)} → <b>${show(x.new)}</b></td><td>${x.reason}</td></tr>`)}</tbody></table></div>` });
  },
  issue: async (w) => {
    const had = ui.access?.rows.some((x) => x.who === w);
    await ask({
      title: `${had ? 'Đổi' : 'Cấp'} mã: ${w === 'HQ' ? 'EC OP HQ' : storeName(S(), w)}`, ok: had ? 'Đổi mã' : 'Cấp mã',
      body: h`<p>${had ? 'Mã cũ hết dùng được. Máy đang đăng nhập bằng mã cũ phải nhập mã mới.' : 'Mã chỉ hiện một lần, copy rồi gửi cho store.'}</p>`,
      onOk: async () => { const code = await api.issueCode(w); ui.codes = [...ui.codes.filter((c) => c.who !== w), { who: w, code }]; ui.access = null; },
    });
    render();
  },
};
const draftOf = (el) => ui.draft.find((d) => d.id === Number(el.closest('tr').dataset.id));
const rowOf = (el) => S().receipts.find((r) => String(r.id) === el.closest('tr').dataset.r);

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && !el.disabled) actions[el.dataset.act](el.dataset.v, el);
});
// Vẽ lại nhưng giữ con trỏ ở ô đang đứng (khi bấm Tab qua ô kế tiếp).
function rerenderKeepFocus() {
  requestAnimationFrame(() => {
    const a = document.activeElement;
    const tr = a?.closest?.('tr[data-id]');
    const sel = a?.id ? `#${a.id}` : tr && a.dataset.f ? `tr[data-id="${tr.dataset.id}"] [data-f="${a.dataset.f}"]` : null;
    const pos = a?.type === 'text' ? [a.selectionStart, a.selectionEnd] : null;
    render();
    const el = sel && $(sel);
    if (el) { el.focus({ preventScroll: true }); if (pos) el.setSelectionRange(...pos); }
  });
}
root.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'text') ui.text = t.value;
  if (t.id === 'who') { ui.who[api.who.store] = t.value; persist(); }
  if (t.id === 'fq') { ui.f.q = t.value; clearTimeout(root.q); root.q = setTimeout(rerenderKeepFocus, 250); }
  // Ghi ngay vào nháp để bấm Lưu liền tay không mất chữ vừa gõ.
  if (['qty', 'name', 'unit'].includes(t.dataset.f)) draftOf(t)[t.dataset.f] = t.value;
});
root.addEventListener('change', async (e) => {
  const t = e.target;
  const set = (o, k) => { o[k] = t.value; rerenderKeepFocus(); };
  if (t.id === 'file') return t.files[0] && readExcel(t.files[0]);
  if (t.id === 'period') return set(ui, 'period');
  if (t.id === 'store') return set(ui, 'store');
  if (t.id === 'chart') return set(ui, 'chart');
  if (t.id === 'fgroup') return set(ui.f, 'group');
  if (t.id === 'fstatus') return set(ui.f, 'status');
  if (t.id === 'defDate') return set(ui, 'date');
  if (t.id === 'defStore') {
    for (const d of ui.draft) if (!d.store || d.store === ui.store) d.store = t.value;
    return set(ui, 'store');
  }
  if (t.dataset.table) {
    const pick = Object.fromEntries(ui.tables.filter((x) => x.key && x.values.length === 1).map((x) => [x.key, x.values[0]]));
    takeResult(parseGrid(lastSheet, env({ ...pick, [t.dataset.table]: Number(t.value) })), ui.source);
    return render();
  }
  if (t.dataset.regroup) return regroup(t.dataset.regroup, t.value);
  if ('qty' in t.dataset) return changeQty(rowOf(t), t);
  const f = t.dataset.f;
  if (!f) return;
  const d = draftOf(t);
  if (f === 'on') d.on = t.checked;
  else if (f === 'date') Object.assign(d, { date: t.value, ownDate: true });
  else if (f === 'group') d.group = (await resolveGroup(t.value)) ?? d.group;
  else if (f === 'itemId') {
    const item = S().items.find((i) => i.id === t.value);
    Object.assign(d, { itemId: t.value, ask: null, unit: item?.unit ?? d.fileUnit, group: item ? itemGroup(item) : d.group });
  } else {
    d[f] = t.value;
    if (f === 'qty') d.ask = null;
    if (f === 'store' && d.itemId !== NEW && !visibleItems(S(), isHq(), d.store).some((i) => i.id === d.itemId)) d.itemId = NEW;
  }
  rerenderKeepFocus();
});
root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && 'qty' in e.target.dataset) e.target.blur(); });
root.addEventListener('submit', async (e) => {
  if (e.target.id !== 'login') return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const err = $('.err', e.target);
  const btn = $('button', e.target);
  err.hidden = true;
  btn.disabled = true;
  try {
    if (!f.who) throw new AppError('Chọn store hoặc HQ.');
    if (!f.code.trim()) throw new AppError('Nhập mã.');
    await api.login(f.who, f.code);
    localStorage.setItem('so-vat-tu-omni-store', f.who);
    openBook();
  } catch (x) {
    err.textContent = message(x);
    err.hidden = false;
    btn.disabled = false;
  }
});
for (const ev of ['dragover', 'drop'])
  document.addEventListener(ev, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (ev === 'drop' && ui.tab === 'ghi' && api.state && e.dataTransfer.files[0]) readExcel(e.dataTransfer.files[0]);
  });
// Chú thích khi rê hoặc focus vào cột biểu đồ.
const tip = document.createElement('div');
tip.className = 'tip';
tip.hidden = true;
document.body.append(tip);
for (const ev of ['mouseover', 'focusin'])
  document.addEventListener(ev, (e) => {
    const el = e.target.closest?.('[data-tip]');
    tip.hidden = !el;
    if (!el) return;
    tip.textContent = el.dataset.tip;
    const b = el.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(8, b.left), innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, b.top - tip.offsetHeight + 20)}px`;
  });
// Cập nhật số từ máy khác, nhưng không vẽ lại khi người dùng đang nhập dở.
async function refresh() {
  if (document.visibilityState !== 'visible' || !api.token || !api.state || ui.busy || dlg.open) return;
  const changed = await api.load().catch(() => false);
  if (changed && !dlg.open && !ui.busy && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) render();
}
setInterval(refresh, 180000);
document.addEventListener('visibilitychange', refresh);
start();
