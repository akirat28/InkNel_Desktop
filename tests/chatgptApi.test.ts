import { createHash, generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  authorizeUrl,
  exchangeCode,
  isSessionDead,
  listModels,
  refreshTokens,
  respond,
  verifyIdToken,
} from '../electron/ai/chatgptApi';
import { aiConnection, DEFAULT_SETTINGS, isAiConfigured, type AppSettings } from '../src/settings';
import { FakeChatGpt, sse } from './fakeChatGpt';

let server: FakeChatGpt;
beforeEach(() => {
  server = new FakeChatGpt();
});

const verifier = 'v'.repeat(43);
const loginUrl = (extra: Partial<Parameters<typeof authorizeUrl>[0]> = {}) =>
  authorizeUrl({
    hostId: 'urn:uuid:host',
    redirectUri: 'http://127.0.0.1:1455/auth/callback',
    state: 's',
    nonce: 'n',
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    ...extra,
  });
const query = (url: string) => new URL(url).searchParams;

describe('ログイン', () => {
  test('初回は新規登録として、アプリ名を添えて許可を求める', () => {
    const q = query(loginUrl());
    expect(q.get('client_id')).toBe('dynamic_agent_client');
    expect(q.get('agent_name_hint')).toBe('InkNel');
    expect(q.get('ext_agent_host_id')).toBe('urn:uuid:host');
    expect(q.get('scope')).toContain('chatgpt.tokens.use.direct');
    expect(q.has('id_token_hint')).toBe(false);
    expect(q.has('prompt')).toBe(false);
  });

  test('再ログインは発行済みの ID を使い、アプリ名を送らない', () => {
    const q = query(loginUrl({ known: { clientId: 'oaiapp_1', email: 'a@b.c', idToken: 'x.y.z' } }));
    expect(q.get('client_id')).toBe('oaiapp_1');
    expect(q.has('agent_name_hint')).toBe(false);
    expect(q.get('login_hint')).toBe('a@b.c');
    expect(q.get('id_token_hint')).toBe('x.y.z');
  });

  test('コードをトークンに替え、プランの許可を読み取る', async () => {
    server.approve(loginUrl());
    const p = { clientId: 'oaiapp_test', code: 'c', verifier, redirectUri: 'http://127.0.0.1:1455/auth/callback', now: server.now };
    const tokens = await exchangeCode(server.fetch, p);
    expect(tokens).toMatchObject({ access: 'a1', refresh: 'r1', planAllowed: true });
    expect(tokens.expiresAt).toBe(server.now + 3_600_000);
    server.scope = 'openid email';
    expect((await exchangeCode(server.fetch, p)).planAllowed).toBe(false);
  });

  test('ID トークンの署名・宛先・nonce・期限・発行者を確かめる', async () => {
    server.nonce = 'n';
    const check = (token: string) =>
      verifyIdToken(server.fetch, token, { clientId: 'oaiapp_test', nonce: 'n', now: server.now });
    expect(await check(server.idToken())).toEqual({ subject: 'user-1', email: 'taro@example.com' });
    expect(await check(server.idToken({ aud: ['oaiapp_test'] }))).toBeTruthy();
    const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    for (const bad of [
      server.idToken({}, otherKey),
      server.idToken({ aud: 'oaiapp_other' }),
      server.idToken({ nonce: 'other' }),
      server.idToken({ exp: server.now / 1000 - 3600 }),
      server.idToken({ exp: undefined }),
      server.idToken({ iss: 'https://example.com' }),
      server.idToken({ sub: '' }),
      'broken',
    ]) {
      await expect(check(bad)).rejects.toThrow('確認できませんでした');
    }
  });
});

describe('更新', () => {
  const old = { access: 'a1', refresh: 'r1', id: 'i', expiresAt: 0, planAllowed: true };

  test('新しい更新用トークンに入れ替わる', async () => {
    expect(await refreshTokens(server.fetch, 'c', old, server.now)).toMatchObject({ access: 'a1+', refresh: 'r1+' });
  });

  test('使用済みはログインし直し、一時的な障害はそのまま残す', async () => {
    const reused = await refreshTokens(server.fetch, 'c', { ...old, refresh: 'old' }, 0).catch((e) => e);
    expect(isSessionDead(reused)).toBe(true);
    server.tokenError = () => new Response('oops', { status: 503 });
    expect(isSessionDead(await refreshTokens(server.fetch, 'c', old, 0).catch((e) => e))).toBe(false);
    expect(isSessionDead(new TypeError('fetch failed'))).toBe(false);
  });
});

describe('応答', () => {
  const ask = (deltas: string[] = [], messages = [{ role: 'user' as const, text: '質問' }]) =>
    respond(server.fetch, {
      accessToken: 'a1',
      model: 'gpt-6.2-sol',
      instructions: '指示',
      messages,
      signal: new AbortController().signal,
      onDelta: (d) => deltas.push(d),
    });

  test('表示用のモデルだけを順番どおりに返す', async () => {
    expect(await listModels(server.fetch, 'a1')).toEqual([
      { slug: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
      { slug: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
    ]);
  });

  test('少しずつ届き、最後に全文を返す', async () => {
    const deltas: string[] = [];
    expect(await ask(deltas)).toBe('こんにちは');
    expect(deltas).toEqual(['こんに', 'ちは']);
  });

  test('決まった宛先に、対応している項目だけを送る', async () => {
    await respond(server.fetch, {
      accessToken: 'a1',
      model: 'm',
      instructions: '指示',
      messages: [
        { role: 'user', text: '一' },
        { role: 'assistant', text: '二' },
        { role: 'user', text: '三', images: ['data:image/png;base64,AA'] },
      ],
      signal: new AbortController().signal,
    });
    const sent = server.requests.at(-1)!;
    expect(sent.url).toBe('https://api.openai.com/v1/responses');
    expect(JSON.parse(sent.body)).toEqual({
      model: 'm',
      instructions: '指示',
      input: [
        { role: 'user', content: '一' },
        { role: 'assistant', content: '二' },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: '三' },
            { type: 'input_image', image_url: 'data:image/png;base64,AA' },
          ],
        },
      ],
      store: false,
      stream: true,
    });
  });

  test('途中経過の発言は最終的な本文に含めない', async () => {
    const message = (phase: string, text: string) => ({
      type: 'response.output_item.done',
      item: { type: 'message', phase, content: [{ type: 'output_text', text }] },
    });
    server.respond = () =>
      sse(message('commentary', '考え中'), message('final_answer', '答え'), { type: 'response.completed' });
    expect(await ask()).toBe('答え');
  });

  test('文字が届いた後の失敗と、途中での切断をエラーにする', async () => {
    const delta = { type: 'response.output_text.delta', delta: '途中' };
    server.respond = () =>
      sse(delta, {
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } },
      });
    await expect(ask()).rejects.toThrow('利用上限に達しました');
    server.respond = () => sse(delta);
    await expect(ask()).rejects.toThrow('途中で切れました');
    server.respond = () => sse(delta, { type: 'response.incomplete', response: {} });
    await expect(ask()).rejects.toThrow('途中で終わりました');
    server.respond = () => sse(delta, { type: 'error', code: 'server_error', message: 'boom' });
    await expect(ask()).rejects.toThrow('boom');
  });

  test('拒否の理由を日本語で伝える', async () => {
    const reply = (status: number, body: unknown) => {
      server.respond = () => new Response(JSON.stringify(body), { status });
      return ask();
    };
    await expect(
      reply(403, { error: { code: 'subscription_sharing_user_not_eligible', message: 'x' } }),
    ).rejects.toThrow('Plus と Pro');
    await expect(reply(403, { detail: 'region' })).rejects.toThrow('許可されていません: region');
    await expect(reply(503, {})).rejects.toThrow('一時的に使えません');
  });
});

describe('設定', () => {
  const settings = (useAccount: boolean, token = ''): AppSettings => ({
    ...DEFAULT_SETTINGS,
    aiProvider: 'chatgpt',
    aiProviderSettings: {
      ...DEFAULT_SETTINGS.aiProviderSettings,
      chatgpt: { token, endpoint: 'https://example.com', model: 'api-model', basePrompt: '', useAccount, accountModel: 'plan-model' },
    },
  });

  test('アカウントを使う時は、API キーと Endpoint を渡さない', () => {
    expect(aiConnection(settings(true, 'sk-secret'))).toEqual({
      provider: 'chatgpt',
      token: '',
      endpoint: '',
      model: 'plan-model',
      useAccount: true,
    });
    expect(aiConnection(settings(false, 'sk-secret'))).toEqual({
      provider: 'chatgpt',
      token: 'sk-secret',
      endpoint: 'https://example.com',
      model: 'api-model',
    });
  });

  test('アカウントを選べば API キーなしで使える', () => {
    expect(isAiConfigured(settings(true))).toBe(true);
    expect(isAiConfigured(settings(false))).toBe(false);
    // 他の AI を選んでいる時は、ChatGPT の設定に影響されない
    expect(isAiConfigured({ ...settings(true), aiProvider: 'gemini' })).toBe(false);
  });
});
