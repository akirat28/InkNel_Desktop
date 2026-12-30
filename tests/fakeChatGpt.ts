import { createHash, generateKeyPairSync, sign } from 'node:crypto';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export const sse = (...events: unknown[]) =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });

/** 「ChatGPT でサインイン」のサーバーの模擬 */
export class FakeChatGpt {
  requests: Array<{ url: string; auth: string | null; body: string }> = [];
  scope = 'openid email offline_access resource.invoke chatgpt.tokens.use.direct';
  claims: Record<string, unknown> = {};
  refresh = 'r1';
  access = 'a1';
  /** 次の応答を差し替える */
  respond: (() => Response) | null = null;
  tokenError: (() => Response) | null = null;
  readonly now = Date.parse('2026-12-30T00:00:00Z');
  private key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  /** 認可 URL から控えた値 */
  nonce = '';
  challenge = '';
  clientId = 'oaiapp_test';

  constructor(private clock: () => number = () => this.now) {}

  idToken(over: Record<string, unknown> = {}, key = this.key.privateKey): string {
    const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({
      iss: 'https://auth.openai.com',
      aud: this.clientId,
      sub: 'user-1',
      email: 'taro@example.com',
      nonce: this.nonce,
      exp: this.clock() / 1000 + 3600,
      ...this.claims,
      ...over,
    })}`;
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
  }

  /** ブラウザで許可した時に戻ってくる URL */
  approve(authorize: string): string {
    const q = new URL(authorize).searchParams;
    this.nonce = q.get('nonce')!;
    this.challenge = q.get('code_challenge')!;
    const back = new URL(q.get('redirect_uri')!);
    back.searchParams.set('code', 'code-1');
    back.searchParams.set('state', q.get('state')!);
    if (q.get('client_id') === 'dynamic_agent_client') back.searchParams.set('client_id', this.clientId);
    return back.toString();
  }

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const auth = new Headers(init.headers).get('authorization');
    const body = String(init.body ?? '');
    this.requests.push({ url, auth, body });
    if (url.endsWith('/jwks.json')) {
      return json(200, { keys: [{ ...this.key.publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
    }
    if (url.endsWith('/oauth/revoke')) return new Response(null, { status: 200 });
    if (url.endsWith('/oauth/token')) {
      if (this.tokenError) return this.tokenError();
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'refresh_token') {
        if (form.get('refresh_token') !== this.refresh) return json(400, { error: 'refresh_token_reused' });
        this.refresh += '+';
        this.access += '+';
      } else if (
        createHash('sha256').update(form.get('code_verifier')!).digest('base64url') !== this.challenge
      ) {
        return json(400, { error: 'invalid_grant' });
      }
      return json(200, {
        access_token: this.access,
        refresh_token: this.refresh,
        id_token: this.idToken(),
        expires_in: 3600,
        scope: this.scope,
      });
    }
    if (auth !== `Bearer ${this.access}`) return json(401, { detail: 'bad token' });
    if (url.endsWith('/models')) {
      return json(200, {
        models: [
          { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' },
          { slug: 'hidden', display_name: 'Hidden', visibility: 'hide' },
          { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' },
        ],
      });
    }
    if (url.endsWith('/responses')) {
      return (
        this.respond?.() ??
        sse(
          { type: 'response.output_text.delta', delta: 'こんに' },
          { type: 'response.output_text.delta', delta: 'ちは' },
          { type: 'response.completed', response: {} },
        )
      );
    }
    return json(404, {});
  };
}
