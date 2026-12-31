import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { initDb } from '../db';

/** 設定を、インストール直後と同じ空の状態にする */
export function clearSettings(): void {
  initDb().exec('DELETE FROM settings');
}

/**
 * この PC にあるノートをすべて消す。`userData` は既定の保存先。
 * 共有フォルダを消さないよう、設定中の保存先 (getStorageRoot) は使わない。
 */
export function deleteLocalNotes(userData: string): void {
  // ファイルが残ると次の起動で取り込まれてノートが戻るため、DB より先に消す
  for (const name of ['notes', 'images', 'attachments', 'folders.json']) {
    rmSync(join(userData, name), { recursive: true, force: true });
  }
  const db = initDb();
  db.transaction(() => {
    db.exec('DELETE FROM notes');
    db.exec('DELETE FROM folders');
  })();
  // 消した本文を DB ファイルの空き領域に残さない
  db.exec('VACUUM');
  db.pragma('wal_checkpoint(TRUNCATE)');
}
