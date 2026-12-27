/** Dropbox API の必要な部分だけをメモリ上で真似る。応答の形は公式リファレンスに合わせている。 */
import type { HttpFetch } from '../src/utils/dropboxSync';

export class FakeDropbox {
  files = new Map<string, { rev: string; bytes: Uint8Array }>();
  private log: Array<{ path: string; deleted: boolean }> = [];
  private revision = 0;
  requests: string[] = [];
  /** 次の応答を差し替える (null なら通信エラー) */
  failNext: Array<{ match: string; status: number | null; body?: string; retryAfter?: string }> = [];
  /** アップロードの直前に割り込む処理 */
  beforeUpload: (() => void) | null = null;
  validTokens = new Set<string>();
  revoked = false;

  put(path: string, content: string | Uint8Array): void {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content.slice();
    this.files.set(path, { rev: `r${++this.revision}`, bytes });
    this.log.push({ path, deleted: false });
  }
  remove(path: string): void {
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.files.delete(key);
    }
    this.log.push({ path, deleted: true });
  }
  text(path: string): string | undefined {
    const file = this.files.get(path);
    return file && new TextDecoder().decode(file.bytes);
  }

  fetch: HttpFetch = async (url, init) => {
    const name = url.replace(/^https:\/\/[^/]+\/(2\/)?/, '');
    this.requests.push(name);
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      const bytes =
        body instanceof Uint8Array
          ? body
          : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
      return {
        ok: status < 300,
        status,
        headers: { get: (key: string) => headers[key] ?? null },
        text: async () => new TextDecoder().decode(bytes),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
      };
    };
    const i = this.failNext.findIndex((f) => name.startsWith(f.match));
    if (i >= 0) {
      const [fail] = this.failNext.splice(i, 1);
      if (fail.status === null) throw new TypeError('network error');
      return reply(fail.status, fail.body ?? '', fail.retryAfter ? { 'Retry-After': fail.retryAfter } : {});
    }

    if (name === 'oauth2/token') {
      const params = new URLSearchParams(init.body as string);
      if (this.revoked) return reply(400, { error: 'invalid_grant', error_description: 'refresh token is invalid' });
      const token = `t${this.validTokens.size + 1}`;
      this.validTokens.add(token);
      return reply(200, {
        access_token: token,
        expires_in: 14400,
        ...(params.get('grant_type') === 'authorization_code' ? { refresh_token: 'refresh' } : {}),
      });
    }
    if (!this.validTokens.has(init.headers.Authorization?.replace('Bearer ', ''))) {
      return reply(401, { error_summary: 'expired_access_token/', error: { '.tag': 'expired_access_token' } });
    }
    const conflict = () => reply(409, { error_summary: 'path/conflict/file/..', error: { '.tag': 'path' } });
    switch (name) {
      case 'users/get_current_account':
        return reply(200, { email: 'user@example.com' });
      case 'auth/token/revoke':
        this.revoked = true;
        return reply(200, 'null');
      case 'files/list_folder':
      case 'files/list_folder/continue': {
        const arg = JSON.parse(init.body as string);
        const entries =
          name === 'files/list_folder'
            ? [...this.files].map(([path, f]) => ({ '.tag': 'file', path_lower: `/${path}`, rev: f.rev }))
            : this.log.slice(Number(arg.cursor)).flatMap(({ path, deleted }) => {
                const file = this.files.get(path);
                if (deleted) return [{ '.tag': 'deleted', path_lower: `/${path}` }];
                return file ? [{ '.tag': 'file', path_lower: `/${path}`, rev: file.rev }] : [];
              });
        return reply(200, { entries, cursor: String(this.log.length), has_more: false });
      }
      case 'files/download': {
        const { path } = JSON.parse(init.headers['Dropbox-API-Arg']);
        const file = this.files.get(path.slice(1));
        return file ? reply(200, file.bytes) : reply(409, { error_summary: 'path/not_found/' });
      }
      case 'files/upload': {
        const { path, mode } = JSON.parse(init.headers['Dropbox-API-Arg']);
        this.beforeUpload?.();
        this.beforeUpload = null;
        const key = path.slice(1);
        const current = this.files.get(key);
        const bytes = init.body as Uint8Array;
        const same = current && Buffer.compare(current.bytes, bytes) === 0;
        if (mode === 'add' ? current && !same : current?.rev !== mode.update && !same) return conflict();
        if (!same) this.put(key, bytes);
        return reply(200, { rev: this.files.get(key)!.rev });
      }
      default:
        return reply(400, `unknown endpoint ${name}`);
    }
  };
}
