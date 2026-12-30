/**
 * 「ChatGPT でサインイン」の通信部分。API キーではなく、利用者の ChatGPT プランで
 * Responses API を使う。ログイン情報の保管は chatgptAccount.ts が受け持つ。
 *
 * 仕様: https://developers.openai.com/siwc/token-sharing-open-source
 */
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { readSseEvents } from './sse';

const ISSUER = 'https://auth.openai.com';
const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
// トークンの送り先は固定する。設定画面の Endpoint は使わない
const RESOURCE = 'https://api.openai.com/v1';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const USAGE_URL = 'https://chatgpt.com/settings/usage';

export type Fetch = typeof fetch;

export interface ChatGptTokens {
  access: string;
  refresh: string;
  /** 次回のログインでアカウントを選び直さずに済むよう、期限が切れても残す */
  id: string;
  /** アクセストークンの期限 (epoch ms) */
  expiresAt: number;
  /** ChatGPT プランの利用を許可されているか */
  planAllowed: boolean;
}

export interface ChatGptModel {
  slug: string;
  name: string;
}

export class ChatGptError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly code = '',
  ) {
    super(message);
  }
}

// ============================================================
// ログイン
// ============================================================

export function authorizeUrl(p: {
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
  /** 登録済みのアカウントでログインし直す場合 */
  known?: { clientId: string; email: string; idToken?: string };
  /** 断られた許可をもう一度求める */
  askConsent?: boolean;
}): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: p.known?.clientId ?? 'dynamic_agent_client',
    ext_agent_host_id: p.hostId,
    redirect_uri: p.redirectUri,
    scope: `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`,
    resource: RESOURCE,
    state: p.state,
    nonce: p.nonce,
    code_challenge_method: 'S256',
    code_challenge: p.challenge,
  });
  if (!p.known) query.set('agent_name_hint', 'InkNel');
  if (p.known?.email) query.set('login_hint', p.known.email);
  if (p.known?.idToken) query.set('id_token_hint', p.known.idToken);
  if (p.askConsent) query.set('prompt', 'consent');
  return `${ISSUER}/api/accounts/authorize?${query}`;
}

async function requestTokens(
  httpFetch: Fetch,
  params: Record<string, string>,
  now: number,
): Promise<{ access: string; refresh?: string; id?: string; expiresAt: number; scope?: string }> {
  const res = await httpFetch(TOKEN_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, resource: RESOURCE }).toString(),
  });
  if (!res.ok) throw await readError(res);
  const json = await res.json();
  if (typeof json?.access_token !== 'string') {
    throw new ChatGptError('ChatGPT から正しい応答が返りませんでした');
  }
  return {
    access: json.access_token,
    refresh: json.refresh_token,
    id: json.id_token,
    expiresAt: now + (Number(json.expires_in) || 3600) * 1000,
    scope: json.scope,
  };
}

const allowsPlan = (scope: string) => scope.split(' ').includes(PLAN_SCOPE);

export async function exchangeCode(
  httpFetch: Fetch,
  p: { clientId: string; code: string; verifier: string; redirectUri: string; now: number },
): Promise<ChatGptTokens> {
  const t = await requestTokens(
    httpFetch,
    {
      grant_type: 'authorization_code',
      client_id: p.clientId,
      code: p.code,
      code_verifier: p.verifier,
      redirect_uri: p.redirectUri,
    },
    p.now,
  );
  if (!t.id) throw new ChatGptError('ChatGPT から正しい応答が返りませんでした');
  return {
    access: t.access,
    refresh: t.refresh ?? '',
    id: t.id,
    expiresAt: t.expiresAt,
    planAllowed: allowsPlan(t.scope ?? ''),
  };
}

export async function refreshTokens(
  httpFetch: Fetch,
  clientId: string,
  old: ChatGptTokens,
  now: number,
): Promise<ChatGptTokens> {
  const t = await requestTokens(
    httpFetch,
    { grant_type: 'refresh_token', client_id: clientId, refresh_token: old.refresh },
    now,
  );
  return {
    access: t.access,
    refresh: t.refresh ?? old.refresh,
    id: t.id ?? old.id,
    expiresAt: t.expiresAt,
    planAllowed: t.scope === undefined ? old.planAllowed : allowsPlan(t.scope),
  };
}

const DEAD_SESSION_CODES = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

/** 更新の失敗が、ログインし直さないと直らないものか */
export function isSessionDead(err: unknown): boolean {
  return err instanceof ChatGptError && DEAD_SESSION_CODES.has(err.code);
}

/** 接続を取り消す。取り消しを確認できたら true */
export async function revokeSession(
  httpFetch: Fetch,
  clientId: string,
  refreshToken: string,
): Promise<boolean> {
  try {
    const res = await httpFetch(`${ISSUER}/api/accounts/oauth/revoke`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: 'refresh_token',
        client_id: clientId,
      }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** ID トークンの署名と内容を確かめ、誰のものかを返す。 */
export async function verifyIdToken(
  httpFetch: Fetch,
  idToken: string,
  p: { clientId: string; nonce: string; now: number },
): Promise<{ subject: string; email: string }> {
  const invalid = () => new ChatGptError('ChatGPT のログイン情報を確認できませんでした');
  const [head, body, signature] = idToken.split('.');
  if (!head || !body || !signature) throw invalid();
  const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  let header, claims;
  try {
    header = decode(head);
    claims = decode(body);
  } catch {
    throw invalid();
  }
  const res = await httpFetch(`${ISSUER}/.well-known/jwks.json`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await readError(res);
  const { keys } = (await res.json()) as { keys: Array<JsonWebKey & { kid?: string }> };
  const jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk || header.alg !== 'RS256') throw invalid();
  const signed = verify(
    'RSA-SHA256',
    Buffer.from(`${head}.${body}`),
    createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(signature, 'base64url'),
  );
  const audience: unknown[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  // 端末の時計のずれを 1 分まで許す
  const expired = !(Number(claims.exp) * 1000 > p.now - 60_000);
  if (
    !signed ||
    expired ||
    claims.iss !== ISSUER ||
    !audience.includes(p.clientId) ||
    claims.nonce !== p.nonce ||
    typeof claims.sub !== 'string' ||
    !claims.sub
  ) {
    throw invalid();
  }
  return { subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' };
}

// ============================================================
// モデルと応答
// ============================================================

export async function listModels(httpFetch: Fetch, accessToken: string): Promise<ChatGptModel[]> {
  const res = await httpFetch(`${RESOURCE}/models`, {
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw await readError(res);
  const json = await res.json();
  const models: Array<{ slug?: unknown; display_name?: unknown; visibility?: unknown }> =
    Array.isArray(json?.models) ? json.models : [];
  return models
    .filter((m) => m.visibility === 'list' && typeof m.slug === 'string')
    .map((m) => ({ slug: String(m.slug), name: String(m.display_name || m.slug) }));
}

export interface ChatGptMessage {
  role: 'user' | 'assistant';
  text: string;
  /** data URL */
  images?: string[];
}

interface OutputItem {
  type?: string;
  phase?: string;
  content?: Array<{ type?: string; text?: string; refusal?: string }>;
}

/** 応答を最後まで受け取る。途中で終わった応答は成功として扱わない。 */
export async function respond(
  httpFetch: Fetch,
  p: {
    accessToken: string;
    model: string;
    instructions: string;
    messages: ChatGptMessage[];
    signal: AbortSignal;
    onDelta?: (delta: string) => void;
    /** 何か届くたびに呼ばれる。無応答の判定に使う */
    onActivity?: () => void;
  },
): Promise<string> {
  const res = await httpFetch(`${RESOURCE}/responses`, {
    method: 'POST',
    signal: p.signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.accessToken}` },
    body: JSON.stringify({
      model: p.model,
      instructions: p.instructions,
      input: p.messages.map((m) => ({
        role: m.role,
        content: m.images?.length
          ? [
              { type: 'input_text', text: m.text },
              ...m.images.map((url) => ({ type: 'input_image', image_url: url })),
            ]
          : m.text,
      })),
      store: false,
      stream: true,
    }),
  });
  if (!res.ok) throw await readError(res);

  let streamed = '';
  const items: OutputItem[] = [];
  for await (const frame of readSseEvents(res.body)) {
    p.onActivity?.();
    const data = frame
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data || data === '[DONE]') continue;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    switch (event.type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        streamed += event.delta;
        p.onDelta?.(event.delta);
        break;
      case 'response.output_item.done':
        items.push(event.item);
        break;
      case 'response.completed': {
        const text = (finalText(items) || streamed).trim();
        if (!text) throw new ChatGptError('AIから有効な応答が返りませんでした');
        return text;
      }
      case 'response.failed':
        throw toError(res.status, event.response?.error);
      case 'error':
        throw toError(res.status, event.error ?? event);
      case 'response.incomplete':
        throw new ChatGptError(
          event.response?.incomplete_details?.reason === 'max_output_tokens'
            ? '応答が長すぎるため、途中で終わりました'
            : '応答が途中で終わりました',
        );
    }
  }
  throw new ChatGptError('応答が途中で切れました。もう一度お試しください');
}

/** 途中経過の発言 (commentary) を除いた本文 */
function finalText(items: OutputItem[]): string {
  return items
    .filter((item) => item?.type === 'message' && item.phase !== 'commentary')
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? part.refusal ?? '')
    .join('');
}

// ============================================================
// エラー
// ============================================================

async function readError(res: Response): Promise<ChatGptError> {
  const json = await res.json().catch(() => null);
  // OAuth は { error: 'code', error_description }、受付前の拒否は { detail } の形で返る
  if (typeof json?.error === 'string') {
    return toError(res.status, { code: json.error, message: json.error_description });
  }
  return toError(res.status, json?.error ?? { message: json?.detail ?? json?.message });
}

function toError(
  status: number,
  error: { code?: unknown; message?: unknown } | null | undefined,
): ChatGptError {
  const code = typeof error?.code === 'string' ? error.code : '';
  const detail = typeof error?.message === 'string' ? error.message : '';
  return new ChatGptError(describe(status, code, detail), status, code);
}

function describe(status: number, code: string, detail: string): string {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return `ChatGPT の利用上限に達しました。プラン全体か、InkNel に割り当てた上限です。使用量は ${USAGE_URL} で確認できます。`;
    case 'subscription_sharing_user_not_eligible':
      return 'このアカウントでは、ChatGPT プランを InkNel で使えません。対象は Plus と Pro です。会社や学校のプランでは、管理者の設定によって使えないことがあります。';
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return 'ChatGPT の利用状況を確認できませんでした。しばらくしてからお試しください。';
    case 'subscription_sharing_unsupported_capability':
      return `選んだモデルでは、この内容を扱えません。${detail}`;
  }
  const suffix = detail || code ? `: ${detail || code}` : '';
  if (status === 401) return `ChatGPT のログインを確認できませんでした${suffix}`;
  if (status === 403) return `ChatGPT プランの利用が許可されていません${suffix}`;
  if (status === 503) return `ChatGPT が一時的に使えません${suffix}`;
  return detail || code || `HTTP ${status}`;
}
