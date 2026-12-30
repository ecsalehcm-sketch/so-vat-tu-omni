// Nghiệp vụ trên sổ (state do máy chủ trả về): nhóm vật tư, khớp tên, giá, tổng hợp, đối soát.
import { fold, clean, round3, monthOf, addMonths, pad, parseNum } from './text.js';

export const GROUPS = [
  { id: 'dong_goi', name: 'Vật tư đóng gói' },
  { id: 'van_phong_pham', name: 'Văn phòng phẩm' },
  { id: 'tui', name: 'Túi xốp / túi nilong siêu thị' },
  { id: 'khac', name: 'Nhóm khác' },
];
const MAIN = GROUPS.slice(0, 3).map((g) => g.id);
export const mainGroup = (g) => (MAIN.includes(g) ? g : 'khac');
export const groupName = (g) => {
  const main = GROUPS.find((x) => x.id === g);
  return main ? main.name : g.startsWith('khac:') ? g.slice(5) : 'Nhóm khác';
};

/* Máy chủ chỉ biết hai loại (dong_goi, van_phong_pham). Nhóm túi suy ra từ cờ isBag hoặc tên.
   Trường hợp không suy ra được thì ghi nhóm ngay trong tên: "Pin AA [Nhóm: Khác]". App ẩn phần này khi hiển thị. */
const TAG = /\s*\[Nhóm: ([^\]]*)\]\s*$/u;
const TAG_NAME = { dong_goi: 'Đóng gói', van_phong_pham: 'Văn phòng phẩm', tui: 'Túi', khac: 'Khác' };
export const plainName = (name) => String(name ?? '').normalize('NFC').replace(TAG, '').trim();
export const itemName = (item) => plainName(item.name);
const BAG_NOT = /tui (rac|ho so|dung ho so|bong khi|khi|giay|zip|niem phong|dong hang|goi hang|chong soc|vai)/;
const isBagName = (f) => /\b(tui|bao ni ?lon?g?|bi ni ?lon?g?|ni ?long?|nylon)\b/.test(f) && !BAG_NOT.test(f) && !/\b(mang|cuon) ni ?long?\b/.test(f);

export function guessGroup(name) {
  const f = fold(name);
  if (/(^|\s)sổ(\s|$)/iu.test(clean(name))) return 'van_phong_pham';
  const has = (re) => new RegExp(`\\b(${re})\\b`).test(f);
  if (/^(nhom )?(vat tu |hang )?(dong goi|packaging|packing)/.test(f)) return 'dong_goi';
  if (/^(nhom )?(van phong pham|vpp|stationery)/.test(f)) return 'van_phong_pham';
  if (isBagName(f)) return 'tui';
  if (has('tui rac|ho so')) return 'van_phong_pham';
  if (has('thung|carton|bang keo|bang dinh|keo dan thung|mang co|mang pe|mang boc|mang xop|bong no|bong khi|chong soc|xop|day rut|day dai|day buoc|tui giay|tui dong hang|tui goi hang|tui niem phong|tem niem phong|hop giay|hop carton|giay goi|giay lot|pallet'))
    return 'dong_goi';
  if (has('but|giay|bia|kep|muc|drum|kim|xoa|phieu|bill|ghim|note|decal|nhan|tem|dao|keo|thuoc|pin|bam|ho dan|bang ten|bang trang|van phong|toner|ribbon|cuon in|a4|a5'))
    return 'van_phong_pham';
  return 'khac';
}

export function itemGroup(item) {
  const tag = String(item.name).normalize('NFC').match(TAG)?.[1];
  if (tag) {
    const main = Object.keys(TAG_NAME).find((k) => TAG_NAME[k] === tag);
    return main ?? `khac:${tag}`;
  }
  const cat = item.category ?? 'dong_goi';
  return item.isBag || (cat === 'dong_goi' && isBagName(fold(item.name))) ? 'tui' : cat === 'van_phong_pham' ? cat : 'dong_goi';
}
/** Tên và loại để gửi máy chủ, sao cho đọc lại đúng nhóm đã chọn. */
export function encodeItem(name, group, isBag = false) {
  const base = plainName(clean(name)).replace(/[[\]]/g, '');
  const category = group === 'dong_goi' || group === 'tui' ? 'dong_goi' : 'van_phong_pham';
  if (itemGroup({ name: base, category, isBag }) === group) return { name: base, category };
  return { name: `${base} [Nhóm: ${TAG_NAME[group] ?? group.slice(5).replace(/[[\]]/g, '')}]`, category };
}

/* ---------- Kỳ, store, quyền ---------- */
export const storeName = (s, code) => `${code} ${s.stores.find((x) => x.code === code)?.name ?? ''}`.trim();
export const activeStores = (s) => s.stores.filter((x) => x.active);
const yearOf = (s) => String(s.year ?? s.today.slice(0, 4));
export function periods(s) {
  const y = Number(yearOf(s));
  const start = s.start ?? `${y}-01`;
  return [y - 1, y]
    .flatMap((v) => Array.from({ length: 12 }, (_, i) => `${v}-${pad(i + 1)}`))
    .filter((p) => p >= start && p <= monthOf(s.today));
}
export function isLocked(s, period, store) {
  const m = store ? s.storeMonths?.[store]?.[period] : undefined;
  return m ? m.state === 'chot' : !!s.closed?.[period];
}
export const visibleItems = (s, isHq, store) =>
  s.items.filter((i) => i.status === 'chinh_thuc' && !i.mergedInto && (!i.ownStore || isHq || i.ownStore === store));

/* ---------- Giá ---------- */
export function priceOf(s, r) {
  if (r.lockedPrice !== undefined) return r.lockedPrice;
  const item = s.items.find((i) => i.id === r.itemId);
  const region = s.stores.find((x) => x.code === r.store)?.region;
  const ps = item?.prices ?? [];
  const own = ps
    .filter((p) => p.store === r.store && p.from <= r.date && (!p.until || r.date < p.until))
    .sort((a, b) => b.from.localeCompare(a.from))[0];
  const any = ps
    .filter((p) => !p.store && p.from <= r.date && (!p.region || p.region === region))
    .sort((a, b) => b.from.localeCompare(a.from) || Number(!!b.region) - Number(!!a.region))[0];
  return (own ?? any)?.price ?? null;
}
export function costOf(s, r) {
  if (r.borrow) return 0;
  const p = priceOf(s, r);
  return p == null ? null : Math.round(r.qty * p);
}

/* ---------- Khớp tên vật tư ---------- */
const SYN = {
  thung: ['thùng', 'thùng giấy', 'hộp carton'],
  keo: ['keo trong', 'băng dính', 'băng keo', 'băng keo trong 48mm', 'keo dán thùng'],
  bong: ['bóng khí', 'xốp hơi', 'xốp nổ', 'màng xốp hơi'],
  billlon: ['bill lớn', 'giấy bill lớn'],
  billnho: ['bill nhỏ', 'giấy bill nhỏ'],
};
const NOISE = new Set('cho them dat can xin nhe nha giup va voi cua size sl so luong loai cap nhat bo sung nhan da omni em ben update'.split(' '));
export const RE_SIZE = /(?<![\p{L}\d.,])\d+(?:[.,]\d+)?(?:\s*[x×*]\s*\d+(?:[.,]\d+)?)+(?:\s*(?:mm|cm|m)(?!\p{L}))?/giu;
const sizeKey = (t) => t.toLowerCase().replace(/\s|mm|cm|m$/g, '').replace(/[×*]/g, 'x').replace(/,/g, '.');
const tokens = (t) =>
  clean(t).toLowerCase().split(/[^\p{L}\d.]+/u).map((x) => x.replace(/^\.+|\.+$/g, '')).filter((x) => x && !NOISE.has(fold(x)));

// Người gõ có dấu thì so có dấu ("kéo" khác "keo"); gõ không dấu thì bỏ dấu mà so. "hoá" và "hóa" coi như một.
const accented = (t) => fold(t) !== clean(t).toLowerCase();
const strict = (t) => fold(t) + [...t.normalize('NFD')].filter((c) => /[\u0300-\u036f]/.test(c)).sort().join('') + (t.includes('đ') ? '-' : '');
function similar(a, b) {
  const key = accented(a) ? strict : fold;
  const [x, y] = [tokens(a), tokens(b)];
  if (!x.length || !y.length) return 0;
  const set = new Set(y.map(key));
  const hit = new Set(x.map(key).filter((t) => set.has(t))).size;
  if (!hit) return 0;
  const exact = x.filter((t) => y.includes(t)).length;
  return Math.min(1, (hit / new Set(x.map(key)).size) * 0.6 + (hit / set.size) * 0.4 + (exact / x.length) * 0.05);
}
/** { item, sure } – sure=false nghĩa là chỉ gần giống, cần người xem lại. */
export function matchItem(s, isHq, store, name) {
  const items = visibleItems(s, isHq, store);
  const f = fold(name);
  const same = items.filter((i) => fold(itemName(i)) === f || fold(plainName(i.shortName)) === f);
  const accent = same.filter((i) => [itemName(i), plainName(i.shortName)].some((n) => clean(n).toLowerCase() === clean(name).toLowerCase()));
  const best = accent.length ? accent : same;
  const mine = best.find((i) => i.ownStore === store) ?? best.find((i) => !i.ownStore);
  if (mine) return { item: mine, sure: accent.length > 0 || (best.length === 1 && !accented(name)) };
  const sizes = (String(name).match(RE_SIZE) ?? []).map(sizeKey);
  const base = String(name).replace(RE_SIZE, ' ');
  const ranked = items
    .map((i) => {
      const alias = s.aliases?.[store]?.[i.id];
      const names = [itemName(i), plainName(i.shortName), alias, ...(SYN[i.id] ?? [])].filter(Boolean);
      let v = Math.max(...names.map((n) => similar(base, String(n).replace(RE_SIZE, ' '))));
      if (sizes.length) {
        const own = [...(i.skus ?? []).map((k) => sizeKey(k.size ?? '')), ...names.flatMap((n) => String(n).match(RE_SIZE) ?? []).map(sizeKey)];
        if (sizes.some((z) => own.includes(z))) v = Math.min(1, v + 0.45);
        else if (own.some(Boolean)) v = Math.min(v, 0.85) - 0.1;
        else v = Math.min(v, 0.85); // danh mục chưa ghi kích thước: để người dùng xác nhận
      }
      return { i, v };
    })
    .sort((a, b) => b.v - a.v);
  const [a, b] = ranked;
  if (!a || a.v < 0.5 || (b && a.v - b.v < 0.08 && a.v < 0.999)) return { item: null, sure: false };
  return { item: a.i, sure: a.v >= 0.9 && !(b && b.v >= 0.999) };
}

/* ---------- Đối soát: số trong nguồn so với số chốt ---------- */
export const STATUS = { cho_xac_nhan: 'Chờ xác nhận', da_xac_nhan: 'Đã ghi nhận', tra_lai: 'HQ trả lại', da_huy: 'Đã hủy' };
const EDIT_MARK = 'Sửa trước khi lưu: ';
const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** Ghi chú đi kèm phiếu: nguồn, và số gốc của các dòng Omni đã sửa trước khi lưu. */
export function sourceNote(source, edits) {
  const head = cut(clean(source).replace(/\|/g, '/'), 90);
  const tail = edits.map((e) => `${plainName(e.name).replace(/[;|→]/g, ' ')} ${String(e.from).replace('.', ',')}→${String(e.to).replace('.', ',')}`);
  return tail.length ? `${head} | ${EDIT_MARK}${tail.join('; ')}` : head;
}
export const sourceOf = (r) => String(r.note ?? '').split(' | ')[0];
function noteOriginal(s, r) {
  const list = String(r.note ?? '').split(EDIT_MARK)[1];
  if (!list) return null;
  // Tên lúc lưu là tên vật tư ban đầu; nếu sau đó đổi vật tư thì lấy tên cũ trong lịch sử.
  const item = s.items.find((i) => i.id === r.itemId);
  const old = (r.history ?? []).filter((h) => /vat tu/.test(fold(h.field))).map((h) => h.old)[0];
  const names = [old, item && itemName(item), item && plainName(item.shortName)].filter(Boolean).map((n) => fold(plainName(n)));
  for (const part of list.split('; ')) {
    const m = part.match(/^(.*) (\S+)→\S+$/);
    if (m && names.includes(fold(m[1]))) return parseNum(m[2]);
  }
  return null;
}
export function originalQty(s, r) {
  const noted = noteOriginal(s, r);
  if (noted != null && !Number.isNaN(noted)) return noted;
  const first = (r.history ?? []).find((h) => /so luong|^qty|^sl\b/.test(fold(h.field)));
  if (first) {
    const n = parseNum(String(first.old).match(/-?\d[\d.,]*/)?.[0]);
    if (n != null && !Number.isNaN(n)) return n;
  }
  return r.qty;
}

export function reconcile(s, { period, store, group, status, q }) {
  const key = fold(q ?? '');
  const items = new Map(s.items.map((i) => [i.id, i]));
  return s.receipts
    .filter((r) => (!period || monthOf(r.date) === period) && (!store || r.store === store) && items.has(r.itemId))
    .map((r) => {
      const item = items.get(r.itemId);
      const g = itemGroup(item);
      const origin = originalQty(s, r);
      return { r, item, group: g, origin, diff: round3(r.qty - origin), cost: costOf(s, r) };
    })
    .filter(
      (x) =>
        (!group || (group === 'khac' ? mainGroup(x.group) === 'khac' : x.group === group)) &&
        (status === 'lech' ? x.diff !== 0 && x.r.status !== 'da_huy' : status ? x.r.status === status : x.r.status !== 'da_huy') &&
        (!key || fold([x.r.slip, itemName(x.item), x.r.enteredBy, x.r.note, storeName(s, x.r.store), groupName(x.group)].join(' ')).includes(key)),
    )
    .sort(
      (a, b) =>
        GROUPS.findIndex((g) => g.id === mainGroup(a.group)) - GROUPS.findIndex((g) => g.id === mainGroup(b.group)) ||
        a.group.localeCompare(b.group, 'vi') ||
        itemName(a.item).localeCompare(itemName(b.item), 'vi') ||
        b.r.date.localeCompare(a.r.date),
    );
}

/* ---------- Dashboard: chỉ tính dòng đã ghi nhận ---------- */
export const sumCost = (list) => {
  const known = list.filter((x) => x.cost != null);
  return { cost: known.length ? known.reduce((t, x) => t + x.cost, 0) : null, missing: list.length - known.length };
};
export function byUnit(list) {
  const m = new Map();
  for (const x of list) m.set(x.item.unit, round3((m.get(x.item.unit) ?? 0) + x.r.qty));
  return [...m].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
}
export function dashboard(s, { period, store }) {
  const counted = (p) => reconcile(s, { period: p, store, status: 'da_xac_nhan' });
  const all = periods(s);
  const now = counted(period);
  const prev = counted(addMonths(period, -1));
  const groups = GROUPS.map((g) => {
    const list = now.filter((x) => mainGroup(x.group) === g.id);
    return { ...g, list, units: byUnit(list), ...sumCost(list), items: new Set(list.map(aggKey)).size };
  });
  const items = new Map();
  for (const [list, field] of [[now, 'now'], [prev, 'prev']])
    for (const x of list) {
      const k = aggKey(x);
      const row = items.get(k) ?? { key: k, name: itemName(x.item), unit: x.item.unit, group: x.group, now: 0, prev: 0, stores: new Set() };
      row[field] = round3(row[field] + x.r.qty);
      if (field === 'now') row.stores.add(x.r.store);
      items.set(k, row);
    }
  const months = all.filter((p) => p <= period).slice(-6).map((p) => {
    const list = p === period ? now : counted(p);
    return {
      period: p,
      groups: GROUPS.map((g) => {
        const part = list.filter((x) => mainGroup(x.group) === g.id);
        return { id: g.id, lines: part.length, cost: sumCost(part).cost };
      }),
      qty: (key) => round3(list.filter((x) => aggKey(x) === key).reduce((t, x) => t + x.r.qty, 0)),
    };
  });
  const open = reconcile(s, { period, store });
  return {
    now, groups, months,
    items: [...items.values()].sort((a, b) => b.now - a.now),
    pending: open.filter((x) => x.r.status === 'cho_xac_nhan').length,
    returned: open.filter((x) => x.r.status === 'tra_lai').length,
    adjusted: open.filter((x) => x.diff !== 0).length,
    ...sumCost(now),
    stores: activeStores(s).map((st) => {
      const list = now.filter((x) => x.r.store === st.code);
      return {
        code: st.code, lines: list.length, ...sumCost(list),
        groups: GROUPS.map((g) => list.filter((x) => mainGroup(x.group) === g.id)).map((l) => ({ lines: l.length, units: byUnit(l) })),
      };
    }),
  };
}
// Cùng tên và đơn vị ở nhiều store thì cộng chung, dù mỗi store tự thêm món riêng.
const aggKey = (x) => `${clean(itemName(x.item)).toLowerCase()}|${x.item.unit}`;

/* ---------- Nhận ra store trong chữ ---------- */
export function findStore(stores, value) {
  const t = clean(typeof value === 'number' ? String(value) : value);
  if (!t) return null;
  const code = stores.find((s) => new RegExp(`(?<![\\d.,/])${s.code}(?![\\d.,/]*\\d)`).test(t));
  if (code) return code.code;
  const f = ` ${fold(t).replace(/[^\p{L}\d]+/gu, ' ')} `;
  const hits = stores.filter((s) => {
    const n = fold(s.name).replace(/[^\p{L}\d]+/gu, ' ').trim();
    return n.length >= 4 && f.includes(` ${n} `);
  });
  return hits.sort((a, b) => b.name.length - a.name.length)[0]?.code ?? null;
}
