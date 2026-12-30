// Đọc .xlsx/.xlsm ngay trong trình duyệt, không gửi file đi đâu. Chỉ lấy sheet OMNI-RECORD.
import { clean, isoDate } from './text.js';

export class FileError extends Error {}
export const SHEET = 'OMNI-RECORD';
const MAX = 40 * 1024 * 1024;
const utf8 = (b) => new TextDecoder().decode(b);
const unxml = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/_x000D_/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const attr = (s, name) => s.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const noPrefix = (xml) => xml.replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, '<$1');
const texts = (xml) =>
  unxml(
    [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''),
  );

function unzip(buf) {
  const v = new DataView(buf);
  const bad = () => new FileError('File không đúng định dạng Excel .xlsx.');
  if (buf.byteLength > 8 && v.getUint32(0) === 0xd0cf11e0)
    throw new FileError('File đang đặt mật khẩu, hoặc là Excel đời cũ (.xls). Mở bằng Excel, bỏ mật khẩu và lưu lại thành .xlsx.');
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad();
  const files = new Map();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const [ln, le, lc] = [28, 30, 32].map((o) => v.getUint16(p + o, true));
    const at = v.getUint32(p + 42, true);
    files.set(utf8(new Uint8Array(buf, p + 46, ln)), async () => {
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Uint8Array(buf, from, size);
      return method
        ? new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
        : utf8(raw);
    });
    p += 46 + ln + le + lc;
  }
  return files;
}

function colIndex(ref) {
  let n = 0;
  for (const c of ref) {
    if (c < 'A' || c > 'Z') break;
    n = n * 26 + c.charCodeAt(0) - 64;
  }
  return n - 1;
}

// Kiểu ô nào là ngày tháng.
function dateStyles(xml) {
  const custom = new Map();
  for (const m of xml.matchAll(/<numFmt\b([^>]*)>/g)) custom.set(attr(m[1], 'numFmtId'), unxml(attr(m[1], 'formatCode') ?? ''));
  const xfs = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
  return [...xfs.matchAll(/<xf\b([^>]*)>/g)].map((m) => {
    const id = attr(m[1], 'numFmtId') ?? '0';
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return (+id >= 14 && +id <= 17) || +id === 22 || /[dy]/i.test(code) || /m{3,}/i.test(code);
  });
}

const sameName = (s) => clean(s).toUpperCase().replace(/\s*-\s*/g, '-');

/** Trả { rows, merges, hidden, sheetHidden }. Ô ngày là { date: 'YYYY-MM-DD' }. Dòng, cột đếm từ 0. */
export async function readOmniSheet(buf) {
  const zip = unzip(buf);
  const get = async (name) => noPrefix((await zip.get(name)?.()) ?? '');
  const book = await get('xl/workbook.xml');
  if (!book) throw new FileError('File không đúng định dạng Excel .xlsx.');
  const sheets = [...book.matchAll(/<sheet\b([^>]*)>/g)].map((m) => ({
    name: unxml(attr(m[1], 'name') ?? '').trim(),
    hidden: (attr(m[1], 'state') ?? 'visible') !== 'visible',
    rid: m[1].match(/\s[\w]+:id="([^"]*)"/)?.[1],
  }));
  const sheet = sheets.find((s) => sameName(s.name) === SHEET);
  if (!sheet)
    throw new FileError(
      `File không có sheet tên ${SHEET}. File đang có: ${sheets.map((s) => s.name).join(', ')}. Đổi tên sheet cần ghi nhận thành ${SHEET} rồi chọn lại file.`,
    );
  const rel = [...(await get('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b([^>]*)>/g)].find(
    (m) => attr(m[1], 'Id') === sheet.rid,
  );
  const path = (attr(rel?.[1] ?? '', 'Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/');
  const [xml, sst, styles] = await Promise.all([get(path), get('xl/sharedStrings.xml'), get('xl/styles.xml')]);
  const shared = [...sst.matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1] ?? ''));
  const isDate = dateStyles(styles);
  const base = /date1904="(1|true)"/.test(book) ? 24107 : 25569;

  const rows = [];
  const hidden = new Set();
  let r = -1;
  for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    r = attr(m[1], 'r') ? Number(attr(m[1], 'r')) - 1 : r + 1;
    if (/hidden="(1|true)"/.test(m[1])) hidden.add(r);
    const row = [];
    let c = -1;
    for (const cell of (m[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cell[1], 'r');
      c = ref ? colIndex(ref) : c + 1;
      const body = cell[2] ?? '';
      const type = attr(cell[1], 't');
      const v = body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let val = null;
      if (type === 'inlineStr') val = clean(texts(body));
      else if (v == null || type === 'e' || type === 'b') val = null;
      else if (type === 's') val = clean(shared[Number(v)]);
      else if (type === 'str') val = clean(unxml(v));
      else if (type === 'd') val = { date: v.slice(0, 10) };
      else {
        val = Number(v);
        if (isDate[Number(attr(cell[1], 's') ?? 0)] && val > 366) {
          const d = new Date(Math.floor(val - base) * 864e5);
          val = { date: isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) };
        }
      }
      if (val != null && val !== '') row[c] = val;
    }
    rows[r] = Array.from(row, (x) => x ?? null);
  }
  const merges = [...xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) => ({
    r1: +m[2] - 1, c1: colIndex(m[1]), r2: +m[4] - 1, c2: colIndex(m[3]),
  }));
  return { rows: Array.from(rows, (x) => x ?? []), merges, hidden, sheetHidden: sheet.hidden };
}

export async function readFile(file) {
  if (/\.xls$/i.test(file.name)) throw new FileError('File .xls đời cũ: mở bằng Excel rồi lưu lại thành .xlsx.');
  if (!/\.xls[xm]$/i.test(file.name)) throw new FileError('Chọn file Excel .xlsx. Nội dung mail hoặc tin nhắn thì dán vào ô bên cạnh.');
  if (file.size > MAX) throw new FileError('File lớn hơn 40 MB. Bỏ bớt ảnh hoặc sheet không cần rồi thử lại.');
  return readOmniSheet(await file.arrayBuffer());
}
