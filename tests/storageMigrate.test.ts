/**
 * 保存先の切り替え (storage:migrate-to) と直後の同期で、手元と共有フォルダの
 * どちらのノートも失われないことを確認する統合テスト。
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupAllUserDataDirs, newUserDataDir } from './helpers';
import { BrowserWindow, ipcMain } from 'electron';
import { closeDb, initDb } from '../electron/db/index';
import { getNote, getNoteBody, insertNote, type NoteMeta } from '../electron/db/notes';
import { getAllSettings, setSetting } from '../electron/db/settings';
import { registerIpc, STORAGE_LAST_SYNC_KEY } from '../electron/ipc';
import { readBody, writeNoteFile } from '../electron/storage/notesFiles';
import { clearStorageRootCache } from '../electron/storage/storageRoot';
import { serializeFrontMatter } from '../electron/utils/frontMatter';

const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const OLD = Date.parse('2026-01-01T00:00:00Z');
const NEW = Date.parse('2026-02-01T00:00:00Z');

const dirs: string[] = [];
let shared = '';
let invoke: (channel: string, ...args: unknown[]) => any;

function note(id: string, updatedAt: number): NoteMeta {
  return {
    id, title: 'ノート', folder: '', protected: false, secret: false, tags: [],
    linkedNoteIds: [], createdAt: OLD, updatedAt, trashedAt: null, iconColor: null,
  };
}
function addLocal(id: string, updatedAt: number, body: string): void {
  insertNote(note(id, updatedAt), body);
  writeNoteFile(note(id, updatedAt), body);
}
function addShared(id: string, meta: object, body: string): void {
  mkdirSync(join(shared, 'notes'), { recursive: true });
  writeFileSync(join(shared, 'notes', `${id}.md`), serializeFrontMatter(meta, body));
}
async function switchAndSync(): Promise<void> {
  await invoke('storage:migrate-to', shared);
  await invoke('storage:sync');
}

beforeEach(() => {
  try { closeDb(); } catch { /* 初回は無い */ }
  newUserDataDir();
  clearStorageRootCache();
  initDb();
  shared = mkdtempSync(join(tmpdir(), 'inknel-shared-'));
  dirs.push(shared);
  (BrowserWindow as any).getAllWindows = () => [];
  const spy = vi.spyOn(ipcMain, 'handle');
  registerIpc();
  const handlers = new Map(spy.mock.calls);
  spy.mockRestore();
  invoke = (channel, ...args) => handlers.get(channel)!({} as Electron.IpcMainInvokeEvent, ...args);
  // 以前の保存先で同期済みだった状態から切り替える
  setSetting(STORAGE_LAST_SYNC_KEY, String(Date.now() + 60_000));
});

afterAll(() => {
  cleanupAllUserDataDirs();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('storage:migrate-to → storage:sync', () => {
  test('手元だけ / 共有だけにあるノートが両方そろう', async () => {
    addLocal(ID, OLD, '手元');
    addShared(ID2, { title: '共有', updatedAt: OLD }, '共有');
    await switchAndSync();
    expect([getNoteBody(ID), readBody(ID)]).toEqual(['手元', '手元']);
    expect([getNoteBody(ID2), readBody(ID2)]).toEqual(['共有', '共有']);
  });

  test('手元が新しければ手元の本文を残す', async () => {
    addLocal(ID, NEW, '手元の新しい本文');
    addShared(ID, { title: 'ノート', updatedAt: OLD }, '共有の古い本文');
    await switchAndSync();
    expect([getNoteBody(ID), readBody(ID)]).toEqual(['手元の新しい本文', '手元の新しい本文']);
  });

  test('共有が新しければ共有の本文を取り込む', async () => {
    addLocal(ID, OLD, '手元の古い本文');
    addShared(ID, { title: 'ノート', updatedAt: NEW }, '共有の新しい本文');
    await switchAndSync();
    expect([getNoteBody(ID), readBody(ID)]).toEqual(['共有の新しい本文', '共有の新しい本文']);
  });

  test('共有側で削除済みのノートは復活しない', async () => {
    addLocal(ID, OLD, '手元');
    addShared(ID, { deleted: true, deletedAt: NEW, updatedAt: NEW }, '');
    await switchAndSync();
    expect(getNote(ID)).toBeNull();
    expect(readBody(ID)).toBe('');
  });

  test('切り替え後は最終同期の記録を引き継がない', async () => {
    await invoke('storage:migrate-to', shared);
    expect(getAllSettings()[STORAGE_LAST_SYNC_KEY]).toBe('0');
  });
});

describe('保存先に .md が無いとき', () => {
  test.each(['storage:sync', 'storage:overwrite-all'])('%s は DB の本文から書き出す', async (channel) => {
    insertNote(note(ID, OLD), 'DB の本文');
    await invoke(channel);
    expect([getNoteBody(ID), readBody(ID)]).toEqual(['DB の本文', 'DB の本文']);
  });
});
