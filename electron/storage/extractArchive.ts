import AdmZip from 'adm-zip';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

/** UTF-8 と明示されていない名前は、Windows で作られた ZIP に多い Shift_JIS も試す。 */
function decodeEntryName(raw: Buffer, isUtf8: boolean): string {
  if (isUtf8) return raw.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('shift_jis').decode(raw);
  }
}

async function extractZip(archivePath: string, target: string): Promise<void> {
  for (const entry of new AdmZip(archivePath).getEntries()) {
    const name = decodeEntryName(entry.rawEntryName, (entry.header.flags & 0x800) !== 0).replace(/\\/g, '/');
    if (name.startsWith('__MACOSX/')) continue;
    const path = resolve(target, name);
    // `../` などで解凍先の外へ書き出そうとするファイルは拒否する
    if (path !== target && !path.startsWith(target + sep)) throw new Error('不正なファイル名が含まれています');
    if (name.endsWith('/')) {
      await mkdir(path, { recursive: true });
      continue;
    }
    if ((entry.header.flags & 1) !== 0) throw new Error('パスワード付きの圧縮ファイルには対応していません');
    const data = await new Promise<Buffer>((done, fail) => {
      entry.getDataAsync((content, error) => (error ? fail(new Error(String(error))) : done(content)));
    });
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }
}

/** LZH / LHA / 7z は、macOS と Windows に付属する tar (libarchive) で解凍する。 */
async function extractWithTar(archivePath: string, target: string): Promise<void> {
  const command = process.platform === 'darwin' ? '/usr/bin/tar'
    : process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'bsdtar';
  const charset = /\.(?:lzh|lha)$/i.test(archivePath) ? ['--options', 'lha:hdrcharset=CP932'] : [];
  await promisify(execFile)(command, ['-xf', archivePath, ...charset, '-C', target], {
    env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
  });
}

/** 同じ名前があれば「名前 2」のように番号を付け、既存のファイルを上書きしない。 */
function unusedPath(parent: string, name: string): string {
  const ext = extname(name);
  const stem = basename(name, ext);
  let path = join(parent, name);
  for (let n = 2; existsSync(path); n++) path = join(parent, `${stem} ${n}${ext}`);
  return path;
}

/**
 * 圧縮ファイルを `parent` の中に解凍し、できたファイルまたはフォルダのパスを返す。
 * 中身が 1 つならそのまま、複数なら `title` の名前のフォルダにまとめる。
 */
export async function extractArchive(archivePath: string, parent: string, title: string): Promise<string> {
  const work = await mkdtemp(join(parent, '.inknel-extract-'));
  try {
    await (/\.zip$/i.test(archivePath) ? extractZip : extractWithTar)(archivePath, work);
    const items = await readdir(work);
    if (items.length === 0) throw new Error('中身が空です');
    if (items.length === 1) {
      const path = unusedPath(parent, items[0]);
      await rename(join(work, items[0]), path);
      return path;
    }
    const name = title.replace(/\.(?:zip|lzh|lha|7z)$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
    const path = unusedPath(parent, name || 'archive');
    // 作業用フォルダは本人しか読めない設定で作られるので、通常のフォルダに戻す
    await chmod(work, 0o755);
    await rename(work, path);
    return path;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
