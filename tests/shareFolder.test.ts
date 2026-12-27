import { afterEach, describe, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers';
import { detectDropbox } from '../electron/sync/cloudSync';

const homes: string[] = [];
function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'inknel-home-'));
  homes.push(dir);
  return dir;
}
function writeInfo(dir: string, path: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'info.json'), JSON.stringify({ personal: { path } }));
}

afterEach(() => {
  for (const d of homes.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('detectDropbox', () => {
  test('info.json に記録された場所を優先する', () => {
    const h = home();
    const custom = join(h, 'my box');
    mkdirSync(custom);
    mkdirSync(join(h, 'Dropbox'));
    writeInfo(join(h, '.dropbox'), custom);
    expect(detectDropbox(h, {}).path).toBe(custom);
  });

  test.each(['APPDATA', 'LOCALAPPDATA'])('Windows の %s にある info.json を読む', (key) => {
    const h = home();
    const custom = join(h, 'my box');
    mkdirSync(custom);
    writeInfo(join(h, 'data', 'Dropbox'), custom);
    expect(detectDropbox(h, { [key]: join(h, 'data') }).path).toBe(custom);
  });

  test('記録された場所が無ければ定番フォルダを探し、それも無ければ未検出', () => {
    const h = home();
    writeInfo(join(h, '.dropbox'), join(h, 'gone'));
    expect(detectDropbox(h, {})).toEqual({ path: null, available: false });
    mkdirSync(join(h, 'Dropbox'));
    expect(detectDropbox(h, {}).path).toBe(join(h, 'Dropbox'));
  });
});
