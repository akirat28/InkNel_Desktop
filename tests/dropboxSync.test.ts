import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  authorizeUrl,
  DropboxAuthError,
  DropboxClient,
  emptySyncState,
  exchangeCode,
  syncDropbox,
  type LocalStore,
} from '../src/utils/dropboxSync';
import { parseFrontMatter, serializeFrontMatter } from '../electron/utils/frontMatter';
import { FakeDropbox } from './fakeDropbox';

const A = 'notes/11111111-1111-4111-8111-111111111111.md';
const B = 'notes/22222222-2222-4222-8222-222222222222.md';
const IMG = `images/${'a'.repeat(64)}.png`;

const at = (hour: number) => Date.parse('2026-01-01T00:00:00Z') + hour * 3_600_000;
const note = (body: string, hour: number) => serializeFrontMatter({ title: 'n', updatedAt: at(hour) }, body);
const tombstone = (hour: number) =>
  serializeFrontMatter({ deleted: true, deletedAt: at(hour), updatedAt: at(hour) }, '');

let box: FakeDropbox;
let clock = 0;

/** メモリ上の 1 台の端末 */
class Device implements LocalStore {
  files = new Map<string, { text: string; mtime: number }>();
  copies: string[] = [];
  state = emptySyncState();
  client = new DropboxClient((url, init) => box.fetch(url, init), 'key', 'refresh');

  edit(path: string, text: string): void {
    this.files.set(path, { text, mtime: ++clock });
  }
  text(path: string): string | undefined {
    return this.files.get(path)?.text;
  }
  sync() {
    return syncDropbox(this.client, this, this.state);
  }

  private info(path: string) {
    const f = this.files.get(path)!;
    return { path, mtime: f.mtime, size: f.text.length };
  }
  async list() {
    return [...this.files.keys()].map((p) => this.info(p));
  }
  async stat(path: string) {
    return this.files.has(path) ? this.info(path) : null;
  }
  async read(path: string) {
    return new TextEncoder().encode(this.files.get(path)!.text) as Uint8Array<ArrayBuffer>;
  }
  async write(path: string, bytes: Uint8Array) {
    this.edit(path, new TextDecoder().decode(bytes));
  }
  parseNote(text: string) {
    const { meta, body } = parseFrontMatter(text);
    return { updatedAt: meta.updatedAt ?? 0, deleted: meta.deleted === true, body };
  }
  async saveConflictCopy(text: string) {
    this.copies.push(this.parseNote(text).body);
  }
}

let pc: Device;
let phone: Device;

beforeEach(() => {
  box = new FakeDropbox();
  pc = new Device();
  phone = new Device();
});
afterEach(() => vi.useRealTimers());

/** 両方の端末に同じノートがそろった状態を作る */
async function share(path = A, text = note('最初', 1)) {
  pc.edit(path, text);
  await pc.sync();
  await phone.sync();
}

describe('ログイン', () => {
  test('ログイン画面の URL は PKCE と長期トークンを要求する', () => {
    const params = new URL(authorizeUrl('key', 'challenge')).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      client_id: 'key',
      response_type: 'code',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
      token_access_type: 'offline',
    });
  });

  test('コードを refresh token に交換する', async () => {
    expect(await exchangeCode(box.fetch, 'key', ' code ', 'verifier')).toBe('refresh');
  });

  test('期限切れの access token は取り直し、接続が取り消されていればログインを求める', async () => {
    await pc.sync();
    box.validTokens.clear();
    pc.edit(A, note('本文', 1));
    expect((await pc.sync()).uploaded).toBe(1);

    box.validTokens.clear();
    box.revoked = true;
    await expect(pc.sync()).rejects.toBeInstanceOf(DropboxAuthError);
  });
});

describe('片側だけの変更', () => {
  test('ノート・画像・フォルダの色が別の端末に届き、2 回目は何も転送しない', async () => {
    pc.edit(A, note('本文', 1));
    pc.edit(IMG, 'png');
    pc.edit('folders.json', '{"version":1,"iconColors":{"仕事":"#f00"}}');
    pc.edit('inknel.db', '対象外');
    expect((await pc.sync()).uploaded).toBe(3);
    expect(box.files.has('inknel.db')).toBe(false);

    expect(await phone.sync()).toMatchObject({ downloaded: 3, changedNoteIds: [A.slice(6, -3)] });
    for (const path of [A, IMG, 'folders.json']) expect(phone.text(path)).toBe(pc.text(path));

    box.requests = [];
    expect(await pc.sync()).toMatchObject({ uploaded: 0, downloaded: 0 });
    expect(await phone.sync()).toMatchObject({ uploaded: 0, downloaded: 0 });
    expect(box.requests).toEqual(['files/list_folder/continue', 'files/list_folder/continue']);
  });

  test('編集と削除がそれぞれの向きに伝わる', async () => {
    await share();
    phone.edit(A, note('スマホで編集', 2));
    await phone.sync();
    await pc.sync();
    expect(pc.text(A)).toContain('スマホで編集');

    pc.edit(A, tombstone(3));
    await pc.sync();
    await phone.sync();
    expect(phone.text(A)).toBe(tombstone(3));
    expect([...pc.copies, ...phone.copies]).toEqual([]);
  });

  test('内容が同じまま更新日時だけ変わったファイルは送らない', async () => {
    await share();
    pc.edit(A, pc.text(A)!);
    expect((await pc.sync()).uploaded).toBe(0);
  });
});

describe('両側の変更', () => {
  test.each([
    ['PC が新しい', 5, 4],
    ['スマホが新しい', 4, 5],
  ])('%s: 新しい方を残し、もう片方も別ノートに残す', async (_name, pcHour, phoneHour) => {
    await share();
    pc.edit(A, note('PC で編集', pcHour));
    phone.edit(A, note('スマホで編集', phoneHour));
    await phone.sync();
    expect((await pc.sync()).conflicts).toBe(1);
    await phone.sync();
    const [winner, loser] = pcHour > phoneHour ? ['PC で編集', 'スマホで編集'] : ['スマホで編集', 'PC で編集'];
    expect(pc.text(A)).toContain(winner);
    expect(phone.text(A)).toBe(pc.text(A));
    expect(pc.copies.map((c) => c.trim())).toEqual([loser]);
    expect(phone.copies).toEqual([]);
  });

  test('片方が削除、片方が編集なら編集した方を残す', async () => {
    await share();
    pc.edit(A, note('編集', 2));
    phone.edit(A, tombstone(3));
    await phone.sync();
    await pc.sync();
    await phone.sync();
    expect(phone.text(A)).toContain('編集');
  });

  test('初めてつなぐ端末に同じノートの古い版があれば、新しい方に揃え、控えは作らない', async () => {
    phone.edit(A, note('古い', 1));
    phone.edit(B, note('スマホだけ', 1));
    pc.edit(A, note('新しい', 2));
    await pc.sync();
    await phone.sync();
    await pc.sync();
    expect(phone.text(A)).toContain('新しい');
    expect(pc.text(B)).toContain('スマホだけ');
    expect(phone.copies).toEqual([]);
  });

  test('フォルダの色は両方の設定を合わせる', async () => {
    await share('folders.json', '{"version":1,"iconColors":{}}');
    pc.edit('folders.json', '{"version":1,"iconColors":{"a":"#111"}}');
    phone.edit('folders.json', '{"version":1,"iconColors":{"b":"#222"}}');
    await pc.sync();
    await phone.sync();
    await pc.sync();
    expect(JSON.parse(pc.text('folders.json')!).iconColors).toEqual({ a: '#111', b: '#222' });
  });
});

describe('同期の途中で起きること', () => {
  test('一覧の後に他の端末が更新していたら上書きせず、次の同期で解決する', async () => {
    await share();
    pc.edit(A, note('PC で編集', 2));
    box.beforeUpload = () => box.put(A, note('割り込み', 3));
    expect(await pc.sync()).toMatchObject({ uploaded: 0, again: true });
    expect(box.text(A)).toContain('割り込み');
    await pc.sync();
    expect(pc.text(A)).toContain('割り込み');
    expect(pc.copies.map((c) => c.trim())).toEqual(['PC で編集']);
  });

  test('取り込み中に端末で編集されたノートは上書きしない', async () => {
    await share();
    phone.edit(A, note('スマホで編集', 2));
    await phone.sync();
    const stat = pc.stat.bind(pc);
    pc.stat = async (path) => {
      pc.stat = stat;
      pc.edit(A, note('入力中', 3));
      return stat(path);
    };
    expect((await pc.sync()).again).toBe(true);
    expect(pc.text(A)).toContain('入力中');
    await pc.sync();
    expect(pc.copies.map((c) => c.trim())).toEqual(['スマホで編集']);
  });

  test('混雑・通信エラーは再試行し、失敗が続いても次の同期で続きから進む', async () => {
    vi.useFakeTimers();
    pc.edit(A, note('本文', 1));
    box.failNext = [
      { match: 'files/upload', status: 429, retryAfter: '0' },
      { match: 'files/upload', status: null },
      { match: 'files/upload', status: 503 },
    ];
    const retried = pc.sync();
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await retried).uploaded).toBe(1);

    box.failNext = [{ match: 'files/download', status: 403, body: 'forbidden' }];
    await expect(phone.sync()).rejects.toThrow('403');
    expect((await phone.sync()).downloaded).toBe(1);
  });

  test('cursor が失効したら全体を取り直す', async () => {
    await share();
    pc.edit(B, note('追加', 1));
    await pc.sync();
    box.failNext = [{ match: 'files/list_folder/continue', status: 409, body: '{"error_summary":"reset/.."}' }];
    expect((await phone.sync()).downloaded).toBe(1);
    expect(phone.copies).toEqual([]);
  });
});

describe('ノートを失わない', () => {
  test('Dropbox 上で直接フォルダを消されても、端末のノートを消さずに送り直す', async () => {
    await share();
    box.remove('notes');
    await pc.sync();
    expect(pc.text(A)).toContain('最初');
    expect(box.text(A)).toContain('最初');
  });

  test('端末のファイルが失われたら取り戻し、掃除された削除記録は取り戻さない', async () => {
    await share();
    pc.files.delete(A);
    await pc.sync();
    expect(pc.text(A)).toContain('最初');

    pc.edit(A, tombstone(2));
    await pc.sync();
    pc.files.delete(A);
    expect((await pc.sync()).downloaded).toBe(0);
  });

  test('片方の端末で画像を消しても、もう片方と Dropbox からは消えない', async () => {
    await share(IMG, 'png');
    pc.files.delete(IMG);
    expect(await pc.sync()).toMatchObject({ uploaded: 0, downloaded: 0 });
    await phone.sync();
    expect(phone.text(IMG)).toBe('png');
  });
});

describe('取り込みの書き込み直後に端末で編集された場合', () => {
  /** 取り込んだファイルを書いた直後に、自動保存が割り込む */
  function editRightAfterPull(path: string, text: string) {
    const write = phone.write.bind(phone);
    phone.write = async (p, bytes) => {
      await write(p, bytes);
      if (p === path) {
        phone.write = write;
        phone.edit(path, text);
      }
    };
  }

  test('その編集は次の同期で送られる', async () => {
    await share();
    pc.edit(A, note('PC の変更', 2));
    await pc.sync();
    editRightAfterPull(A, note('スマホの変更', 3));
    await phone.sync();
    await phone.sync();
    expect(box.text(A)).toContain('スマホの変更');
  });

  test('次の同期までに他の端末でも変わっていたら、両方残す', async () => {
    await share();
    pc.edit(A, note('PC の変更', 2));
    await pc.sync();
    editRightAfterPull(A, note('スマホの変更', 3));
    await phone.sync();
    pc.edit(A, note('PC の次の変更', 4));
    await pc.sync();
    await phone.sync();
    expect(phone.text(A)).toContain('PC の次の変更');
    expect(phone.copies).toEqual([expect.stringContaining('スマホの変更')]);
  });

  test('フォルダの色を合わせた直後の変更も送られる', async () => {
    const colors = (c: Record<string, string>) => JSON.stringify({ version: 1, iconColors: c });
    await share('folders.json', colors({ a: 'red' }));
    pc.edit('folders.json', colors({ a: 'red', b: 'blue' }));
    await pc.sync();
    phone.edit('folders.json', colors({ a: 'red', c: 'green' }));
    editRightAfterPull('folders.json', colors({ a: 'red', b: 'blue', c: 'green', d: 'pink' }));
    await phone.sync();
    await phone.sync();
    expect(box.text('folders.json')).toContain('pink');
  });

  test('割り込みが無ければ、次の同期で余計な送受信をしない', async () => {
    await share();
    await phone.sync();
    box.requests = [];
    await phone.sync();
    expect(box.requests).toEqual(['files/list_folder/continue']);
  });
});

// スマホ版のリポジトリが隣に無い環境では確かめようがないので飛ばす
const mobileCore = new URL('../../InkNel_SP/src/core/dropboxSync.ts', import.meta.url);
test.skipIf(!existsSync(mobileCore))('同期の手順がスマホ版と同じ内容である', () => {
  const own = new URL('../src/utils/dropboxSync.ts', import.meta.url);
  expect(readFileSync(mobileCore, 'utf-8')).toBe(readFileSync(own, 'utf-8'));
});
