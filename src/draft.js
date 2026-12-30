// Bản nháp: từ dòng đọc được → dòng chờ người dùng xem lại → phiếu gửi máy chủ.
import { fold, clean, parseNum, round3, monthOf, fmtMonth, inputNum } from './text.js';
import { matchItem, itemGroup, itemName, guessGroup, encodeItem, isLocked, storeName, sourceNote, visibleItems, periods } from './ledger.js';

export const NEW = '__moi';
let seq = 0;
const WHOLE = ['cái', 'cuộn'];

export function toDraft(s, isHq, store, l, source) {
  const st = l.store ?? store ?? '';
  const m = matchItem(s, isHq, st, l.name);
  const guess = guessGroup(l.name);
  let group = l.group ?? guess;
  if (guess === 'tui' && group === 'dong_goi') group = 'tui'; // file cũ hay xếp túi chung với đóng gói
  const d = {
    id: ++seq, raw: l.raw ?? '', where: l.where ?? '', source, note: l.note ?? '',
    itemId: m.item?.id ?? NEW, name: clean(l.name), unit: m.item?.unit ?? l.unit, group: m.item ? itemGroup(m.item) : group,
    fileUnit: l.unit, qty: inputNum(l.qty), from: l.qty, date: l.date ?? '', ownDate: !!l.date, store: st, on: true, ask: l.issue ?? null,
  };
  if (!d.ask && m.item && !m.sure) d.ask = `Gần giống “${itemName(m.item)}”. Đúng món này không?`;
  if (!d.ask && m.item && l.unit && l.unit !== m.item.unit) d.ask = `Nguồn ghi ${inputNum(l.qty)} ${l.unit}, sổ tính theo ${m.item.unit}. Sửa số nếu cần quy đổi.`;
  if (!d.ask && l.hidden) d.ask = 'Dòng này đang bị ẩn trong file.';
  return d;
}

export const draftDate = (d, defDate) => (d.ownDate ? d.date : defDate);
export const draftQty = (d) => parseNum(d.qty);

/** Lỗi phải sửa mới lưu được; null là ổn. */
export function draftError(s, d, defDate) {
  const q = draftQty(d);
  if (q == null) return 'Nhập số lượng.';
  if (Number.isNaN(q) || q <= 0) return 'Số lượng phải lớn hơn 0.';
  if (d.itemId === NEW && !clean(d.name)) return 'Nhập tên vật tư.';
  if (d.itemId === NEW && !clean(d.unit)) return 'Nhập đơn vị tính.';
  if (WHOLE.includes(d.unit) && q % 1) return `Số ${d.unit} phải là số nguyên.`;
  if (!d.store) return 'Chọn store.';
  const date = draftDate(d, defDate);
  if (!date) return 'Chọn ngày.';
  if (date > s.today) return 'Ngày chưa tới.';
  const p = monthOf(date);
  if (!periods(s).includes(p)) return `${fmtMonth(p)} nằm ngoài kỳ của sổ.`;
  if (isLocked(s, p, d.store)) return `${fmtMonth(p)} của ${storeName(s, d.store)} đã chốt.`;
  return null;
}

/** Tìm phiếu đã ghi giống hệt để tránh ghi hai lần. */
export function alreadySaved(s, d, defDate) {
  const q = draftQty(d);
  const date = draftDate(d, defDate);
  return d.itemId !== NEW && s.receipts.find((r) => r.status !== 'da_huy' && r.store === d.store && r.itemId === d.itemId && r.date === date && r.qty === q);
}

/** Bỏ chọn sẵn dòng đã ghi, hoặc dòng thuộc tháng khác khi file gồm nhiều tháng. */
export function preselect(s, list, defDate) {
  const months = new Set(list.map((d) => monthOf(draftDate(d, defDate) || defDate)));
  const newest = [...months].filter((m) => m <= monthOf(s.today)).sort().at(-1);
  for (const d of list) {
    const dup = alreadySaved(s, d, defDate);
    if (dup) Object.assign(d, { on: false, skip: `Đã ghi ở phiếu ${dup.slip}.` });
    else if (months.size > 1 && monthOf(draftDate(d, defDate)) !== newest) Object.assign(d, { on: false, skip: `Thuộc ${fmtMonth(monthOf(draftDate(d, defDate)))}. Tick nếu muốn ghi cả tháng này.` });
  }
  return list;
}

/** Gộp thành phiếu theo store + ngày. Dòng trùng vật tư trong một phiếu được cộng lại. */
export function toSlips(s, isHq, list, defDate) {
  const slips = new Map();
  for (const d of list) {
    const date = draftDate(d, defDate);
    const key = `${d.store}|${date}|${d.source}`;
    const slip = slips.get(key) ?? { store: d.store, date, source: d.source, ids: [], lines: new Map() };
    slip.ids.push(d.id);
    let itemId = d.itemId;
    if (itemId === NEW) {
      // Món mới có thể vừa được tạo ở phiếu trước trong cùng lần lưu.
      const same = visibleItems(s, isHq, d.store).find((i) => clean(itemName(i)).toLowerCase() === clean(d.name).toLowerCase() && i.unit === clean(d.unit) && (i.ownStore === d.store || !i.ownStore));
      if (same) itemId = same.id;
    }
    const k = itemId === NEW ? `${clean(d.name).toLowerCase()}|${fold(d.unit)}` : itemId;
    const old = slip.lines.get(k);
    const from = d.from ?? draftQty(d);
    if (old) Object.assign(old, { qty: round3(old.qty + draftQty(d)), from: round3(old.from + from) });
    else {
      const item = s.items.find((i) => i.id === itemId);
      slip.lines.set(k, { qty: draftQty(d), from, name: item ? itemName(item) : clean(d.name), ref: item ? { itemId } : { newItem: { ...pick(encodeItem(d.name, d.group)), unit: clean(d.unit) } } });
    }
    slips.set(key, slip);
  }
  return [...slips.values()].map((x) => {
    const lines = [...x.lines.values()];
    return {
      ids: x.ids, store: x.store, date: x.date,
      note: sourceNote(x.source, lines.filter((l) => l.from !== l.qty).map((l) => ({ name: l.name, from: l.from, to: l.qty }))),
      lines: lines.map((l) => ({ ...l.ref, qty: l.qty, orderId: null })),
    };
  });
}
const pick = ({ name, category }) => ({ name, category });
