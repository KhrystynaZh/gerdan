// Синхронізація з Google Диском.
// Вхід — Google Identity Services (токен доступу в браузері, без сервера).
// Дозвіл drive.file: застосунок бачить лише файли, які сам створив.
// Дані лежать у файлі «Gerdan/gerdan-sync.json» на Диску користувача.
import { isSyncDoc, merge, type SyncDoc } from './sync';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'Gerdan';
const FILE_NAME = 'gerdan-sync.json';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const ACCOUNT_KEY = 'gerdan:drive';
const TOKEN_KEY = 'gerdan:drive-token';

export const driveConfigured = CLIENT_ID !== '';

export type DriveStatus =
  | 'off' // не підключено
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'needs-auth' // сеанс Google минув, треба натиснути «Увійти знову»
  | 'offline'
  | 'error';

export interface DriveHooks {
  /** Поточні локальні дані (після збереження відкладених змін). */
  getLocal(): SyncDoc;
  /** Лічильник локальних змін: якщо змінився під час синхронізації, результат не застосовуємо. */
  localVersion(): number;
  /** Прийняти злиті дані. */
  apply(doc: SyncDoc): void;
  onStatus(status: DriveStatus): void;
}

export interface Account {
  email?: string;
  name?: string;
  photo?: string;
  fileId?: string;
  lastSync?: number;
}

// ---------- Google Identity Services ----------
interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(cfg?: { prompt?: string; login_hint?: string }): void;
}
interface GisOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type: string; message?: string }) => void;
  }): TokenClient;
  hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean;
  revoke(token: string, done?: () => void): void;
}
declare global {
  interface Window {
    google?: { accounts: { oauth2: GisOAuth2 } };
  }
}

let gisPromise: Promise<GisOAuth2> | null = null;
function loadGis(): Promise<GisOAuth2> {
  gisPromise ??= new Promise<GisOAuth2>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve(window.google.accounts.oauth2);
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => (window.google?.accounts?.oauth2 ? resolve(window.google.accounts.oauth2) : reject(new Error('GIS')));
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('Не вдалося завантажити вхід Google'));
    };
    document.head.append(s);
  });
  return gisPromise;
}

class AuthError extends Error {}

export class DriveSync {
  status: DriveStatus = 'off';
  account: Account | null = null;
  private token: { value: string; exp: number } | null = null;
  private running = false;
  private again = false;
  private timer = 0;

  constructor(private hooks: DriveHooks) {
    try {
      this.account = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as Account | null;
      this.token = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null') as typeof this.token;
    } catch {
      this.account = null;
    }
  }

  get connected(): boolean {
    return !!this.account;
  }

  private setStatus(s: DriveStatus): void {
    this.status = s;
    this.hooks.onStatus(s);
  }

  private saveAccount(): void {
    if (this.account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(this.account));
    else localStorage.removeItem(ACCOUNT_KEY);
  }

  private validToken(): string | null {
    return this.token && this.token.exp > Date.now() ? this.token.value : null;
  }

  /** Відкриває вікно Google. Викликати лише з обробника натискання, інакше браузер заблокує вікно. */
  private async requestToken(): Promise<string> {
    const oauth = await loadGis();
    return new Promise<string>((resolve, reject) => {
      const client = oauth.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPE,
        callback: (r) => {
          if (r.error || !r.access_token) return reject(new Error(r.error_description || r.error || 'Вхід скасовано'));
          if (!oauth.hasGrantedAllScopes(r, SCOPE)) return reject(new Error('Потрібен дозвіл на файли Gerdan на Диску'));
          this.token = { value: r.access_token, exp: Date.now() + ((r.expires_in ?? 3600) - 120) * 1000 };
          sessionStorage.setItem(TOKEN_KEY, JSON.stringify(this.token));
          resolve(r.access_token);
        },
        error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'Вікно входу закрито' : e.message || e.type)),
      });
      client.requestAccessToken(this.account?.email ? { prompt: '', login_hint: this.account.email } : {});
    });
  }

  /** Підключити Диск або увійти знову. Лише з натискання кнопки. */
  async connect(): Promise<void> {
    if (!driveConfigured) throw new Error('Не задано VITE_GOOGLE_CLIENT_ID');
    this.setStatus('connecting');
    try {
      await this.requestToken();
      // ім'я та аватарка для кнопки акаунта; якщо не вийшло, а акаунт уже відомий — не страшно
      try {
        type About = { user?: { emailAddress?: string; displayName?: string; photoLink?: string } };
        const { user } = await this.api<About>(`${API}/about?fields=user(emailAddress,displayName,photoLink)`);
        this.account = { ...this.account, email: user?.emailAddress, name: user?.displayName, photo: user?.photoLink };
      } catch (err) {
        if (!this.account?.email) throw err;
      }
      this.account ??= {};
      this.saveAccount();
    } catch (err) {
      this.setStatus(this.account ? 'needs-auth' : 'off');
      throw err;
    }
    await this.sync();
  }

  async disconnect(): Promise<void> {
    const t = this.validToken();
    if (t) window.google?.accounts.oauth2.revoke(t);
    this.token = null;
    sessionStorage.removeItem(TOKEN_KEY);
    this.account = null;
    this.saveAccount();
    clearTimeout(this.timer);
    this.setStatus('off');
  }

  /** Відкладена синхронізація після локальних змін. */
  schedule(delay = 4000): void {
    if (!this.connected) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.sync(), delay);
  }

  async sync(): Promise<void> {
    if (!this.connected) return this.setStatus('off');
    if (this.running) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    if (!this.validToken()) return this.setStatus('needs-auth');
    if (!navigator.onLine) return this.setStatus('offline');
    this.running = true;
    this.setStatus('syncing');
    try {
      do {
        this.again = false;
        await this.syncOnce();
      } while (this.again);
      this.account!.lastSync = Date.now();
      this.saveAccount();
      this.setStatus('synced');
    } catch (err) {
      if (err instanceof AuthError) {
        this.token = null;
        sessionStorage.removeItem(TOKEN_KEY);
        this.setStatus('needs-auth');
      } else {
        console.warn('Синхронізація з Диском', err);
        this.setStatus(navigator.onLine ? 'error' : 'offline');
      }
    } finally {
      this.running = false;
    }
  }

  private async syncOnce(): Promise<void> {
    const version = this.hooks.localVersion();
    const local = this.hooks.getLocal();
    const fileId = await this.findFile();
    const remote = fileId ? await this.download(fileId) : null;
    if (!remote) {
      await this.upload(local, fileId);
      return;
    }
    const res = merge(local, remote);
    if (res.localChanged) {
      // поки ми ходили на Диск, на пристрої щось змінили — почнемо спочатку з новими даними
      if (this.hooks.localVersion() !== version) {
        this.again = true;
        return;
      }
      this.hooks.apply(res.doc);
    }
    if (res.remoteChanged) await this.upload(res.doc, fileId);
  }

  // ---------- Drive REST ----------
  private async api<T>(url: string, init: RequestInit = {}): Promise<T> {
    const r = await this.raw(url, init);
    return (await r.json()) as T;
  }

  private async raw(url: string, init: RequestInit = {}): Promise<Response> {
    const token = this.validToken();
    if (!token) throw new AuthError('no token');
    const r = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
    if (r.status === 401) throw new AuthError('401');
    if (!r.ok) throw new Error(`Drive ${r.status}: ${await r.text()}`);
    return r;
  }

  private async findFile(): Promise<string | null> {
    if (this.account?.fileId) {
      const r = await this.api<{ id: string; trashed?: boolean }>(`${API}/files/${this.account.fileId}?fields=id,trashed`).catch((e: unknown) => {
        if (e instanceof AuthError) throw e;
        return null;
      });
      if (r && !r.trashed) return r.id;
    }
    const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false and appProperties has { key='gerdan' and value='sync' }`);
    const list = await this.api<{ files: { id: string }[] }>(`${API}/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id)`);
    const id = list.files[0]?.id ?? null;
    this.account = { ...this.account, fileId: id ?? undefined };
    this.saveAccount();
    return id;
  }

  private async download(id: string): Promise<SyncDoc | null> {
    const r = await this.raw(`${API}/files/${id}?alt=media`);
    const data: unknown = await r.json().catch(() => null);
    return isSyncDoc(data) ? data : null;
  }

  private async folderId(): Promise<string> {
    const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const list = await this.api<{ files: { id: string }[] }>(`${API}/files?q=${q}&fields=files(id)`);
    if (list.files[0]) return list.files[0].id;
    const f = await this.api<{ id: string }>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    });
    return f.id;
  }

  private async upload(doc: SyncDoc, fileId: string | null): Promise<void> {
    const body = JSON.stringify({ ...doc, savedAt: Date.now() });
    if (fileId) {
      await this.raw(`${UPLOAD}/files/${fileId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      return;
    }
    const meta = { name: FILE_NAME, mimeType: 'application/json', parents: [await this.folderId()], appProperties: { gerdan: 'sync' } };
    const boundary = 'gerdan' + Math.random().toString(36).slice(2);
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
    const f = await this.api<{ id: string }>(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipart,
    });
    this.account = { ...this.account, fileId: f.id };
    this.saveAccount();
  }
}
