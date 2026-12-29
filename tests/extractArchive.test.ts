import AdmZip from 'adm-zip';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractArchive } from '../electron/storage/extractArchive';

let root: string;
let out: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inknel-extract-'));
  out = join(root, 'out');
  mkdirSync(out);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function zip(entries: Record<string, string>): string {
  const archive = new AdmZip();
  for (const [name, text] of Object.entries(entries)) archive.addFile(name, Buffer.from(text));
  const path = join(root, 'a.zip');
  archive.writeZip(path);
  return path;
}

describe('extractArchive', () => {
  it('複数のファイルは ZIP の名前のフォルダにまとめ、2 回目は別名にする', async () => {
    const path = zip({ 'a.txt': 'A', 'sub/b.txt': 'B', '__MACOSX/x': '' });
    expect(await extractArchive(path, out, '資料.zip')).toBe(join(out, '資料'));
    expect(readFileSync(join(out, '資料/sub/b.txt'), 'utf8')).toBe('B');
    expect(await extractArchive(path, out, '資料.zip')).toBe(join(out, '資料 2'));
    expect(readdirSync(out).sort()).toEqual(['資料', '資料 2']);
  });

  it('中身が 1 つならフォルダを重ねない', async () => {
    expect(await extractArchive(zip({ 'photos/1.txt': '1', 'photos/2.txt': '2' }), out, 'x.zip')).toBe(join(out, 'photos'));
  });

  it('Shift_JIS のファイル名を読める', async () => {
    // 「日本.txt」の Shift_JIS と同じ長さの名前で作り、バイト列を置き換える
    const path = zip({ 'AAAA.txt': 'ok' });
    const data = readFileSync(path);
    const name = Buffer.from([0x93, 0xfa, 0x96, 0x7b]);
    for (let i = data.indexOf('AAAA'); i >= 0; i = data.indexOf('AAAA', i)) name.copy(data, i);
    data.writeUInt16LE(data.readUInt16LE(6) & ~0x800, 6);
    const central = data.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    data.writeUInt16LE(data.readUInt16LE(central + 8) & ~0x800, central + 8);
    writeFileSync(path, data);
    expect(await extractArchive(path, out, 'x.zip')).toBe(join(out, '日本.txt'));
  });

  it('解凍先の外に書き出す ZIP を拒否し、何も残さない', async () => {
    const path = zip({ 'AAAevil.txt': 'x' });
    const data = readFileSync(path);
    for (let i = data.indexOf('AAA'); i >= 0; i = data.indexOf('AAA', i)) data.write('../', i);
    writeFileSync(path, data);
    await expect(extractArchive(path, out, 'x.zip')).rejects.toThrow('不正なファイル名');
    expect(readdirSync(out)).toEqual([]);
    expect(readdirSync(root).sort()).toEqual(['a.zip', 'out']);
  });

  it.runIf(process.platform === 'darwin')('7z を解凍できる', async () => {
    writeFileSync(join(root, 'メモ.txt'), 'hi');
    execFileSync('/usr/bin/tar', ['-cf', join(root, 'a.7z'), '--format', '7zip', '-C', root, 'メモ.txt'], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
    const path = await extractArchive(join(root, 'a.7z'), out, 'a.7z');
    expect(readFileSync(path, 'utf8')).toBe('hi');
  });
});
