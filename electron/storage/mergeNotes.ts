import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { parseFrontMatter } from '../utils/frontMatter';

/** ノートの更新 (または削除) 時刻。front-matter に無ければ mtime で代用する。 */
async function noteTimestamp(path: string): Promise<number> {
  const { meta } = parseFrontMatter(await fsp.readFile(path, 'utf-8'));
  const recorded = Math.max(meta.updatedAt ?? 0, meta.deletedAt ?? 0);
  return recorded > 0 ? recorded : (await fsp.stat(path)).mtimeMs;
}

/**
 * `from` の .md を `to` へコピーする。両方にあるノートは更新日時の新しい方を残す。
 *
 * 共有フォルダに 2 台目の PC が参加するとき、単純な上書きでは他の PC の新しい編集や
 * 削除の記録が失われるため。storage:sync は既存ファイルの本文を優先するので、
 * 新旧の判定は保存先を切り替える前にここで終えておく必要がある。
 */
export async function mergeNotesDir(from: string, to: string): Promise<void> {
  await fsp.mkdir(to, { recursive: true });
  const existing = new Set(await fsp.readdir(to));
  for (const file of await fsp.readdir(from)) {
    if (!file.endsWith('.md')) continue;
    const src = join(from, file);
    const dest = join(to, file);
    if (existing.has(file) && (await noteTimestamp(src)) <= (await noteTimestamp(dest))) continue;
    await fsp.copyFile(src, dest);
    const { atime, mtime } = await fsp.stat(src);
    await fsp.utimes(dest, atime, mtime);
  }
}
