/**
 * Dropbox API 同期の Desktop 側: ログイン情報の保管、ファイルと DB の読み書き、
 * 自動同期のタイミング。同期の手順そのものは src/utils/dropboxSync.ts にある。
 *
 * 対象は既定の保存先 (userData) だけ。他のフォルダを保存先にしている間は動かさない。
 */
import { app, BrowserWindow, safeStorage, shell } from 'electron';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, promises as fsp, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  authorizeUrl,
  DROPBOX_APP_KEY,
  DropboxAuthError,
  DropboxClient,
  emptySyncState,
  exchangeCode,
  syncDropbox,
  type HttpFetch,
  type LocalFile,
  type LocalStore,
  type SyncState,
} from '../../src/utils/dropboxSync';
import {
  deleteNote,
  getNote,
  insertNote,
  restoreNote,
  setNoteIconColor,
  upsertNoteFromSyncWithBody,
  type NoteMeta,
} from '../db/notes';
import { pruneEmptyFolders, setFolderIconColor } from '../db/folders';
import { readFolderColors, removeFolderColors } from '../storage/foldersFile';
import { isTombstoneMeta, writeNoteFile } from '../storage/notesFiles';
import { getStorageRoot } from '../storage/storageRoot';
import { parseFrontMatter } from '../utils/frontMatter';

export interface DropboxStatus {
  /** この版に App key が組み込まれているか */
  configured: boolean;
  /** 接続中のアカウント。未接続なら null */
  account: string | null;
  running: boolean;
  /** 最後に同期できた日時 (epoch ms)。0 は未同期 */
  lastSync: number;
  error: string | null;
  /** Dropbox 側で接続が解除され、ログインし直す必要がある */
  needsLogin: boolean;
}

interface SavedConnection {
  account: string;
  /** safeStorage で暗号化した refresh token (base64)。暗号化できない環境では plain を使う */
  encrypted?: string;
  plain?: string;
  lastSync: number;
  state: SyncState;
}

const POLL_INTERVAL_MS = 30_000;
const EDIT_DEBOUNCE_MS = 5_000;
const QUIT_SYNC_LIMIT_MS = 5_000;

// 開発時は環境変数で App key と接続先 (模擬サーバ) を差し替えられる。
// 開発用の Electron は実行ファイル名を変えてあり app.isPackaged が true になるため、asar で見分ける
const isDev = () => !app.getAppPath().includes('app.asar');
const appKey = () => (isDev() && process.env.INKNEL_DROPBOX_APP_KEY) || DROPBOX_APP_KEY;
const httpFetch: HttpFetch = (url, init) => {
  const mock = isDev() && process.env.INKNEL_DROPBOX_MOCK_URL;
  return fetch(mock ? url.replace(/^https:\/\/[^/]+/, mock) : url, init);
};

let connection: SavedConnection | null = null;
let client: DropboxClient | null = null;
let verifier: string | null = null;
let inFlight: Promise<void> | null = null;
let editTimer: NodeJS.Timeout | null = null;
let error: string | null = null;
let needsLogin = false;

const connectionPath = () => join(app.getPath('userData'), 'dropbox.json');

function saveConnection(): void {
  if (connection) writeFileSync(connectionPath(), JSON.stringify(connection), { mode: 0o600 });
}

function open(saved: SavedConnection): void {
  const token = saved.encrypted
    ? safeStorage.decryptString(Buffer.from(saved.encrypted, 'base64'))
    : saved.plain!;
  client = new DropboxClient(httpFetch, appKey(), token);
  connection = saved;
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

export function getDropboxStatus(): DropboxStatus {
  return {
    configured: appKey() !== '',
    account: connection?.account ?? null,
    running: inFlight !== null,
    lastSync: connection?.lastSync ?? 0,
    error,
    needsLogin,
  };
}
const notifyStatus = () => broadcast('dropbox:status', getDropboxStatus());

function usesDefaultRoot(): boolean {
  return getStorageRoot() === app.getPath('userData');
}

// ============================================================
// ログイン
// ============================================================

/** ブラウザで Dropbox の許可画面を開く。表示されたコードは finishDropboxLogin に渡す。 */
export async function beginDropboxLogin(): Promise<void> {
  verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  await shell.openExternal(authorizeUrl(appKey(), challenge));
}

export async function finishDropboxLogin(code: string): Promise<void> {
  if (!verifier) throw new Error('もう一度「Dropbox にログイン」からやり直してください');
  if (!usesDefaultRoot()) throw new Error('先に共有方法を「このパソコンのみ」に戻してください');
  const token = await exchangeCode(httpFetch, appKey(), code, verifier);
  const account = await new DropboxClient(httpFetch, appKey(), token).accountName();
  verifier = null;
  await inFlight?.catch(() => undefined);
  // 同じアカウントへの再ログインなら、前回の続きから同期する
  const previous = connection?.account === account ? connection : null;
  open({
    account,
    ...(safeStorage.isEncryptionAvailable()
      ? { encrypted: safeStorage.encryptString(token).toString('base64') }
      : { plain: token }),
    lastSync: previous?.lastSync ?? 0,
    state: previous?.state ?? emptySyncState(),
  });
  error = null;
  needsLogin = false;
  saveConnection();
  void runDropboxSync();
}

/** 接続をやめる。端末と Dropbox のノートはどちらも残る。 */
export async function disconnectDropbox(): Promise<void> {
  if (!connection) return;
  const old = client;
  connection = null;
  client = null;
  error = null;
  needsLogin = false;
  rmSync(connectionPath(), { force: true });
  await inFlight?.catch(() => undefined);
  notifyStatus();
  // 直後に終了しても取り消しが届くよう、短い時間だけ待つ
  const limit = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  await Promise.race([old?.revoke().catch(() => undefined), limit]);
}

// ============================================================
// ファイルと DB
// ============================================================

const SYNC_DIRS = ['notes', 'images', 'attachments'];

/** Dropbox から取り込んだ .md を DB に反映する */
function importNote(id: string, text: string): void {
  const { meta, body } = parseFrontMatter(text);
  const existing = getNote(id);
  if (isTombstoneMeta(meta)) {
    // この端末のゴミ箱にあるノートは、復元できるよう残しておく
    if (!existing || existing.trashedAt !== null) return;
    deleteNote(id);
    removeFolderColors(pruneEmptyFolders(existing.folder));
    return;
  }
  const updatedAt = meta.updatedAt ?? Date.now();
  if (existing && existing.trashedAt !== null) restoreNote(id);
  upsertNoteFromSyncWithBody(
    {
      id,
      title: meta.title ?? (body.match(/^#+\s+(.+)$/m)?.[1].trim() || '取り込みノート'),
      folder: meta.folder ?? '',
      protected: meta.protected ?? false,
      secret: meta.secret ?? false,
      tags: meta.tags ?? [],
      linkedNoteIds: meta.linkedNoteIds ?? [],
      createdAt: meta.createdAt ?? updatedAt,
      updatedAt,
      trashedAt: null,
      iconColor: meta.iconColor ?? null,
    },
    body,
  );
  setNoteIconColor(id, meta.iconColor ?? null);
}

export const desktopStore: LocalStore = {
  async list() {
    const root = getStorageRoot();
    const paths = ['folders.json'];
    for (const dir of SYNC_DIRS) {
      if (!existsSync(join(root, dir))) continue;
      for (const name of await fsp.readdir(join(root, dir))) paths.push(`${dir}/${name}`);
    }
    const files = await Promise.all(paths.map((path) => this.stat(path)));
    return files.filter((f): f is LocalFile => f !== null);
  },
  async stat(path) {
    try {
      const s = await fsp.stat(join(getStorageRoot(), path));
      return s.isFile() ? { path, mtime: s.mtimeMs, size: s.size } : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  },
  async read(path) {
    return new Uint8Array(await fsp.readFile(join(getStorageRoot(), path)));
  },
  async write(path, bytes) {
    const target = join(getStorageRoot(), path);
    await fsp.mkdir(join(target, '..'), { recursive: true });
    if (path.startsWith('images/') || path.startsWith('attachments/')) {
      // 途中で終了しても壊れた画像が残らないよう、書き終えてから名前を付ける
      await fsp.writeFile(`${target}.tmp`, bytes);
      await fsp.rename(`${target}.tmp`, target);
      return;
    }
    // ファイルと DB の間に別の編集が割り込まないよう、続けて同期的に書く
    writeFileSync(target, bytes);
    if (path === 'folders.json') {
      for (const [folder, color] of Object.entries(readFolderColors())) setFolderIconColor(folder, color);
    } else {
      const id = path.slice(6, -3);
      importNote(id, new TextDecoder().decode(bytes));
      // 開いているノートなら、古い表示のまま編集されないようすぐに差し替える
      broadcast('dropbox:pulled', [id]);
    }
  },
  parseNote(text) {
    const { meta, body } = parseFrontMatter(text);
    const deleted = isTombstoneMeta(meta);
    return { updatedAt: (deleted ? meta.deletedAt : undefined) ?? meta.updatedAt ?? 0, deleted, body };
  },
  async saveConflictCopy(text) {
    const { meta, body } = parseFrontMatter(text);
    const now = Date.now();
    const note: NoteMeta = {
      id: randomUUID(),
      title: `${meta.title ?? '無題'} (競合)`,
      folder: meta.folder ?? '',
      protected: meta.protected ?? false,
      secret: meta.secret ?? false,
      tags: meta.tags ?? [],
      linkedNoteIds: meta.linkedNoteIds ?? [],
      createdAt: now,
      updatedAt: now,
      trashedAt: null,
      iconColor: meta.iconColor ?? null,
    };
    insertNote(note, body);
    writeNoteFile(note, body);
  },
};

// ============================================================
// 同期の実行
// ============================================================

/** 同期する。実行中なら、その完了を待つ。失敗は status の error に入る。 */
export function runDropboxSync(): Promise<void> {
  if (inFlight) return inFlight;
  if (!connection || !client || needsLogin || !usesDefaultRoot()) return Promise.resolve();
  if (editTimer) clearTimeout(editTimer);
  editTimer = null;
  const current = connection;
  const api = client;
  inFlight = (async () => {
    try {
      for (let round = 0; round < 3; round++) {
        const result = await syncDropbox(api, desktopStore, current.state);
        if (result.downloaded > 0 || result.conflicts > 0) broadcast('dropbox:pulled', []);
        if (!result.again) break;
      }
      current.lastSync = Date.now();
      error = null;
    } catch (err) {
      console.warn('[dropbox] sync failed:', err);
      needsLogin = err instanceof DropboxAuthError;
      error = err instanceof Error ? err.message : String(err);
      // 途中まで取り込めたノートも画面に反映する
      broadcast('dropbox:pulled', []);
    } finally {
      // 同期中に接続を解除・変更していたら、古い状態で書き戻さない
      if (connection === current) saveConnection();
      inFlight = null;
      notifyStatus();
    }
  })();
  notifyStatus();
  return inFlight;
}

/** 起動時に呼ぶ。以後は一定間隔・ウィンドウ復帰時・編集後に同期する。 */
export function startDropboxSync(): void {
  if (appKey() && existsSync(connectionPath())) {
    try {
      open(JSON.parse(readFileSync(connectionPath(), 'utf-8')) as SavedConnection);
    } catch (err) {
      console.warn('[dropbox] could not restore connection:', err);
      error = 'ログイン情報を読み込めませんでした。もう一度ログインしてください。';
      needsLogin = true;
    }
  }
  void runDropboxSync();
  setInterval(() => void runDropboxSync(), POLL_INTERVAL_MS);
  app.on('browser-window-focus', () => void runDropboxSync());

  try {
    const notes = join(app.getPath('userData'), 'notes');
    mkdirSync(notes, { recursive: true });
    watch(notes, () => {
      if (!connection || inFlight) return;
      if (editTimer) clearTimeout(editTimer);
      editTimer = setTimeout(() => void runDropboxSync(), EDIT_DEBOUNCE_MS);
    });
  } catch (err) {
    // 監視できなくても定期同期で送られる
    console.warn('[dropbox] could not watch notes:', err);
  }

  // 編集してすぐ終了したときも、短い時間だけ待って送る
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting || !connection || (!editTimer && !inFlight)) return;
    quitting = true;
    event.preventDefault();
    const limit = new Promise((resolve) => setTimeout(resolve, QUIT_SYNC_LIMIT_MS));
    void Promise.race([runDropboxSync(), limit]).finally(() => app.quit());
  });
}
