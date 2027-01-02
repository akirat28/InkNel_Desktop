#!/usr/bin/env node
/**
 * better-sqlite3 を、この PC の Electron 向けにビルドし直す。
 *
 * `electron-rebuild` コマンドは引数の解析に使う yargs が Node.js 26 で読み込めず、起動できない。
 * 中身のライブラリは動くので、直接呼ぶ。引数は `electron-rebuild -f -w better-sqlite3` と同じ。
 */
const { join } = require('node:path');
const { rebuild } = require('@electron/rebuild');

const buildPath = join(__dirname, '..');
rebuild({
  buildPath,
  electronVersion: require('electron/package.json').version,
  extraModules: ['better-sqlite3'],
  force: true,
}).then(
  () => console.log('✓ better-sqlite3 を Electron 向けにビルドしました'),
  (err) => {
    console.error('❌ better-sqlite3 を Electron 向けにビルドできませんでした:', err);
    process.exit(1);
  },
);
