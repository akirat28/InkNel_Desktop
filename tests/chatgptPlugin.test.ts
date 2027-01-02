import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { addPlugin, findCli, removePlugin } from '../electron/mcp/chatgptPlugin';

const entry = { command: '/a b/InkNel', args: ['/mcp.mjs', '/s.sock'], env: { ELECTRON_RUN_AS_NODE: '1' } };
let home: string;
let calls: string[];
const run = async (_cli: string, args: string[]) => void calls.push(args.join(' '));
const root = () => join(home, '.codex', 'local-marketplaces', 'inknel-local');
const server = () => JSON.parse(readFileSync(join(root(), 'plugins', 'inknel', '.mcp.json'), 'utf8')).mcpServers.inknel;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'inknel-plugin-'));
  calls = [];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('登録し、起動方法が変われば入れ替え、解除すると残さない', async () => {
  await addPlugin(home, entry, 'codex', run);
  expect(calls).toEqual([`plugin marketplace add ${root()}`, 'plugin add inknel@inknel-local']);
  expect(server()).toMatchObject(entry);
  await addPlugin(home, { ...entry, command: '/new' }, 'codex', run);
  expect(server().command).toBe('/new');

  calls = [];
  await removePlugin(home, 'codex', run);
  expect(calls).toEqual([
    `plugin marketplace add ${root()}`,
    'plugin remove inknel@inknel-local',
    'plugin marketplace remove inknel-local',
  ]);
  expect(existsSync(root())).toBe(false);
});

test('登録していなければ、解除で何も実行しない', async () => {
  await removePlugin(home, null, run);
  expect(calls).toEqual([]);
});

test('コマンドの失敗を伝え、解除の途中なら次にやり直せる', async () => {
  const fail = () => Promise.reject(new Error('x'));
  await expect(addPlugin(home, entry, 'codex', fail)).rejects.toThrow('x');
  await expect(removePlugin(home, 'codex', fail)).rejects.toThrow('x');
  await expect(removePlugin(home, null, run)).rejects.toThrow('ChatGPT');
  expect(existsSync(root())).toBe(true);
});

test('macOS 以外ではコマンドを使わない', () => {
  expect(findCli(home, 'win32')).toBeNull();
});
