import { describe, expect, test } from 'vitest';
import { compareVersion, readLatest } from '../src/utils/appUpdate';

const base = 'https://github.com/akirat28/InkNel_Desktop/releases/';
const data = {
  version: '0.12.0',
  downloads: { mac: `${base}download/v0.12.0/a.dmg`, win_zip: `${base}download/v0.12.0/a.zip` },
};

describe('更新の確認', () => {
  test('桁数の違うバージョンも数として比べる', () => {
    expect(compareVersion('0.12.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersion('0.11.3', '0.11.3')).toBe(0);
    expect(compareVersion('0.11.3', '0.11.10')).toBeLessThan(0);
  });

  test('OS に合うファイルを選ぶ。Windows は win_zip も使う', () => {
    expect(readLatest(data, 'darwin')).toEqual({
      version: '0.12.0',
      downloadUrl: data.downloads.mac,
      notesUrl: `${base}tag/v0.12.0`,
    });
    expect(readLatest(data, 'win32')?.downloadUrl).toBe(data.downloads.win_zip);
  });

  test('配布のない OS には案内せず、公式以外の URL は例外にする', () => {
    expect(readLatest(data, 'linux')).toBeNull();
    const other = { ...data, downloads: { mac: 'https://example.com/a.dmg' } };
    expect(() => readLatest(other, 'darwin')).toThrow();
  });

  test('形式が不正なら例外にする', () => {
    for (const bad of [null, {}, { version: 'latest' }, { version: '1.2.3/../x' }]) {
      expect(() => readLatest(bad, 'darwin')).toThrow();
    }
  });
});
