/* Đọc nội dung Omni gửi, không cần template cố định.
   Bảng: tự tìm dòng tiêu đề theo ý nghĩa cột; không có tiêu đề thì suy từ dữ liệu; bảng xoay ngang thì lật lại.
   Chữ: tách từng câu trong mail / tin nhắn.
   Mọi dòng có chữ mà không lấy được đều nằm trong `skipped`, không bỏ qua trong im lặng. */
import { fold, clean, hasLetter, parseNum, ambiguousNum, round3, findDate, findMonth, monthOf, lastDay } from './text.js';
import { RE_SIZE, findStore, guessGroup } from './ledger.js';

const UNITS = {
  kg: 'kg', ky: 'kg', ki: 'kg', kilo: 'kg', kgs: 'kg', kilogam: 'kg', k: 'kg', cai: 'cái', chiec: 'cái', pcs: 'cái', pc: 'cái', ea: 'cái', c: 'cái', cuon: 'cuộn', cu: 'cuộn',
  roll: 'cuộn', rolls: 'cuộn', hop: 'hộp', box: 'hộp', h: 'hộp', thung: 'thùng', th: 'thùng', kien: 'kiện', bich: 'bịch', goi: 'gói', pack: 'gói', loc: 'lốc', xap: 'xấp',
  cay: 'cây', bao: 'bao', bo: 'bộ', set: 'bộ', tam: 'tấm', to: 'tờ', ream: 'ream', ram: 'ream', cuc: 'cục', quyen: 'quyển', cuon_so: 'cuốn', vien: 'viên', chai: 'chai',
  lo: 'lọ', tui: 'túi', tap: 'tập', doi: 'đôi', met: 'mét', bo_: 'bó', vi: 'vỉ', binh: 'bình', lit: 'lít', soi: 'sợi',
};
export function toUnit(t) {
  const c = clean(t).toLowerCase().replace(/[.:()]/g, '').trim();
  if (c === 'bó') return 'bó';
  if (c === 'cuốn') return 'cuốn';
  return UNITS[fold(c)] ?? null;
}
const NUM = String.raw`\d+(?:[.,]\d+)*`;

/* ---------- Ngữ cảnh: nhóm, store, ngày nêu ở tiêu đề hoặc dòng riêng ---------- */
const GROUP_HEAD = /^(?:nhom |[ivx\d]+[.)] ?|[a-d][.)] ?|[-*•+ ]+)*(vat tu dong goi|vat tu packaging|packaging|packing|dong goi|van phong pham|vpp|stationery|(?:cac loai )?tui (?:xop|nilong|ni long|nilon|nylon)?(?: ?(?:\/|,|va|-|&)? ?(?:tui )?(?:xop|nilong|ni long|nilon|nylon))?(?: ?(?:sieu thi|omni))?|(?:nhom |vat tu |cac loai )?khac|vat tu khac)(?: omni)?\s*(?:\(.*\))?\s*[:.]?$/;
function groupHead(text) {
  const m = fold(text).match(GROUP_HEAD);
  if (!m) return null;
  if (/khac$/.test(m[1])) return 'khac';
  return /packag|packing/.test(m[1]) ? 'dong_goi' : guessGroup(m[1]);
}
function takeContext(ctx, text, env) {
  const g = groupHead(text);
  if (g) ctx.group = g;
  const st = findStore(env.stores, text);
  if (st) ctx.store = st;
  const d = findDate(text, env.today);
  if (d) Object.assign(ctx, { date: d.date, month: monthOf(d.date) });
  else {
    const m = findMonth(text, env.today);
    if (m) Object.assign(ctx, { month: m.month, date: null });
  }
  return !!(g || st || d || findMonth(text, env.today));
}
const dateOf = (ctx, env) => {
  if (ctx.date) return ctx.date;
  if (!ctx.month) return null;
  if (ctx.month === monthOf(env.today)) return env.today;
  return lastDay(ctx.month);
};
const line = (o) => ({ name: '', unit: '', qty: null, date: null, store: null, group: null, note: '', issue: null, ...o });

/* ---------- Bảng ---------- */
const show = (c) => (c == null ? '' : typeof c === 'object' ? c.date : typeof c === 'number' ? String(c) : c);
const isText = (c) => typeof c === 'string' && hasLetter(c);

function roleOf(cell) {
  if (!isText(cell) && cell !== '#') return null;
  const f = fold(cell).replace(/^[\s*.:-]+|[\s*.:-]+$/g, '');
  if (!f || f.length > 60) return f === '#' || cell === '#' ? 'stt' : null;
  if (/^(stt|tt|no|so tt|so thu tu)$/.test(f)) return 'stt';
  if (/^(ma |ten )?(store|sieu thi|cua hang|chi nhanh|st)\b/.test(f)) return 'store';
  if (/^(ma|sku|item code|barcode|code)\b/.test(f)) return 'sku';
  if (/^(ten )?(ncc|nha cung cap|supplier|nguoi|nhan vien|pic|bo phan|don vi (nhan|su dung|yeu cau|cung cap))/.test(f)) return 'other';
  if (/thanh tien|tong tien|so tien|amount|^tien/.test(f)) return 'amount';
  if (/don gia|^gia\b|^price|unit price/.test(f)) return 'price';
  if (/^(dvt|d\.v\.t|don vi( tinh)?|unit|uom)\b/.test(f)) return 'unit';
  if (/^(ngay|date|thoi gian|thoi diem)\b/.test(f) && !/\d/.test(f)) return 'date';
  if (/^(thang|ky|month)$/.test(f)) return 'month';
  if (/^(ton|min|max|dinh muc)\b/.test(f)) return 'stock';
  if (/\b(so luong|sl|s\.l|qty|quantity)\b/.test(f) || /^((thuc|da|so) )?(nhan|xuat|dat|giao|cap)( .{0,12})?$/.test(f) || /^(thuc te|de xuat|yeu cau|nhu cau|su dung|cap phat|omni|update|cap nhat|tong( cong)?|total)( moi)?$/.test(f))
    return 'qty';
  if (/^(ghi chu|note|remark|ly do|muc dich)/.test(f)) return 'note';
  if (/^(nhom|loai|phan loai|category|danh muc|hang muc|chung loai)\b/.test(f)) return 'group';
  if (/^(kich thuoc|kich co|quy cach|size|thong so|spec)/.test(f)) return 'size';
  if (/^(ten|vat tu|vat dung|vat lieu|mat hang|san pham|hang hoa|noi dung|dien giai|mo ta|dung cu|description|item|product|material)\b/.test(f)) return 'name';
  return null;
}
// Cột số lượng nào đáng tin hơn khi có nhiều cột.
function qtyScore(label) {
  const f = fold(label);
  if (/update|cap nhat|dieu chinh/.test(f)) return 6;
  if (/thuc nhan|thuc te|da nhan|nhan/.test(f)) return 5;
  if (/omni/.test(f)) return 4;
  if (/thuc xuat|xuat|cap|giao|su dung/.test(f)) return 3;
  if (/dat|de xuat|yeu cau|nhu cau/.test(f)) return 1;
  if (/^(tong|total)/.test(f)) return 1.5;
  return 2;
}
const TOTAL = /^((tong|cong)( cong| so| tien| nhom| sl| so luong)?|total|grand total|sub ?total)\b\s*[:.]?(?!.*\b(hop|dai)\b)/;
const isTotal = (t) => !/^(cộng|tổng|total|grand|sub)/i.test(t) ? false : TOTAL.test(fold(t));

/** Số trong ô: 10 | "10" | "10 cuộn" | "SL: 10kg". Trả null nếu ô không phải số lượng. */
function cellQty(c) {
  if (typeof c === 'number') return { qty: round3(c), unit: null };
  if (typeof c !== 'string') return null;
  const m = c.normalize('NFC').match(new RegExp(String.raw`^(?:(?:sl|số lượng|x)\s*[:=]?\s*)?(${NUM})\s*(\p{L}+)?\.?$`, 'iu'));
  if (!m) return null;
  const unit = m[2] ? toUnit(m[2]) : null;
  if (m[2] && !unit) return null;
  const qty = parseNum(m[1]);
  return qty == null || Number.isNaN(qty) ? null : { qty, unit, unsure: ambiguousNum(m[1]) };
}

function fillMerges(rows, merges, env) {
  const g = rows.map((r) => [...r]);
  for (const m of merges ?? []) {
    const v = g[m.r1]?.[m.c1];
    if (v == null || (typeof v === 'number' && !findStore(env.stores, v))) continue;
    for (let r = m.r1; r <= Math.min(m.r2, g.length - 1); r++) for (let c = m.c1; c <= m.c2; c++) g[r][c] ??= v;
  }
  return g;
}
const transpose = (g) => {
  const w = Math.max(0, ...g.map((r) => r.length));
  return Array.from({ length: w }, (_, c) => g.map((r) => r[c] ?? null));
};
const distinct = (row) => [...new Set(row.filter((c) => c != null && c !== '').map(show))];

function headAt(g, r, env) {
  if (distinct(g[r]).length < 2) return null;
  const width = Math.max(g[r].length, g[r + 1]?.length ?? 0);
  const make = (top, bottom) =>
    Array.from({ length: width }, (_, c) => {
      const parts = [top?.[c], bottom?.[c]].filter((x) => x != null && x !== '');
      const label = [...new Set(parts.map(show))].join(' ');
      const role = roleOf(bottom?.[c]) ?? roleOf(top?.[c]);
      const free = !role || role === 'qty' || role === 'name';
      // Chỉ coi là cột theo store / tháng khi ô ngắn, tránh nhầm với dữ liệu.
      const short = parts.filter((x) => typeof x !== 'string' || x.length <= 40);
      const store = free ? short.map((x) => findStore(env.stores, typeof x === 'object' ? '' : x)).find(Boolean) ?? null : null;
      let when = null;
      if (role !== 'name' && free)
        for (const x of short) {
          if (typeof x === 'object') when = { date: x.date, month: monthOf(x.date) };
          else if (typeof x === 'string') {
            const d = findDate(x, env.today);
            const m = d ? null : findMonth(x, env.today);
            if (d) when = { date: d.date, month: monthOf(d.date) };
            else if (m) when ??= { date: null, month: m.month };
          }
        }
      return { at: c, label, role, store, when };
    });
  const good = (cols) => {
    const roles = new Set(cols.map((c) => c.role).filter(Boolean));
    const named = ['name', 'group', 'size', 'sku'].some((x) => roles.has(x));
    const cross = cols.filter((c) => c.store || c.when).length;
    // Dòng dữ liệu cũng có thể chứa ngày và store: tiêu đề kiểu chéo chỉ có thêm tối đa hai nhãn, không có số khác.
    const rest = cols.filter((c) => c.label && !c.store && !c.when);
    const pure = rest.length <= 2 && rest.every((c) => c.role || hasLetter(c.label));
    if (named && (roles.size >= 2 || cross >= 1)) return true;
    return (roles.has('store') || roles.has('date') || roles.has('month') || cross >= 2) && cross >= 1 && pure && !roles.has('qty') && !roles.has('name') ? 'cross' : false;
  };
  const next = g[r + 1] ?? [];
  const one = make(g[r], null);
  const g1 = good(one);
  // Dòng ngay dưới chỉ gồm tên cột con / store / tháng thì là tiêu đề hai tầng.
  const under = next.map((c, i) => ({ c, i })).filter(({ c, i }) => c != null && c !== '' && show(c) !== show(g[r][i]));
  const isSub = under.length > 0 && under.every(({ c, i }) => roleOf(c) || (typeof c !== 'string' ? typeof c === 'object' || !!findStore(env.stores, c) : one[i].role !== 'name' && (findStore(env.stores, c) || findMonth(c, env.today) || findDate(c, env.today))));
  if (g1 && !isSub) return { cols: one, size: 1, cross: g1 === 'cross' };
  if (isSub) {
    const two = make(g[r], next);
    const g2 = good(two);
    if (g2) return { cols: two, size: 2, cross: g2 === 'cross' };
  }
  return g1 ? { cols: one, size: 1, cross: g1 === 'cross' } : null;
}

// Tách các bảng đặt cạnh nhau trong cùng một dòng tiêu đề.
function segments(cols) {
  const names = cols.filter((c) => c.role === 'name');
  const cuts = names.filter((n, i) => {
    if (!i) return false;
    const between = cols.filter((c) => c.at > names[i - 1].at && c.at < n.at);
    const after = cols.filter((c) => c.at > n.at && c.at < (names[i + 1]?.at ?? Infinity));
    return between.some((c) => c.role === 'qty') && after.some((c) => c.role === 'qty');
  });
  if (!cuts.length) return [cols];
  const starts = [0, ...cuts.map((n) => {
    let at = n.at;
    while (at > 0 && ['stt', 'sku', 'store', 'date', 'month'].includes(cols[at - 1].role)) at--;
    return at;
  })];
  return starts.map((s, i) => cols.filter((c) => c.at >= s && c.at < (starts[i + 1] ?? Infinity)));
}

function plan(cols, body, cross, pick) {
  const by = (role) => cols.filter((c) => c.role === role);
  const textCount = (c) => body.filter((r) => isText(r[c.at])).length;
  const names = by('name');
  const name =
    names.find((c) => /^(ten|vat tu|mat hang|san pham|hang hoa|item)/.test(fold(c.label)) && textCount(c)) ??
    names.find(textCount) ??
    by('size').find(textCount) ??
    by('group').find(textCount) ??
    (cross ? cols.filter((c) => !c.store && !c.when).sort((a, b) => textCount(b) - textCount(a))[0] : null) ??
    by('sku')[0];
  if (!name) return null;
  const used = new Set([name]);
  const one = (role) => {
    const c = by(role).find((x) => !used.has(x));
    if (c) used.add(c);
    return c ?? null;
  };
  const p = { name, unit: one('unit'), size: one('size'), store: one('store'), date: one('date'), month: one('month'), group: one('group'), note: one('note') };
  const numeric = (c) => body.filter((r) => cellQty(r[c.at])).length;
  let cand = cols.filter((c) => !used.has(c) && (c.role === 'qty' || (!c.role && (c.store || c.when))));
  const guess = !cand.length;
  if (guess) cand = cols.filter((c) => !used.has(c) && (!c.role || c.role === 'size') && c.at > name.at && numeric(c));
  p.choices = [...new Set([...cand, ...cols.filter((c) => !used.has(c) && ['qty', 'stock', null].includes(c.role) && numeric(c))])];
  const forced = pick != null ? cols.find((c) => c.at === pick) : null;
  const total = (c) => /^(tong|total)/.test(fold(c.label));
  const storeCols = p.store ? [] : cand.filter((c) => c.store);
  const timeCols = p.date || p.month ? [] : cand.filter((c) => c.when);
  if (forced) p.values = [forced];
  else if (storeCols.length || timeCols.length > 1) {
    const best = new Map();
    for (const c of (storeCols.length ? storeCols : timeCols).filter((x) => !total(x) || x.store)) {
      const k = `${c.store}|${c.when?.date ?? c.when?.month}`;
      if (!best.has(k) || qtyScore(c.label) > qtyScore(best.get(k).label)) best.set(k, c);
    }
    p.values = [...best.values()];
  } else {
    const ranked = cand.filter(numeric).sort((a, b) => qtyScore(b.label) - qtyScore(a.label) || a.at - b.at);
    p.values = ranked.slice(0, 1);
    p.unsure = guess && ranked.length > 1;
  }
  return p;
}

const colLetter = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));

function readTables(g, env, ctx0, flipped) {
  const out = { lines: [], skipped: [], tables: [] };
  const heads = [];
  for (let r = 0; r < g.length; r++) {
    const h = headAt(g, r, env);
    if (h) {
      heads.push({ ...h, r });
      r += h.size - 1;
    }
  }
  if (!heads.length) return out;
  const ctx = { ...ctx0 };
  const where = (r) => (flipped ? `cột ${colLetter(r)}` : `dòng ${r + 1 + (env.offset ?? 0)}`);
  for (let r = 0; r < heads[0].r; r++) loose(g[r], ctx, env, out, where(r));
  heads.forEach((h, hi) => {
    const from = h.r + h.size;
    const to = heads[hi + 1]?.r ?? g.length;
    const body = g.slice(from, to);
    const start = { ...ctx };
    segments(h.cols).forEach((cols, si) => {
      const key = `${flipped ? 'T' : ''}${h.r}.${si}`;
      const p = plan(cols, body, h.cross, env.pick?.[key]);
      if (!p) return;
      const c0 = si ? { ...start } : ctx;
      out.tables.push({ key, where: where(h.r), values: p.values.map((c) => c.at), choices: p.choices.map((c) => ({ at: c.at, label: `${flipped ? '' : `${colLetter(c.at)}: `}${c.label || '(không tiêu đề)'}` })) });
      for (let i = 0; i < body.length; i++) readRow(body[i], cols, p, c0, env, out, where(from + i), env.hidden?.has(from + i) && !flipped);
    });
  });
  return out;
}

function readRow(row, cols, p, ctx, env, out, where, hidden) {
  const at = (c) => (c ? row[c.at] : null);
  const cells = cols.map((c) => row[c.at]);
  const seen = distinct(cells);
  if (!seen.length) return;
  const raw = seen.join(' | ');
  const texts = cells.filter(isText);
  if (texts.length && isTotal(texts[0])) return;
  let name = isText(at(p.name)) ? at(p.name) : '';
  const vals = p.values.map((c) => ({ c, v: cellQty(row[c.at]) })).filter((x) => x.v && x.v.qty);
  if (!vals.length) {
    const titles = texts.filter((x) => !/^[IVX]+\.?$/i.test(x) && x.length > 1);
    if (titles.length === 1 && takeContext(ctx, titles[0], env)) return;
    if (seen.length === 1 || !name) return void loose(cells, ctx, env, out, where);
    const q = p.values.map((c) => row[c.at]).find((x) => x != null && x !== '' && !cellQty(x) && hasLetter(show(x)));
    out.skipped.push({ where, text: raw, why: q ? `Số lượng ghi “${show(q)}”, chưa đọc được` : 'Không có số lượng' });
    return;
  }
  if (!name) {
    const alt = cols.find((c) => ['size', 'group', 'sku'].includes(c.role) && isText(row[c.at]));
    if (alt) name = row[alt.at];
    else return void out.skipped.push({ where, text: raw, why: 'Có số nhưng không có tên vật tư' });
  }
  const size = p.size ? show(at(p.size)) : '';
  if (size && !fold(name).includes(fold(size))) name = `${name} ${size}`;
  const local = { ...ctx };
  const d = at(p.date);
  if (d != null) {
    if (typeof d === 'object') Object.assign(local, { date: d.date, month: monthOf(d.date) });
    else takeContext(local, typeof d === 'number' ? '' : /\D/.test(d) ? d : '', { ...env, stores: [] });
  }
  const m = at(p.month);
  if (m != null) {
    if (typeof m === 'object') Object.assign(local, { month: monthOf(m.date), date: local.date?.startsWith(monthOf(m.date)) ? local.date : null });
    else {
      const mm = findMonth(/^\d{1,2}$/.test(show(m)) ? `tháng ${show(m)}` : show(m), env.today);
      if (mm && !local.date?.startsWith(mm.month)) Object.assign(local, { month: mm.month, date: null });
    }
  }
  if (p.store && at(p.store) != null) {
    const code = findStore(env.stores, at(p.store));
    local.store = code;
    if (!code) local.badStore = show(at(p.store));
  }
  const gText = p.group ? show(at(p.group)) : '';
  const group = gText && gText !== name ? groupHead(gText) ?? (guessGroup(gText) === 'khac' ? local.group : guessGroup(gText)) : local.group;
  for (const { c, v } of vals) {
    const l = { ...local, ...(c.when ? { date: c.when.date, month: c.when.month } : {}) };
    const label = c.label.match(/\(([^)]*)\)/)?.[1];
    const issue =
      v.qty < 0 ? 'Số lượng âm trong file.'
      : v.unsure ? 'Số có dấu phẩy, có thể là phần lẻ hoặc hàng nghìn. Xem lại.'
      : p.unsure ? 'Bảng có nhiều cột số, chưa chắc cột nào là số lượng.'
      : l.badStore ? `Chưa nhận ra store “${l.badStore}”.`
      : null;
    out.lines.push(
      line({
        raw, where: `${where}${p.values.length > 1 ? `, cột ${c.label}` : ''}`, name: clean(name),
        unit: v.unit ?? (p.unit ? toUnit(show(at(p.unit))) ?? clean(show(at(p.unit))).toLowerCase() : null) ?? (label && toUnit(label)) ?? '',
        qty: v.qty, date: dateOf(l, env), store: c.store ?? l.store ?? null, group: group ?? null,
        note: p.note ? show(at(p.note)) : '', issue, hidden: !!hidden,
      }),
    );
  }
}
// Dòng nằm ngoài bảng: có thể là tiêu đề nhóm, store, ngày; hoặc một câu ghi thẳng số lượng.
function loose(cells, ctx, env, out, where) {
  const text = distinct(cells).join(' ');
  if (!hasLetter(text)) return false;
  const got = takeContext(ctx, text, env);
  if (got) return true;
  const t = parseSentence(text, ctx, env);
  if (t.length === 1 && t[0].unit && t[0].qty) out.lines.push({ ...t[0], where });
  else if (!roleOf(cells.find(isText))) out.skipped.push({ where, text, why: 'Không có số lượng' });
  return false;
}

// Bảng không có dòng tiêu đề: suy cột từ chính dữ liệu.
function readBare(g, env, ctx0, flipped) {
  const out = { lines: [], skipped: [], tables: [] };
  const w = Math.max(0, ...g.map((r) => r.length));
  const stat = Array.from({ length: w }, (_, c) => {
    const col = g.map((r) => r[c]).filter((x) => x != null && x !== '');
    const nums = col.map(cellQty).filter(Boolean).map((x) => x.qty);
    const seq = nums.length > 0 && nums.length === col.length && nums.every((n, i) => n === nums[0] + i) && nums[0] === 1;
    return {
      at: c, label: '', role: null, seq, nums,
      text: col.filter((x) => isText(x) && !toUnit(x) && !cellQty(x) && !findStore(env.stores, x)).length,
      unit: col.filter((x) => isText(x) && toUnit(x)).length,
      store: col.filter((x) => findStore(env.stores, x)).length,
      date: col.filter((x) => typeof x === 'object' || (typeof x === 'string' && findDate(x, env.today)?.text === x)).length,
      n: col.length,
    };
  });
  const name = [...stat].sort((a, b) => b.text - a.text || a.at - b.at)[0];
  if (!name?.text) return out;
  const most = (k) => stat.filter((c) => c !== name && c[k] && c[k] >= c.n * 0.6).sort((a, b) => b[k] - a[k])[0] ?? null;
  const [unit, store, date] = [most('unit'), most('store'), most('date')];
  let nums = stat.filter((c) => c.nums.length && ![name, unit, store, date].includes(c));
  if (nums.length > 1) nums = nums.filter((c) => !(c.seq && c.at < name.at));
  const cheap = nums.filter((c) => !c.nums.every((n) => n >= 1000));
  if (cheap.length) nums = cheap;
  const right = nums.filter((c) => c.at > name.at);
  const best = (right.length ? right : nums).sort((a, b) => a.at - b.at);
  const key = flipped ? 'Tbare' : 'bare';
  const value = stat.find((c) => c.at === env.pick?.[key]) ?? best[0];
  const ctx = { ...ctx0 };
  const where = (r) => (flipped ? `cột ${colLetter(r)}` : `dòng ${r + 1 + (env.offset ?? 0)}`);
  if (!value) {
    g.forEach((row, i) => loose(row, ctx, env, out, where(i)));
    return out;
  }
  const p = { name, unit, store, date, values: [{ at: value.at, label: '' }], unsure: best.length > 1 && env.pick?.[key] == null };
  out.tables.push({ key, where: where(0), values: [value.at], choices: best.map((c) => ({ at: c.at, label: `Cột ${colLetter(c.at)}` })) });
  g.forEach((row, i) => readRow(row, stat, p, ctx, env, out, where(i), env.hidden?.has(i) && !flipped));
  return out;
}

/** sheet: { rows, merges, hidden }; env: { stores, today, pick } */
export function parseGrid(sheet, env) {
  const e = { ...env, hidden: sheet.hidden };
  const g = fillMerges(sheet.rows, sheet.merges, env);
  const ctx = { ...env.ctx };
  const a = readTables(g, e, ctx, false);
  if (a.lines.length) return a;
  const t = transpose(g);
  const b = readTables(t, e, ctx, true);
  if (b.lines.length) return b;
  const c = readBare(g, e, ctx, false);
  const d = readBare(t, e, ctx, true);
  const names = (x) => x.lines.filter((l) => guessGroup(l.name) !== 'khac').length * 2 + x.lines.length;
  return names(d) > names(c) ? d : c;
}

/* ---------- Mail, tin nhắn ---------- */
const CHAT = /^(dear|hi|hello|chao|em chao|kinh gui|thanks|thank you|cam on|tran trong|best regards|regards|br|from|to|cc|sent|subject|tu|den|chu de|tieu de|da gui|hotline|tel|phone|dt|sdt|email|fax|dia chi|address|-{3,}|_{3,}|on .* wrote|vao .* da viet|begin forwarded|original message)\b/;
const NOT_QTY_BEFORE = /(số|loại|lõi|khổ|cỡ|size|mẫu|a|b|t|q|p|no|lần|đợt|dot|tầng|lô|phi|ø)\s*$/iu;
const MEASURE = /^(mm|cm|m|gsm|g|gr|gram|ml|l|mic|micron|yard|y|ya|oz|inch|w|v|%|h|giờ|phút|đ|vnd|vnđ|k\/|usd|tháng|ngày|năm|tuần|người|store|siêu|đơn|loại|size|cỡ|màu)$/iu;

/** Tách một dòng chữ thành các món. */
export function parseSentence(text, ctx, env) {
  let whole = clean(text);
  const st = findStore(env.stores, whole);
  if (st) ctx.store = st;
  const day = findDate(whole, env.today);
  if (day) {
    ctx = { ...ctx, date: day.date, month: monthOf(day.date) };
    whole = whole.replace(day.text, ' ');
  }
  return whole
    .split(/;|,(?!\d)|(?<!\d),|\s\+\s|\s&\s(?=\d)|\s+và\s+(?=\d)|\.\s+(?=\p{Lu})/u)
    .map((s) => s.replace(/^\s*(?:>+\s*)*(?:[-•*+–✅☑👉➡]+|\d{1,2}[.)/](?=\s*\p{L}))\s*/u, '').trim())
    .filter(hasLetter)
    .flatMap((raw) => {
      let t = raw;
      const local = { ...ctx };
      for (const s of env.stores) t = t.replace(new RegExp(`(?<![\\d.,/])${s.code}(?![\\d.,/]*\\d)(\\s+${s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})?\\s*:?`, 'iu'), ' ');
      const sizes = t.match(RE_SIZE) ?? [];
      t = t.replace(RE_SIZE, ' ').replace(/(^|[^\p{L}\d])x\s*(?=\d)/giu, '$1 ').replace(/(?<=\p{L})\s*[x×]\s*(?=\d)/giu, ' ');
      const nums = (s) =>
        [...s.matchAll(new RegExp(String.raw`(?<![\p{L}\d.,/])(${NUM})\s*(\p{L}+|%)?`, 'giu'))].filter(
          (m) => m[1].replace(/\D/g, '').length < 8 && !MEASURE.test(m[2] ?? '') && !NOT_QTY_BEFORE.test(s.slice(0, m.index)) && !(env.stores.some((x) => x.code === m[1]) && !toUnit(m[2] ?? '')),
        );
      // Số trong ngoặc thường là quy cách, chỉ dùng khi ngoài ngoặc không có số nào.
      const outer = t.replace(/\([^)]*\)/g, (x) => ' '.repeat(x.length));
      const all = nums(outer).length ? nums(outer) : nums(t);
      const withUnit = all.filter((m) => m[2] && toUnit(m[2]));
      const hit = withUnit.length === 1 ? withUnit[0] : all.length === 1 ? all[0] : null;
      const tidy = (s) => clean(`${s} ${[...new Set(sizes)].join(' ')}`.replace(/\(\s*\)/g, ' ').replace(/(?:^|\s)(?:sl|số lượng|slg|qty)(?=\s|:|$)\s*:?/giu, ' ').replace(/^[\s:=.–-]+|[\s:=.–-]+$/g, '').replace(/\s*[:=]\s*(?=\s|$)/g, ' ').replace(/\s[-–]\s*(?=\s|$)/g, ' ')).replace(/^(?:(?:dạ|anh|chị|em|ac|a|c|e|sếp|team|hq)\s+)*(?:ơi|ạ)\s*/iu, '').replace(/^(?:cho|xin|đặt|nhận|thêm|cần|bổ sung|cập nhật|update|em|đã nhận|đã|store|siêu thị|cửa hàng)\s+/iu, '');
      const base = { raw, date: dateOf(local, env), store: findStore(env.stores, raw) ?? local.store ?? null, group: local.group ?? null };
      if (!hit) return all.length ? [line({ ...base, name: tidy(t), issue: `Có nhiều số (${all.map((m) => m[0].trim()).join(', ')}), chưa rõ số nào là số lượng.` })] : [];
      const unit = hit[2] ? toUnit(hit[2]) : null;
      const qty = parseNum(hit[1]);
      const cutLen = unit ? hit[0].length : hit[1].length;
      let name = tidy(`${t.slice(0, hit.index)} ${t.slice(hit.index + cutLen)}`);
      // "50 thùng" / "20 túi": đơn vị cũng chính là tên món.
      if (!hasLetter(name) && unit) name = clean(hit[2]);
      if (!hasLetter(name)) return [];
      const both = unit && ['thùng', 'túi', 'hộp', 'bao'].includes(unit) && /^(nhỏ|lớn|to|trung|vừa|đại|carton|giấy \d|size|số|xốp|ni|nilon)/iu.test(name);
      return [line({ ...base, name: both ? clean(`${hit[2]} ${name}`) : name, unit: both ? 'cái' : unit ?? '', qty: Number.isNaN(qty) ? null : qty, issue: ambiguousNum(hit[1]) ? 'Số có dấu phẩy, có thể là phần lẻ hoặc hàng nghìn. Xem lại.' : null })];
    });
}

export function parseText(text, env) {
  const out = { lines: [], skipped: [], tables: [] };
  const ctx = {};
  const src = text.normalize('NFC').replace(/\u00a0/g, ' ').split(/\r?\n/);
  let block = [];
  let blockAt = 0;
  const flush = () => {
    if (!block.length) return;
    const rows = block.map((l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(l.includes('\t') ? '\t' : '|').map((c) => {
      const t = clean(c);
      return /^[-:\s]*$/.test(t) ? null : t;
    }));
    const r = parseGrid({ rows, merges: [] }, { ...env, ctx, offset: blockAt });
    for (const k of ['lines', 'skipped', 'tables']) out[k].push(...r[k].map((x) => (k === 'tables' ? { ...x, key: null } : x)));
    block = [];
  };
  for (let i = 0; i < src.length; i++) {
    const l = src[i];
    if (l.includes('\t') || (l.match(/\|/g) ?? []).length >= 2) {
      if (!block.length) blockAt = i;
      block.push(l);
      continue;
    }
    if (block.length && !l.trim()) continue;
    flush();
    const t = clean(l.replace(/^(\s*>)+/, ''));
    if (!t) continue;
    const where = `dòng ${i + 1}`;
    const f = fold(t);
    // "Túi nhỏ" xuống dòng "20 kg".
    const next = clean(src[i + 1] ?? '');
    if (hasLetter(t) && !/\d/.test(t) && !groupHead(t) && !CHAT.test(f) && next && cellQty(next)) {
      out.lines.push(...parseSentence(`${t}: ${next}`, ctx, env).map((x) => ({ ...x, where })));
      i++;
      continue;
    }
    const chat = CHAT.test(f);
    // "Nhóm: món 1, món 2" trên cùng một dòng.
    const head = t.match(/^([^:]{3,60}):\s*(.+)$/);
    let body = t;
    let own = ctx;
    if (head && !/\d\s*\p{L}*$/u.test(head[1]) && (groupHead(head[1]) || (findStore(env.stores, head[1]) && /\p{L}.*\d|\d.*\p{L}/u.test(head[2]) && !/^(store|siêu thị|cửa hàng)$/iu.test(head[1])))) {
      const isItem = groupHead(head[1]) && cellQty(head[2]); // "Túi xốp: 20 kg" là một món, không phải tiêu đề nhóm.
      if (!isItem) {
        own = { ...ctx };
        takeContext(own, head[1], env);
        ctx.store = own.store;
        body = head[2];
      }
    }
    if (chat && !/\d+\s*(kg|cái|cuộn|thùng|hộp|gói|xấp|ream)/iu.test(t)) {
      // Dòng tiêu đề mail vẫn có thể nêu store / tháng.
      if (/^(subject|chu de|tieu de)/.test(f)) takeContext(ctx, t, env);
      continue;
    }
    const got = parseSentence(body, own, env);
    const solid = got.filter((x) => x.unit || guessGroup(x.name) !== 'khac');
    if (solid.length) {
      out.lines.push(...got.map((x) => ({ ...x, where })));
      continue;
    }
    if (takeContext(ctx, t, env)) continue;
    if (got.some((x) => x.qty)) out.lines.push(...got.map((x) => ({ ...x, where, issue: x.issue ?? 'Chưa chắc đây là vật tư. Bỏ chọn nếu không phải.' })));
    else out.skipped.push({ where, text: t, why: 'Không có số lượng' });
  }
  flush();
  return out;
}
