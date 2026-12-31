/**
 * 「データ共有」設定で選ぶ共有方法と、その保存先フォルダ。
 *
 * クラウドサービスのローカル同期フォルダ直下の `InkNel/` を保存先 (storage.path) に
 * するだけで、転送は各サービスのアプリに任せる。旧 share.provider による同期は
 * 同じフォルダへ二重に書き込むため使わない。
 */
import { app } from 'electron';
import { mkdirSync, promises as fsp, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { getStorageRoot } from '../storage/storageRoot';
import { detectProviders, type ShareProvider } from './cloudSync';

export interface ShareMethod {
  id: ShareProvider;
  /** 選んだときに保存先になるフォルダ。サービスが見つからなければ null */
  folder: string | null;
  /** 現在の保存先がこの方法に当たるか */
  current: boolean;
}

/** リンク (~/Dropbox → ~/Library/CloudStorage/Dropbox 等) を解決して比べる */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function listShareMethods(): ShareMethod[] {
  const root = real(getStorageRoot());
  const userData = app.getPath('userData');
  return [
    { id: 'none', folder: userData, current: root === real(userData) },
    // Dropbox はログインして同期する方式 (dropbox.ts) だけにする。Dropbox のフォルダを
    // 保存先にしている場合は、画面では「ネットワークドライブ」として扱う
    ...detectProviders().filter(({ id }) => id !== 'dropbox').map(({ id, path }) => {
      const base = path && real(path);
      return {
        id,
        folder: path && join(path, 'InkNel'),
        current: !!base && (root === base || root.startsWith(base + sep)),
      };
    }),
  ];
}

function folderOf(id: ShareProvider): string {
  const folder = listShareMethods().find((m) => m.id === id)?.folder;
  if (!folder) throw new Error('共有フォルダが見つかりません');
  return folder;
}

/** 共有フォルダに既にあるノートの数 (フォルダが無ければ 0) */
export async function countSharedNotes(id: ShareProvider): Promise<number> {
  try {
    const files = await fsp.readdir(join(folderOf(id), 'notes'));
    return files.filter((f) => /^[0-9a-f-]{36}\.md$/i.test(f)).length;
  } catch {
    return 0;
  }
}

/** 共有フォルダを (無ければ) 作成してパスを返す */
export function prepareShareFolder(id: ShareProvider): string {
  const folder = folderOf(id);
  mkdirSync(folder, { recursive: true });
  return folder;
}
