/**
 * ChatGPT アカウントのログイン状態。トークンは main 側だけで扱い、画面には渡さない。
 * 通信の内容は chatgptApi.ts にある。
 */
import { app, BrowserWindow, safeStorage, shell } from 'electron';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { ChatGptStatus } from '../../src/global';
import {
  authorizeUrl,
  ChatGptError,
  exchangeCode,
  isSessionDead,
  listModels,
  refreshTokens,
  respond,
  revokeSession,
  verifyIdToken,
  type ChatGptMessage,
  type ChatGptModel,
  type ChatGptTokens,
} from './chatgptApi';

interface Account {
  /** OpenAI がこの利用者向けに発行した登録 ID。ログアウト後も残し、次のログインで使う */
  clientId: string;
  subject: string;
  email: string;
  /** safeStorage で暗号化したトークン (base64)。暗号化できない環境では plain を使う */
  encrypted?: string;
  plain?: string;
}

interface Saved {
  /** このパソコンを表す ID。利用者の情報は含まない */
  hostId: string;
  activeClientId: string | null;
  accounts: Account[];
}

const CALLBACK_PATH = '/auth/callback';
const PREFERRED_PORT = 1455;
const LOGIN_LIMIT_MS = 15 * 60_000;
const REFRESH_MARGIN_MS = 5 * 60_000;
const MODELS_TTL_MS = 10 * 60_000;

let saved: Saved | null = null;
/** 使用中のアカウントのトークン。null はログインが必要 */
let tokens: ChatGptTokens | null = null;
let cancelPending: (() => void) | null = null;
let refreshing: Promise<ChatGptTokens> | null = null;
let modelCache: { clientId: string; at: number; models: ChatGptModel[] } | null = null;

const savedPath = () => join(app.getPath('userData'), 'chatgpt.json');

function load(): Saved {
  if (saved) return saved;
  try {
    saved = JSON.parse(readFileSync(savedPath(), 'utf8')) as Saved;
  } catch {
    saved = { hostId: `urn:uuid:${randomUUID()}`, activeClientId: null, accounts: [] };
  }
  tokens = readTokens(activeAccount());
  return saved;
}

function save(): void {
  // 途中で終了してもログイン情報が壊れないよう、書き終えてから名前を付ける
  const temp = `${savedPath()}.tmp`;
  writeFileSync(temp, JSON.stringify(load()), { mode: 0o600 });
  renameSync(temp, savedPath());
}

function activeAccount(): Account | undefined {
  return saved?.accounts.find((a) => a.clientId === saved!.activeClientId);
}

function readTokens(account: Account | undefined): ChatGptTokens | null {
  if (!account) return null;
  try {
    const text = account.encrypted
      ? safeStorage.decryptString(Buffer.from(account.encrypted, 'base64'))
      : account.plain;
    return text ? (JSON.parse(text) as ChatGptTokens) : null;
  } catch {
    return null;
  }
}

function storeTokens(account: Account, next: ChatGptTokens | null): void {
  delete account.encrypted;
  delete account.plain;
  if (next) {
    const text = JSON.stringify(next);
    if (safeStorage.isEncryptionAvailable()) {
      account.encrypted = safeStorage.encryptString(text).toString('base64');
    } else {
      account.plain = text;
    }
  }
  tokens = next;
  save();
}

// ============================================================
// 状態
// ============================================================

export function getChatGptStatus(): ChatGptStatus {
  const { accounts, activeClientId } = load();
  const list = accounts.map((a, i) => {
    // 同じメールアドレスで複数の登録があれば、番号で見分けられるようにする
    const nth = accounts.slice(0, i).filter((b) => b.email === a.email).length + 1;
    return { id: a.clientId, label: (a.email || 'ChatGPT') + (nth > 1 ? ` (${nth})` : '') };
  });
  return {
    accounts: list,
    active: list.find((a) => a.id === activeClientId) ?? null,
    needsLogin: activeClientId !== null && tokens === null,
    planAllowed: tokens?.planAllowed ?? false,
    loggingIn: cancelPending !== null,
  };
}

function notifyStatus(): void {
  const status = getChatGptStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('chatgpt:status', status);
  }
}

// ============================================================
// ログイン
// ============================================================

const random = () => randomBytes(32).toString('base64url');

const page = (title: string, text: string) =>
  `<!doctype html><html lang="ja"><meta charset="utf-8"><title>InkNel</title>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:18vh 24px;line-height:1.8">
<h1 style="font-size:20px">${title}</h1><p>${text}</p></body></html>`;

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * ブラウザでログインしてもらい、結果を待つ。
 * accountId を渡すと登録済みのアカウントに、省くと新しいアカウントとしてログインする。
 * 途中でやめた場合は 'cancelled' を返す。
 */
export async function loginChatGpt(
  accountId?: string,
  askConsent = false,
): Promise<'first' | 'again' | 'cancelled'> {
  cancelPending?.();
  const { hostId, accounts } = load();
  save();
  const known = accounts.find((a) => a.clientId === accountId);
  const state = random();
  const nonce = random();
  const verifier = random();

  let settle!: (result: 'done' | 'cancelled') => void;
  let fail!: (err: Error) => void;
  const finished = new Promise<'done' | 'cancelled'>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  // 待ち始める前に失敗しても、未処理のエラーにしない
  finished.catch(() => undefined);
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    settle('cancelled');
  };
  cancelPending = cancel;
  notifyStatus();

  let redirectUri = '';
  const complete = async (query: URLSearchParams): Promise<void> => {
    const error = query.get('error');
    if (error === 'access_denied') {
      throw new ChatGptError('ChatGPT での許可が取り消されました');
    }
    if (error) {
      throw new ChatGptError(`ログインできませんでした: ${query.get('error_description') || error}`);
    }
    const issuer = query.get('iss');
    if (issuer && issuer !== 'https://auth.openai.com') {
      throw new ChatGptError('ChatGPT 以外からのログイン結果が返りました');
    }
    const issued = query.get('client_id');
    if (known && issued && issued !== known.clientId) {
      throw new ChatGptError('選んだアカウントとは別のログイン結果が返りました');
    }
    const clientId = known?.clientId ?? issued;
    const code = query.get('code');
    if (!clientId || clientId === 'dynamic_agent_client' || !code) {
      throw new ChatGptError('ChatGPT への登録が完了しませんでした。もう一度お試しください');
    }
    const next = await exchangeCode(fetch, { clientId, code, verifier, redirectUri, now: Date.now() });
    const identity = await verifyIdToken(fetch, next.id, { clientId, nonce, now: Date.now() });
    if (known && known.subject !== identity.subject) {
      throw new ChatGptError('選んだアカウントとは別のアカウントでログインされました');
    }
    if (cancelled) return;
    let account = accounts.find((a) => a.clientId === clientId);
    if (!account) {
      account = { clientId, ...identity };
      accounts.push(account);
    } else {
      Object.assign(account, identity);
    }
    load().activeClientId = clientId;
    modelCache = null;
    storeTokens(account, next);
  };

  let received = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const reply = (status: number, html: string) =>
      new Promise<void>((resolve) => {
        res.writeHead(status, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          Connection: 'close',
        });
        res.end(html, () => resolve());
      });
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      void reply(404, page('InkNel', 'ページがありません。'));
      return;
    }
    // 自分が始めたログインの結果だけを受け付ける。違うものが来ても待ち続ける
    if (url.searchParams.get('state') !== state || received) {
      void reply(400, page('InkNel', 'このログインは無効です。InkNel からやり直してください。'));
      return;
    }
    received = true;
    void complete(url.searchParams).then(
      async () => {
        await reply(200, page('ログインできました', 'このページを閉じて、InkNel に戻ってください。'));
        settle('done');
      },
      async (err) => {
        await reply(400, page('ログインできませんでした', 'InkNel に戻って、内容を確認してください。'));
        fail(err);
      },
    );
  });
  const timer = setTimeout(
    () => fail(new ChatGptError('時間内にログインが終わりませんでした。もう一度お試しください')),
    LOGIN_LIMIT_MS,
  );

  try {
    const port = await listen(server, PREFERRED_PORT).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE') throw err;
      return listen(server, 0);
    });
    redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
    if (!cancelled) {
      await shell.openExternal(
        authorizeUrl({
          hostId,
          redirectUri,
          state,
          nonce,
          challenge: createHash('sha256').update(verifier).digest('base64url'),
          known: known && {
            clientId: known.clientId,
            email: known.email,
            idToken: readTokens(known)?.id,
          },
          askConsent,
        }),
      );
    }
    if ((await finished) === 'cancelled') return 'cancelled';
    app.focus({ steal: true });
    return known ? 'again' : 'first';
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    if (cancelPending === cancel) cancelPending = null;
    notifyStatus();
  }
}

export function cancelChatGptLogin(): void {
  cancelPending?.();
}

/** ログアウトする。OpenAI 側の取り消しまで確認できたら true */
export async function logoutChatGpt(): Promise<boolean> {
  load();
  // 更新の途中なら、新しいトークンを受け取ってから取り消す
  await refreshing?.catch(() => undefined);
  const account = activeAccount();
  if (!account) return true;
  const old = tokens;
  load().activeClientId = null;
  modelCache = null;
  storeTokens(account, null);
  notifyStatus();
  return old?.refresh ? revokeSession(fetch, account.clientId, old.refresh) : true;
}

/** ログアウトし、この PC に保存したログイン情報をすべて消す */
export async function forgetChatGpt(): Promise<void> {
  cancelChatGptLogin();
  const limit = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  await Promise.race([logoutChatGpt().catch(() => undefined), limit]);
  saved = null;
  tokens = null;
  rmSync(savedPath(), { force: true });
}

// ============================================================
// 利用
// ============================================================

async function currentTokens(force = false): Promise<ChatGptTokens> {
  load();
  const account = activeAccount();
  if (!account || !tokens) {
    throw new ChatGptError('設定 > AI チャット > ChatGPT で、ChatGPT にログインしてください');
  }
  if (!tokens.planAllowed) {
    throw new ChatGptError('ChatGPT プランの利用が許可されていません。設定 > AI チャット > ChatGPT から許可してください');
  }
  if (!force && tokens.expiresAt - Date.now() > REFRESH_MARGIN_MS) return tokens;
  // 更新用のトークンは 1 回しか使えないため、同時に頼まれても 1 度だけ更新する
  refreshing ??= (async () => {
    const old = tokens!;
    try {
      const next = await refreshTokens(fetch, account.clientId, old, Date.now());
      if (tokens === old) storeTokens(account, next);
      return next;
    } catch (err) {
      if (!isSessionDead(err)) throw err;
      if (tokens === old) {
        storeTokens(account, null);
        notifyStatus();
      }
      throw new ChatGptError('ChatGPT のログインが切れました。設定 > AI チャット > ChatGPT でログインし直してください');
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** 期限前に無効になっていたら、1 度だけ更新してやり直す */
async function withAccess<T>(run: (accessToken: string) => Promise<T>): Promise<T> {
  const used = await currentTokens();
  try {
    return await run(used.access);
  } catch (err) {
    if (!(err instanceof ChatGptError) || err.status !== 401) throw err;
    return run((await currentTokens(tokens === used)).access);
  }
}

export async function getChatGptModels(): Promise<ChatGptModel[]> {
  const clientId = load().activeClientId ?? '';
  if (modelCache?.clientId === clientId && Date.now() - modelCache.at < MODELS_TTL_MS) {
    return modelCache.models;
  }
  const models = await withAccess((access) => listModels(fetch, access));
  if (load().activeClientId === clientId) modelCache = { clientId, at: Date.now(), models };
  return models;
}

export async function askChatGpt(p: {
  /** 空なら、アカウントで使える先頭のモデル */
  model: string;
  instructions: string;
  messages: ChatGptMessage[];
  signal: AbortSignal;
  onDelta?: (delta: string) => void;
  onActivity?: () => void;
}): Promise<string> {
  let model = p.model;
  try {
    const models = await getChatGptModels();
    if (!models.some((m) => m.slug === model)) model = models[0]?.slug ?? '';
  } catch (err) {
    // 一覧だけが取れない時は、選んであるモデルで続ける
    if (!model || !tokens) throw err;
  }
  if (!model) throw new ChatGptError('このアカウントで使えるモデルがありません');
  p.signal.throwIfAborted();
  return withAccess((accessToken) => respond(fetch, { ...p, accessToken, model }));
}
