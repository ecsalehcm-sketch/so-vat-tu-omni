// Nối máy chủ (Supabase Edge Function đang dùng). Giữ nguyên các lệnh máy chủ đã có.
const URL_API = 'https://iceaodqdxiegiixeklzy.supabase.co/functions/v1/omni';
const TOKEN = 'so-vat-tu-omni-phien'; // cùng khóa với bản cũ nên không phải đăng nhập lại
export class AppError extends Error {}
export class SignedOut extends AppError {}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(body, tries = 3) {
  for (let i = 1; ; i++) {
    let res;
    try {
      res = await fetch(URL_API, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });
    } catch {
      if (i < tries) { await wait(800 * i); continue; }
      throw new AppError('Không kết nối được máy chủ. Kiểm tra mạng rồi bấm lại.');
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    if (res.status === 401) throw new SignedOut(data.error ?? 'Hết phiên đăng nhập. Nhập lại mã.');
    if (res.status >= 500 && i < tries) await wait(800 * i);
    else throw new AppError(data.error ?? 'Máy chủ đang bận, chưa lưu. Thử lại sau ít phút.');
  }
}

export const api = {
  who: null,
  state: null,
  version: null,
  onSignedOut: () => {},
  get token() { return localStorage.getItem(TOKEN); },
  async send(body, tries) {
    try {
      return await post({ ...body, token: this.token }, tries);
    } catch (e) {
      if (e instanceof SignedOut) { this.drop(); this.onSignedOut(); }
      throw e;
    }
  },
  drop() { this.state = this.version = this.who = null; localStorage.removeItem(TOKEN); },
  info: () => post({ op: 'info' }),
  async setup() {
    const r = await post({ op: 'setup' }, 1);
    localStorage.setItem(TOKEN, r.token);
    return r.code;
  },
  async login(who, code) {
    const r = await post({ op: 'login', who, code });
    this.drop();
    localStorage.setItem(TOKEN, r.token);
  },
  async logout() {
    await post({ op: 'logout', token: this.token }).catch(() => {});
    this.drop();
    this.onSignedOut();
  },
  /** Trả true nếu sổ có thay đổi. */
  async load() {
    const r = await this.send({ op: 'load', v: this.version ?? undefined, today: this.state?.today });
    if (r.same) return false;
    Object.assign(this, { who: { role: r.role, store: r.store }, state: r.state, version: r.v });
    return true;
  },
  async exec(by, name, payload) {
    const r = await this.send({ op: 'exec', opId: crypto.randomUUID(), by, name, payload });
    Object.assign(this, { state: r.state, version: r.v });
    return r.result ?? {};
  },
  accessList() { return this.send({ op: 'access' }); },
  async issueCode(who) { return (await this.send({ op: 'issue', who }, 1)).code; },
};
