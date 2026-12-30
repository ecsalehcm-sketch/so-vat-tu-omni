// Tiện ích chữ, số, ngày dùng chung.
export const fold = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();

export const clean = (s) => String(s ?? '').normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
export const hasLetter = (s) => /\p{L}/u.test(s);
export const round3 = (n) => Math.round(n * 1000) / 1000;
export const pad = (n) => String(n).padStart(2, '0');

// Số kiểu Việt Nam: 1.500 = một nghìn rưỡi, 1,5 = một rưỡi. Trả null nếu trống, NaN nếu không phải số.
export function parseNum(v) {
  if (typeof v === 'number') return v;
  let t = String(v ?? '').replace(/\s/g, '');
  if (!t) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) && !/^-?0/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(t) || /^-?\d{1,3}(,\d{3}){2,}$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
// "1,500" có thể là 1,5 hoặc 1500: phải để người dùng xem lại.
export const ambiguousNum = (v) => typeof v === 'string' && /^[1-9]\d{0,2},\d{3}$/.test(v.trim());

export const fmt = (n, digits = 3) => n.toLocaleString('vi-VN', { maximumFractionDigits: digits });
export const fmtMoney = (n) => `${fmt(Math.round(n), 0)} đ`;
export const inputNum = (n) => (n == null ? '' : String(n).replace('.', ','));

export const monthOf = (date) => date.slice(0, 7);
export const fmtDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
export const fmtMonth = (p) => `T${Number(p.slice(5))}/${p.slice(0, 4)}`;
export function addMonths(p, n) {
  const i = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
}
export const lastDay = (p) => `${p}-${pad(new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 0)).getUTCDate())}`;

export function isoDate(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
// Thiếu năm thì lấy năm gần "hôm nay" nhất mà không rơi vào tương lai xa.
function guessYear(month, today) {
  const y = Number(today.slice(0, 4));
  return month > Number(today.slice(5, 7)) + 1 ? y - 1 : y;
}
const fullYear = (y) => (y.length === 2 ? 2000 + Number(y) : Number(y));

const RE_DATE = /(?<![\d.,/-])(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)(?![\d/-])|(?<!\d)(20\d\d)-(\d{1,2})-(\d{1,2})(?!\d)|ng[àa]y\s*(\d{1,2})\s*(?:[/.-]|th[áa]ng)\s*(\d{1,2})(?:\s*(?:[/.-]|n[ăa]m)\s*(20\d\d|\d\d))?(?!\d)|(?<![\d.,/x*-])(\d{1,2})\/(\d{1,2})(?![\d/])/iu;
const RE_MONTH = /(?:th[áa]ng|k[ỳy])\s*0?(\d{1,2})(?!\d)(?:\s*(?:[/.-]|n[ăa]m)\s*(20\d\d|\d\d)(?!\d))?|(?<![\p{L}\d])T\.?\s?0?(\d{1,2})(?![\d\p{L}])(?:\s*[/.-]\s*(20\d\d|\d\d)(?!\d))?|(?<![\d/.-])0?(\d{1,2})[/-](20\d\d)(?!\d)/iu;

export function findDate(text, today) {
  const m = String(text).normalize('NFC').match(RE_DATE);
  if (!m) return null;
  let iso;
  if (m[1]) iso = isoDate(fullYear(m[3]), +m[2], +m[1]);
  else if (m[4]) iso = isoDate(+m[4], +m[5], +m[6]);
  else {
    const [d, mo, y] = m[7] ? [m[7], m[8], m[9]] : [m[10], m[11]];
    iso = isoDate(y ? fullYear(y) : guessYear(+mo, today), +mo, +d);
  }
  return iso && { date: iso, text: m[0] };
}
export function findMonth(text, today) {
  const m = String(text).normalize('NFC').match(RE_MONTH);
  if (!m) return null;
  const mo = Number(m[1] ?? m[3] ?? m[5]);
  if (mo < 1 || mo > 12) return null;
  const y = m[2] ?? m[4] ?? m[6];
  return { month: `${y ? fullYear(y) : guessYear(mo, today)}-${pad(mo)}`, text: m[0] };
}
