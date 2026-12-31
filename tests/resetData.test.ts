import { afterAll, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupAllUserDataDirs, newUserDataDir } from './helpers';
import { initDb } from '../electron/db';
import { getAllSettings, setSetting } from '../electron/db/settings';
import { insertNote, listNotes } from '../electron/db/notes';
import { clearSettings, deleteLocalNotes } from '../electron/storage/resetData';

let dir: string;
const shared = mkdtempSync(join(tmpdir(), 'inknel-shared-'));

beforeEach(() => {
  dir = newUserDataDir();
});
afterAll(() => {
  cleanupAllUserDataDirs();
  rmSync(shared, { recursive: true, force: true });
});

test('この PC のノートと設定だけを消し、共有フォルダには触らない', () => {
  mkdirSync(join(shared, 'notes'), { recursive: true });
  writeFileSync(join(shared, 'notes', 'a.md'), 'shared');
  for (const name of ['notes', 'images', 'attachments']) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, 'x'), 'x');
  }
  writeFileSync(join(dir, 'folders.json'), '{}');
  writeFileSync(join(dir, 'other.txt'), 'keep');
  setSetting('storage.path', shared);
  setSetting('ui.theme', 'light');
  insertNote({
    id: '11111111-1111-4111-8111-111111111111', title: 't', folder: 'f', protected: false, secret: false,
    tags: [], linkedNoteIds: [], createdAt: 1, updatedAt: 1, trashedAt: null, iconColor: null,
  });

  clearSettings();
  deleteLocalNotes(dir);

  expect(getAllSettings()).toEqual({});
  expect(listNotes()).toEqual([]);
  for (const name of ['notes', 'images', 'attachments', 'folders.json']) {
    expect(existsSync(join(dir, name))).toBe(false);
  }
  expect(existsSync(join(dir, 'other.txt'))).toBe(true);
  expect(existsSync(join(shared, 'notes', 'a.md'))).toBe(true);
  expect(initDb().prepare('SELECT count(*) AS n FROM folders').get()).toEqual({ n: 0 });
});
