/**
 * Dropbox API を使ったノートの同期 (Desktop / SP 共通)。
 *
 * このファイルは InkNel_Desktop/src/utils/dropboxSync.ts と
 * InkNel_SP/src/core/dropboxSync.ts で同じ内容を保つこと。
 * OS 依存の処理 (ファイル・DB・通信) は LocalStore と fetch として外から渡す。
 *
 * - アクセスできるのは Dropbox の「アプリ/InkNel」フォルダだけ (App folder 権限)
 * - 端末内の保存先 (notes/ images/ attachments/ folders.json) をそのまま写す
 * - 前回同期時の状態 (SyncState) と比べ、片側だけの変更はその向きに反映する。
 *   両側で編集されたノートは新しい方を残し、もう片方も別ノートとして残す
 */

/** Dropbox App Console で発行する App key。PKCE では秘密情報ではない。 */
export const DROPBOX_APP_KEY = 'vitdmhnjsu5rwpu';

const AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize';
const API = 'https://api.dropboxapi.com';
const CONTENT = 'https://content.dropboxapi.com';
const SCOPES = 'account_info.read files.metadata.read files.content.read files.content.write';

// ============================================================
// 通信
// ============================================================

interface HttpResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type HttpFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string | Uint8Array<ArrayBuffer>;
    signal?: AbortSignal;
  },
) => Promise<HttpResponse>;

/** 接続が取り消された等で、ログインし直す必要がある */
export class DropboxAuthError extends Error {}

class DropboxApiError extends Error {
  constructor(readonly status: number, readonly summary: string) {
    super(`Dropbox: ${status} ${summary}`);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 通信エラー・混雑・サーバ障害は待って再試行し、その他の応答はそのまま返す。 */
async function request(
  fetch: HttpFetch,
  url: string,
  init: Omit<Parameters<HttpFetch>[1], 'method' | 'signal'>,
  timeoutMs = 60_000,
): Promise<HttpResponse> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= 5;
    let wait = Math.min(1000 * 2 ** attempt, 15_000);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, method: 'POST', signal: abort.signal });
      if ((res.status !== 429 && res.status < 500) || last) return res;
      const retryAfter = Number(res.headers.get('Retry-After'));
      if (res.status === 429 && res.headers.get('Retry-After') !== null && retryAfter >= 0) {
        wait = retryAfter * 1000;
      }
    } catch (err) {
      if (last) throw err;
    } finally {
      clearTimeout(timer);
    }
    await sleep(wait);
  }
}

async function errorOf(res: HttpResponse): Promise<DropboxApiError> {
  const text = await res.text();
  let summary = text.slice(0, 200);
  try {
    const json = JSON.parse(text) as { error_summary?: string; error_description?: string; error?: unknown };
    summary = json.error_summary ?? json.error_description ?? String(json.error ?? summary);
  } catch {
    /* JSON でなければ本文をそのまま使う */
  }
  return new DropboxApiError(res.status, summary);
}

async function tokenRequest(
  fetch: HttpFetch,
  params: Record<string, string>,
): Promise<{ access_token: string; expires_in: number; refresh_token?: string }> {
  const res = await request(fetch, `${API}/oauth2/token`, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: Object.entries(params)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&'),
  });
  if (!res.ok) {
    const err = await errorOf(res);
    if (res.status === 400 || res.status === 401) throw new DropboxAuthError(err.message);
    throw err;
  }
  return JSON.parse(await res.text());
}

/**
 * ブラウザで開くログイン画面の URL。redirect_uri を付けないので、許可すると
 * コードが画面に表示され、利用者がアプリに貼り付ける (OS ごとの設定が要らない)。
 * challenge は verifier の SHA-256 を base64url にしたもの。
 */
export function authorizeUrl(appKey: string, challenge: string): string {
  const params: Record<string, string> = {
    client_id: appKey,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'offline',
    scope: SCOPES,
  };
  return `${AUTHORIZE_URL}?${Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`;
}

/** 貼り付けられたコードを、長期間使える refresh token に交換する。 */
export async function exchangeCode(
  fetch: HttpFetch,
  appKey: string,
  code: string,
  verifier: string,
): Promise<string> {
  const token = await tokenRequest(fetch, {
    grant_type: 'authorization_code',
    code: code.trim(),
    code_verifier: verifier,
    client_id: appKey,
  });
  if (!token.refresh_token) throw new DropboxAuthError('Dropbox: refresh token was not issued');
  return token.refresh_token;
}

interface RemoteEntry {
  '.tag': 'file' | 'folder' | 'deleted';
  path_lower: string;
  rev?: string;
}

export class DropboxClient {
  private accessToken = '';
  private expiresAt = 0;
  private refreshing: Promise<void> | null = null;

  constructor(
    private readonly fetch: HttpFetch,
    private readonly appKey: string,
    private readonly refreshToken: string,
  ) {}

  private async authorize(): Promise<string> {
    if (Date.now() >= this.expiresAt) {
      this.refreshing ??= tokenRequest(this.fetch, {
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
        client_id: this.appKey,
      })
        .then((token) => {
          this.accessToken = token.access_token;
          this.expiresAt = Date.now() + (token.expires_in - 60) * 1000;
        })
        .finally(() => {
          this.refreshing = null;
        });
      await this.refreshing;
    }
    return `Bearer ${this.accessToken}`;
  }

  private async call(
    url: string,
    headers: Record<string, string>,
    body?: string | Uint8Array<ArrayBuffer>,
    timeoutMs?: number,
  ): Promise<HttpResponse> {
    for (let retried = false; ; retried = true) {
      const Authorization = await this.authorize();
      const res = await request(this.fetch, url, { headers: { ...headers, Authorization }, body }, timeoutMs);
      if (res.ok) return res;
      const err = await errorOf(res);
      if (res.status !== 401) throw err;
      if (retried) throw new DropboxAuthError(err.message);
      this.expiresAt = 0;
    }
  }

  private async rpc<T>(path: string, arg: unknown): Promise<T> {
    const res = await this.call(`${API}/2/${path}`, { 'Content-Type': 'application/json' }, JSON.stringify(arg));
    return JSON.parse(await res.text()) as T;
  }

  async accountName(): Promise<string> {
    return (await this.rpc<{ email: string }>('users/get_current_account', null)).email;
  }

  async revoke(): Promise<void> {
    await this.rpc('auth/token/revoke', null);
  }

  /** 前回の cursor 以降の変更。cursor が失効していたら null。 */
  async changes(cursor: string | null): Promise<{ entries: RemoteEntry[]; cursor: string } | null> {
    type Page = { entries: RemoteEntry[]; cursor: string; has_more: boolean };
    try {
      let page = cursor
        ? await this.rpc<Page>('files/list_folder/continue', { cursor })
        : await this.rpc<Page>('files/list_folder', { path: '', recursive: true });
      const entries = [...page.entries];
      while (page.has_more) {
        page = await this.rpc<Page>('files/list_folder/continue', { cursor: page.cursor });
        entries.push(...page.entries);
      }
      return { entries, cursor: page.cursor };
    } catch (err) {
      if (err instanceof DropboxApiError && err.status === 409 && err.summary.startsWith('reset')) return null;
      throw err;
    }
  }

  async download(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.call(
      `${CONTENT}/2/files/download`,
      { 'Dropbox-API-Arg': JSON.stringify({ path: `/${path}` }) },
      undefined,
      600_000,
    );
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * rev を渡すと、Dropbox 側がその版のままのときだけ上書きする (null は新規のみ)。
   * 他の端末が先に更新していたら null を返す。
   */
  async upload(path: string, bytes: Uint8Array<ArrayBuffer>, rev: string | null): Promise<string | null> {
    try {
      const res = await this.call(
        `${CONTENT}/2/files/upload`,
        {
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({
            path: `/${path}`,
            mode: rev ? { '.tag': 'update', update: rev } : 'add',
            autorename: false,
            mute: true,
          }),
        },
        bytes,
        600_000,
      );
      return (JSON.parse(await res.text()) as { rev: string }).rev;
    } catch (err) {
      if (err instanceof DropboxApiError && err.status === 409 && err.summary.startsWith('path/conflict')) return null;
      throw err;
    }
  }
}

// ============================================================
// 同期
// ============================================================

export interface LocalFile {
  /** 'notes/<id>.md' | 'images/<hash>.<ext>' | 'attachments/<hash>.<ext>' | 'folders.json' */
  path: string;
  mtime: number;
  size: number;
}

export interface NoteInfo {
  /** 更新 (削除済みなら削除) 時刻 */
  updatedAt: number;
  deleted: boolean;
  body: string;
}

export interface LocalStore {
  /** 保存先にある同期対象のファイル */
  list(): Promise<LocalFile[]>;
  /** 現在のファイル情報。無ければ null */
  stat(path: string): Promise<LocalFile | null>;
  read(path: string): Promise<Uint8Array<ArrayBuffer>>;
  /** ファイルを書き、ノートと folders.json は DB にも反映する */
  write(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  parseNote(text: string): NoteInfo;
  /** 競合で採用されなかった版を、別の新しいノートとして保存する */
  saveConflictCopy(text: string): Promise<void>;
}

interface SyncedFile {
  /** 最後に同期した Dropbox 側の版 */
  rev: string;
  mtime: number;
  size: number;
  hash: string;
  /** 削除の記録 (tombstone) だったか */
  deleted?: boolean;
}

export interface SyncState {
  cursor: string | null;
  /** Dropbox にある各ファイルの最新の版 */
  remote: Record<string, string>;
  synced: Record<string, SyncedFile>;
}

export function emptySyncState(): SyncState {
  return { cursor: null, remote: {}, synced: {} };
}

export interface DropboxSyncResult {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  /** Dropbox から取り込んだ (削除も含む) ノートの id */
  changedNoteIds: string[];
  /** 途中で変更があり、続けてもう一度同期した方がよい */
  again: boolean;
}

const SYNC_PATH_RE =
  /^(?:notes\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.md|(?:images|attachments)\/[0-9a-f]{64}\.[a-z0-9]{2,5}|folders\.json)$/;
const isMedia = (path: string) => path.startsWith('images/') || path.startsWith('attachments/');

/** 変更の有無を調べるためのハッシュ (cyrb53)。改ざん検知の用途ではない。 */
function hashBytes(bytes: Uint8Array): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const b of bytes) {
    h1 = Math.imul(h1 ^ b, 2654435761);
    h2 = Math.imul(h2 ^ b, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;

/** 色の設定を合わせる。同じフォルダは Dropbox 側を優先する (既存の共有フォルダ同期と同じ)。 */
function mergeFolderColors(local: string, remote: string): string {
  const colors = (text: string) => {
    try {
      return (JSON.parse(text) as { iconColors?: Record<string, unknown> }).iconColors ?? {};
    } catch {
      return {};
    }
  };
  return JSON.stringify({ version: 1, iconColors: { ...colors(local), ...colors(remote) } }, null, 2);
}

/**
 * 1 回分の同期。state は途中経過も含めて書き換えるので、失敗しても呼び出し側で保存すること。
 */
export async function syncDropbox(
  client: DropboxClient,
  store: LocalStore,
  state: SyncState,
  onProgress?: (done: number, total: number) => void,
): Promise<DropboxSyncResult> {
  const result: DropboxSyncResult = {
    uploaded: 0,
    downloaded: 0,
    conflicts: 0,
    changedNoteIds: [],
    again: false,
  };

  // ----- Dropbox 側の変更を state.remote に反映 -----
  let changes = await client.changes(state.cursor);
  if (!changes) {
    state.remote = {};
    changes = await client.changes(null);
    if (!changes) throw new Error('Dropbox: could not list files');
  }
  for (const entry of changes.entries) {
    const path = entry.path_lower.slice(1);
    if (entry['.tag'] === 'file') {
      if (SYNC_PATH_RE.test(path)) state.remote[path] = entry.rev!;
    } else if (entry['.tag'] === 'deleted') {
      // フォルダごと消された場合は中のファイルの通知が無い
      for (const key of Object.keys(state.remote)) {
        if (key === path || key.startsWith(`${path}/`)) delete state.remote[key];
      }
    }
  }
  state.cursor = changes.cursor;

  const local = new Map<string, LocalFile>();
  for (const file of await store.list()) {
    if (SYNC_PATH_RE.test(file.path)) local.set(file.path, file);
  }

  const record = (path: string, rev: string, bytes: Uint8Array, file: LocalFile) => {
    state.remote[path] = rev;
    state.synced[path] = {
      rev,
      mtime: file.mtime,
      size: file.size,
      hash: hashBytes(bytes),
      ...(path.startsWith('notes/') && store.parseNote(decode(bytes)).deleted ? { deleted: true } : {}),
    };
  };

  const push = async (file: LocalFile, bytes: Uint8Array<ArrayBuffer>, rev: string | null) => {
    const next = await client.upload(file.path, bytes, rev);
    if (next === null) {
      // 一覧を取った後に他の端末が更新した。次の同期で両方を見て判断する
      result.again = true;
      return;
    }
    record(file.path, next, bytes, file);
    result.uploaded++;
  };

  /**
   * 取り込んで書いたファイルの記録用。書いた直後に自動保存が割り込むことがあり、書いた後に
   * 調べた更新日時は信用できない。0 にしておき、次の同期で内容を比べて確かめる
   */
  const unverified = (path: string, bytes: Uint8Array): LocalFile => ({ path, mtime: 0, size: bytes.length });

  /** 一覧を取った後に端末側で編集されていたら書かずに false を返す */
  const pull = async (path: string, before: LocalFile | undefined, bytes: Uint8Array<ArrayBuffer>, rev: string) => {
    const now = await store.stat(path);
    if (now?.mtime !== before?.mtime || now?.size !== before?.size) {
      result.again = true;
      return false;
    }
    await store.write(path, bytes);
    record(path, rev, bytes, unverified(path, bytes));
    result.downloaded++;
    if (path.startsWith('notes/')) result.changedNoteIds.push(path.slice(6, -3));
    return true;
  };

  const syncMedia = async (path: string) => {
    // ファイル名が内容のハッシュなので、両方にあれば同じ内容。
    // 片側で消しても他方からは消さない (別の端末のノートが使っている可能性がある)
    const file = local.get(path);
    const rev = state.remote[path];
    if (file && rev) state.synced[path] ??= { rev, mtime: 0, size: 0, hash: '' };
    else if (file) await push(file, await store.read(path), null);
    else if (rev && !state.synced[path]) await pull(path, undefined, await client.download(path), rev);
  };

  const syncText = async (path: string) => {
    const file = local.get(path);
    const rev = state.remote[path] as string | undefined;
    const synced = state.synced[path] as SyncedFile | undefined;

    if (!file) {
      // 端末側の古い削除記録が掃除されただけなら何もしない
      if (rev && !(synced?.deleted && synced.rev === rev)) {
        await pull(path, undefined, await client.download(path), rev);
      }
      return;
    }

    const touched = !synced || file.mtime !== synced.mtime || file.size !== synced.size;
    if (!touched && rev === synced.rev) return;
    const bytes = await store.read(path);
    const localChanged = !synced || (touched && hashBytes(bytes) !== synced.hash);
    const isNote = path.startsWith('notes/');

    if (!rev) {
      // Dropbox 側に無い (新規、または Dropbox 上で直接消された) → 端末の内容を守る
      if (!isNote || !store.parseNote(decode(bytes)).deleted) await push(file, bytes, null);
      return;
    }
    if (rev === synced?.rev) {
      if (localChanged) await push(file, bytes, rev);
      else record(path, rev, bytes, file);
      return;
    }

    const remoteBytes = await client.download(path);
    if (!localChanged) {
      await pull(path, file, remoteBytes, rev);
      return;
    }
    const localText = decode(bytes);
    const remoteText = decode(remoteBytes);
    if (localText === remoteText) {
      record(path, rev, bytes, file);
      return;
    }
    if (!isNote) {
      const merged = encode(mergeFolderColors(localText, remoteText));
      if (await pull(path, file, merged, rev)) {
        await push(unverified(path, merged), merged, rev);
      }
      return;
    }

    // ----- 両側にあり内容が違うノート -----
    const mine = store.parseNote(localText);
    const theirs = store.parseNote(remoteText);
    // 初めて突き合わせるノートは単に新旧の違いとみなし、新しい方を採る。
    // 前回同期した後に両側で変わったものだけを競合として扱う
    const conflict = !!synced;
    const keepMine =
      conflict && mine.deleted !== theirs.deleted
        ? theirs.deleted // 片方が削除なら、編集した方を残す
        : mine.updatedAt > theirs.updatedAt;
    const loser = keepMine ? theirs : mine;
    if (keepMine) await push(file, bytes, rev);
    else if (!(await pull(path, file, remoteBytes, rev))) return;
    if (conflict && !loser.deleted && mine.body !== theirs.body) {
      await store.saveConflictCopy(keepMine ? remoteText : localText);
      result.conflicts++;
    }
  };

  const paths = [...new Set([...local.keys(), ...Object.keys(state.remote)])]
    // 本文を先に、時間のかかる画像と添付は後に
    .sort((a, b) => Number(isMedia(a)) - Number(isMedia(b)));
  let done = 0;
  let failure: unknown = null;
  const queue = paths[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const path of queue) {
        if (failure) return;
        try {
          await (isMedia(path) ? syncMedia(path) : syncText(path));
        } catch (err) {
          failure ??= err;
        }
        onProgress?.(++done, paths.length);
      }
    }),
  );
  if (failure) throw failure;
  return result;
}
